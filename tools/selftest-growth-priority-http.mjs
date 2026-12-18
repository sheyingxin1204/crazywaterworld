import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { createDeclaredProtocol } from './fixtures/declared-protocol.mjs';

const root = fs.realpathSync(os.tmpdir()), directory = fs.mkdtempSync(path.join(root, 'cw-growth-http-'));
process.env.CW_DATA_DIR = directory;
process.env.CW_CONFIG_PACK = path.join(directory, 'config.json');
process.env.CW_RESOURCE_DIR = path.join(directory, 'resources');
process.env.CW_RESOURCE_AUTO_UPDATE = '0';
process.env.CW_PROTO_BUNDLE = path.join(directory, 'no-game-protocol.js');
const tables = {
  HeroCfg: [{ id: 'high', name: '高等级队员', career: '坦克', quality: 'BLUE', skillNames: ['海浪', '护盾'] }, { id: 'low', name: '低等级队员', career: '射手', quality: 'BLUE', skillNames: ['航行'] }],
  HeroStarCfg: [{ star: 1, consumeBlue: 1, maxSkillLevel: [2] }, { star: 2, consumeBlue: 2, maxSkillLevel: [3, 2] }],
  HeroSkillUpCfg: [{ quality: 'BLUE', level: 2, costArr: [['book', 2], ['book', 2]] }],
  ItemCfg: [{ id: 'book', show_name: '蓝技能书' }],
  HeroUpgradeCfg: Array.from({ length: 6 }, (_, index) => ({ level: index + 1, reqPlayerLv: 1, exp: index ? 10 : 0 })),
  FormationTypePositionCfg: [{ id: 1, position: [1, 1] }, { id: 1, position: [2, 1] }],
  FormationHeroNumCfg: [{ mainlineStage: 0, heroNum: 2 }],
  AppointPosCfg: [{ posId: 1, effectId: 1, playerLevel: 99 }],
  TrialRaidCfg: [{ raidId: 2, title: '隔离试炼' }],
  TrialRaidStageCfg: [{ raidId: 2, stageId: 201, stageLevel: 1, openLevel: 1 }],
  HeroStrategyFormationCfg: [{ formId: 1, formInfo: '主线', heros: [['high'], ['low']], heroPos: [['前'], ['后']], heroStance: [['1,1'], ['2,1']] }],
};
fs.writeFileSync(process.env.CW_CONFIG_PACK, JSON.stringify(Object.entries(tables).map(([name, data], index) => [index, name, { data }])));
const { PROFILE_READ_REQUESTS } = await import('../src/account-profile.mjs');
const { GameClient } = await import('../src/client.mjs');
const { saveStore } = await import('../src/accounts.mjs');
const { defaultSettings, saveAutomationSettings, loadAutomationSettings } = await import('../src/automation-settings.mjs');
const { createDevelopmentApplication } = await import('../src/development-application.mjs');
const { createDevelopmentExecutionLeases } = await import('../src/development-execution-lease.mjs');
const { giftCodeStatus } = await import('../src/gift-codes.mjs');
const { beginOrderMaterialSpend, cancelOrderMaterialSpend } = await import('../src/order-reservations.mjs');
const { getConfig } = await import('../src/config.mjs');
getConfig({ allowStale: true }).version = 'fixture-config-v1';
const { createConsole } = await import('../src/server.mjs');
const protocol = createDeclaredProtocol(Object.entries(PROFILE_READ_REQUESTS).flat());
let forbiddenConnections = 0;
GameClient.prototype.connect = async () => { forbiddenConnections++; throw new Error('禁止真实游戏连接'); };
saveStore({ version: 1, activeId: 'a', accounts: [{ id: 'a', label: '隔离账号', url: 'wss://fixture.invalid', login: {},
  automation: { enabled: false, autoStart: false, settingsConfigured: true } }] });
