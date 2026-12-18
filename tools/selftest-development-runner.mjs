import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GameClient } from '../src/client.mjs';
import { defaultSettings, createUsageLedger } from '../src/automation-settings.mjs';
import { createDevelopmentBudget } from '../src/development-budget.mjs';
import { runDevelopmentLevelStep } from '../src/development-runner.mjs';
import { createDevelopmentExecutionLeases } from '../src/development-execution-lease.mjs';
import { runHeroPlan } from '../src/heroes.mjs';
import { beginOrderMaterialSpend, cancelOrderMaterialSpend, refreshOrderMaterialSpends, pendingOrderMaterialSpends, confirmOrderMaterialSpends } from '../src/order-reservations.mjs';
import { reserveGold, cancelUnsentGold, refreshGoldSpend } from '../src/gold-reservations.mjs';

const root = fs.realpathSync(os.tmpdir());
const directory = fs.mkdtempSync(path.join(root, 'cw-plan-runner-'));
process.env.CW_DATA_DIR = directory;
let sequence = 0;
function fixture(mode = 'success') {
  const n = ++sequence, account = 'test-' + n;
  const player = { playerId: 1000 + n, worldId: 2, level: 30 };
  const roleKey = player.playerId + '@' + player.worldId;
  const settings = defaultSettings();
  settings.loop.heroes = true;
  Object.assign(settings.heroes, { enabled: true, level: true, heroIds: ['hero-a'], keepExp: 1 });
  const config = { tables: { HeroUpgradeCfg: { data: [
    { level: 1, reqPlayerLv: 1, exp: 0 }, { level: 2, reqPlayerLv: 1, exp: 2 }, { level: 3, reqPlayerLv: 1, exp: 3 },
  ] } } };
  const file = path.join(directory, account + '.json');
  const budget = createDevelopmentBudget(account, 'plan', { file });
  const draft = budget.create({ roleKey, snapshotId: 'snapshot', snapshotRevision: 1, settingsRevision: 4,
    configVersion: 'cfg', ruleVersion: 'rule', expiresAt: Date.now() + 60_000, minReserve: 1, maxExp: 5,
    steps: [{ heroId: 'hero-a', from: 1, to: 2, exp: 2 }, { heroId: 'hero-a', from: 2, to: 3, exp: 3 }] });
  budget.authorize({ digest: draft.digest, roleKey, snapshotId: 'snapshot', snapshotRevision: 1, settingsRevision: 4,
    configVersion: 'cfg', ruleVersion: 'rule', consent: true });
  const state = { mode, level: 1, stock: 10, writes: [], reads: [], heroReads: 0, armGate: false, release: null, entered: null };
  state.gateEntered = new Promise(resolve => { state.entered = resolve; });
  const client = {
    connected: true, sendOrder: 0, pending: [], watchers: [], readGate: null,
    heldByRead() { return this.readGate !== null; },
    isExclusiveOperation(id) { return id === context.queueLease && this.connected; }, // Isolated fixture simulates the transport lease.
    sendWatch(name, body, options) {
      const result = GameClient.prototype.sendWatch.call(this, name, body, options);
      if (this.readGate && state.armGate) state.entered();
      return result;
    },
    async request(name) {
      this.sendOrder++; state.reads.push(name);
      if (name === 'AllHeroRequest') {
        state.heroReads++;
        if (state.mode === 'interleave-during-read' || state.mode === 'interleave-after-send' && state.writes.length && state.heroReads === 4) this.sendOrder++;
        if (state.mode === 'switch-during-pending-probe' && state.heroReads === 2) { state.readsAtSwitch = state.reads.length; context.generation++; }
        if (state.mode === 'readback-fails' && state.writes.length) throw new Error('英雄回读失败');
        const reply = { heroes: [{ heroId: 'hero-a', level: state.level }] };
        if (state.armGate && state.heroReads === 3) {
          this.readGate = new Promise(resolve => { state.release = () => { this.readGate = null; resolve(); }; });
        }
        return reply;
      }
      if (name === 'AllItemRequest') {
        if (state.mode === 'switch-during-guard') { state.readsAtSwitch = state.reads.length; context.generation++; }
        return { items: state.mode === 'missing-inventory' ? [] : [{ itemId: '英雄经验', num: state.stock }] };
      }
      throw new Error('意外读取 ' + name);
    },
    send(name, body) {
      assert.equal(name, 'HeroLevelUpRequest'); assert.equal(body.heroId, 'hero-a');
      state.writes.push(name);
      if (['success', 'timeout', 'readback-fails', 'switch-after-send', 'pause-after-send', 'interleave-after-send', 'lease-release-after-send'].includes(state.mode)) { state.level++; state.stock -= state.level === 2 ? 2 : 3; }
      if (state.mode === 'switch-after-send') { state.readsAtSend = state.reads.length; context.generation++; }
      if (state.mode === 'pause-after-send') { state.readsAtSend = state.reads.length; budget.pause(); }
      if (state.mode === 'lease-release-after-send') executionLease.release();
      if (state.mode === 'wrong-level') { state.level += 2; state.stock -= 2; }
      if (state.mode === 'timeout' || state.mode === 'prompt') {
        queueMicrotask(() => {
          const watcher = this.watchers.shift();
          clearTimeout(watcher.timer);
          const error = new Error(state.mode === 'timeout' ? '连接超时' : '服务器拒绝');
          if (state.mode === 'prompt') { error.prompt = { prompt: 1 }; error.request = name; }
          watcher.reject(error);
        });
      }
      return 1;
    },
  };
  const context = { accountId: account, roleKey, client, player, generation: 1, queueLease: 'lease-' + n, settingsRevision: 4,
    configVersion: 'cfg', ruleVersion: 'rule', running: true, paused: false };
  const ledger = createUsageLedger(account, { file: path.join(directory, account + '-usage.json') });
  const executionLease = createDevelopmentExecutionLeases().acquire({ accountId: account, roleKey, mode: 'managed' });
  const args = { budget, client, executionLease, protocol: { HeroLevelUpRequest: {} }, config, player,
    getContext: () => context, getSettings: () => settings, usageLedger: ledger, allowMutate: true };
  return { budget, client, state, context, settings, args, player, executionLease };
}

