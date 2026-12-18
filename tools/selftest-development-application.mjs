import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { defaultSettings, saveAutomationSettings, loadAutomationSettings, readDevelopmentSettingsReceipt } from '../src/automation-settings.mjs';
import { recommendAccountLineups } from '../src/lineup-advice.mjs';
import { buildDevelopmentPlanPreview } from '../src/development-plan-preview.mjs';
import { createDevelopmentApplication } from '../src/development-application.mjs';
import { runLoop } from '../src/loop.mjs';

const root = fs.realpathSync(os.tmpdir()), dir = fs.mkdtempSync(path.join(root, 'cw-plan-application-'));
const id = '11111111-1111-4111-8111-111111111111', otherId = '22222222-2222-4222-8222-222222222222';
const group = data => ({ status: 'fresh', expiresAt: Date.now() + 120000, data });
const config = { tables: {
  HeroCfg: { data: [{ id: 'h1', name: '船长' }, { id: 'h2', name: '水手' }] },
  HeroUpgradeCfg: { data: [{ level: 1, reqPlayerLv: 1, exp: 0 }, { level: 2, reqPlayerLv: 1, exp: 2 }, { level: 3, reqPlayerLv: 1, exp: 2 }] },
  FormationTypePositionCfg: { data: [{ id: 1, position: [1, 1] }, { id: 1, position: [2, 1] }] },
  FormationHeroNumCfg: { data: [{ mainlineStage: 0, heroNum: 2 }] },
  HeroStrategyFormationCfg: { data: [{ formId: 1, formInfo: '主线', heros: [['h1'], ['h2']], heroPos: [['前'], ['后']], heroStance: [['1,1'], ['2,1']] }] },
} };
const profile = { account: { id: 'a' }, connected: true, paused: false, reason: null, identity: { roleKey: '1@2', level: 10 },
  generation: { session: 3 }, config: { generation: 1, version: 'cfg-1' }, snapshot: { id: 'snapshot', revision: 4,
    identity: { roleKey: '1@2', level: 10 }, sessionGeneration: 3, configGeneration: 1, configVersion: 'cfg-1', groups: {
      heroes: group({ heroes: [{ heroId: 'h1', name: '船长', level: 1, power: '10' }, { heroId: 'h2', name: '水手', level: 1, power: '8' }] }),
      lineup: group({ capacity: 2, unlockedPresetIds: [1], formation: { presetId: 1, petUid: '0', heroPositions: [] } }),
      inventory: group({ items: [{ itemId: '英雄经验', quantity: '6' }] }), base: group({ buildings: [] }), museum: { status: 'locked', data: null },
    } } };
