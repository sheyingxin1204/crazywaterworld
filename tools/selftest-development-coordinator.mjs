import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
const root = fs.realpathSync(os.tmpdir()), directory = fs.mkdtempSync(path.join(root, 'cw-plan-coordinator-'));
process.env.CW_DATA_DIR = directory;
const { defaultSettings, saveAutomationSettings, loadAutomationSettings, settingsFile } = await import('../src/automation-settings.mjs');
const { createDevelopmentApplication } = await import('../src/development-application.mjs');
const { createDevelopmentBudget } = await import('../src/development-budget.mjs');
const { createBudgetForAppliedDevelopment } = await import('../src/development-budget-link.mjs');
const { createDevelopmentExecutionLeases } = await import('../src/development-execution-lease.mjs');
const { startConfirmedDevelopment } = await import('../src/development-coordinator.mjs');
const { runDevelopmentSchedule, developmentStepId } = await import('../src/development-scheduler.mjs');
const { readDevelopmentRecovery, restoreDevelopmentConfiguration, stopDevelopmentPlan } = await import('../src/development-recovery.mjs');
const { recommendAccountLineups } = await import('../src/lineup-advice.mjs');
const { buildDevelopmentPlanPreview } = await import('../src/development-plan-preview.mjs');
const { pendingOrderMaterialSpends, refreshOrderMaterialSpends } = await import('../src/order-reservations.mjs');
const { GameClient } = await import('../src/client.mjs');
const journalFile = path.join(directory, 'development-applications.json');
const group = data => ({ status: 'fresh', expiresAt: Date.now() + 120000, data });
const proof = value => ({ ...value, verified: true }); // Synthetic only; not real game evidence.
const config = { tables: {
  HeroCfg: { data: [{ id: 'h', name: '测试英雄', quality: 'BLUE' }] },
  HeroUpgradeCfg: { data: [{ level: 1, reqPlayerLv: 1, exp: 0 }, { level: 2, reqPlayerLv: 1, exp: 2 }, { level: 3, reqPlayerLv: 1, exp: 3 }] },
  FormationTypePositionCfg: { data: [{ id: 1, position: [1, 1] }] }, FormationHeroNumCfg: { data: [{ mainlineStage: 0, heroNum: 1 }] },
  HeroStrategyFormationCfg: { data: [{ formId: 1, formInfo: '主线', heros: [['h']], heroPos: [['前']], heroStance: [['1,1']] }] },
} };
function fixture(accountId, playerId, transactionId, application = createDevelopmentApplication({ journalFile, settingsFile: settingsFile() }), { unsaved = false } = {}) {
  const roleKey = playerId + '@2', initial = defaultSettings(); initial.heroes.keepExp = 1;
  if (unsaved) initial.loop.everySeconds = 67;
  else saveAutomationSettings(accountId, initial, { revision: 0 });
  const settingsEntry = unsaved ? { settings: structuredClone(initial), revision: 0, baseRevision: 'a'.repeat(64) } : loadAutomationSettings(accountId);
  const growthBasis = { reserve: 1, revision: settingsEntry.revision, pending: false };
  const profile = { account: { id: accountId }, connected: true, paused: false, reason: null, identity: { roleKey, level: 10 },
    generation: { session: 3 }, config: { generation: 1, version: 'cfg-1' }, snapshot: { id: 'snapshot-' + accountId, revision: 4,
      identity: { roleKey, level: 10 }, sessionGeneration: 3, configGeneration: 1, configVersion: 'cfg-1', groups: {
        heroes: group({ heroes: [{ heroId: 'h', name: '测试英雄', level: 1, power: '10' }] }),
        lineup: group({ capacity: 1, unlockedPresetIds: [1], formation: { presetId: 1, petUid: '0', heroPositions: [] } }),
        inventory: group({ items: [{ itemId: '英雄经验', quantity: '10' }] }), base: group({ buildings: [] }), museum: { status: 'locked', data: null },
      } } };
  const advice = recommendAccountLineups(profile, config, growthBasis, 5, settingsEntry);
  const expected = { snapshotId: profile.snapshot.id, snapshotRevision: profile.snapshot.revision, settingsRevision: settingsEntry.revision,
    settingsToken: advice.candidates[0].development.settingsToken, candidateId: advice.candidates[0].candidateId };
  const context = { profile, config, settingsEntry, growthBasis, advice, protocol: { HeroLevelUpRequest: {} } };
  const preview = buildDevelopmentPlanPreview({ ...context, expected, maxExp: 5 });
  assert.equal(preview.state, 'review_only'); assert.equal(preview.steps.length, 2);
  const state = { level: 1, stock: 10, generation: 3, running: true, paused: false, writes: 0, wire: [], liveSettingsEntry: structuredClone(settingsEntry) };
  const player = { playerId, worldId: 2, level: 10 }, client = new GameClient({ protocol: context.protocol });
  client.codec = { encode: (name, seq, body) => ({ name, seq, body }) }; client.rememberFrame = () => {};
  client.socket = { readyState: 1, send(frame) {
    state.wire.push(frame.name); state.onSend?.(frame.name);
    if (frame.name === 'HeroLevelUpRequest') { state.writes++; state.level++; state.stock -= state.level === 2 ? 2 : 3; return; }
    const data = frame.name === 'AllHeroRequest' ? { heroes: [{ heroId: 'h', level: state.level }] }
      : frame.name === 'AllItemRequest' ? { items: [{ itemId: '英雄经验', num: state.stock }] } : null;
    if (!data) throw Error('非预期读取 ' + frame.name);
    queueMicrotask(() => { const index = client.pending.findIndex(item => item.name === frame.name); assert(index >= 0);
      const [entry] = client.pending.splice(index, 1); clearTimeout(entry.timer); entry.resolve(data); });
  }, close() { this.readyState = 3; } };
  const getRuntime = () => ({ accountId, roleKey, client, player, generation: state.generation, configGeneration: 1, configVersion: 'cfg-1', running: state.running, paused: state.paused, settingsEntry: state.liveSettingsEntry });
  const args = { application, accountId, transactionId, stepId: transactionId, context, expected, maxExp: 5, fingerprint: preview.fingerprint, consent: true,
    client, player, getRuntime, priorTrafficVerified: proof, postTrafficVerified: proof };
  return { args, state, player, client, application, preview, initial, roleKey };
}
try {
  const first = fixture('a', 101, '11111111-1111-4111-8111-111111111111');
  await assert.rejects(startConfirmedDevelopment({ ...first.args, consent: false }), /确认/);
  await assert.rejects(startConfirmedDevelopment({ ...first.args, stepId: 'invalid' }), /确认/);
  await assert.rejects(startConfirmedDevelopment({ ...first.args, accountId: 'other-account' }), /变化|预览/);
  const fakeClient = { protocol: first.args.context.protocol, connected: true, withExclusiveOperation() {}, isExclusiveOperation() { return true; } };
  await assert.rejects(startConfirmedDevelopment({ ...first.args, client: fakeClient }), /保护/, '伪造的连接不能进入协调流程');
  first.client.withExclusiveOperation = async () => { throw Error('不能执行'); };
  await assert.rejects(startConfirmedDevelopment(first.args), /保护/, '被替换的独占方法不能放行');
  delete first.client.withExclusiveOperation;
  await assert.rejects(startConfirmedDevelopment({ ...first.args, getRuntime: async () => { throw Error('异步会话不能放行'); } }), /会话/);
  await assert.rejects(startConfirmedDevelopment({ ...first.args, now: async () => { throw Error('异步时钟不能放行'); } }), /无效/);
  const foreign = createDevelopmentApplication({ journalFile: path.join(directory, 'foreign-journal.json'), settingsFile: settingsFile() });
  await assert.rejects(startConfirmedDevelopment({ ...first.args, application: foreign }), /数据目录/, '其他事务文件不能冒充权威记录');
  await assert.rejects(startConfirmedDevelopment({ ...first.args, application: { activeId() {}, inspect() {}, prepare() {}, apply() {} } }), /数据目录/, '伪造事务服务不能放行');
  const alteredApplication = createDevelopmentApplication({ journalFile, settingsFile: settingsFile() }); alteredApplication.apply = () => { throw Error('不可执行'); };
  await assert.rejects(startConfirmedDevelopment({ ...first.args, application: alteredApplication }), /数据目录/, '替换过方法的事务服务不能放行');
  assert.equal(fs.existsSync(path.join(directory, 'foreign-journal.json')), false);
  const alternate = path.join(directory, 'other-root'); fs.mkdirSync(alternate);
  process.env.CW_DATA_DIR = alternate;
  try { await assert.rejects(startConfirmedDevelopment(first.args), /数据目录/, '切换数据目录后旧服务不能复用'); }
  finally { process.env.CW_DATA_DIR = directory; }
  assert.deepEqual(fs.readdirSync(alternate), []);
  await assert.rejects(startConfirmedDevelopment({ ...first.args, postTrafficVerified: undefined }), /回执/);
  await assert.rejects(startConfirmedDevelopment({ ...first.args, context: { ...first.args.context, protocol: {} } }), /保护/);
  await assert.rejects(startConfirmedDevelopment({ ...first.args, context: { ...first.args.context, protocol: { HeroLevelUpRequest: {} } } }), /保护/, '协议对象不一致不能应用');
  await assert.rejects(startConfirmedDevelopment({ ...first.args, fingerprint: '0'.repeat(64) }), /变化|预览/);
  first.state.generation++;
  await assert.rejects(startConfirmedDevelopment(first.args), /变化|连接/); first.state.generation--;
  first.player.playerId = 999;
  await assert.rejects(startConfirmedDevelopment(first.args), /变化|连接/); first.player.playerId = 101;
  const badConfig = structuredClone(config); badConfig.tables.HeroUpgradeCfg.data[1].exp++;
  await assert.rejects(startConfirmedDevelopment({ ...first.args, context: { ...first.args.context, config: badConfig } }), /规则|过期|资料|费用/);
  assert.equal(fs.existsSync(journalFile), false); assert.equal(first.state.wire.length, 0);
  const legacy = createDevelopmentExecutionLeases().acquire({ accountId: 'a', roleKey: first.roleKey, mode: 'legacy' });
  await assert.rejects(startConfirmedDevelopment(first.args), /互斥/); legacy.release();
  assert.equal(fs.existsSync(journalFile), false, '旧操作在途时不能修改方案或设置');
  const result1 = await startConfirmedDevelopment(first.args);
  assert.equal(result1.status, 'confirmed', JSON.stringify(result1)); assert.equal(result1.budget.completed, 1);
  assert.equal(first.state.level, 2); assert.equal(first.state.writes, 1);
  const applied = loadAutomationSettings('a'); assert.equal(applied.revision, 2);
  assert.equal(applied.settings.heroes.level, true); assert.equal(applied.settings.resources.allowDiamonds, false);
  assert.equal(first.application.legacyStatus('a', first.roleKey).blocked, true);
  assert.equal(pendingOrderMaterialSpends(first.player).length, 1);
  const firstWire = first.state.wire.length, replay1 = await startConfirmedDevelopment(first.args);
  assert.equal(replay1.status, 'confirmed'); assert.equal(replay1.alreadyProcessed, true);
  assert.equal(first.state.wire.length, firstWire); assert.equal(first.state.writes, 1, '响应丢失后重试不能推进下一步');
  const reopenedApplication = createDevelopmentApplication({ journalFile, settingsFile: settingsFile() });
  const offlineReplay = await startConfirmedDevelopment({ ...first.args, application: reopenedApplication, client: null, player: null, context: null, getRuntime: null,
    usageLedger: null, priorTrafficVerified: null, postTrafficVerified: null });
  assert.equal(offlineReplay.status, 'confirmed'); assert.equal(offlineReplay.alreadyProcessed, true);
  assert.equal(first.state.wire.length, firstWire, '离线回查不能连接或读取游戏');
  const expiredReplay = await startConfirmedDevelopment({ ...first.args, client: null, context: null, now: () => first.preview.expiresAt + 1 });
  assert.equal(expiredReplay.status, 'confirmed'); assert.equal(expiredReplay.alreadyProcessed, true, '已完成步骤过期后仍可只读查结果');
  await assert.rejects(startConfirmedDevelopment({ ...first.args, client: null, context: null, fingerprint: '0'.repeat(64) }), /不一致/, '离线回查不能跨方案');
  const budgetFile = path.join(directory, 'development-plans', 'ledger-v3.json'), originalBytes = fs.readFileSync(budgetFile);
  try {
    const store = JSON.parse(originalBytes), record = store.accounts.a.plans[first.args.transactionId];
    record.basis.minReserve++; record.digest = (await import('node:crypto')).createHash('sha256').update(JSON.stringify(record.basis)).digest('hex');
    fs.writeFileSync(budgetFile, JSON.stringify(store));
    await assert.rejects(startConfirmedDevelopment({ ...first.args, client: null, context: null }), /预算.*不一致/, '不同预算不能冒充已有结果');
  } finally { fs.writeFileSync(budgetFile, originalBytes); }
  const secondArgs = { ...first.args, stepId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };
  const firstBudget = createDevelopmentBudget('a', first.args.transactionId), firstBasis = firstBudget.read().basis;
  firstBudget.pause();
  const pausedWire = first.state.wire.length, paused = await startConfirmedDevelopment(secondArgs);
  assert.equal(paused.status, 'paused'); assert.equal(first.state.wire.length, pausedWire, '暂停不能隐式继续');
  firstBudget.resume({ consent: true, roleKey: firstBasis.roleKey, settingsRevision: firstBasis.settingsRevision, configVersion: firstBasis.configVersion, ruleVersion: firstBasis.ruleVersion });
  const result2 = await startConfirmedDevelopment(secondArgs);
  assert.equal(result2.status, 'confirmed', JSON.stringify(result2)); assert.equal(result2.budget.state, 'completed');
  assert.equal(first.state.level, 3); assert.equal(first.state.writes, 2); assert.equal(result2.budget.spent, 5);
  const doneWire = first.state.wire.length, replay2 = await startConfirmedDevelopment(secondArgs);
  assert.equal(replay2.status, 'confirmed'); assert.equal(replay2.alreadyProcessed, true);
  const result3 = await startConfirmedDevelopment({ ...first.args, stepId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' });
  assert.equal(result3.status, 'completed'); assert.equal(first.state.wire.length, doneWire, '重复确认不能重复发送');
  await refreshOrderMaterialSpends(first.client, first.player); assert.equal(pendingOrderMaterialSpends(first.player).length, 0);
  let crashed = false;
  const crashApp = createDevelopmentApplication({ journalFile, settingsFile: settingsFile(), afterWrite: phase => { if (phase === 'apply' && !crashed) { crashed = true; throw Error('模拟应用中断'); } } });
  const interrupted = fixture('crash', 102, '22222222-2222-4222-8222-222222222222', crashApp);
  await assert.rejects(startConfirmedDevelopment(interrupted.args), /中断/);
  assert.equal(interrupted.state.writes, 0); assert.equal(crashApp.inspect('crash', interrupted.args.transactionId).status, 'needs_recovery');
  const recovered = await startConfirmedDevelopment(interrupted.args);
  assert.equal(recovered.status, 'confirmed'); assert.equal(interrupted.state.writes, 1);
  let restoreInterrupted = false;
  const restoreCrashApp = createDevelopmentApplication({ journalFile, settingsFile: settingsFile(), afterWrite: phase => {
    if (phase === 'apply' && !restoreInterrupted) { restoreInterrupted = true; throw Error('模拟应用写后中断'); }
  } });
  const recoverable = fixture('restore-crash', 109, '99999999-9999-4999-8999-999999999999', restoreCrashApp);
  await assert.rejects(startConfirmedDevelopment(recoverable.args), /中断/);
  assert.equal(recoverable.state.writes, 0); assert.equal(restoreCrashApp.inspect('restore-crash', recoverable.args.transactionId).status, 'needs_recovery');
  const lateRestoreApp = createDevelopmentApplication({ journalFile, settingsFile: settingsFile(), now: () => recoverable.preview.expiresAt + 1 });
  const restoreOffer = readDevelopmentRecovery({ accountId: 'restore-crash', roleKey: recoverable.roleKey, application: lateRestoreApp });
  assert(restoreOffer.restore, '配置已写入但事务中断时，即使预览过期也应允许确认后恢复');
  const restored = restoreDevelopmentConfiguration({ accountId: 'restore-crash', roleKey: recoverable.roleKey, ...restoreOffer.restore, application: lateRestoreApp });
  assert.equal(restored.restored, true); assert.equal(lateRestoreApp.inspect('restore-crash', recoverable.args.transactionId).status, 'restored');
  assert.deepEqual(loadAutomationSettings('restore-crash').settings, recoverable.initial); assert.equal(recoverable.state.writes, 0);
  let manualInterrupted = false;
  const manualCrashApp = createDevelopmentApplication({ journalFile, settingsFile: settingsFile(), afterWrite: phase => {
    if (phase === 'apply' && !manualInterrupted) { manualInterrupted = true; throw Error('模拟应用中断'); }
  } });
  const manualCrash = fixture('manual-crash', 110, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', manualCrashApp);
  await assert.rejects(startConfirmedDevelopment(manualCrash.args), /中断/);
  const manual = loadAutomationSettings('manual-crash'); manual.settings.heroes.keepExp++;
  saveAutomationSettings('manual-crash', manual.settings, { revision: manual.revision });
  const manualView = readDevelopmentRecovery({ accountId: 'manual-crash', roleKey: manualCrash.roleKey, application: manualCrashApp });
  assert.equal(manualView.state, 'review'); assert.equal(manualView.restore, null, '手动修改后不能提供覆盖恢复');
  await assert.rejects(startConfirmedDevelopment(manualCrash.args), /核对|变化/);
  assert.equal(loadAutomationSettings('manual-crash').settings.heroes.keepExp, manual.settings.heroes.keepExp); assert.equal(manualCrash.state.writes, 0);
  const uncertain = fixture('uncertain', 103, '33333333-3333-4333-8333-333333333333');
  await assert.rejects(startConfirmedDevelopment({ ...uncertain.args, postTrafficVerified: () => null }), /结果需要核对/);
  const uncertainBudget = createDevelopmentBudget('uncertain', uncertain.args.transactionId);
  assert.equal(uncertainBudget.summary().awaitingConfirmation, true); assert.equal(uncertainBudget.summary().spent, 0);
  assert.equal(uncertainBudget.read().state, 'paused', '启动中断后不能静默继续');
  const pendingView = readDevelopmentRecovery({ accountId: 'uncertain', roleKey: uncertain.roleKey, application: uncertain.application });
  assert.equal(pendingView.state, 'pending'); assert.equal(pendingView.pending.hero, '测试英雄');
  assert.equal(pendingView.cancel, null); assert.equal(pendingView.restore, null, '结果待确认不能丢弃或恢复');
  assert.equal(pendingOrderMaterialSpends(uncertain.player).length, 1); assert.equal(uncertain.state.writes, 1);
  const offlinePending = await startConfirmedDevelopment({ ...uncertain.args, client: null, player: null, context: null, getRuntime: null,
    usageLedger: null, priorTrafficVerified: null, postTrafficVerified: null });
  assert.equal(offlinePending.status, 'pending', '断线后仍可只读查看待确认状态');
  uncertain.client.stopping = false;
  uncertain.client.socket = { readyState: 1, send() { assert.fail('待确认时不能重新发送'); }, close() { this.readyState = 3; } };
  const retry = await startConfirmedDevelopment(uncertain.args);
  assert.equal(retry.status, 'pending'); assert.equal(uncertain.state.writes, 1, '重新连接后仍不能重复发送');
  const voided = fixture('voided', 116, '13131313-1313-4313-8313-131313131313');
  voided.application.prepare({ accountId: 'voided', transactionId: voided.args.transactionId, context: voided.args.context,
    expected: voided.args.expected, maxExp: 5, fingerprint: voided.args.fingerprint, consent: true });
  voided.application.apply('voided', voided.args.transactionId, { assertCurrent: () => true });
  const voidLink = createBudgetForAppliedDevelopment({ application: voided.application, accountId: 'voided', transactionId: voided.args.transactionId, assertCurrent: () => true });
  createDevelopmentBudget('voided', voided.args.transactionId).voidDraft({ digest: voidLink.draft.digest, consent: true });
  const voidResult = await startConfirmedDevelopment({ ...voided.args, client: null, context: null });
  assert.equal(voidResult.status, 'voided'); assert.equal(voided.state.writes, 0, '已作废预算不能重新授权');
  const stopped = fixture('stopped', 112, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc');
  assert.equal((await startConfirmedDevelopment(stopped.args)).status, 'confirmed');
  const stoppedPlan = createDevelopmentBudget('stopped', stopped.args.transactionId); stoppedPlan.stop({ consent: true });
  const stoppedWire = stopped.state.wire.length;
  assert.equal((await startConfirmedDevelopment({ ...stopped.args, stepId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' })).status, 'stopped');
  assert.equal(stopped.state.wire.length, stoppedWire, '停止后不能自动继续');
  const pausedBefore = fixture('paused-before', 114, 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee');
  await assert.rejects(startConfirmedDevelopment({ ...pausedBefore.args, priorTrafficVerified: evidence => { pausedBefore.state.paused = true; return proof(evidence); } }), /变化|连接|核对/);
  assert.equal(pausedBefore.application.activeId('paused-before'), null); assert.equal(loadAutomationSettings('paused-before').revision, 1);
  assert.equal(pausedBefore.state.wire.length, 0, '准备前暂停不能写配置或读取游戏');
  const interleavedApp = createDevelopmentApplication({ journalFile, settingsFile: settingsFile(), afterWrite: phase => {
    if (phase === 'apply') { const edited = loadAutomationSettings('race-settings'); edited.settings.heroes.keepExp++; saveAutomationSettings('race-settings', edited.settings, { revision: edited.revision }); }
  } });
  const interleaved = fixture('race-settings', 113, 'ffffffff-ffff-4fff-8fff-ffffffffffff', interleavedApp);
  await assert.rejects(startConfirmedDevelopment(interleaved.args), /变化|核对/);
  assert.equal(interleaved.application.inspect('race-settings', interleaved.args.transactionId).status, 'configuration_changed');
  assert.equal(loadAutomationSettings('race-settings').settings.heroes.keepExp, 2, '并发的用户修改不能被覆盖');
  assert.equal(createDevelopmentBudget('race-settings', interleaved.args.transactionId).find(), null, '配置冲突时不能创建预算');
  assert.equal(interleaved.state.writes, 0);
  const expiring = fixture('expiring', 115, '12121212-1212-4212-8212-121212121212');
  let simulatedTime = Date.now();
  expiring.state.onSend = name => { if (name === 'AllHeroRequest') simulatedTime = expiring.preview.expiresAt; };
  await assert.rejects(startConfirmedDevelopment({ ...expiring.args, now: () => simulatedTime }), /变化|核对|过期/);
  assert.equal(expiring.state.writes, 0, '读取期间过期不得发送升级');
  const expiringBudget = createDevelopmentBudget('expiring', expiring.args.transactionId);
  assert.equal(expiringBudget.read().state, 'paused'); assert.equal(expiringBudget.summary().awaitingConfirmation, false);
  const noProof = fixture('no-proof', 104, '44444444-4444-4444-8444-444444444444');
  await assert.rejects(startConfirmedDevelopment({ ...noProof.args, priorTrafficVerified: () => null }), /尚未核对/);
  assert.equal(noProof.application.activeId('no-proof'), null, '缺少前置证据时不能准备方案');
  assert.equal(loadAutomationSettings('no-proof').revision, 1); assert.equal(noProof.state.wire.length, 0);
  const stale = fixture('stale', 105, '55555555-5555-4555-8555-555555555555');
  const editedBefore = loadAutomationSettings('stale'); editedBefore.settings.heroes.keepExp++;
  saveAutomationSettings('stale', editedBefore.settings, { revision: editedBefore.revision });
  await assert.rejects(startConfirmedDevelopment(stale.args), /变化|配置/);
  assert.equal(stale.application.activeId('stale'), null); assert.equal(stale.state.writes, 0);
  const changed = fixture('changed', 106, '66666666-6666-4666-8666-666666666666');
  await assert.rejects(startConfirmedDevelopment({ ...changed.args, postTrafficVerified: evidence => {
    const settings = loadAutomationSettings('changed'); settings.settings.heroes.keepExp++;
    saveAutomationSettings('changed', settings.settings, { revision: settings.revision });
    return proof(evidence);
  } }), /变化|核对/);
  const changedBudget = createDevelopmentBudget('changed', changed.args.transactionId);
  assert.equal(changedBudget.read().state, 'paused'); assert.equal(changedBudget.summary().awaitingConfirmation, true);
  assert.equal(changedBudget.summary().spent, 0); assert.equal(changed.state.writes, 1);
  assert.equal(loadAutomationSettings('changed').settings.heroes.keepExp, 2, '用户后续修改不能被覆盖');
  assert.equal(pendingOrderMaterialSpends(changed.player).length, 1);
  const late = fixture('late', 108, '88888888-8888-4888-8888-888888888888');
  const lateResult = await startConfirmedDevelopment({ ...late.args, postTrafficVerified: evidence => {
    queueMicrotask(() => { late.state.paused = true; }); return proof(evidence);
  } });
  assert.equal(lateResult.status, 'pending', '回执后暂停不能确认预算');
  const lateBudget = createDevelopmentBudget('late', late.args.transactionId);
  assert.equal(lateBudget.read().state, 'paused'); assert.equal(lateBudget.summary().awaitingConfirmation, true);
  assert.equal(lateBudget.summary().spent, 0); assert.equal(late.state.writes, 1);
  const stoppedStart = fixture('stopped-start', 111, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
  const originalRuntime = stoppedStart.args.getRuntime; let interruptedAfterAuth = false;
  await assert.rejects(startConfirmedDevelopment({ ...stoppedStart.args, getRuntime: () => {
    const saved = createDevelopmentBudget('stopped-start', stoppedStart.args.transactionId).find();
    if (!interruptedAfterAuth && saved?.state === 'authorized') { interruptedAfterAuth = true; stoppedStart.state.paused = true; }
    return originalRuntime();
  } }), /变化|核对/);
  const stoppedBudget = createDevelopmentBudget('stopped-start', stoppedStart.args.transactionId);
  assert.equal(interruptedAfterAuth, true); assert.equal(stoppedBudget.read().state, 'paused');
  assert.equal(stoppedBudget.summary().awaitingConfirmation, false); assert.equal(stoppedStart.state.writes, 0);
  stoppedStart.state.paused = false;
  assert.equal((await startConfirmedDevelopment(stoppedStart.args)).status, 'paused', '中断后不能隐式恢复');
  assert.equal(stoppedStart.state.writes, 0);
  const conflict = fixture('conflict', 107, '77777777-7777-4777-8777-777777777777');
  conflict.application.prepare({ accountId: 'conflict', transactionId: conflict.args.transactionId, context: conflict.args.context,
    expected: conflict.args.expected, maxExp: 5, fingerprint: conflict.args.fingerprint, consent: true });
  const alias = createDevelopmentBudget('conflict-alias', 'other');
  const aliasBasis = { roleKey: conflict.roleKey, snapshotId: 'alias', snapshotRevision: 1, settingsRevision: 1, configVersion: 'cfg', ruleVersion: 'rules',
    expiresAt: Date.now() + 60000, minReserve: 0, maxExp: 2, steps: [{ heroId: 'h', from: 1, to: 2, exp: 2 }] };
  const aliasDraft = alias.create(aliasBasis);
  alias.authorize({ digest: aliasDraft.digest, roleKey: aliasBasis.roleKey, snapshotId: aliasBasis.snapshotId, snapshotRevision: aliasBasis.snapshotRevision,
    settingsRevision: aliasBasis.settingsRevision, configVersion: aliasBasis.configVersion, ruleVersion: aliasBasis.ruleVersion, consent: true });
  await assert.rejects(startConfirmedDevelopment(conflict.args), /预算/);
  assert.equal(loadAutomationSettings('conflict').revision, 1, '预算冲突时不能先写配置');
  assert.equal(conflict.application.inspect('conflict', conflict.args.transactionId).status, 'prepared');
  assert.equal(conflict.state.wire.length, 0);
  alias.stop({ consent: true });
  assert.equal((await startConfirmedDevelopment(conflict.args)).status, 'confirmed');
  const fresh = fixture('fresh', 120, '14141414-1414-4414-8414-141414141414', undefined, { unsaved: true });
  assert.equal(loadAutomationSettings('fresh').revision, 0);
  const originalLive = structuredClone(fresh.state.liveSettingsEntry);
  fresh.state.liveSettingsEntry.baseRevision = 'b'.repeat(64);
  await assert.rejects(startConfirmedDevelopment(fresh.args), /变化|配置/);
  assert.equal(fresh.application.activeId('fresh'), null); assert.equal(fresh.state.wire.length, 0);
  fresh.state.liveSettingsEntry = structuredClone(originalLive); fresh.state.liveSettingsEntry.settings.loop.everySeconds++;
  await assert.rejects(startConfirmedDevelopment(fresh.args), /变化|配置/);
  assert.equal(loadAutomationSettings('fresh').revision, 0, '原生配置变化时不能初始化');
  fresh.state.liveSettingsEntry = structuredClone(originalLive);
  assert.equal((await startConfirmedDevelopment(fresh.args)).status, 'confirmed');
  const savedFresh = loadAutomationSettings('fresh'); assert.equal(savedFresh.revision, 1);
  assert.equal(savedFresh.settings.loop.everySeconds, 67, '初始化保留用户实际原生设置');
  assert.equal(savedFresh.settings.heroes.keepExp, 1); assert.equal(fresh.state.writes, 1);
  const changingFresh = fixture('fresh-changing', 122, '16161616-1616-4616-8616-161616161616', undefined, { unsaved: true });
  await assert.rejects(startConfirmedDevelopment({ ...changingFresh.args, priorTrafficVerified: evidence => {
    changingFresh.state.liveSettingsEntry.baseRevision = 'c'.repeat(64); return proof(evidence);
  } }), /变化|连接|核对/);
  assert.equal(changingFresh.application.activeId('fresh-changing'), null);
  assert.equal(loadAutomationSettings('fresh-changing').revision, 0); assert.equal(changingFresh.state.wire.length, 0);
  const crashFreshApp = createDevelopmentApplication({ journalFile, settingsFile: settingsFile(), afterWrite: phase => {
    if (phase === 'apply') throw Error('模拟首次写入后中断');
  } });
  const crashFresh = fixture('fresh-crash', 123, '17171717-1717-4717-8717-171717171717', crashFreshApp, { unsaved: true });
  await assert.rejects(startConfirmedDevelopment(crashFresh.args), /中断/);
  assert.equal(crashFresh.application.inspect('fresh-crash', crashFresh.args.transactionId).status, 'needs_recovery');
  assert.equal(loadAutomationSettings('fresh-crash').revision, 1); assert.equal(crashFresh.state.wire.length, 0);
  const recoveryFreshApp = createDevelopmentApplication({ journalFile, settingsFile: settingsFile() });
  const crashFreshView = readDevelopmentRecovery({ accountId: 'fresh-crash', roleKey: crashFresh.roleKey, application: recoveryFreshApp });
  assert.ok(crashFreshView.restore);
  restoreDevelopmentConfiguration({ accountId: 'fresh-crash', roleKey: crashFresh.roleKey, application: recoveryFreshApp, ...crashFreshView.restore });
  assert.deepEqual(loadAutomationSettings('fresh-crash').settings, crashFresh.initial, '首次写入中断后仍可恢复原生设置');
  assert.equal(crashFresh.state.wire.length, 0);
  const restoredFresh = fixture('fresh-restore', 121, '15151515-1515-4515-8515-151515151515', undefined, { unsaved: true });
  restoredFresh.application.prepare({ accountId: 'fresh-restore', transactionId: restoredFresh.args.transactionId, context: restoredFresh.args.context, expected: restoredFresh.args.expected, maxExp: 5, fingerprint: restoredFresh.args.fingerprint, consent: true });
  restoredFresh.application.apply('fresh-restore', restoredFresh.args.transactionId, { assertCurrent: () => true });
  const freshView = readDevelopmentRecovery({ accountId: 'fresh-restore', roleKey: restoredFresh.roleKey, application: restoredFresh.application });
  assert.ok(freshView.restore); restoreDevelopmentConfiguration({ accountId: 'fresh-restore', roleKey: restoredFresh.roleKey, application: restoredFresh.application, ...freshView.restore });
  const restoredSettings = loadAutomationSettings('fresh-restore');
  assert.equal(restoredSettings.revision, 2); assert.deepEqual(restoredSettings.settings, restoredFresh.initial, '恢复实际原生配置');
  assert.equal(restoredFresh.state.wire.length, 0);
  const stoppingLive = fixture('stopping-live', 124, '18181818-1818-4818-8818-181818181818');
  let stoppedInFlight = false;
  stoppingLive.state.onSend = name => {
    if (name !== 'HeroLevelUpRequest') return;
    const view = readDevelopmentRecovery({ accountId: 'stopping-live', roleKey: stoppingLive.roleKey, application: stoppingLive.application });
    assert.ok(view.stop); const result = stopDevelopmentPlan({ accountId: 'stopping-live', roleKey: stoppingLive.roleKey,
      application: stoppingLive.application, ...view.stop });
    assert.equal(result.awaitingConfirmation, true); stoppedInFlight = true;
  };
  await assert.rejects(startConfirmedDevelopment(stoppingLive.args), /变化|核对|连接/);
  const stoppedLiveBudget = createDevelopmentBudget('stopping-live', stoppingLive.args.transactionId);
  assert.equal(stoppedInFlight, true); assert.equal(stoppingLive.state.writes, 1);
  assert.equal(stoppedLiveBudget.read().state, 'stopping'); assert.equal(stoppedLiveBudget.summary().awaitingConfirmation, true);
  assert.equal((await startConfirmedDevelopment({ ...stoppingLive.args, client: null, context: null })).status, 'pending');
  assert.equal(stoppingLive.state.writes, 1, '在途停止后不得重复发送');
  const scheduled = fixture('scheduled', 130, '23232323-2323-4323-8323-232323232323');
  assert.match(developmentStepId('scheduled', scheduled.args.transactionId, 0), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(developmentStepId('scheduled', scheduled.args.transactionId, 0), developmentStepId('scheduled', scheduled.args.transactionId, 0));
  assert.notEqual(developmentStepId('scheduled', scheduled.args.transactionId, 0), developmentStepId('scheduled', scheduled.args.transactionId, 1));
  assert.notEqual(developmentStepId('scheduled', scheduled.args.transactionId, 0), developmentStepId('another', scheduled.args.transactionId, 0));
  const progress = []; let concurrent;
  scheduled.state.onSend = name => { if (name === 'AllHeroRequest' && !concurrent) concurrent = runDevelopmentSchedule(scheduled.args, { intervalMs: 100 }); };
  const completedSchedule = await runDevelopmentSchedule(scheduled.args, { intervalMs: 100, onProgress: value => { progress.push(value); throw Error('观察者不能中断'); } });
  assert.equal(completedSchedule.status, 'completed'); assert.equal(scheduled.state.writes, 2); assert.equal(completedSchedule.budget.spent, 5);
  assert.equal((await concurrent).status, 'busy', '同一账号并发启动不得重复执行');
  assert.deepEqual(progress.map(value => value.completed), [1, 2]);
  const scheduledHistory = createDevelopmentBudget('scheduled', scheduled.args.transactionId).read().history;
  assert.deepEqual(scheduledHistory.map(row => row.id), [developmentStepId('scheduled', scheduled.args.transactionId, 0), developmentStepId('scheduled', scheduled.args.transactionId, 1)]);
  const completedWire = scheduled.state.wire.length;
  assert.equal((await runDevelopmentSchedule(scheduled.args, { intervalMs: 100 })).status, 'completed');
  assert.equal(scheduled.state.wire.length, completedWire, '重复启动已完成方案不能发送');
  const wrongCompleted = await runDevelopmentSchedule({ ...scheduled.args, fingerprint: '0'.repeat(64) }, { intervalMs: 100 });
  assert.equal(wrongCompleted.status, 'review'); assert.equal(wrongCompleted.budget, null, '错误确认不能冒充已完成方案');
  assert.equal(scheduled.state.wire.length, completedWire);
  const lockedSchedule = fixture('schedule-locked', 143, '37373737-3737-4737-8737-373737373737');
  const lockContext = lockedSchedule.args.context;
  const lockAdvice = recommendAccountLineups(lockContext.profile, lockContext.config, lockContext.growthBasis, 5, lockContext.settingsEntry, null, ['h']);
  const lockExpected = { ...lockedSchedule.args.expected, candidateId: lockAdvice.candidates[0].candidateId, lockedHeroIds: ['h'] };
  const lockedContext = { ...lockContext, advice: lockAdvice };
  const lockPreview = buildDevelopmentPlanPreview({ ...lockedContext, expected: lockExpected, maxExp: 5 });
  const lockedResult = await runDevelopmentSchedule({ ...lockedSchedule.args, context: lockedContext, expected: lockExpected, fingerprint: lockPreview.fingerprint }, { intervalMs: 100 });
  assert.equal(lockedResult.status, 'completed'); assert.equal(lockedSchedule.state.writes, 2, '指定英雄的方案应沿用原确认完成后续步骤');
  const pauseSchedule = fixture('schedule-pause', 131, '24242424-2424-4424-8424-242424242424');
  const pauseController = new AbortController();
  const pausedRun = await runDevelopmentSchedule(pauseSchedule.args, { intervalMs: 100, signal: pauseController.signal, onProgress: () => pauseController.abort() });
  assert.equal(pausedRun.status, 'paused'); assert.equal(pausedRun.budget.state, 'paused'); assert.equal(pauseSchedule.state.writes, 1);
  assert.equal((await runDevelopmentSchedule(pauseSchedule.args, { intervalMs: 100 })).status, 'paused', '暂停后不能自动恢复');
  const pauseBudget = createDevelopmentBudget('schedule-pause', pauseSchedule.args.transactionId), pauseBasis = pauseBudget.read().basis;
  pauseBudget.resume({ consent: true, roleKey: pauseBasis.roleKey, settingsRevision: pauseBasis.settingsRevision, configVersion: pauseBasis.configVersion, ruleVersion: pauseBasis.ruleVersion });
  assert.equal((await runDevelopmentSchedule(pauseSchedule.args, { intervalMs: 100 })).status, 'completed');
  assert.equal(pauseSchedule.state.writes, 2, '明确恢复后只执行剩余步骤');
  const afterStepPause = fixture('schedule-after-step-pause', 144, '38383838-3838-4838-8838-383838383838');
  const renameOriginal = fs.renameSync; let pauseQueued = false;
  fs.renameSync = (from, to) => {
    const result = renameOriginal(from, to);
    if (String(to) === budgetFile && !pauseQueued) {
      const record = JSON.parse(fs.readFileSync(budgetFile, 'utf8')).accounts['schedule-after-step-pause']?.plans[afterStepPause.args.transactionId];
      if (record?.cursor === 1 && record.state === 'authorized' && !record.pending) {
        pauseQueued = true; queueMicrotask(() => createDevelopmentBudget('schedule-after-step-pause', afterStepPause.args.transactionId).pause());
      }
    }
    return result;
  };
  try {
    const racedPause = await runDevelopmentSchedule(afterStepPause.args, { intervalMs: 100 });
    assert.equal(pauseQueued, true); assert.equal(racedPause.status, 'paused'); assert.equal(racedPause.budget.state, 'paused');
    assert.equal(afterStepPause.state.writes, 1, '步骤完成与暂停竞争时不能发送下一步');
  } finally { fs.renameSync = renameOriginal; }
  const delaySchedule = fixture('schedule-delay', 139, '33333333-3333-4333-8333-333333333334');
  const delayController = new AbortController();
  const delayRun = await runDevelopmentSchedule(delaySchedule.args, { intervalMs: 1000, signal: delayController.signal,
    onProgress: () => setTimeout(() => delayController.abort(), 10) });
  assert.equal(delayRun.status, 'paused'); assert.equal(delayRun.budget.state, 'paused');
  assert.equal(delaySchedule.state.writes, 1, '等待下一步期间暂停不能继续');
  const stopAbort = fixture('schedule-stop-abort', 140, '34343434-3434-4434-8434-343434343434');
  const stopAbortController = new AbortController();
  const stopAbortRun = await runDevelopmentSchedule(stopAbort.args, { intervalMs: 100, signal: stopAbortController.signal, onProgress: () => {
    createDevelopmentBudget('schedule-stop-abort', stopAbort.args.transactionId).stop({ consent: true }); stopAbortController.abort();
  } });
  assert.equal(stopAbortRun.status, 'stopped'); assert.equal(stopAbortRun.budget.state, 'stopped', '停止与暂停同时发生时应报告持久状态');
  assert.equal(stopAbort.state.writes, 1);
  const stopSchedule = fixture('schedule-stop', 132, '25252525-2525-4525-8525-252525252525');
  const stoppedRun = await runDevelopmentSchedule(stopSchedule.args, { intervalMs: 100, onProgress: () => createDevelopmentBudget('schedule-stop', stopSchedule.args.transactionId).stop({ consent: true }) });
  assert.equal(stoppedRun.status, 'stopped'); assert.equal(stopSchedule.state.writes, 1, '步骤之间停止不得发送下一步');
  const uncertainSchedule = fixture('schedule-uncertain', 133, '26262626-2626-4626-8626-262626262626');
  const uncertainRun = await runDevelopmentSchedule({ ...uncertainSchedule.args, postTrafficVerified: () => null }, { intervalMs: 100 });
  assert.equal(uncertainRun.status, 'pending'); assert.equal(uncertainRun.budget.awaitingConfirmation, true); assert.equal(uncertainSchedule.state.writes, 1);
  assert.equal((await runDevelopmentSchedule(uncertainSchedule.args, { intervalMs: 100 })).status, 'pending');
  assert.equal(uncertainSchedule.state.writes, 1, '结果不明不得重发或继续');
  const abortedSend = fixture('schedule-abort-send', 134, '27272727-2727-4727-8727-272727272727');
  const sendController = new AbortController(); abortedSend.state.onSend = name => { if (name === 'HeroLevelUpRequest') sendController.abort(); };
  const abortedRun = await runDevelopmentSchedule(abortedSend.args, { intervalMs: 100, signal: sendController.signal });
  assert.equal(abortedRun.status, 'pending'); assert.equal(abortedRun.budget.awaitingConfirmation, true); assert.equal(abortedSend.state.writes, 1);
  const editSchedule = fixture('schedule-edit', 135, '28282828-2828-4828-8828-282828282828');
  const editRun = await runDevelopmentSchedule(editSchedule.args, { intervalMs: 100, onProgress: () => {
    const entry = loadAutomationSettings('schedule-edit'); entry.settings.heroes.keepExp++; saveAutomationSettings('schedule-edit', entry.settings, { revision: entry.revision });
  } });
  assert.equal(editRun.status, 'review'); assert.equal(editRun.budget.state, 'paused'); assert.equal(editSchedule.state.writes, 1); assert.equal(loadAutomationSettings('schedule-edit').settings.heroes.keepExp, 2);
  const immutableSchedule = fixture('schedule-immutable', 137, '30303030-3030-4030-8030-303030303030');
  const approvedId = immutableSchedule.args.transactionId;
  const immutableRun = await runDevelopmentSchedule(immutableSchedule.args, { intervalMs: 100, onProgress: () => {
    immutableSchedule.args.transactionId = '31313131-3131-4131-8131-313131313131';
    immutableSchedule.args.accountId = 'schedule-other'; immutableSchedule.args.fingerprint = '0'.repeat(64); immutableSchedule.args.expected.candidateId = '0'.repeat(64);
    immutableSchedule.args.getRuntime = () => null; immutableSchedule.args.context = null;
  } });
  assert.equal(immutableRun.status, 'completed'); assert.equal(immutableSchedule.state.writes, 2);
  assert.equal(createDevelopmentBudget('schedule-immutable', approvedId).read().state, 'completed');
  assert.equal(createDevelopmentBudget('schedule-immutable', '31313131-3131-4131-8131-313131313131').find(), null, '调用方修改参数不能切换到另一方案');
  const changedRules = fixture('schedule-rules', 138, '32323232-3232-4232-8232-323232323232');
  const savedCost = config.tables.HeroUpgradeCfg.data[1].exp;
  try {
    const changedRun = await runDevelopmentSchedule(changedRules.args, { intervalMs: 100, onProgress: () => { config.tables.HeroUpgradeCfg.data[1].exp++; } });
    assert.equal(changedRun.status, 'review'); assert.equal(changedRun.budget.state, 'paused'); assert.equal(changedRules.state.writes, 1, '规则变更后不能执行下一步');
  } finally { config.tables.HeroUpgradeCfg.data[1].exp = savedCost; }
  const alteredBudget = fixture('schedule-budget-change', 142, '36363636-3636-4636-8636-363636363636');
  let unchangedLedger;
  try {
    const alteredRun = await runDevelopmentSchedule(alteredBudget.args, { intervalMs: 100, onProgress: () => {
      if (unchangedLedger) return;
      unchangedLedger = fs.readFileSync(budgetFile);
      const store = JSON.parse(unchangedLedger), record = store.accounts['schedule-budget-change'].plans[alteredBudget.args.transactionId];
      record.basis.minReserve++;
      record.digest = createHash('sha256').update(JSON.stringify(record.basis)).digest('hex');
      fs.writeFileSync(budgetFile, JSON.stringify(store));
    } });
    assert.equal(alteredRun.status, 'review'); assert.equal(alteredRun.budget, null);
    assert.equal(alteredBudget.state.writes, 1, '预算被更改后不能执行下一步');
  } finally { if (unchangedLedger) fs.writeFileSync(budgetFile, unchangedLedger); }
  const forged = fixture('schedule-forged', 141, '35353535-3535-4535-8535-353535353535');
  assert.equal((await startConfirmedDevelopment(forged.args)).status, 'confirmed');
  const forgedBudget = createDevelopmentBudget('schedule-forged', forged.args.transactionId);
  assert.equal(forgedBudget.read().state, 'authorized');
  const forgedSignal = new AbortController(); forgedSignal.abort();
  const forgedResult = await runDevelopmentSchedule({ ...forged.args, fingerprint: '0'.repeat(64) }, { intervalMs: 100, signal: forgedSignal.signal });
  assert.equal(forgedResult.status, 'review'); assert.equal(forgedResult.budget, null);
  assert.equal(forgedBudget.read().state, 'authorized', '错误确认和中断不能暂停其他方案');
  forgedBudget.stop({ consent: true });
  const noScheduleProof = fixture('schedule-no-proof', 136, '29292929-2929-4929-8929-292929292929');
  const noProofRun = await runDevelopmentSchedule({ ...noScheduleProof.args, priorTrafficVerified: undefined }, { intervalMs: 100 });
  assert.equal(noProofRun.status, 'review'); assert.equal(noScheduleProof.application.activeId('schedule-no-proof'), null);
  assert.equal(noScheduleProof.state.wire.length, 0, '缺少可信核验不能应用或发送');
  console.log('方案协调隔离测试通过：确认、配置、预算、连续执行、中断恢复、未知回执和新账号');
} finally { assert.equal(path.dirname(directory), root); fs.rmSync(directory, { recursive: true, force: true }); }