const settings = defaultSettings(); saveAutomationSettings('a', settings, { revision: 0 });
const app = createConsole({ port: 0, protocol, resourceUpdates: false });
try {
  const base = await app.listen(), first = await fetch(base), version = first.headers.get('x-cw-console-version'); await first.text();
  const session = app.sessions.get('a'), calls = [], unexpected = [], client = new EventEmitter();
  let holdAppointment = null;
  const replies = {
    AllHeroRequest: { heroes: [{ heroId: 'high', level: 5, star: 1, skillLevels: [1, 1], power: '500' }, { heroId: 'low', level: 1, star: 1, skillLevels: [1], power: '100' }] },
    GetFormationRequest: { formation: { presetId: 1, petUid: '0', heroPositions: [{ heroId: 'high', pos: { x: 1, y: 1 } }, { heroId: 'low', pos: { x: 2, y: 1 } }] } },
    MyFormationPresetRequest: { ids: [1] }, AllPetRequest: { pets: [] }, AppointInfoRequest: { priorPosIds: [], heroes: [] }, MainTaskInfoRequest: { task: { taskId: 1, progress: 1 } },
    TrialRaidInfoRequest: { raid: { raidId: 2, passedStage: 0, buySweepTimes: 0, sweepTimes: 0 } }, AllItemRequest: { items: [{ itemId: '英雄经验', num: '20' }, { itemId: 'book', num: '3' }, { itemId: 'high碎片', num: '2' }, { itemId: 'low碎片', num: '1' }] }, AllResourceRequest: { list: [] },
  };
  Object.assign(client, { connected: true, protocol, pending: [], watchers: [], readGate: null, readTail: null,
    heldByRead() { return GameClient.prototype.heldByRead.call(this); },
    interleaveRead(work, options) { return GameClient.prototype.interleaveRead.call(this, work, options); },
    async request(name) {
      if (this.heldByRead()) { await this.readGate; return this.request(name); }
      calls.push(name); if (!Object.hasOwn(replies, name)) { unexpected.push(name); throw new Error('非预期请求'); }
      if (name === 'AppointInfoRequest' && holdAppointment) { holdAppointment.entered = true; await holdAppointment.wait; }
      return structuredClone(replies[name]);
    },
    send() { throw new Error('禁止游戏写入'); }, sendWatch() { throw new Error('禁止游戏写入'); }, stop() { this.connected = false; },
  });
  const player = { playerId: 1, worldId: 2, level: 10, nickname: '隔离角色', mainlineStage: 5 };
  Object.assign(session, { client, player, paused: false, generation: 1, profilePlayerObservation: { player, at: Date.now() } });
  const api = async (route, body) => {
    const response = await fetch(base + '/api/' + route + (route.includes('?') ? '&' : '?') + 'account=a', {
      headers: { 'x-cw-console-version': version }, ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  };
  const beforeSettings = fs.readFileSync(path.join(directory, 'automation-settings.json'));
  const refresh = await api('account-profile/refresh', { groups: ['heroes', 'lineup', 'inventory', 'progression'] }); assert.equal(refresh.status, 202);
  let view;
  for (let tries = 0; tries < 500; tries++) {
    view = await api('account-profile/refresh-status?taskId=' + encodeURIComponent(refresh.body.taskId));
    if (view.body.task?.status === 'completed') break;
    await sleep(10);
  }
  assert.equal(view.body.task.status, 'completed');
  const managedLease = createDevelopmentExecutionLeases().acquire({ accountId: 'alias', roleKey: '1@2', mode: 'managed' });
  try {
    const reads = calls.length, blocked = await api('appointments/run', { confirm: true });
    assert.equal(blocked.status, 400); assert.match(blocked.body.error, /互斥/);
    assert.equal((await api('settings/players')).status, 200, '托管租约不应阻止纯读取');
    assert.equal(calls.length, reads, '被互斥阻止的操作不能连接或发送游戏请求');
  } finally { managedLease.release(); }
  let releaseQueued; session.queueTail = new Promise(resolve => { releaseQueued = resolve; });
  const waitingLegacy = api('appointments/run', { confirm: true });
  for (let tries = 0; tries < 500 && !session.appointmentJob; tries++) await sleep(10);
  if (!session.appointmentJob) releaseQueued();
  assert(session.appointmentJob, '旧写入应先进入账号队列');
  let between;
  try { between = createDevelopmentExecutionLeases().acquire({ accountId: 'alias', roleKey: '1@2', mode: 'managed' }); }
  catch (error) { releaseQueued(); throw error; }
  try {
    const reads = calls.length; releaseQueued();
    const blocked = await waitingLegacy; assert.equal(blocked.status, 400); assert.match(blocked.body.error, /互斥/);
    assert.equal(calls.length, reads, '出队前取得的托管租约必须阻止旧写入');
  } finally { between.release(); }
  let releaseAppointment;
  holdAppointment = { entered: false, wait: new Promise(resolve => { releaseAppointment = resolve; }) };
  const activeLegacy = api('appointments/run', { confirm: true });
  for (let tries = 0; tries < 500 && !holdAppointment.entered; tries++) await sleep(10);
  if (!holdAppointment.entered) releaseAppointment();
  assert(holdAppointment.entered, '旧操作应持有租约并进入隔离读取');
  const worker = path.resolve('tools/fixtures/development-lease-worker.mjs'), leaseFile = path.join(directory, 'development-execution-leases.json');
  const probe = (account, role) => spawnSync(process.execPath, [worker, leaseFile, account, role, 'managed', 'probe'],
    { encoding: 'utf8', windowsHide: true, timeout: 10000 });
  try {
    const blockedLease = probe('alias', '1@2'); assert.equal(blockedLease.status, 2); assert.match(blockedLease.stderr, /互斥/);
    assert.equal(probe('other', '9@2').status, 0, '不同角色仍可获得租约');
  } finally { releaseAppointment(); }
  assert.equal((await activeLegacy).status, 200); holdAppointment = null;
  assert.equal(probe('alias', '1@2').status, 0, '旧操作完成后应释放租约');
  const position = getConfig({ allowStale: true }).tables.AppointPosCfg.data[0], oldLevel = position.playerLevel;
  position.playerLevel = 1;
  let releaseInvalid; holdAppointment = { entered: false, wait: new Promise(resolve => { releaseInvalid = resolve; }) };
  const invalidated = api('appointments/run', { confirm: true });
  for (let tries = 0; tries < 500 && !holdAppointment.entered; tries++) await sleep(10);
  if (!holdAppointment.entered) releaseInvalid();
  assert(holdAppointment.entered);
  try {
    const disk = JSON.parse(fs.readFileSync(leaseFile, 'utf8')); disk.leases = [];
    fs.writeFileSync(leaseFile, JSON.stringify(disk));
  } finally { releaseInvalid(); }
  const invalidResult = await invalidated; assert.equal(invalidResult.status, 400);
  assert.match(invalidResult.body.error, /租约/); assert(!calls.includes('AutoAppointRequest'), '租约失效后不能发送任命');
  position.playerLevel = oldLevel; holdAppointment = null;
  const beforeCalls = calls.length, advice = await api('lineup-advice'); assert.equal(advice.status, 200);
  assert.equal(advice.body.trials.state, 'ready');
  assert.equal(advice.body.trials.raids[0].progress.stageLevel, 1);
  assert.equal(advice.body.trials.raids[0].current.source, 'current');
  assert.deepEqual(advice.body.trials.raids[0].options[0].heroes.map(hero => hero.heroId), ['high', 'low']);
  const candidate = advice.body.candidates[0]; assert.deepEqual(candidate.heroes.map(hero => hero.heroId), ['high', 'low']);
  assert.deepEqual(candidate.skills.suggestions.map(step => [step.heroId, step.skillName, step.cost]), [['high', '海浪', 2]]);
  assert.deepEqual(candidate.skills.shortages.map(step => [step.heroId, step.missing]), [['low', '1']]);
  assert.equal(candidate.stars.options[0].heroId, 'high'); assert.equal(candidate.stars.options[0].status, 'covered');
  assert.deepEqual(candidate.stars.options[0].unlocks, ['护盾']); assert.equal(candidate.stars.options[1].missing, '1');
  assert.deepEqual(candidate.growth.priority.heroIds, ['low', 'high']); assert.match(candidate.growth.priority.reason, /低等级队员.*等级最低/);
  assert.deepEqual(candidate.growth.steps.map(step => [step.heroId, step.from, step.to, step.exp]), [['low', 1, 3, 20]]);
  assert.equal(candidate.nextStep.kind, 'level'); assert.match(candidate.nextStep.title, /低等级队员.*20 英雄经验/);
  const scopedPending = beginOrderMaterialSpend(player, [{ id: 'book', have: 3, need: 1 }], '隔离技能书', { operation: { request: 'HeroSkillLevelUpRequest' } });
  try {
    const blocked = await api('lineup-advice');
    assert.equal(blocked.body.candidates[0].skills.suggestions.length, 0);
    assert(blocked.body.candidates[0].skills.warnings.some(message => message.includes('待确认消费')));
    assert.equal(blocked.body.candidates[0].growth.state, 'ready', '已知技能书占用不应阻止无关经验估算');
    assert.equal(blocked.body.candidates[0].nextStep.kind, 'level');
    assert.match(blocked.body.candidates[0].nextStep.reason, /其他材料仍有待确认消费/);
  } finally { cancelOrderMaterialSpend(scopedPending); }
  const shardPending = beginOrderMaterialSpend(player, [{ id: 'high碎片', have: 2, need: 1 }], '隔离专属碎片', { operation: { request: 'HeroStarUpRequest' } });
  try {
    const blocked = await api('lineup-advice');
    assert.equal(blocked.body.candidates[0].stars.options[0].status, 'unknown');
    assert.match(blocked.body.candidates[0].stars.options[0].reason, /待确认/);
    assert.equal(blocked.body.candidates[0].skills.suggestions.length, 1, '专属碎片待确认不应阻止无关技能书估算');
  } finally { cancelOrderMaterialSpend(shardPending); }
  const unscopedPending = beginOrderMaterialSpend(player, [{ id: 'book', have: 3, need: 1 }], '隔离旧记录');
  try {
    const blocked = await api('lineup-advice');
    assert.equal(blocked.body.candidates[0].skills.suggestions.length, 0);
    assert(blocked.body.candidates[0].stars.options.every(option => option.status === 'unknown'));
    assert.equal(blocked.body.candidates[0].growth.state, 'waiting');
    assert.match(blocked.body.candidates[0].growth.message, /影响范围未完全核实/);
    assert.equal(blocked.body.candidates[0].nextStep.kind, 'pending');
    const blockedPlan = await api('development-plans/preview', { candidateId: candidate.candidateId, snapshotId: advice.body.snapshotId,
      snapshotRevision: advice.body.revision, settingsRevision: candidate.development.settingsRevision, settingsToken: candidate.development.settingsToken, maxExp: null });
    assert.equal(blockedPlan.status, 409); assert.equal(blockedPlan.body.code, 'budget_unavailable', '未知范围扣款不得生成可确认的预算预览');
  } finally { cancelOrderMaterialSpend(unscopedPending); }
  const releasedAdvice = await api('lineup-advice');
  assert.equal(releasedAdvice.body.candidates[0].skills.suggestions.length, 1);
  const zeroAdvice = await api('lineup-advice?maxExp=0'), zeroCandidate = zeroAdvice.body.candidates[0];
  const zeroRequest = { candidateId: zeroCandidate.candidateId, snapshotId: zeroAdvice.body.snapshotId, snapshotRevision: zeroAdvice.body.revision,
    settingsRevision: zeroCandidate.development.settingsRevision, settingsToken: zeroCandidate.development.settingsToken, maxExp: 0 };
  const manualPreview = await api('development-plans/preview', zeroRequest);
  assert.equal(manualPreview.status, 200); assert.equal(manualPreview.body.state, 'manual_only'); assert.equal(manualPreview.body.manual.kind, 'skill');
  assert.equal(manualPreview.body.fingerprint, undefined); assert.equal(manualPreview.body.steps, undefined);
  const manualSave = await api('development-plans/save', { ...zeroRequest, fingerprint: '0'.repeat(64) });
  assert.equal(manualSave.status, 409, '手动核对不能保存为等级方案');
  const request = { candidateId: candidate.candidateId, snapshotId: advice.body.snapshotId, snapshotRevision: advice.body.revision,
    settingsRevision: candidate.development.settingsRevision, settingsToken: candidate.development.settingsToken, maxExp: null };
  const preview = await api('development-plans/preview', request); assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.deepEqual(preview.body.team.heroes.map(hero => hero.heroId), ['high', 'low']);
  assert.deepEqual(preview.body.growthOrder, ['low', 'high']); assert.equal(preview.body.growthRuleVersion, 'lowest-level-v1');
  assert.deepEqual(preview.body.steps.map(step => [step.heroId, step.from, step.to, step.exp]), [['low', 1, 2, 10], ['low', 2, 3, 10]]);
  assert.equal(preview.body.budget.estimatedExp, 20); assert.equal(preview.body.configuration.state, 'mapped');
  assert.match(preview.body.growthPriorityReason, /低等级队员.*等级最低/);
  assert.equal(calls.length, beforeCalls, '建议和预览不能继续读取或操作游戏');
  assert.deepEqual(fs.readFileSync(path.join(directory, 'automation-settings.json')), beforeSettings);
  assert.equal(fs.existsSync(path.join(directory, 'development-plans')), false); assert.equal(session.loop.running, false);
  assert.equal(forbiddenConnections, 0); assert.deepEqual(unexpected, []);
  const beforeGuard = await api('loop/task', { confirm: true, key: 'fixture-invalid', enabled: true });
  assert.equal(beforeGuard.status, 400); assert.match(beforeGuard.body.error, /无效的自动任务/);
  const oldDir = path.join(directory, 'development-plans'); fs.mkdirSync(oldDir, { recursive: true });
  const oldFile = path.join(oldDir, 'a'.repeat(64) + '.json'); fs.writeFileSync(oldFile, '{}');
  const blockedOldLedger = await api('loop/task', { confirm: true, key: 'fixture-invalid', enabled: true });
  assert.equal(blockedOldLedger.status, 400); assert.match(blockedOldLedger.body.error, /旧版方案账本/, '新增旧账本必须使缓存失效');
  fs.unlinkSync(oldFile);
  const clearedOldLedger = await api('loop/task', { confirm: true, key: 'fixture-invalid', enabled: true });
  assert.equal(clearedOldLedger.status, 400); assert.match(clearedOldLedger.body.error, /无效的自动任务/);
  const currentProfile = await api('account-profile'); assert.equal(currentProfile.status, 200);
  const entry = loadAutomationSettings('a');
  const transactionId = '11111111-1111-4111-8111-111111111111';
  const managed = createDevelopmentApplication({ journalFile: path.join(directory, 'development-applications.json'),
    settingsFile: path.join(directory, 'automation-settings.json') });
  let releaseQueue; const heldQueue = new Promise(resolve => { releaseQueue = resolve; });
  session.queueTail = heldQueue;
  const queuedHero = api('heroes/run', { confirm: true });
  for (let tries = 0; tries < 500 && !session.heroJob; tries++) await sleep(10);
  assert(session.heroJob, '旧英雄操作应先进入等待队列');
  const heroTail = session.queueTail;
  const queuedDaily = api('dailies/run', { confirm: true });
  for (let tries = 0; tries < 500 && session.queueTail === heroTail; tries++) await sleep(10);
  assert.notEqual(session.queueTail, heroTail, '无标识写操作应进入等待队列');
  const queuedAppointment = api('appointments/run', { confirm: true });
  for (let tries = 0; tries < 500 && !session.appointmentJob; tries++) await sleep(10);
  assert(session.appointmentJob, '普通无标识手动操作应进入等待队列');
  managed.prepare({ accountId: 'a', transactionId, context: { profile: currentProfile.body, config: getConfig({ allowStale: true }),
    settingsEntry: entry, growthBasis: { reserve: entry.settings.heroes.keepExp, revision: entry.revision, pending: false }, advice: advice.body },
    expected: request, maxExp: null, fingerprint: preview.body.fingerprint, consent: true });
  releaseQueue();
  const blockedQueued = await queuedHero; assert.equal(blockedQueued.status, 400); assert.match(blockedQueued.body.error, /发展方案/);
  const blockedDaily = await queuedDaily; assert.equal(blockedDaily.status, 400); assert.match(blockedDaily.body.error, /发展方案/, '无标识写操作也须在出队时重新核对');
  const blockedAppointment = await queuedAppointment; assert.equal(blockedAppointment.status, 400); assert.match(blockedAppointment.body.error, /发展方案/, '普通无标识手动操作须在出队时重新核对');
  const blockedHero = await api('heroes/run', { confirm: true });
  assert.equal(blockedHero.status, 400); assert.match(blockedHero.body.error, /发展方案/);
  const blockedLoop = await api('loop/start', { confirm: true });
  assert.equal(blockedLoop.status, 400); assert.match(blockedLoop.body.error, /发展方案/);
  assert.equal((await api('account-profile')).status, 200, '方案互斥不阻止只读资料');
  const queuedRead = await api('settings/players'); assert.equal(queuedRead.status, 200, '无标识排队只读请求仍可使用');
  const gift = await api('gift-codes/redeem', { confirm: true, accounts: ['a'], codes: 'ISOLATED-TEST' });
  assert.equal(gift.status, 200); assert.equal(gift.body.accepted, 1);
  for (let tries = 0; tries < 500 && giftCodeStatus('a').running; tries++) await sleep(10);
  const giftRecord = giftCodeStatus('a'); assert.equal(giftRecord.running, false);
  assert.equal(giftRecord.rows[0].status, 'skipped'); assert.match(giftRecord.rows[0].detail, /发展方案/);
  assert.equal(calls.length, beforeCalls, '已拦截的旧执行入口不能发游戏请求');
  const lineupFile = path.join(directory, 'lineup-runtime.json');
  const formation = replies.GetFormationRequest.formation;
  fs.writeFileSync(lineupFile, JSON.stringify({ version: 1, accounts: { a: { transactionId: 'fixture-pending', phase: 'pending',
    role: { playerId: '1', worldId: '2' }, original: formation, target: formation } } }));
  const lineupBefore = fs.readFileSync(lineupFile);
  const beforeEditor = calls.length;
  const editor = await api('lineup-editor'); assert.equal(editor.status, 200, JSON.stringify(editor.body));
  assert.deepEqual(calls.slice(beforeEditor), ['GetFormationRequest', 'AllHeroRequest', 'MyFormationPresetRequest', 'AllPetRequest'], '方案期间阵容页只读取');
  assert.deepEqual(fs.readFileSync(lineupFile), lineupBefore, '只读阵容页不能自动恢复或修改待处理记录');
  const beforeAppointmentRead = calls.length;
  const appointmentRead = await api('appointments'); assert.equal(appointmentRead.status, 200, JSON.stringify(appointmentRead.body));
  assert.deepEqual(calls.slice(beforeAppointmentRead), ['AppointInfoRequest'], '普通读取也不得触发阵容恢复');
  assert.deepEqual(fs.readFileSync(lineupFile), lineupBefore);
  const beforeDisconnect = calls.length;
  const disconnected = await api('disconnect', {}); assert.equal(disconnected.status, 200, JSON.stringify(disconnected.body));
  assert.equal(calls.length, beforeDisconnect, '断开时不得触发阵容恢复请求');
  assert.deepEqual(fs.readFileSync(lineupFile), lineupBefore, '断开后保留待恢复记录');
  session.productionSyncRequired = false; // This case isolates lineup recovery from the separately tested production sync.
  const oldConnect = GameClient.prototype.connect, oldSend = GameClient.prototype.send, oldRequest = GameClient.prototype.request;
  const loginFrames = [], loginReads = []; let sendHook = null;
  try {
    GameClient.prototype.connect = async function() { this.socket = { readyState: 1, close() { this.readyState = 3; } }; return { result: 0, playerInfo: player }; };
    GameClient.prototype.send = function(name, ...args) { loginFrames.push(name); return sendHook ? sendHook.call(this, name, ...args) : 1; };
    GameClient.prototype.request = async function(name) { loginReads.push(name); throw new Error('隔离连接未提供该读取：' + name); };
    const reconnected = await api('connect', {}); assert.equal(reconnected.status, 200, JSON.stringify(reconnected.body));
    assert.deepEqual(loginFrames, ['LoginFinishRequest'], '隔离登录后不得发送阵容恢复写入');
    assert(!loginReads.includes('GetFormationRequest'), '登录后不得自动核对并恢复阵容');
    assert.deepEqual(fs.readFileSync(lineupFile), lineupBefore, '重新连接仍保留待恢复记录');
  } finally { GameClient.prototype.connect = oldConnect; GameClient.prototype.send = oldSend; GameClient.prototype.request = oldRequest; }
  fs.unlinkSync(lineupFile);
  assert.equal(session.loop.running, false); assert.deepEqual(fs.readFileSync(path.join(directory, 'automation-settings.json')), beforeSettings);
  managed.abort('a', transactionId, { consent: true });
  assert.equal(managed.legacyStatus('a', '1@2').blocked, false, '无写入地取消后恢复旧入口');
  const releasedGuard = await api('loop/task', { confirm: true, key: 'fixture-invalid', enabled: true });
  assert.equal(releasedGuard.status, 400); assert.match(releasedGuard.body.error, /无效的自动任务/, '缓存必须随事务结束失效');
  // A delayed push created during a queued action must not inherit its expired lease.
  const previousRequest = GameClient.prototype.request, previousPreferences = session.preferences;
  const previousRunning = session.loop.running, previousReports = session.loop.tasks.campaignReports;
  let reportReads = 0, strayError = null;
  try {
    session.preferences = null; session.loop.running = true; session.loop.tasks.campaignReports = true;
    GameClient.prototype.request = async function(name) {
      if (name === 'AppointInfoRequest') {
        setTimeout(() => this.emit('message', { name: 'SCNewCampaignReport', body: {} }), 250);
        setTimeout(() => { try { this.send('UnexpectedWriteRequest', {}); } catch (error) { strayError = error; } }, 300);
        return { priorPosIds: [], heroes: [] };
      }
      if (name === 'CampaignReportsRequest') { reportReads++; return { reports: [], total: 0 }; }
      if (name === 'OnWaterRequest') return { building: [] };
      if (name === 'MyFleetsRequest') return { fleets: [] };
      throw new Error('隔离推送测试未提供读取 ' + name);
    };
    const appointment = await api('appointments/run', { confirm: true }); assert.equal(appointment.status, 200, JSON.stringify(appointment.body));
    for (let tries = 0; tries < 500 && !reportReads; tries++) await sleep(10);
    assert.equal(reportReads, 1, '延迟推送不能继承已结束租约而被错误阻断');
    for (let tries = 0; tries < 500 && !strayError; tries++) await sleep(10);
    assert.match(strayError?.message ?? '', /租约/, '脱离任务的延迟发送必须被阻止');
    assert(!loginFrames.includes('UnexpectedWriteRequest'));
  } finally {
    session.productionSyncRequired = true; await sleep(350);
    session.productionSyncRequired = false; session.preferences = previousPreferences;
    session.loop.running = previousRunning; session.loop.tasks.campaignReports = previousReports;
    GameClient.prototype.request = previousRequest;
  }
  // The real GameClient can wait on a read gate after the recovery check.
  const delayedFile = path.join(directory, 'lineup-runtime.json'), delayedTarget = { ...formation, presetId: 2 };
  fs.writeFileSync(delayedFile, JSON.stringify({ version: 1, accounts: { a: { transactionId: 'fixture-delayed', phase: 'pending',
    role: { playerId: '1', worldId: '2' }, original: formation, target: delayedTarget } } }));
  let releaseGate; const readGate = new Promise(resolve => { releaseGate = resolve; });
  sendHook = function(name) {
    if (name === 'GetFormationRequest') {
      const entry = this.pending.find(item => item.name === name); assert(entry);
      queueMicrotask(() => { this.pending.splice(this.pending.indexOf(entry), 1); clearTimeout(entry.timer);
        this.readGate = readGate; entry.resolve({ formation: delayedTarget }); });
    }
    return 1;
  };
  try {
    const delayed = api('lineup-presets/recover', { confirm: true, resolution: 'auto', expectedTransactionId: 'fixture-delayed' });
    for (let tries = 0; tries < 500 && session.client.readGate !== readGate; tries++) await sleep(10);
    assert.equal(session.client.readGate, readGate, '恢复写入应等待读取门');
    const store = JSON.parse(fs.readFileSync(leaseFile, 'utf8'));
    store.leases = store.leases.filter(row => !(row.accountId === 'a' && row.mode === 'legacy'));
    fs.writeFileSync(leaseFile, JSON.stringify(store)); session.client.readGate = null; releaseGate();
    const rejected = await delayed; assert.equal(rejected.status, 400);
    assert(!loginFrames.includes('SaveFormationRequest'), '读取门释放前租约失效不得发送恢复写入');
    assert.equal(JSON.parse(fs.readFileSync(delayedFile, 'utf8')).accounts.a.phase, 'pending');
  } finally { session.client.readGate = null; releaseGate(); sendHook = null; if (fs.existsSync(delayedFile)) fs.unlinkSync(delayedFile); }
  assert.equal(forbiddenConnections, 0); assert.deepEqual(unexpected, []);
  console.log('培养顺序和旧执行互斥 HTTP 通过：角色与预算、只读访问和零游戏写入');
} finally {
  app.server.closeAllConnections(); await app.close(); assert.equal(path.dirname(directory), root); fs.rmSync(directory, { recursive: true, force: true });
}