const settingsFile = path.join(dir, 'settings.json'), journalFile = path.join(dir, 'applications.json');
function contextFor(accountId, file = settingsFile) {
  const p = structuredClone(profile); p.account.id = accountId;
  const settingsEntry = loadAutomationSettings(accountId, { file }), growthBasis = { reserve: settingsEntry.settings.heroes.keepExp, revision: settingsEntry.revision, pending: false };
  const advice = recommendAccountLineups(p, config, growthBasis, 3, settingsEntry);
  const expected = { snapshotId: p.snapshot.id, snapshotRevision: p.snapshot.revision, settingsRevision: settingsEntry.revision,
    settingsToken: advice.candidates[0].development.settingsToken, candidateId: advice.candidates[0].candidateId };
  const context = { profile: p, config, settingsEntry, growthBasis, advice };
  const preview = buildDevelopmentPlanPreview({ ...context, expected, maxExp: 3 });
  return { context, expected, fingerprint: preview.fingerprint, maxExp: 3 };
}
try {
  // The guard must still run after a queued loop has already started.
  let managedActive = false;
  const wire = [], fakeClient = { connected: true, async request(name) {
    wire.push(name);
    if (name === 'AfkInfoRequest') { managedActive = true; return { afkInfo: { afkFinishTime: 1 } }; }
    throw new Error('互斥生效后不应继续请求 ' + name);
  } };
  await assert.rejects(runLoop(fakeClient, { DrawAfkRewardRequest: true, DrawAfkRewardResponse: true }, {
    allowMutate: true, rounds: 1, isEnabled: key => key === 'afk',
    assertExecutionAllowed: () => { if (managedActive) throw new Error('受管理方案互斥'); },
  }), /受管理方案互斥/);
  assert.deepEqual(wire, ['AfkInfoRequest'], '旧挂机读到状态变化后不得继续发送领奖请求');
  const initial = defaultSettings(); initial.heroes.keepExp = 1; initial.resources.allowDiamonds = true;
  saveAutomationSettings('a', initial, { revision: 0, file: settingsFile });
  saveAutomationSettings('b', initial, { revision: 0, file: settingsFile });
  const baseline = loadAutomationSettings('a', { file: settingsFile }), otherBefore = loadAutomationSettings('b', { file: settingsFile });
  const input = { accountId: 'a', transactionId: id, ...contextFor('a'), consent: true };
  assert.throws(() => createDevelopmentApplication({ journalFile: settingsFile, settingsFile }), /独立/);
  assert.throws(() => createDevelopmentApplication({ journalFile, settingsFile: journalFile + '.initialized' }), /独立/);
  const app = createDevelopmentApplication({ journalFile, settingsFile });
  assert.equal(app.legacyStatus('a', '1@2').blocked, false, '没有方案时原功能不受影响');
  assert.throws(() => app.prepare({ ...input, consent: false }), /确认/);
  assert.throws(() => app.prepare({ ...input, fingerprint: '0'.repeat(64) }), /方案|配置/);
  assert.equal(fs.existsSync(journalFile), false); assert.equal(fs.existsSync(journalFile + '.initialized'), false);
  const prepared = app.prepare(input); assert.equal(prepared.state, 'prepared');
  assert.equal(app.legacyStatus('a', '1@2').blocked, true);
  assert.equal(app.legacyStatus('b', '1@2').blocked, true, '同角色其他账号也要阻止绕过');
  assert.equal(app.legacyStatus('b', '8@9').blocked, false, '不同角色不受影响');
  assert.equal(app.legacyStatus('b').blocked, true, '角色未知时不能假定不同');
  const approximateSize = fs.statSync(journalFile).size;
  const capacityFile = path.join(dir, 'capacity-journal.json');
  const capacity = createDevelopmentApplication({ journalFile: capacityFile, settingsFile, maxBytes: approximateSize + 512 });
  assert.throws(() => capacity.prepare(input), /过大/, '没有余量时必须在设置写入前拒绝');
  assert.equal(fs.existsSync(capacityFile), false); assert.equal(fs.existsSync(capacityFile + '.initialized'), false);
  const spaceSettings = path.join(dir, 'space-settings.json'), spaceJournal = path.join(dir, 'space-journal.json');
  saveAutomationSettings('a', initial, { file: spaceSettings, revision: 0 });
  const space = createDevelopmentApplication({ journalFile: spaceJournal, settingsFile: spaceSettings, maxBytes: approximateSize + 1400 });
  space.prepare({ accountId: 'a', transactionId: id, ...contextFor('a', spaceSettings), consent: true });
  assert.equal(space.apply('a', id, { assertCurrent: () => true }).state, 'applied');
  assert.equal(space.restore('a', id, { consent: true, restoreId: '33333333-3333-4333-8333-333333333333', assertCurrent: () => true }).state, 'restored');
  assert.deepEqual(loadAutomationSettings('a', { file: settingsFile }), baseline, '确认草稿不能修改设置');
  assert.deepEqual(app.prepare(input), prepared, '相同事务的重复准备须幂等');
  assert.throws(() => app.prepare({ ...input, transactionId: otherId }), /已有/);
  const other = { accountId: 'b', transactionId: otherId, ...contextFor('b'), consent: true };
  assert.throws(() => app.prepare(other), /角色/);
  assert.equal(app.inspect('a', id).status, 'prepared');
  assert.throws(() => app.apply('a', id), /独占/);
  assert.throws(() => app.apply('a', id, { assertCurrent: () => false }), /保护/);
  assert.throws(() => app.apply('a', id, { assertCurrent: async () => { throw Error('异步保护不能放行'); } }), /保护/);
  let checks = 0;
  assert.throws(() => app.apply('a', id, { assertCurrent: () => ++checks === 1 }), /保护/);
  assert.deepEqual(loadAutomationSettings('a', { file: settingsFile }), baseline, '持锁后保护失效不能写入');
  assert.equal(app.inspect('a', id).status, 'not_written', '已记录写入意图但未写入时应可辨认');
  const crash = createDevelopmentApplication({ journalFile, settingsFile, afterWrite: () => { throw new Error('模拟进程中断'); } });
  const guarded = scope => {
    assert.deepEqual(scope, { accountId: 'a', roleKey: '1@2', sessionGeneration: 3,
      configGeneration: 1, configVersion: 'cfg-1', configDigest: prepared.basis.preview.configDigest,
      recommendationRuleVersion: prepared.basis.preview.recommendationRuleVersion, growthRuleVersion: prepared.basis.preview.growthRuleVersion, settingsToken: prepared.basis.preview.settingsToken, expiresAt: prepared.basis.preview.expiresAt,
      transactionId: id, settingsRevision: 1, fingerprint: input.fingerprint });
    return true;
  };
  assert.throws(() => crash.apply('a', id, { assertCurrent: guarded }), /中断/);
  assert.equal(loadAutomationSettings('a', { file: settingsFile }).revision, 2);
  assert.equal(readDevelopmentSettingsReceipt('a', { file: settingsFile }).developmentReceipt.id, id);
  assert.equal(app.inspect('a', id).status, 'needs_recovery');
  const missingBoth = path.join(dir, 'missing-both-journal.json');
  const missingBothApp = createDevelopmentApplication({ journalFile: missingBoth, settingsFile });
  const newInput = { accountId: 'a', transactionId: otherId, ...contextFor('a'), consent: true };
  assert.throws(() => missingBothApp.prepare(newInput), /未关联/, '账本与标记同时丢失时仍不能忽略设置凭据');
  assert.equal(fs.existsSync(missingBoth), false); assert.equal(fs.existsSync(missingBoth + '.initialized'), false);
  assert.equal(missingBothApp.legacyStatus('a', '1@2').blocked, true, '孤立凭据必须阻止旧执行');
  assert.equal(missingBothApp.legacyStatus('b', '8@9').blocked, true, '账本丢失时不能判断角色归属');
  assert.throws(() => app.abort('a', id, { consent: true }), /恢复/);
  const uncertainFile = path.join(dir, 'uncertain-journal.json'), uncertainSettings = path.join(dir, 'uncertain-settings.json');
  fs.copyFileSync(journalFile, uncertainFile); fs.copyFileSync(journalFile + '.initialized', uncertainFile + '.initialized');
  fs.copyFileSync(settingsFile, uncertainSettings);
  const uncertain = createDevelopmentApplication({ journalFile: uncertainFile, settingsFile: uncertainSettings });
  saveAutomationSettings('a', prepared.basis.after, { file: uncertainSettings, revision: 2 });
  assert.equal(uncertain.inspect('a', id).status, 'configuration_changed');
  assert.throws(() => uncertain.abort('a', id, { consent: true }), /无法确认/,
    '写入后又发生手动保存时不能误判为方案未应用');
  assert.equal(uncertain.inspect('a', id).record.state, 'applying');
  const staleMissingFile = path.join(dir, 'stale-missing-journal.json');
  const staleMissing = createDevelopmentApplication({ journalFile: staleMissingFile, settingsFile: uncertainSettings });
  assert.throws(() => staleMissing.prepare({ accountId: 'a', transactionId: otherId, ...contextFor('a', uncertainSettings), consent: true }), /未关联/,
    '手动改配置后旧标记仍能阻止丢失事务记录后的静默重建');
  assert.equal(fs.existsSync(staleMissingFile), false);
  const lateRecovery = createDevelopmentApplication({ journalFile, settingsFile, now: () => prepared.basis.preview.expiresAt + 1 });
  assert.throws(() => lateRecovery.apply('a', id, { assertCurrent: () => false }), /保护/, '写后回执确认仍须持有保护');
  assert.equal(app.inspect('a', id).status, 'needs_recovery');
  const appliedVersions = [];
  const recovered = lateRecovery.apply('a', id, { assertCurrent: scope => { appliedVersions.push(scope.settingsRevision); return true; } });
  assert.deepEqual(appliedVersions, [2], '写后回执应核对应用后的配置版本');
  assert.equal(recovered.state, 'applied'); assert.equal(recovered.revision, 2);
  assert.equal(app.apply('a', id, { assertCurrent: () => true }).revision, 2, '重复恢复不能重复保存');
  assert.equal(loadAutomationSettings('a', { file: settingsFile }).revision, 2);
  assert.equal(app.legacyStatus('a', '1@2').blocked, true);
  assert.equal(app.legacyStatus('b', '8@9').blocked, false, '有活动方案时不同角色仍可使用旧功能');
  assert.deepEqual(loadAutomationSettings('b', { file: settingsFile }), otherBefore);
  const restoreId = '33333333-3333-4333-8333-333333333333';
  const restoreFile = path.join(dir, 'restore-journal.json'), restoreSettings = path.join(dir, 'restore-settings.json');
  fs.copyFileSync(journalFile, restoreFile); fs.copyFileSync(journalFile + '.initialized', restoreFile + '.initialized');
  fs.copyFileSync(settingsFile, restoreSettings);
  const restorationTime = recovered.appliedAt + 1;
  const restoreApp = createDevelopmentApplication({ journalFile: restoreFile, settingsFile: restoreSettings, now: () => restorationTime });
  assert.equal(restoreApp.legacyStatus('a', '1@2').blocked, true);
  const reversedClock = createDevelopmentApplication({ journalFile: restoreFile, settingsFile: restoreSettings, now: () => recovered.appliedAt - 1 });
  assert.throws(() => reversedClock.restore('a', id, { consent: true, restoreId, assertCurrent: () => true }), /不一致/);
  assert.equal(loadAutomationSettings('a', { file: restoreSettings }).revision, 2, '时间倒退时不能写入恢复配置');
  assert.throws(() => restoreApp.restore('a', id, { consent: false, restoreId, assertCurrent: () => true }), /确认/);
  assert.throws(() => restoreApp.restore('a', id, { consent: true, restoreId: id, assertCurrent: () => true }), /确认/);
  assert.throws(() => restoreApp.restore('a', id, { consent: true, restoreId, assertCurrent: () => false }), /保护/);
  assert.throws(() => restoreApp.restore('a', id, { consent: true, restoreId, assertCurrent: async () => { throw Error('异步保护不能放行'); } }), /保护/);
  assert.equal(loadAutomationSettings('a', { file: restoreSettings }).revision, 2);
  let restoreChecks = 0;
  assert.throws(() => restoreApp.restore('a', id, { consent: true, restoreId, assertCurrent: () => ++restoreChecks === 1 }), /保护/);
  assert.equal(restoreApp.inspect('a', id).status, 'restore_not_written');
  assert.throws(() => restoreApp.restore('a', id, { consent: true, restoreId: otherId, assertCurrent: () => true }), /变化/);
  const restoreCrash = createDevelopmentApplication({ journalFile: restoreFile, settingsFile: restoreSettings, now: () => restorationTime,
    afterWrite: phase => { if (phase === 'restore') throw new Error('模拟恢复中断'); } });
  assert.throws(() => restoreCrash.restore('a', id, { consent: true, restoreId, assertCurrent: () => true }), /中断/);
  assert.equal(loadAutomationSettings('a', { file: restoreSettings }).revision, 3);
  assert.deepEqual(loadAutomationSettings('a', { file: restoreSettings }).settings, baseline.settings);
  assert.equal(restoreApp.inspect('a', id).status, 'restore_needs_recovery');
  assert.throws(() => restoreApp.restore('a', id, { consent: true, restoreId, assertCurrent: () => false }), /保护/, '恢复回执确认前仍须持有保护');
  assert.equal(restoreApp.inspect('a', id).status, 'restore_needs_recovery');
  const recoveryVersions = [];
  const restored = restoreApp.restore('a', id, { consent: true, restoreId, assertCurrent: scope => { recoveryVersions.push(scope.settingsRevision); return true; } });
  assert.deepEqual(recoveryVersions, [3, 3], '恢复回执阶段应校验恢复后的配置版本');
  assert.equal(restored.state, 'restored'); assert.equal(restored.revision, 4);
  assert.equal(restoreApp.legacyStatus('a', '1@2').blocked, false, '完成恢复后旧功能可继续');
  assert.equal(restoreApp.restore('a', id, { consent: true, restoreId, assertCurrent: () => true }).revision, 4);
  assert.deepEqual(loadAutomationSettings('b', { file: restoreSettings }), otherBefore);
  assert.equal(loadAutomationSettings('a', { file: restoreSettings }).revision, 3);
  const guardAfterFile = path.join(dir, 'guard-after-journal.json'), guardAfterSettings = path.join(dir, 'guard-after-settings.json');
  fs.copyFileSync(journalFile, guardAfterFile); fs.copyFileSync(journalFile + '.initialized', guardAfterFile + '.initialized'); fs.copyFileSync(settingsFile, guardAfterSettings);
  let stillProtected = true; const restoreVersions = [];
  const guardAfter = createDevelopmentApplication({ journalFile: guardAfterFile, settingsFile: guardAfterSettings, now: () => restorationTime,
    afterWrite: phase => { if (phase === 'restore') stillProtected = false; } });
  assert.throws(() => guardAfter.restore('a', id, { consent: true, restoreId, assertCurrent: scope => { restoreVersions.push(scope.settingsRevision); return stillProtected; } }), /保护/, '写入后保护失效不能确认事务');
  assert.equal(restoreVersions[0], 2); assert.equal(restoreVersions.at(-1), 3, '落盘前后应核对不同配置版本');
  assert.equal(guardAfter.inspect('a', id).status, 'restore_needs_recovery');
  const afterWriteRevision = loadAutomationSettings('a', { file: guardAfterSettings }).revision;
  stillProtected = true;
  assert.equal(guardAfter.restore('a', id, { consent: true, restoreId, assertCurrent: () => stillProtected }).state, 'restored');
  assert.equal(loadAutomationSettings('a', { file: guardAfterSettings }).revision, afterWriteRevision, '重试仅确认回执，不能重复写配置');
  const manualAfterFile = path.join(dir, 'manual-after-journal.json'), manualAfterSettings = path.join(dir, 'manual-after-settings.json');
  fs.copyFileSync(restoreFile, manualAfterFile); fs.copyFileSync(restoreFile + '.initialized', manualAfterFile + '.initialized');
  fs.copyFileSync(restoreSettings, manualAfterSettings);
  saveAutomationSettings('a', baseline.settings, { file: manualAfterSettings, revision: 3 });
  const manualAfter = createDevelopmentApplication({ journalFile: manualAfterFile, settingsFile: manualAfterSettings });
  assert.equal(manualAfter.prepare({ accountId: 'a', transactionId: otherId, ...contextFor('a', manualAfterSettings), consent: true }).state, 'prepared',
    '恢复完成后手动保存，关联旧标记不应阻止新的有效方案');
  const freshAfterRestore = createDevelopmentApplication({ journalFile: restoreFile, settingsFile: restoreSettings });
  assert.equal(freshAfterRestore.prepare({ accountId: 'a', transactionId: otherId, ...contextFor('a', restoreSettings), consent: true }).state, 'prepared');
  const manualFile = path.join(dir, 'restore-manual-journal.json'), manualSettings = path.join(dir, 'restore-manual-settings.json');
  fs.copyFileSync(journalFile, manualFile); fs.copyFileSync(journalFile + '.initialized', manualFile + '.initialized'); fs.copyFileSync(settingsFile, manualSettings);
  saveAutomationSettings('a', recovered.basis.after, { file: manualSettings, revision: 2 });
  const manualRestore = createDevelopmentApplication({ journalFile: manualFile, settingsFile: manualSettings, now: () => restorationTime });
  assert.throws(() => manualRestore.restore('a', id, { consent: true, restoreId, assertCurrent: () => true }), /不能覆盖/);
  assert.equal(loadAutomationSettings('a', { file: manualSettings }).revision, 3, '手动修改后不能覆盖用户设置');
  saveAutomationSettings('a', recovered.basis.after, { file: settingsFile, revision: 2 });
  assert.equal(app.inspect('a', id).status, 'configuration_changed');
  assert.throws(() => app.apply('a', id, { assertCurrent: () => true }), /变化/);
  const interleaveSettings = path.join(dir, 'interleave-settings.json'), interleaveJournal = path.join(dir, 'interleave-journal.json');
  saveAutomationSettings('a', initial, { file: interleaveSettings, revision: 0 });
  const interleave = createDevelopmentApplication({ journalFile: interleaveJournal, settingsFile: interleaveSettings,
    afterWrite: phase => { if (phase === 'apply') {
      const current = loadAutomationSettings('a', { file: interleaveSettings });
      saveAutomationSettings('a', current.settings, { file: interleaveSettings, revision: current.revision });
    } } });
  interleave.prepare({ accountId: 'a', transactionId: id, ...contextFor('a', interleaveSettings), consent: true });
  assert.throws(() => interleave.apply('a', id, { assertCurrent: () => true }), /写入后已变化/);
  assert.equal(interleave.inspect('a', id).status, 'configuration_changed', '写入后穿插手动保存不能错误报告成功');
  assert.equal(loadAutomationSettings('a', { file: interleaveSettings }).revision, 3);
  const restoreInterleaveSettings = path.join(dir, 'restore-interleave-settings.json'), restoreInterleaveJournal = path.join(dir, 'restore-interleave-journal.json');
  saveAutomationSettings('a', initial, { file: restoreInterleaveSettings, revision: 0 });
  const restoreInterleave = createDevelopmentApplication({ journalFile: restoreInterleaveJournal, settingsFile: restoreInterleaveSettings,
    afterWrite: phase => { if (phase === 'restore') {
      const current = loadAutomationSettings('a', { file: restoreInterleaveSettings });
      saveAutomationSettings('a', current.settings, { file: restoreInterleaveSettings, revision: current.revision });
    } } });
  restoreInterleave.prepare({ accountId: 'a', transactionId: id, ...contextFor('a', restoreInterleaveSettings), consent: true });
  restoreInterleave.apply('a', id, { assertCurrent: () => true });
  assert.throws(() => restoreInterleave.restore('a', id, { consent: true, restoreId, assertCurrent: () => true }), /恢复后配置已变化/);
  assert.equal(restoreInterleave.inspect('a', id).status, 'configuration_changed');
  assert.equal(loadAutomationSettings('a', { file: restoreInterleaveSettings }).revision, 4);
  const changedSettings = path.join(dir, 'changed-settings.json'), changedJournal = path.join(dir, 'changed-journal.json');
  saveAutomationSettings('a', initial, { file: changedSettings, revision: 0 });
  const changedInput = { accountId: 'a', transactionId: id, ...contextFor('a', changedSettings), consent: true };
  const changedApp = createDevelopmentApplication({ journalFile: changedJournal, settingsFile: changedSettings });
  saveAutomationSettings('a', initial, { file: changedSettings, revision: 1 });
  assert.throws(() => changedApp.prepare(changedInput), /变化/, '准备前配置已变化时不能创建事务');
  assert.equal(fs.existsSync(changedJournal), false); assert.equal(fs.existsSync(changedJournal + '.initialized'), false);
  const abortChangedSettings = path.join(dir, 'abort-changed-settings.json'), abortChangedJournal = path.join(dir, 'abort-changed-journal.json');
  saveAutomationSettings('a', initial, { file: abortChangedSettings, revision: 0 });
  const abortChanged = createDevelopmentApplication({ journalFile: abortChangedJournal, settingsFile: abortChangedSettings });
  const abortChangedInput = { accountId: 'a', transactionId: id, ...contextFor('a', abortChangedSettings), consent: true };
  abortChanged.prepare(abortChangedInput);
  saveAutomationSettings('a', initial, { file: abortChangedSettings, revision: 1 });
  assert.equal(abortChanged.inspect('a', id).status, 'configuration_changed');
  assert.equal(abortChanged.abort('a', id, { consent: true }).state, 'aborted', '从未进入写入阶段时可安全取消');
  assert.equal(loadAutomationSettings('a', { file: abortChangedSettings }).revision, 2, '取消不能覆盖手动更改');
  const noWriteSettings = path.join(dir, 'no-write-settings.json'), noWriteJournal = path.join(dir, 'no-write-journal.json');
  saveAutomationSettings('a', initial, { file: noWriteSettings, revision: 0 });
  const noWriteApp = createDevelopmentApplication({ journalFile: noWriteJournal, settingsFile: noWriteSettings });
  noWriteApp.prepare({ accountId: 'a', transactionId: id, ...contextFor('a', noWriteSettings), consent: true });
  let gateChecks = 0;
  assert.throws(() => noWriteApp.apply('a', id, { assertCurrent: () => ++gateChecks === 1 }), /保护/);
  assert.equal(noWriteApp.inspect('a', id).status, 'not_written');
  assert.equal(noWriteApp.abort('a', id, { consent: true }).state, 'aborted');
  assert.equal(loadAutomationSettings('a', { file: noWriteSettings }).revision, 1);
  const orphan = path.join(dir, 'orphan-journal.json'); fs.writeFileSync(orphan + '.initialized', JSON.stringify({ version: 1, kind: 'development-application' }));
  const orphanApp = createDevelopmentApplication({ journalFile: orphan, settingsFile: noWriteSettings });
  assert.throws(() => orphanApp.prepare({ accountId: 'a', transactionId: id, ...contextFor('a', noWriteSettings), consent: true }), /缺失/);
  assert.equal(fs.existsSync(orphan), false, '丢失事务文件不能静默重建');
  const isolatedSettings = path.join(dir, 'abort-settings.json'), abortFile = path.join(dir, 'abort-journal.json');
  saveAutomationSettings('a', initial, { file: isolatedSettings, revision: 0 });
  const cancelApp = createDevelopmentApplication({ journalFile: abortFile, settingsFile: isolatedSettings });
  const cancelInput = { accountId: 'a', transactionId: id, ...contextFor('a', isolatedSettings), consent: true };
  cancelApp.prepare(cancelInput);
  assert.throws(() => cancelApp.abort('a', id, { consent: false }), /确认/);
  assert.equal(cancelApp.abort('a', id, { consent: true }).state, 'aborted');
  assert.equal(cancelApp.abort('a', id, { consent: true }).state, 'aborted');
  assert.equal(loadAutomationSettings('a', { file: isolatedSettings }).revision, 1);
  assert.equal(cancelApp.prepare({ ...cancelInput, transactionId: otherId }).state, 'prepared');
  assert.equal(cancelApp.apply('a', otherId, { assertCurrent: () => true }).state, 'applied');
  assert.throws(() => cancelApp.restore('a', otherId, { consent: true, restoreId: id, assertCurrent: () => true }), /标识已被使用/);
  const newSettings = path.join(dir, 'new-settings.json'), newJournal = path.join(dir, 'new-journal.json');
  const newEntry = { ...loadAutomationSettings('a', { file: newSettings }), baseRevision: 'b'.repeat(64) };
  const newBasis = { reserve: newEntry.settings.heroes.keepExp, revision: 0, pending: false };
  const newAdvice = recommendAccountLineups(profile, config, newBasis, 3, newEntry);
  const newExpected = { snapshotId: profile.snapshot.id, snapshotRevision: profile.snapshot.revision, settingsRevision: 0,
    settingsToken: newAdvice.candidates[0].development.settingsToken, candidateId: newAdvice.candidates[0].candidateId };
  const newContext = { profile, config, settingsEntry: newEntry, growthBasis: newBasis, advice: newAdvice };
  const newPreview = buildDevelopmentPlanPreview({ ...newContext, expected: newExpected, maxExp: 3 });
  const newApp = createDevelopmentApplication({ journalFile: newJournal, settingsFile: newSettings });
  assert.equal(newApp.prepare({ accountId: 'a', transactionId: id, context: newContext, expected: newExpected,
    maxExp: 3, fingerprint: newPreview.fingerprint, consent: true }).state, 'prepared');
  assert.equal(fs.existsSync(newSettings), false, '准备新账号方案不应保存设置');
  assert.throws(() => newApp.apply('a', id, { assertCurrent: () => false }), /保护/);
  assert.equal(fs.existsSync(newSettings), false, '实时保护失败不应初始化设置');
  assert.equal(newApp.abort('a', id, { consent: true }).state, 'aborted');
  const limitSettings = path.join(dir, 'limit-settings.json'), limitJournal = path.join(dir, 'limit-journal.json');
  saveAutomationSettings('a', initial, { file: limitSettings, revision: 0 });
  const limitStore = JSON.parse(fs.readFileSync(limitSettings, 'utf8')); limitStore.accounts.a.revision = Number.MAX_SAFE_INTEGER - 1;
  fs.writeFileSync(limitSettings, JSON.stringify(limitStore));
  const limitApp = createDevelopmentApplication({ journalFile: limitJournal, settingsFile: limitSettings });
  assert.throws(() => limitApp.prepare({ accountId: 'a', transactionId: id, ...contextFor('a', limitSettings), consent: true }), /版本/);
  assert.equal(fs.existsSync(limitJournal), false, '版本不足以安全恢复时不能开始事务');
  const crossingFile = path.join(dir, 'crossing.json'); let calls = 0;
  const crossing = createDevelopmentApplication({ journalFile: crossingFile, settingsFile: isolatedSettings,
    now: () => ++calls === 1 ? Date.now() : cancelInput.context.profile.snapshot.groups.heroes.expiresAt });
  assert.throws(() => crossing.prepare(cancelInput), /过期/);
  assert.equal(fs.existsSync(crossingFile), false); assert.equal(fs.existsSync(crossingFile + '.initialized'), false, '排队后过期不能留下初始化标记');
  const orderSettings = path.join(dir, 'order-settings.json'), orderJournal = path.join(dir, 'order-journal.json');
  saveAutomationSettings('a', initial, { file: orderSettings, revision: 0 });
  const ordered = contextFor('a', orderSettings);
  ordered.context.settingsEntry.settings = Object.fromEntries(Object.entries(ordered.context.settingsEntry.settings).reverse());
  ordered.context.advice = recommendAccountLineups(ordered.context.profile, config, ordered.context.growthBasis, 3, ordered.context.settingsEntry);
  ordered.expected.settingsToken = ordered.context.advice.candidates[0].development.settingsToken;
  ordered.fingerprint = buildDevelopmentPlanPreview({ ...ordered.context, expected: ordered.expected, maxExp: 3 }).fingerprint;
  const orderApp = createDevelopmentApplication({ journalFile: orderJournal, settingsFile: orderSettings });
  orderApp.prepare({ accountId: 'a', transactionId: id, ...ordered, consent: true });
  assert.equal(orderApp.apply('a', id, { assertCurrent: () => true }).state, 'applied');
  assert.equal(orderApp.inspect('a', id).status, 'applied', '相同配置字段顺序不同不能造成错误冲突');
  const raceFile = path.join(dir, 'race-journal.json'), payload = path.join(dir, 'race-input.json');
  const prepRaceSettings = path.join(dir, 'prepare-race-settings.json'); saveAutomationSettings('a', initial, { file: prepRaceSettings, revision: 0 });
  fs.writeFileSync(payload, JSON.stringify(cancelInput));
  const module = pathToFileURL(path.resolve('src/development-application.mjs')).href;
  const script = `import fs from 'node:fs'; const m=await import(process.argv[1]); const p=JSON.parse(fs.readFileSync(process.argv[4])); p.transactionId=process.argv[5]; try {m.createDevelopmentApplication({journalFile:process.argv[2],settingsFile:process.argv[3]}).prepare(p); console.log('ok');} catch(e){console.log(/已有/.test(e.message)?'conflict':'unexpected:'+e.message);}`;
  const exec = promisify(execFile);
  const races = await Promise.all([id, otherId].map(token => exec(process.execPath, ['--input-type=module', '-e', script, module, raceFile, prepRaceSettings, payload, token])));
  assert.deepEqual(races.map(result => result.stdout.trim()).sort(), ['conflict', 'ok'], '同账号跨进程只能准备一套方案');
  saveAutomationSettings('b', initial, { file: prepRaceSettings, revision: 0 });
  const roleFile = path.join(dir, 'role-race-journal.json'), roleInput = path.join(dir, 'role-race-input.json');
  fs.writeFileSync(roleInput, JSON.stringify({ accountId: 'b', transactionId: otherId, ...contextFor('b', prepRaceSettings), consent: true }));
  const roleRaces = await Promise.all([[payload, id], [roleInput, otherId]].map(([inputFile, token]) =>
    exec(process.execPath, ['--input-type=module', '-e', script, module, roleFile, prepRaceSettings, inputFile, token])));
  assert.deepEqual(roleRaces.map(result => result.stdout.trim()).sort(), ['conflict', 'ok'], '同角色跨账号并发只能准备一套方案');
  const restoreRaceFile = path.join(dir, 'restore-race-journal.json'), restoreRaceSettings = path.join(dir, 'restore-race-settings.json');
  saveAutomationSettings('a', initial, { file: restoreRaceSettings, revision: 0 });
  const restoreRaceApp = createDevelopmentApplication({ journalFile: restoreRaceFile, settingsFile: restoreRaceSettings });
  restoreRaceApp.prepare({ accountId: 'a', transactionId: id, ...contextFor('a', restoreRaceSettings), consent: true });
  restoreRaceApp.apply('a', id, { assertCurrent: () => true });
  const restoreScript = `const m=await import(process.argv[1]);const v=m.createDevelopmentApplication({journalFile:process.argv[2],settingsFile:process.argv[3]}).restore('a',process.argv[4],{consent:true,restoreId:process.argv[5],assertCurrent:()=>true});console.log(JSON.stringify({state:v.state,revision:v.revision}));`;
  const restoreRaces = await Promise.all([1, 2].map(() => exec(process.execPath, ['--input-type=module', '-e', restoreScript, module, restoreRaceFile, restoreRaceSettings, id, restoreId])));
  assert(restoreRaces.every(result => JSON.parse(result.stdout).state === 'restored'));
  assert.equal(loadAutomationSettings('a', { file: restoreRaceSettings }).revision, 3, '同事务并发恢复只能写入一次');
  const raceSettings = path.join(dir, 'apply-race-settings.json'), raceJournal = path.join(dir, 'apply-race-journal.json');
  saveAutomationSettings('a', initial, { file: raceSettings, revision: 0 });
  const raceApp = createDevelopmentApplication({ journalFile: raceJournal, settingsFile: raceSettings });
  raceApp.prepare({ accountId: 'a', transactionId: id, ...contextFor('a', raceSettings), consent: true });
  const applyScript = `const m=await import(process.argv[1]);const v=m.createDevelopmentApplication({journalFile:process.argv[2],settingsFile:process.argv[3]}).apply('a',process.argv[4],{assertCurrent:()=>true});console.log(JSON.stringify({state:v.state,revision:v.revision}));`;
  const applyRaces = await Promise.all([1, 2].map(() => exec(process.execPath, ['--input-type=module', '-e', applyScript, module, raceJournal, raceSettings, id])));
  assert(applyRaces.every(result => JSON.parse(result.stdout).state === 'applied'));
  assert.equal(loadAutomationSettings('a', { file: raceSettings }).revision, 2, '同事务并发应用只能写入一次');
  const manualRaceSettings = path.join(dir, 'manual-race-settings.json'), manualRaceJournal = path.join(dir, 'manual-race-journal.json');
  saveAutomationSettings('a', initial, { file: manualRaceSettings, revision: 0 });
  const manualRace = createDevelopmentApplication({ journalFile: manualRaceJournal, settingsFile: manualRaceSettings });
  manualRace.prepare({ accountId: 'a', transactionId: id, ...contextFor('a', manualRaceSettings), consent: true });
  const settingsModule = pathToFileURL(path.resolve('src/automation-settings.mjs')).href;
  const manualScript = `import fs from 'node:fs';const m=await import(process.argv[1]);const p=JSON.parse(fs.readFileSync(process.argv[3]));try{m.saveAutomationSettings('a',p.before,{file:process.argv[2],revision:1});console.log('ok');}catch(e){console.log(/其他页面更新/.test(e.message)?'conflict':'unexpected:'+e.message);}`;
  const basePayload = path.join(dir, 'manual-race-payload.json'); fs.writeFileSync(basePayload, JSON.stringify({ before: loadAutomationSettings('a', { file: manualRaceSettings }).settings }));
  const concurrent = await Promise.all([
    exec(process.execPath, ['--input-type=module', '-e', applyScript, module, manualRaceJournal, manualRaceSettings, id]).then(r => ({ action: 'apply', ok: JSON.parse(r.stdout).state === 'applied' })).catch(error => { assert.match(error.stderr, /原配置已变化/); return { action: 'apply', ok: false }; }),
    exec(process.execPath, ['--input-type=module', '-e', manualScript, settingsModule, manualRaceSettings, basePayload]).then(r => { const value = r.stdout.trim(); assert(['ok', 'conflict'].includes(value), value); return { action: 'manual', ok: value === 'ok' }; }),
  ]);
  assert.equal(concurrent.filter(result => result.ok).length, 1, '方案与手动保存竞争同一版本时只能成功一次');
  assert.equal(loadAutomationSettings('a', { file: manualRaceSettings }).revision, 2);
  assert.equal(manualRace.inspect('a', id).status, concurrent.find(result => result.action === 'apply').ok ? 'applied' : 'configuration_changed');
  const corrupted = JSON.parse(fs.readFileSync(abortFile, 'utf8')); corrupted.accounts.a.transactions[otherId].basis.after.heroes.keepExp++;
  fs.writeFileSync(abortFile, JSON.stringify(corrupted));
  assert.throws(() => cancelApp.inspect('a', otherId), /损坏|不一致/);
  fs.unlinkSync(journalFile);
  assert.throws(() => app.inspect('a', id), /缺失/);
  console.log('培养方案事务通过：确认、互斥、门控、写后中断恢复、手动冲突和损坏阻断');
} finally { assert.equal(path.dirname(dir), root); fs.rmSync(dir, { recursive: true, force: true }); }
