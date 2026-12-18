import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultSettings, saveAutomationSettings, loadAutomationSettings, createUsageLedger } from '../src/automation-settings.mjs';
import { GameClient } from '../src/client.mjs';
import { runDevelopmentLevelStep } from '../src/development-runner.mjs';
import { createDevelopmentExecutionLeases } from '../src/development-execution-lease.mjs';
import { createHash } from 'node:crypto';
import { recommendAccountLineups } from '../src/lineup-advice.mjs';
import { buildDevelopmentPlanPreview } from '../src/development-plan-preview.mjs';
import { createDevelopmentApplication } from '../src/development-application.mjs';
import { createDevelopmentBudget } from '../src/development-budget.mjs';
import { createBudgetForAppliedDevelopment } from '../src/development-budget-link.mjs';

const root = fs.realpathSync(os.tmpdir()), dir = fs.mkdtempSync(path.join(root, 'cw-plan-link-'));
process.env.CW_DATA_DIR = dir;
const journalFile = path.join(dir, 'applications.json'), settingsFile = path.join(dir, 'settings.json'), budgetFile = path.join(dir, 'budget.json');
const transactionId = '11111111-1111-4111-8111-111111111111';
const group = data => ({ status: 'fresh', expiresAt: Date.now() + 120000, data });
const config = { tables: {
  HeroCfg: { data: [{ id: 'h', name: '船长', quality: 'SR' }] },
  HeroUpgradeCfg: { data: [{ level: 1, reqPlayerLv: 1, exp: 0 }, { level: 2, reqPlayerLv: 1, exp: 2 }, { level: 3, reqPlayerLv: 1, exp: 2 }] },
  FormationTypePositionCfg: { data: [{ id: 1, position: [1, 1] }] }, FormationHeroNumCfg: { data: [{ mainlineStage: 0, heroNum: 1 }] },
  HeroStrategyFormationCfg: { data: [{ formId: 1, formInfo: '主线', heros: [['h']], heroPos: [['前']], heroStance: [['1,1']] }] },
} };
const profile = { account: { id: 'a' }, connected: true, paused: false, reason: null, identity: { roleKey: '1@2', level: 10 },
  generation: { session: 3 }, config: { generation: 1, version: 'cfg-1' }, snapshot: { id: 'snapshot', revision: 4,
    identity: { roleKey: '1@2', level: 10 }, sessionGeneration: 3, configGeneration: 1, configVersion: 'cfg-1', groups: {
      heroes: group({ heroes: [{ heroId: 'h', name: '船长', level: 1, power: '10' }] }),
      lineup: group({ capacity: 1, unlockedPresetIds: [1], formation: { presetId: 1, petUid: '0', heroPositions: [] } }),
      inventory: group({ items: [{ itemId: '英雄经验', quantity: '6' }] }), base: group({ buildings: [] }), museum: { status: 'locked', data: null },
    } } };
