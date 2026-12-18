import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { createDeclaredProtocol } from './fixtures/declared-protocol.mjs';

const root = fs.realpathSync(os.tmpdir()), directory = fs.mkdtempSync(path.join(root, 'cw-growth-http-'));
process.env.CW_DATA_DIR = directory;
process.env.CW_CONFIG_PACK = path.join(directory, 'config.json');
process.env.CW_RESOURCE_DIR = path.join(directory, 'resources');
process.env.CW_RESOURCE_AUTO_UPDATE = '0';
process.env.CW_PROTO_BUNDLE = path.join(directory, 'no-game-protocol.js');
const tables = {
  HeroCfg: [{ id: 'high', name: '高等级队员', career: '坦克' }, { id: 'low', name: '低等级队员', career: '射手' }],
  HeroUpgradeCfg: Array.from({ length: 6 }, (_, index) => ({ level: index + 1, reqPlayerLv: 1, exp: index ? 10 : 0 })),
  FormationTypePositionCfg: [{ id: 1, position: [1, 1] }, { id: 1, position: [2, 1] }],
  FormationHeroNumCfg: [{ mainlineStage: 0, heroNum: 2 }],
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
  const replies = {
    AllHeroRequest: { heroes: [{ heroId: 'high', level: 5, power: '500' }, { heroId: 'low', level: 1, power: '100' }] },
    GetFormationRequest: { formation: { presetId: 1, petUid: '0', heroPositions: [{ heroId: 'high', pos: { x: 1, y: 1 } }, { heroId: 'low', pos: { x: 2, y: 1 } }] } },
    MyFormationPresetRequest: { ids: [1] }, MainTaskInfoRequest: { task: { taskId: 1, progress: 1 } },
    TrialRaidInfoRequest: { raid: { raidId: 2, passedStage: 0, buySweepTimes: 0, sweepTimes: 0 } }, AllItemRequest: { items: [{ itemId: '英雄经验', num: '20' }] }, AllResourceRequest: { list: [] },
  };
  Object.assign(client, { connected: true, protocol, pending: [], watchers: [], readGate: null, readTail: null,
    heldByRead() { return GameClient.prototype.heldByRead.call(this); },
    interleaveRead(work, options) { return GameClient.prototype.interleaveRead.call(this, work, options); },
    async request(name) {
      if (this.heldByRead()) { await this.readGate; return this.request(name); }
      calls.push(name); if (!Object.hasOwn(replies, name)) { unexpected.push(name); throw new Error('非预期请求'); }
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
  const beforeCalls = calls.length, advice = await api('lineup-advice'); assert.equal(advice.status, 200);
  assert.equal(advice.body.trials.state, 'ready');
  assert.equal(advice.body.trials.raids[0].progress.stageLevel, 1);
  assert.equal(advice.body.trials.raids[0].current.source, 'current');
  assert.deepEqual(advice.body.trials.raids[0].options[0].heroes.map(hero => hero.heroId), ['high', 'low']);
  const candidate = advice.body.candidates[0]; assert.deepEqual(candidate.heroes.map(hero => hero.heroId), ['high', 'low']);
  assert.deepEqual(candidate.growth.priority.heroIds, ['low', 'high']); assert.match(candidate.growth.priority.reason, /低等级队员.*等级最低/);
  assert.deepEqual(candidate.growth.steps.map(step => [step.heroId, step.from, step.to, step.exp]), [['low', 1, 3, 20]]);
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
  managed.prepare({ accountId: 'a', transactionId, context: { profile: currentProfile.body, config: getConfig({ allowStale: true }),
    settingsEntry: entry, growthBasis: { reserve: entry.settings.heroes.keepExp, revision: entry.revision, pending: false }, advice: advice.body },
    expected: request, maxExp: null, fingerprint: preview.body.fingerprint, consent: true });
  releaseQueue();
  const blockedQueued = await queuedHero; assert.equal(blockedQueued.status, 400); assert.match(blockedQueued.body.error, /发展方案/);
  const blockedHero = await api('heroes/run', { confirm: true });
  assert.equal(blockedHero.status, 400); assert.match(blockedHero.body.error, /发展方案/);
  const blockedLoop = await api('loop/start', { confirm: true });
  assert.equal(blockedLoop.status, 400); assert.match(blockedLoop.body.error, /发展方案/);
  assert.equal((await api('account-profile')).status, 200, '方案互斥不阻止只读资料');
  assert.equal(calls.length, beforeCalls, '已拦截的旧执行入口不能发游戏请求');
  assert.equal(session.loop.running, false); assert.deepEqual(fs.readFileSync(path.join(directory, 'automation-settings.json')), beforeSettings);
  managed.abort('a', transactionId, { consent: true });
  assert.equal(managed.legacyStatus('a', '1@2').blocked, false, '无写入地取消后恢复旧入口');
  const releasedGuard = await api('loop/task', { confirm: true, key: 'fixture-invalid', enabled: true });
  assert.equal(releasedGuard.status, 400); assert.match(releasedGuard.body.error, /无效的自动任务/, '缓存必须随事务结束失效');
  assert.equal(forbiddenConnections, 0); assert.deepEqual(unexpected, []);
  console.log('培养顺序和旧执行互斥 HTTP 通过：角色与预算、只读访问和零游戏写入');
} finally {
  app.server.closeAllConnections(); await app.close(); assert.equal(path.dirname(directory), root); fs.rmSync(directory, { recursive: true, force: true });
}