// This fixture simulates a trusted final transport check after readback.
async function confirmFixtureReadback(sample) {
  const result = await runDevelopmentLevelStep(sample.args);
  if (result.status !== 'readback') return result;
  assert.equal(sample.budget.summary().awaitingConfirmation, true, '读回后、回执核对前仍需保留预算');
  sample.budget.confirm(result.evidence);
  return { status: 'confirmed' };
}

try {
  const noLease = fixture();
  await assert.rejects(() => runDevelopmentLevelStep({ ...noLease.args, executionLease: undefined }), /执行租约/);
  await assert.rejects(() => runDevelopmentLevelStep({ ...noLease.args, executionLease: { mode: 'managed', accountId: noLease.context.accountId, roleKey: noLease.context.roleKey, isCurrent: () => true } }), /执行租约/);
  const wrongRegistry = createDevelopmentExecutionLeases({ file: path.join(directory, 'other-registry.json') }).acquire({ accountId: noLease.context.accountId, roleKey: noLease.context.roleKey, mode: 'managed' });
  await assert.rejects(() => runDevelopmentLevelStep({ ...noLease.args, executionLease: wrongRegistry }), /执行租约/, '其他目录的真实租约也不能冒充权威租约');
  wrongRegistry.release();
  assert.equal(noLease.state.reads.length, 0); assert.equal(noLease.state.writes.length, 0);
  const revoked = fixture(); revoked.executionLease.release();
  await assert.rejects(() => runDevelopmentLevelStep(revoked.args), /执行租约/); assert.equal(revoked.state.reads.length, 0);
  const success = fixture();
  Object.assign(success.settings.heroes, { star: true, skill: true, universal: true, skillAdvance: true, equipment: true });
  assert.equal((await confirmFixtureReadback(success)).status, 'confirmed');
  assert.equal(success.budget.summary().spent, 2); assert.equal(success.state.level, 2);
  assert.equal((await confirmFixtureReadback(success)).status, 'confirmed');
  assert.equal(success.budget.summary().spent, 5); assert.equal(success.budget.summary().state, 'completed');
  assert.deepEqual(success.state.writes, ['HeroLevelUpRequest', 'HeroLevelUpRequest']);

  for (const mode of ['timeout', 'prompt', 'unknown', 'wrong-level', 'readback-fails', 'interleave-after-send']) {
    const sample = fixture(mode);
    assert.equal((await runDevelopmentLevelStep(sample.args)).status, 'pending', mode + ' 不确定时必须保留额度');
    assert.equal(sample.budget.summary().pendingExp, 2); assert.equal(sample.budget.summary().spent, 0);
    if (mode === 'timeout' || mode === 'prompt')
      assert.equal(pendingOrderMaterialSpends(sample.player).length, 1, '无编号提示或超时不能释放共享材料占用');
    if (mode === 'prompt') {
      assert.throws(() => confirmOrderMaterialSpends(sample.player, new Map([['英雄经验', 10]]), ['英雄经验']), /尚未确认/, '其他操作不能重复使用待确认材料');
      assert.throws(() => confirmOrderMaterialSpends({ ...sample.player }, new Map([['英雄经验', 10]]), ['英雄经验']), /尚未确认/, '同角色其他会话也必须共享占用');
      assert.doesNotThrow(() => confirmOrderMaterialSpends({ ...sample.player, worldId: 3 }, new Map([['英雄经验', 10]]), ['英雄经验']), '不同区服不应被误阻断');
      assert.doesNotThrow(() => confirmOrderMaterialSpends(sample.player, new Map([['其他材料', 10]]), ['其他材料']), '无关材料不应被误阻断');
      await refreshOrderMaterialSpends(sample.client, sample.player);
      assert.equal(pendingOrderMaterialSpends(sample.player).length, 1, '未回读到升级时必须继续占用');
      sample.state.level = 2; sample.state.stock = 8;
      await refreshOrderMaterialSpends(sample.client, sample.player);
      assert.equal(pendingOrderMaterialSpends(sample.player).length, 0, '业务状态和库存回读后可结算共享材料');
      assert.equal(sample.budget.summary().awaitingConfirmation, true, '材料结算不等于方案结果已确认');
    }
    const beforeReads = sample.state.reads.length;
    assert.equal((await runDevelopmentLevelStep(sample.args)).status, 'pending');
    assert.equal(sample.state.reads.length, beforeReads, '待确认时不自动重读或重发');
    assert.equal(sample.state.writes.length, 1, '结果未知不能重复发送');
    const restarted = createDevelopmentBudget(sample.context.accountId, 'plan', { file: path.join(directory, sample.context.accountId + '.json') });
    assert.equal(restarted.summary().awaitingConfirmation, true, '进程重启保留待确认预算');
    if (mode === 'prompt') assert.equal(restarted.legacyStatus(sample.context.roleKey).blocked, true, '重启后待确认预算仍阻止旧操作');
  }

  for (const mode of ['switch-after-send', 'pause-after-send']) {
    const changed = fixture(mode);
    assert.equal((await runDevelopmentLevelStep(changed.args)).status, 'pending');
    assert.equal(changed.state.reads.length, changed.state.readsAtSend, '发送后会话变化不能继续回读旧连接');
    assert.equal(changed.budget.summary().awaitingConfirmation, true);
    assert.equal(changed.state.writes.length, 1);
  }
  const lostAfterSend = fixture('lease-release-after-send');
  assert.equal((await runDevelopmentLevelStep(lostAfterSend.args)).status, 'pending');
  assert.equal(lostAfterSend.budget.summary().awaitingConfirmation, true, '发送后租约失效必须保留待确认预算');
  await assert.rejects(() => runDevelopmentLevelStep(lostAfterSend.args), /执行租约/);
  assert.equal(lostAfterSend.state.writes.length, 1, '结果不明不能重复发送');

  const asyncHook = fixture();
  const hookResult = await runHeroPlan(asyncHook.client, asyncHook.args.protocol, { steps: [{ kind: 'level', heroId: 'hero-a', from: 1, to: 2, count: 1, exp: 2, levelCosts: [2] }] },
    { allowMutate: true, getSettings: () => asyncHook.settings, beforeWatchSend: () => Promise.reject(new Error('async')) });
  assert.match(hookResult[0].error, /同步完成/); assert.equal(asyncHook.state.writes.length, 0, '异步发送前钩子不能放行');

  const paused = fixture(); paused.state.armGate = true;
  const waiting = runDevelopmentLevelStep(paused.args);
  await paused.state.gateEntered;
  paused.budget.pause(); paused.state.release();
  assert.equal((await waiting).status, 'not_sent');
  assert.equal(paused.state.writes.length, 0, '读门等待期间暂停必须在发送前拦截');
  assert.equal(paused.budget.read().state, 'paused'); assert.equal(paused.budget.read().pending, null);
  assert.equal(pendingOrderMaterialSpends(paused.player).length, 0, '已证明未发送时应释放材料占用');

  const leaseLost = fixture(); leaseLost.state.armGate = true;
  const waitingLeaseLost = runDevelopmentLevelStep(leaseLost.args);
  await leaseLost.state.gateEntered; leaseLost.executionLease.release(); leaseLost.state.release();
  assert.equal((await waitingLeaseLost).status, 'not_sent');
  assert.equal(leaseLost.state.writes.length, 0, '发送前租约失效不能发出升级');

  const stopped = fixture(); stopped.state.armGate = true;
  const waitingStop = runDevelopmentLevelStep(stopped.args);
  await stopped.state.gateEntered;
  assert.equal(stopped.budget.stop({ consent: true }).state, 'stopping'); stopped.state.release();
  assert.equal((await waitingStop).status, 'not_sent');
  assert.equal(stopped.state.writes.length, 0); assert.equal(stopped.budget.read().state, 'stopped');
  assert.equal(stopped.budget.read().pending, null);

  const interleaved = fixture(); interleaved.state.armGate = true;
  const waitingOther = runDevelopmentLevelStep(interleaved.args);
  await interleaved.state.gateEntered;
  interleaved.client.sendOrder++; interleaved.state.release();
  assert.equal((await waitingOther).status, 'not_sent');
  assert.equal(interleaved.state.writes.length, 0, '核对后有其他请求时必须重新核对');
  assert.equal(interleaved.budget.read().pending, null);
  interleaved.state.armGate = false;
  assert.equal((await confirmFixtureReadback(interleaved)).status, 'confirmed');

  for (const collection of ['pending', 'watchers']) {
    const inFlight = fixture(); inFlight.state.armGate = true;
    const waitingInFlight = runDevelopmentLevelStep(inFlight.args);
    await inFlight.state.gateEntered;
    inFlight.client[collection].push({}); inFlight.state.release();
    assert.equal((await waitingInFlight).status, 'not_sent');
    assert.equal(inFlight.state.writes.length, 0, '其他请求在途不能发送升级');
    assert.equal(inFlight.budget.read().pending, null);
    inFlight.client[collection].length = 0;
  }

  const changedGeneration = fixture(); changedGeneration.state.armGate = true;
  const waitingGeneration = runDevelopmentLevelStep(changedGeneration.args);
  await changedGeneration.state.gateEntered;
  changedGeneration.context.generation++; changedGeneration.state.release();
  assert.equal((await waitingGeneration).status, 'not_sent');
  assert.equal(changedGeneration.state.writes.length, 0); assert.equal(changedGeneration.budget.read().pending, null);
  const changedLease = fixture(); changedLease.state.armGate = true;
  const waitingLease = runDevelopmentLevelStep(changedLease.args);
  await changedLease.state.gateEntered;
  changedLease.context.queueLease = 'replacement'; changedLease.state.release();
  assert.equal((await waitingLease).status, 'not_sent');
  assert.equal(changedLease.state.writes.length, 0); assert.equal(changedLease.budget.read().pending, null);
  const changedSettings = fixture(); changedSettings.state.armGate = true;
  const waitingSettings = runDevelopmentLevelStep(changedSettings.args);
  await changedSettings.state.gateEntered;
  changedSettings.settings.heroes.level = false; changedSettings.state.release();
  assert.equal((await waitingSettings).status, 'not_sent');
  assert.equal(changedSettings.state.writes.length, 0); assert.equal(changedSettings.budget.read().pending, null);
  const changedCost = fixture(); changedCost.state.armGate = true;
  const waitingCost = runDevelopmentLevelStep(changedCost.args);
  await changedCost.state.gateEntered;
  changedCost.args.config.tables.HeroUpgradeCfg.data[1].exp = 3; changedCost.state.release();
  assert.equal((await waitingCost).status, 'not_sent');
  assert.equal(changedCost.state.writes.length, 0); assert.equal(changedCost.budget.read().pending, null);
  const changedReserve = fixture(); changedReserve.state.armGate = true;
  const waitingReserve = runDevelopmentLevelStep(changedReserve.args);
  await changedReserve.state.gateEntered;
  changedReserve.settings.heroes.keepExp = 0; changedReserve.state.release();
  assert.equal((await waitingReserve).status, 'not_sent');
  assert.equal(changedReserve.state.writes.length, 0); assert.equal(changedReserve.budget.read().pending, null);

  const reserveProtected = fixture(); reserveProtected.state.stock = 2;
  const protectedResult = await runDevelopmentLevelStep(reserveProtected.args);
  assert.equal(protectedResult.status, 'not_sent'); assert.match(protectedResult.message, /保留/);
  assert.equal(reserveProtected.state.writes.length, 0); assert.equal(reserveProtected.budget.read().pending, null);
  const inventoryMissing = fixture('missing-inventory');
  assert.equal((await runDevelopmentLevelStep(inventoryMissing.args)).status, 'not_sent');
  assert.equal(inventoryMissing.state.writes.length, 0); assert.equal(inventoryMissing.budget.read().pending, null);

  const duringGuard = fixture('switch-during-guard');
  assert.equal((await runDevelopmentLevelStep(duringGuard.args)).status, 'not_sent');
  assert.equal(duringGuard.state.writes.length, 0);
  assert.equal(duringGuard.state.reads.length, duringGuard.state.readsAtSwitch, '守卫等待库存时切号后不得继续读旧会话');
  assert.equal(duringGuard.budget.read().pending, null);

  const pendingProbe = fixture('switch-during-pending-probe');
  const oldSpend = beginOrderMaterialSpend(pendingProbe.player, [{ id: '英雄经验', have: 10, need: 1 }], '旧消费',
    { operation: { request: 'HeroLevelUpRequest', verify: async client => { await client.request('AllHeroRequest', {}, 'AllHeroResponse'); return false; } } });
  try {
    assert.equal((await runDevelopmentLevelStep(pendingProbe.args)).status, 'not_sent');
    assert.equal(pendingProbe.state.writes.length, 0);
    assert.equal(pendingProbe.state.reads.length, pendingProbe.state.readsAtSwitch, '旧消费核对时切号后不得继续读取库存');
    assert.equal(pendingProbe.budget.read().pending, null);
  } finally { cancelOrderMaterialSpend(oldSpend); }

  const materialRace = fixture();
  const oldMaterial = beginOrderMaterialSpend(materialRace.player, [{ id: '英雄经验', have: 10, need: 1 }], '旧消费',
    { operation: { request: 'HeroLevelUpRequest', verify: async () => true, onConfirmed: () => queueMicrotask(() => { materialRace.context.generation++; }) } });
  try {
    await refreshOrderMaterialSpends(materialRace.client, materialRace.player, { enabled: () => materialRace.context.generation === 1 });
    assert.deepEqual(materialRace.state.reads, [], '消费核对完成到库存请求间切号不得读取旧库存');
  } finally { cancelOrderMaterialSpend(oldMaterial); }
  const goldRace = fixture();
  const oldGold = reserveGold(goldRace.player, 10, 1, 'TestRequest',
    { operation: { verify: async () => true, onConfirmed: () => queueMicrotask(() => { goldRace.context.generation++; }) } });
  try {
    await refreshGoldSpend(goldRace.client, goldRace.player, { enabled: () => goldRace.context.generation === 1 });
    assert.deepEqual(goldRace.state.reads, [], '金币核对完成到余额请求间切号不得读取旧余额');
  } finally { cancelUnsentGold(oldGold); }

  const loweredReserve = fixture(); loweredReserve.settings.heroes.keepExp = 0;
  await assert.rejects(() => runDevelopmentLevelStep(loweredReserve.args), /变化/);
  assert.equal(loweredReserve.state.reads.length, 0); assert.equal(loweredReserve.state.writes.length, 0);

  const exhaustedOrder = fixture(); exhaustedOrder.client.sendOrder = Number.MAX_SAFE_INTEGER - 4;
  assert.equal((await runDevelopmentLevelStep(exhaustedOrder.args)).status, 'not_sent');
  assert.equal(exhaustedOrder.state.writes.length, 0); assert.equal(exhaustedOrder.budget.read().pending, null);

  const initialBusy = fixture(); initialBusy.client.pending.push({});
  await assert.rejects(() => runDevelopmentLevelStep(initialBusy.args), /在途请求/);
  assert.equal(initialBusy.state.reads.length, 0); assert.equal(initialBusy.state.writes.length, 0);
  const readInterleaved = fixture('interleave-during-read');
  await assert.rejects(() => runDevelopmentLevelStep(readInterleaved.args), /读取期间/);
  assert.equal(readInterleaved.state.writes.length, 0); assert.equal(readInterleaved.budget.read().pending, null);

  const stale = fixture(); stale.context.settingsRevision++;
  await assert.rejects(() => runDevelopmentLevelStep(stale.args), /变化/);
  assert.equal(stale.state.writes.length, 0); assert.equal(stale.state.reads.length, 0);
  const changedRule = fixture(); changedRule.args.config.tables.HeroUpgradeCfg.data[1].exp = 3;
  await assert.rejects(() => runDevelopmentLevelStep(changedRule.args), /变化/);
  assert.equal(changedRule.state.writes.length, 0);
  const noQueue = fixture(); delete noQueue.context.queueLease;
  await assert.rejects(() => runDevelopmentLevelStep(noQueue.args), /执行队列/);
  assert.equal(noQueue.state.reads.length, 0); assert.equal(noQueue.state.writes.length, 0);
  const noConsent = fixture();
  await assert.rejects(() => runDevelopmentLevelStep({ ...noConsent.args, allowMutate: false }), /授权/);
  assert.equal(noConsent.state.reads.length, 0); assert.equal(noConsent.state.writes.length, 0);
  console.log('方案单步执行隔离测试通过：原守卫、预算、读门暂停、并发请求和未知结果');
} finally {
  assert.equal(path.dirname(directory), root);
  fs.rmSync(directory, { recursive: true, force: true });
}