try {
  const initial = defaultSettings(); initial.heroes.keepExp = 1;
  saveAutomationSettings('a', initial, { revision: 0, file: settingsFile });
  const settingsEntry = loadAutomationSettings('a', { file: settingsFile });
  const growthBasis = { reserve: 1, revision: settingsEntry.revision, pending: false };
  const advice = recommendAccountLineups(profile, config, growthBasis, 3, settingsEntry);
  const expected = { snapshotId: profile.snapshot.id, snapshotRevision: profile.snapshot.revision, settingsRevision: settingsEntry.revision,
    settingsToken: advice.candidates[0].development.settingsToken, candidateId: advice.candidates[0].candidateId };
  const context = { profile, config, settingsEntry, growthBasis, advice };
  const preview = buildDevelopmentPlanPreview({ ...context, expected, maxExp: 3 });
  const app = createDevelopmentApplication({ journalFile, settingsFile });
  app.prepare({ accountId: 'a', transactionId, context, expected, fingerprint: preview.fingerprint, maxExp: 3, consent: true });
  const input = { application: app, accountId: 'a', transactionId, budgetFile, assertCurrent: () => true };
  assert.throws(() => createBudgetForAppliedDevelopment({ ...input, budgetFile: 'relative.json' }), /保护/);
  assert.throws(() => createBudgetForAppliedDevelopment(input), /未完整应用/);
  assert.equal(fs.existsSync(budgetFile), false);
  app.apply('a', transactionId, { assertCurrent: () => true });
  assert.throws(() => createBudgetForAppliedDevelopment({ ...input, assertCurrent: () => false }), /变化/);
  assert.throws(() => createBudgetForAppliedDevelopment({ ...input, assertCurrent: async () => { throw new Error('异步保护不能放行'); } }), /变化/);
  assert.throws(() => createBudgetForAppliedDevelopment({ ...input, assertCurrent: () => { throw new Error('保护失败'); } }), /变化/);
  assert.equal(fs.existsSync(budgetFile), false);
  let calls = 0;
  assert.throws(() => createBudgetForAppliedDevelopment({ ...input, assertCurrent: scope => {
    assert(Object.isFrozen(scope)); assert.equal(scope.settingsRevision, 2); assert.equal(scope.roleKey, '1@2');
    assert.equal(scope.recommendationRuleVersion, preview.recommendationRuleVersion); assert.equal(scope.growthRuleVersion, preview.growthRuleVersion); return ++calls === 1;
  } }), /变化/, '预算落盘后保护失效必须停止');
  const stored = createDevelopmentBudget('a', transactionId, { file: budgetFile }).read();
  assert.equal(stored.state, 'draft'); assert.equal(stored.basis.settingsRevision, 2);
  const linked = createBudgetForAppliedDevelopment(input);
  assert.deepEqual(linked.draft, stored, '中断后重新关联必须幂等');
  assert.deepEqual(linked.draft.basis.steps, preview.steps);
  assert.equal(linked.draft.basis.minReserve, preview.budget.reserve); assert.equal(linked.draft.basis.maxExp, 3);
  assert.match(linked.scope.ruleVersion, /^[a-f0-9]{64}$/);
  assert.equal(linked.scope.ruleVersion, createHash('sha256').update(JSON.stringify([preview.recommendationRuleVersion, preview.growthRuleVersion, preview.configDigest, preview.fingerprint, app.inspect('a', transactionId).record.digest])).digest('hex'));
  assert.throws(() => createBudgetForAppliedDevelopment({ ...input, accountId: 'b' }), /不存在/);
  assert.throws(() => createBudgetForAppliedDevelopment({ ...input, now: () => preview.expiresAt }), /过期/);
  const conflictFile = path.join(dir, 'conflict.json');
  const conflict = createDevelopmentBudget('a', transactionId, { file: conflictFile });
  const { accountId: ignoredAccount, planId: ignoredId, ...otherBasis } = linked.draft.basis;
  conflict.create({ ...otherBasis, maxExp: otherBasis.maxExp + 1 });
  assert.throws(() => createBudgetForAppliedDevelopment({ ...input, budgetFile: conflictFile }), /不一致/, '不能复用同一标识的不同预算');
  const budget = createDevelopmentBudget('a', transactionId, { file: budgetFile });
  const basis = linked.draft.basis;
  budget.authorize({ digest: linked.draft.digest, roleKey: basis.roleKey, snapshotId: basis.snapshotId,
    snapshotRevision: basis.snapshotRevision, settingsRevision: basis.settingsRevision, configVersion: basis.configVersion,
    ruleVersion: basis.ruleVersion, consent: true });
  assert.throws(() => createBudgetForAppliedDevelopment(input), /执行状态/, '已授权预算不得重新创建');
  assert.equal(createBudgetForAppliedDevelopment({ ...input, allowExisting: true }).draft.state, 'authorized', '内部协调器只能复用完全一致的已授权预算');
  assert.throws(() => createBudgetForAppliedDevelopment({ ...input, allowExisting: 'yes' }), /保护/);
  const copyDir = path.join(dir, 'restore-while-active'); fs.mkdirSync(copyDir);
  const copyJournal = path.join(copyDir, 'applications.json'), copySettings = path.join(copyDir, 'settings.json'), copyBudget = path.join(copyDir, 'budget.json');
  fs.copyFileSync(journalFile, copyJournal); fs.copyFileSync(journalFile + '.initialized', copyJournal + '.initialized');
  fs.copyFileSync(settingsFile, copySettings); fs.copyFileSync(budgetFile, copyBudget); fs.copyFileSync(budgetFile + '.initialized', copyBudget + '.initialized');
  const restoredGuard = createDevelopmentApplication({ journalFile: copyJournal, settingsFile: copySettings, budgetFile: copyBudget });
  restoredGuard.restore('a', transactionId, { consent: true, restoreId: '33333333-3333-4333-8333-333333333333', assertCurrent: () => true });
  assert.equal(restoredGuard.legacyStatus('a', '1@2').blocked, true, '配置恢复后仍有授权预算，旧入口必须保持阻断');
  assert.equal(restoredGuard.legacyStatus('b', '1@2').blocked, true, '同角色别名不能绕过预算');
  assert.equal(restoredGuard.legacyStatus('b', '9@2').blocked, false, '不同角色不受预算影响');
  const copiedBudget = createDevelopmentBudget('a', transactionId, { file: copyBudget });
  copiedBudget.reserve({ id: 'in-flight', roleKey: basis.roleKey, settingsRevision: basis.settingsRevision, configVersion: basis.configVersion,
    ruleVersion: basis.ruleVersion, heroId: basis.steps[0].heroId, level: basis.steps[0].from, exp: basis.steps[0].exp });
  copiedBudget.stop({ consent: true });
  assert.equal(restoredGuard.legacyStatus('a', '1@2').blocked, true, '停止后仍有待确认操作时不能释放旧入口');
  copiedBudget.cancelUnsent({ id: 'in-flight', notSent: true });
  assert.equal(restoredGuard.legacyStatus('a', '1@2').blocked, false, '确认未发送后才释放旧入口');

  const state = { level: 1, stock: 6, writes: 0 };
  const player = { playerId: 1, worldId: 2, level: 10 };
  const client = { connected: true, sendOrder: 0, pending: [], watchers: [], readGate: null,
    heldByRead() { return false; },
    isExclusiveOperation(id) { return id === 'fake-lease' && this.connected; }, // Isolated fixture simulates the transport lease.
    sendWatch(name, body, options) { return GameClient.prototype.sendWatch.call(this, name, body, options); },
    async request(name) { this.sendOrder++;
      if (name === 'AllHeroRequest') return { heroes: [{ heroId: 'h', level: state.level }] };
      if (name === 'AllItemRequest') return { items: [{ itemId: '英雄经验', num: state.stock }] };
      throw new Error('非预期读取');
    },
    send(name, body) { assert.equal(name, 'HeroLevelUpRequest'); assert.equal(body.heroId, 'h');
      state.writes++; state.level++; state.stock -= 2; return 1; },
  };
  const live = { accountId: 'a', roleKey: basis.roleKey, client, player, generation: 3, queueLease: 'fake-lease',
    settingsRevision: basis.settingsRevision, configVersion: basis.configVersion, ruleVersion: basis.ruleVersion, running: true, paused: false };
  const leases = createDevelopmentExecutionLeases();
  const executionLease = leases.acquire({ accountId: 'a', roleKey: basis.roleKey, mode: 'managed' });
  assert.throws(() => leases.acquire({ accountId: 'alias', roleKey: basis.roleKey, mode: 'legacy' }), /互斥/, '同角色旧操作不能与托管单步并行');
  const run = await runDevelopmentLevelStep({ budget, client, executionLease, protocol: { HeroLevelUpRequest: {} }, config, player,
    getContext: () => live, getSettings: () => loadAutomationSettings('a', { file: settingsFile }).settings,
    usageLedger: createUsageLedger('a', { file: path.join(dir, 'usage.json') }), allowMutate: true });
  assert.equal(run.status, 'readback', JSON.stringify(run)); assert.equal(budget.summary().awaitingConfirmation, true);
  budget.confirm(run.evidence); // Fixture simulates the later trusted transport check.
  assert.equal(state.level, 2); assert.equal(state.writes, 1);
  assert.equal(budget.read().state, 'completed'); assert.equal(budget.read().spent, 2); executionLease.release();
  const laterLegacy = leases.acquire({ accountId: 'alias', roleKey: basis.roleKey, mode: 'legacy' }); laterLegacy.release();
  const changed = loadAutomationSettings('a', { file: settingsFile }); changed.settings.heroes.keepExp++;
  saveAutomationSettings('a', changed.settings, { revision: changed.revision, file: settingsFile });
  assert.throws(() => createBudgetForAppliedDevelopment(input), /未完整应用/, '手动修改后不能沿用预算');
  assert.equal(createDevelopmentBudget('a', transactionId, { file: budgetFile }).read().state, 'completed');
  console.log('方案事务到预算与隔离执行通过：版本、保留量、配置变化、中断恢复和确认回读');
} finally { assert.equal(path.dirname(dir), root); fs.rmSync(dir, { recursive: true, force: true }); }
