// Isolated real HTTP boundary; fake protocol/client only, never a real game login.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { createDeclaredProtocol } from './fixtures/declared-protocol.mjs';

const directory = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'cw-account-profile-http-'));
process.env.CW_DATA_DIR = directory; process.env.CW_CONFIG_PACK = path.join(directory, 'config.json'); process.env.CW_RESOURCE_DIR = path.join(directory, 'resources');
process.env.CW_PROTO_BUNDLE = path.join(directory, 'no-real-game-protocol.js');
const tables = {
  ModuleOpenCfg: [{ moduleId: '英雄装备', playerLevel: 16 }, { moduleId: '英雄徽章', playerLevel: 16 }, { moduleId: '世界', playerLevel: 20 }, { moduleId: '藏品', playerLevel: 20 }],
  BuildingUnlockCfg: [{ buildingType: '博物馆', buildingId: '1博物馆' }],
  HeroCfg: [{ id: 'captain', name: '测试船长', quality: 'SR', career: '辅助', faction: '海洋' }],
  EquipCfg: [{ id: 'test-gear', name: '备用防具', type: '防具', qualityIndex: 2 }, { id: 'test-weapon', name: '已穿武器', type: '武器', qualityIndex: 2 }],
  EquipAttrCfg: [{ id: 'test-weapon', star: '1', maxLv: 3 }], EquipUpDecomposeCfg: [{ level: 3, upgradeCost: 5 }],
  FormationHeroNumCfg: [{ mainlineStage: 0, heroNum: 3 }],
  FormationTypePositionCfg: [{ id: 1, position: [1, 1] }],
  HeroStrategyFormationCfg: [{ formId: 1, formInfo: '主线测试', heros: [['captain']], heroPos: [['前']], heroStance: [['1,1']] }],
  HeroUpgradeCfg: Array.from({ length: 60 }, (_, index) => ({ level: index + 1, reqPlayerLv: 1, exp: 10 })),
  ResourceCfg: [{ id: 'GOLD', show_name: '金币' }], ItemCfg: [{ id: 'iron', show_name: '铁矿' }],
  TrialRaidCfg: [{ raidId: 2, title: '开放试炼' }, { raidId: 3, title: '未开放试炼' }],
  TrialRaidStageCfg: [{ raidId: 2, stageId: 2001, stageLevel: 1, openLevel: 10 }, { raidId: 3, stageId: 3001, stageLevel: 1, openLevel: 80 }],
};
fs.writeFileSync(process.env.CW_CONFIG_PACK, JSON.stringify(Object.entries(tables).map(([name, data], i) => [i, name, { data }])));
const { PROFILE_GROUPS, PROFILE_READ_REQUESTS } = await import('../src/account-profile.mjs');
const { GameClient } = await import('../src/client.mjs');
const originalConnect = GameClient.prototype.connect; let forbiddenConnections = 0;
GameClient.prototype.connect = async () => { forbiddenConnections++; throw new Error('offline fixture must not log into a game'); };
const { loadStore, saveStore } = await import('../src/accounts.mjs');
const { loadAutomationSettings, saveAutomationSettings } = await import('../src/automation-settings.mjs');
const { beginOrderMaterialSpend, cancelOrderMaterialSpend } = await import('../src/order-reservations.mjs');
const { createConsole } = await import('../src/server.mjs');
const protocol = createDeclaredProtocol(Object.entries(PROFILE_READ_REQUESTS).flat());
const aId = 'profile-http-a', bId = 'profile-http-b', largeId = '9007199254740993';
const accounts = [aId, bId].map((id, index) => ({ id, label: index ? '账号乙' : '账号甲', roleId: index ? '22' : largeId, url: 'ws://fixture.invalid/secret-url', login: { worldId: 12, token: 'secret-token', eworldParams: { openId: 'secret-openid' } }, loginFrameHex: 'secret-frame', automation: { enabled: false, autoStart: false } }));
saveStore({ version: 1, activeId: null, accounts: [] });
const app = createConsole({ port: 0, protocol, resourceUpdates: false });
const base = await app.listen(), gates = new Set();
const page = await fetch(base), version = page.headers.get('x-cw-console-version'); await page.text(); assert(version);
function deferred() { let done; const promise = new Promise(resolve => { done = resolve; }); const gate = { promise, resolve: () => { gates.delete(gate); done(); } }; gates.add(gate); return gate; }
async function until(predicate) { const limit = Date.now() + 6000; while (!predicate()) { assert(Date.now() < limit, 'fixture wait timed out'); await sleep(5); } }
async function api(route, body, account = aId, headers = {}) {
  const url = new URL('/api/' + route, base); if (account !== null) url.searchParams.set('account', account);
  const response = await fetch(url, { headers: { 'x-cw-console-version': version, ...headers }, ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }), signal: AbortSignal.timeout(10000) });
  return { status: response.status, data: await response.json() };
}
const ok = result => { assert.equal(result.status, 200, JSON.stringify(result.data)); return result.data; };
async function finished(taskId, account = aId) {
  let result;
  // Actual polling below is bounded and only observes our fixture HTTP task.
  const deadline = Date.now() + 8000;
  do { result = ok(await api('account-profile/refresh-status?taskId=' + encodeURIComponent(taskId), undefined, account)); if (result.task.status === 'completed' || result.task.status === 'cancelled') return result; assert(Date.now() < deadline, 'task did not settle'); await sleep(5); } while (true);
}
function localFiles() { return Object.fromEntries(['accounts.json', 'automation-settings.json', 'lineup-runtime.json'].map(name => { const file = path.join(directory, name); return [name, fs.existsSync(file) ? fs.readFileSync(file).toString('base64') : null]; })); }
async function ready(account = aId) { const view = ok(await api('account-profile', undefined, account)); if (view.nextRefreshAt > Date.now()) await sleep(view.nextRefreshAt - Date.now() + 10); }
const replies = {
  AllHeroRequest: { heroes: [{ heroId: 'captain', level: 42, star: 3, power: largeId, skillLevels: [2, 3], skinId: 0, equips: [{ uid: '9007199254741002' }], secret: 'secret-hero' }] },
  GetFormationRequest: { formation: { presetId: 1, petUid: '0', heroPositions: [{ heroId: 'captain', pos: { x: 1, y: 1 } }] } },
  MyFormationPresetRequest: { ids: [1, 2] },
  AllItemRequest: { items: [{ itemId: 'iron', num: { low: 1, high: 2097152, unsigned: false } }, { itemId: '英雄经验', num: '100' }, { itemId: '精铁', num: '7' }] },
  AllResourceRequest: { list: [{ res: 1, amount: '9007199254740995' }] },
  MainTaskInfoRequest: { task: { taskId: 1001, progress: '3' } },
  AllAntiqueRequest: { antiques: [{ id: 'test-antique', star: 2 }], suits: [{ id: 1, level: 3 }], masterLv: 4 },
  MyFleetsRequest: { fleets: [{ buildingId: '1远征船', state: 1, durability: 100, maxDura: 200 }] },
  DailyTaskInfoRequest: { dailyTask: [{ id: 1001, progress: 3, targetProgress: 3, rewardClaimed: false }], dailyActivity: 30, weeklyActivity: 50, dailyRewardClaimed: [1], weeklyRewardClaimed: [] },
  WeekInfoRequest: { activityTime: [{ type: 2, period: 2, startTime: 1700000000, endTime: 1700100000 }] },
  MuseumInfoRequest: { exploreStages: [{ stageId: 1, progress: 2 }] },
  OnWaterRequest: { building: [{ buildingId: '1博物馆', level: 3, buildStartTime: 0, buildFinishTime: 0 }] },
  BadgesRequest: { badge: [{ uid: '9007199254741003', badgeId: 'test-badge', level: 3, star: 1, exp: 4 }] },
  EquipsRequest: { equip: [{ uid: '9007199254741001', equipId: 'test-gear', level: 3, star: 1 }, { uid: '9007199254741002', equipId: 'test-weapon', level: 2, star: 1 }] },
  AllPetRequest: { pets: [{ uid: '9007199254740997', petId: 'test-pet', level: 5, star: 2 }] },
  TrialRaidInfoRequest: { raid: { raidId: 2, passedStage: 3, buySweepTimes: 0, sweepTimes: 2 } },
};
function inject(id, playerId) {
  const session = app.sessions.get(id); assert(session, 'settings call explicitly prepares a fixture session');
  const client = new EventEmitter();
  Object.assign(client, { connected: true, protocol, pending: [], watchers: [], readGate: null, readTail: null, sendOrder: 0, requests: [], unexpected: [], options: [], maximumPending: 0, hook: null,
    heldByRead() { return GameClient.prototype.heldByRead.call(this); },
    interleaveRead(work, options) { this.options.push(options); assert.equal(typeof options?.whileCurrent, 'function', 'profile gate needs cancellation-aware lifetime'); return GameClient.prototype.interleaveRead.call(this, work, options); },
    // Exercise the real recursive gate wait, pending entry and timer lifecycle, without a socket.
    request: GameClient.prototype.request,
    send(name, body) {
      this.requests.push({ name, body: structuredClone(body), generation: session.generation, paused: session.paused });
      if (!Object.hasOwn(PROFILE_READ_REQUESTS, name)) { this.unexpected.push(name); throw new Error('profile attempted a write or guessed request'); }
      const entry = this.pending.at(-1); assert(entry, 'request must register before sending');
      assert.equal(entry.responseName, PROFILE_READ_REQUESTS[name]); assert(this.protocol[name] && this.protocol[entry.responseName]);
      assert(this.connected); this.maximumPending = Math.max(this.maximumPending, this.pending.length); assert.equal(this.pending.length, 1, 'shared PromptResponse channel overlapped');
      const settle = (error, reply) => {
        const index = this.pending.indexOf(entry); if (index < 0) return;
        clearTimeout(entry.timer); this.pending.splice(index, 1);
        if (error) entry.reject(error); else entry.resolve(reply);
      };
      Promise.resolve().then(() => this.hook?.(name, body))
        .then(custom => settle(null, custom === undefined ? structuredClone(replies[name]) : custom))
        .catch(error => settle(error));
    },
    stop() { this.connected = false; this.stopping = true; },
    connect() { forbiddenConnections++; throw new Error('fixture login forbidden'); },
    sendWatch(name) { this.unexpected.push(name); throw new Error('profile write forbidden'); },
  });
  Object.assign(session, { client, paused: false, generation: 7, player: { playerId, worldId: 18, guildId: 0, bornWorldId: 12, nickname: '角色' + id, level: 42, mainlineStage: 25, power: largeId, vip: { vipLevel: 3 }, token: 'secret-player' } });
  session.profilePlayerObservation = { player: session.player, at: Date.now() - 120000 };
  return { session, client };
}

try {
  const empty = ok(await api('account-profile', undefined, null)); assert.equal(empty.account, null); assert.equal(empty.snapshot, null); assert.equal(empty.reason.code, 'no_account'); assert.equal(app.sessions.size, 0);
  assert.equal((await api('account-profile/refresh', {}, null)).status, 409); assert.equal(app.sessions.size, 0);
  saveStore({ version: 1, activeId: aId, accounts });
  const before = localFiles(), cache = ok(await api('account-profile'));
  assert.equal(cache.account.id, aId); assert.equal(cache.connected, false); assert.equal(cache.canRefresh, false); assert.equal(app.sessions.size, 0); assert.deepEqual(localFiles(), before);
  assert.equal(ok(await api('account-profile', undefined, null)).account.id, aId);
  for (const selector of ['', 'missing-account']) { const missing = ok(await api('account-profile', undefined, selector)); assert.equal(missing.account, null); assert.equal(missing.snapshot, null); assert.equal((await api('account-profile/refresh', {}, selector)).status, 409); }
  assert.equal((await api('account-profile/refresh', { groups: ['heroes'] })).status, 409); assert.equal(app.sessions.size, 0); assert.deepEqual(localFiles(), before);
  assert.equal((await api('account-profile/refresh-status?taskId=other')).status, 404); assert.equal((await api('account-profile/refresh-status')).status, 400); assert.equal(app.sessions.size, 0);
  const stale = await api('account-profile/refresh', { groups: ['heroes'] }, aId, { 'x-cw-console-version': 'old-version', origin: base });
  assert.equal(stale.status, 409); assert.equal(stale.data.code, 'CLIENT_VERSION_MISMATCH'); assert.equal(typeof stale.data.error, 'string'); assert.equal(app.sessions.size, 0);
  for (const payload of [{ groups: [] }, { groups: ['unknown'] }, { groups: null }, { groups: 'heroes' }, { groups: ['heroes'], confirm: true }, [], null]) { const result = await api('account-profile/refresh', payload); assert.equal(result.status, 400); assert.equal(typeof result.data.error, 'string'); }
  const malformed = await fetch(base + '/api/account-profile/refresh?account=' + aId, { method: 'POST', body: '{', headers: { 'x-cw-console-version': version } }); assert.equal(malformed.status, 400); assert.equal(typeof (await malformed.json()).error, 'string');
  assert.equal(app.sessions.size, 0); assert.deepEqual(localFiles(), before);
  assert.equal(ok(await api('development-plans/saved')).record, null);
  assert.equal(app.sessions.size, 0, '读取空的本地预览不能创建会话');
  assert.equal(fs.existsSync(path.join(directory, 'development-plan-drafts.json')), false, '查看空记录不能创建存储文件');
  const disconnectedPlan = { candidateId: 'a'.repeat(64), snapshotId: 'none', snapshotRevision: 0, settingsRevision: 0, settingsToken: 'b'.repeat(64), maxExp: 0 };
  assert.equal((await api('development-plans/preview', disconnectedPlan)).status, 409);
  assert.equal((await api('development-plans/preview', disconnectedPlan, 'missing-account')).status, 404);
  const stalePlan = await api('development-plans/preview', disconnectedPlan, aId, { 'x-cw-console-version': 'old-version', origin: base });
  assert.equal(stalePlan.status, 409); assert.equal(stalePlan.data.code, 'CLIENT_VERSION_MISMATCH');
  assert.equal(app.sessions.size, 0, '离线预览不能创建会话或触发连接'); assert.deepEqual(localFiles(), before);
  // Only this explicit setup may create sessions; profile GET/POST never does.
  ok(await api('settings')); ok(await api('settings', undefined, bId)); assert.equal(app.sessions.size, 2);
  const a = inject(aId, { low: 1, high: 2097152, unsigned: false }), b = inject(bId, '22');
  const original = { presetId: 1, petUid: '0', heroPositions: [{ heroId: 'old', pos: { x: 0, y: 0 } }] };
  const target = structuredClone(replies.GetFormationRequest.formation);
  fs.writeFileSync(path.join(directory, 'lineup-runtime.json'), JSON.stringify({ version: 1, accounts: { [aId]: { transactionId: 'fixture-pending', phase: 'pending', role: { playerId: largeId, worldId: '18' }, original, target } } }));
  // A new account can review a proposal without saving any advanced switches.
  const defaultFiles = localFiles(); assert.equal(loadAutomationSettings(aId).revision, 0);
  const defaultRead = await api('account-profile/refresh', { groups: ['heroes', 'lineup', 'inventory', 'base', 'museum'] });
  assert.equal(defaultRead.status, 202); await finished(defaultRead.data.taskId);
  const defaultAdvice = ok(await api('lineup-advice'));
  assert.equal(defaultAdvice.candidates[0].development.settingsRevision, 0);
  const defaultBody = { candidateId: defaultAdvice.candidates[0].candidateId, snapshotId: defaultAdvice.snapshotId, snapshotRevision: defaultAdvice.revision,
    settingsRevision: 0, settingsToken: defaultAdvice.candidates[0].development.settingsToken, maxExp: 40 };
  const defaultPreview = await api('development-plans/preview', defaultBody);
  assert.equal(defaultPreview.status, 200, JSON.stringify(defaultPreview.data)); assert.equal(defaultPreview.data.state, 'review_only');
  assert.equal(defaultPreview.data.budget.reserve, 0); assert.equal(loadAutomationSettings(aId).revision, 0);
  const priorCollect = a.session.loop.tasks.collect; a.session.loop.tasks.collect = !priorCollect;
  assert.equal((await api('development-plans/preview', defaultBody)).status, 409, '未保存配置的原生开关变化必须使旧预览失效');
  a.session.loop.tasks.collect = priorCollect;
  assert.deepEqual(localFiles(), defaultFiles, '预览默认配置不得写入设置或账本');
  await ready(); a.client.requests.length = 0;
  const savedSettings = loadAutomationSettings(aId); savedSettings.settings.heroes.keepExp = 20;
  const savedRevision = saveAutomationSettings(aId, savedSettings.settings, { revision: savedSettings.revision }).revision;
  // This fixture writes settings directly, so mirror the server's configured
  // marker before a later restarted server can migrate it asynchronously.
  accounts.find(account => account.id === aId).automation.settingsConfigured = true;
  const configuredStore = loadStore(); configuredStore.accounts.find(account => account.id === aId).automation.settingsConfigured = true; saveStore(configuredStore);
  const pendingFiles = localFiles(), loginTime = a.session.profilePlayerObservation.at;
  const accepted = await api('account-profile/refresh', {}); assert.equal(accepted.status, 202); assert(accepted.data.taskId);
  const complete = await finished(accepted.data.taskId);
  assert.equal(complete.task.status, 'completed'); assert.equal(complete.task.completed, PROFILE_GROUPS.length); assert.equal(complete.snapshot.accountId, aId); assert.equal(complete.identity.playerId, largeId); assert.equal(complete.identity.worldId, '18');
  const groups = complete.snapshot.groups; assert.equal(groups.identity.status, 'stale'); assert.equal(groups.identity.readAt, loginTime); assert.equal(groups.progression.status, 'stale'); assert.equal(groups.progression.data.mainline.observedAt, loginTime);
  assert.equal(groups.heroes.status, 'fresh'); assert.equal(groups.inventory.data.items[0].quantity, largeId); assert.equal(groups.inventory.data.resources[0].quantity, '9007199254740995');
  assert.equal(groups.lineup.data.formation.petUid, '0', 'own zero must remain confirmed no pet over HTTP');
  assert.deepEqual(a.client.requests.map(row => row.name), ['AllHeroRequest', 'GetFormationRequest', 'MyFormationPresetRequest', 'AllPetRequest', 'EquipsRequest', 'BadgesRequest', 'OnWaterRequest', 'MyFleetsRequest', 'AllAntiqueRequest', 'OnWaterRequest', 'MuseumInfoRequest', 'WeekInfoRequest', 'DailyTaskInfoRequest', 'AllItemRequest', 'AllResourceRequest', 'MainTaskInfoRequest', 'TrialRaidInfoRequest']); assert.equal(a.client.maximumPending, 1);
  assert.deepEqual(localFiles(), pendingFiles, 'pure profile read must not restore or alter pending formation, credentials, settings or ledgers'); assert.equal(b.client.requests.length, 0);
  for (const secret of ['secret-token', 'secret-openid', 'secret-frame', 'secret-player', 'secret-hero', 'secret-url']) assert(!JSON.stringify(complete).includes(secret), secret);
  // Proposal is recomputed from the bound account's cached data, with no game or local writes.
  const beforePreviewReads = a.client.requests.length, beforePreviewFiles = localFiles();
  const advice = ok(await api('lineup-advice'));
  assert.equal(advice.candidates.length, 1); assert.match(advice.candidates[0].candidateId, /^[a-f0-9]{64}$/);
  const gearAdvice = advice.candidates[0].equipmentAdvice; assert.equal(gearAdvice.state, 'ready');
  assert.equal(gearAdvice.gaps.length, 2); assert.equal(gearAdvice.suggestions.length, 1);
  assert.equal(gearAdvice.suggestions[0].heroName, '测试船长'); assert.equal(gearAdvice.suggestions[0].slot, '防具');
  assert.equal(gearAdvice.suggestions[0].uid, '9007199254741001', '装备编号必须保留精度');
  const enhancement = advice.candidates[0].equipmentEnhancement; assert.equal(enhancement.state, 'ready');
  assert.equal(enhancement.suggestions.length, 1); assert.equal(enhancement.suggestions[0].name, '已穿武器');
  assert.equal(enhancement.suggestions[0].cost, 5); assert.equal(enhancement.suggestions[0].uid, '9007199254741002');
  const pendingIron = beginOrderMaterialSpend(a.session.player, [{ id: '精铁', have: 7, need: 2 }], '装备材料待确认', { operation: { request: 'EnhanceEquipRequest' } });
  try { const blocked = ok(await api('lineup-advice')).candidates[0].equipmentEnhancement;
    assert.equal(blocked.state, 'waiting'); assert.match(blocked.message, /待确认/); assert.equal(blocked.suggestions.length, 0); }
  finally { cancelOrderMaterialSpend(pendingIron); }
  assert.match(advice.candidates[0].ranking.summary, /上阵 1\/3 人/);
  const previewBody = { candidateId: advice.candidates[0].candidateId, snapshotId: advice.snapshotId, snapshotRevision: advice.revision, settingsRevision: savedRevision, settingsToken: advice.candidates[0].development.settingsToken, maxExp: 40 };
  const preview = await api('development-plans/preview', previewBody);
  assert.equal(preview.status, 200, JSON.stringify(preview.data)); assert.equal(preview.data.state, 'review_only');
  assert.equal(preview.data.accountId, aId); assert.equal(preview.data.roleKey, largeId + '@18');
  assert.equal(preview.data.budget.maxExp, 40); assert.equal(preview.data.budget.reserve, 20); assert.equal(preview.data.budget.estimatedExp, 40);
  assert.equal(preview.data.steps.length, 4); assert.match(preview.data.fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(preview.data.configuration.state, 'mapped'); assert.equal(preview.data.configuration.lineup.previous, '使用当前阵容');
  assert.equal(preview.data.configuration.digestFormat, 'stable-v1');
  assert.equal(preview.data.configuration.lineup.pet, '当前未携带海兽'); assert.equal(preview.data.configuration.proposedSettings, undefined);
  const heroId = advice.candidates[0].heroes[0].heroId;
  const lockedAdvice = ok(await api('lineup-advice?lockedHero=' + encodeURIComponent(heroId)));
  assert.deepEqual(lockedAdvice.lockedHeroIds, [heroId]);
  const lockedBody = { ...previewBody, candidateId: lockedAdvice.candidates[0].candidateId, lockedHeroIds: [heroId] };
  const lockedPreview = await api('development-plans/preview', lockedBody);
  assert.equal(lockedPreview.status, 200); assert.deepEqual(lockedPreview.data.lockedHeroIds, [heroId]);
  assert.notEqual(lockedPreview.data.fingerprint, preview.data.fingerprint);
  assert.equal((await api('development-plans/save', { ...previewBody, fingerprint: lockedPreview.data.fingerprint })).status, 409, '不能用无锁定选择保存锁定方案');
  assert.equal((await api('development-plans/preview', { ...previewBody, lockedHeroIds: [heroId, heroId] })).status, 400);
  assert.equal((await api('lineup-advice?lockedHero=' + encodeURIComponent(heroId) + '&lockedHero=' + encodeURIComponent(heroId))).status, 400);
  const repeatPreview = await api('development-plans/preview', previewBody); assert.equal(repeatPreview.data.fingerprint, preview.data.fingerprint);
  const smallerPreview = await api('development-plans/preview', { ...previewBody, maxExp: 20 });
  assert.equal(smallerPreview.status, 200); assert.equal(smallerPreview.data.budget.estimatedExp, 20);
  assert.notEqual(smallerPreview.data.fingerprint, preview.data.fingerprint, '不同预算不能复用旧方案指纹');
  const duplicateSelector = await fetch(base + '/api/development-plans/preview?account=' + aId + '&account=' + bId,
    { method: 'POST', body: JSON.stringify(previewBody), headers: { 'x-cw-console-version': version } });
  assert.equal(duplicateSelector.status, 400); await duplicateSelector.text();
  const invalidPlanJson = await fetch(base + '/api/development-plans/preview?account=' + aId,
    { method: 'POST', body: '{', headers: { 'x-cw-console-version': version } });
  assert.equal(invalidPlanJson.status, 400); await invalidPlanJson.text();
  for (const secret of ['secret-token', 'secret-openid', 'secret-frame', 'secret-player', 'secret-url']) assert(!JSON.stringify(preview.data).includes(secret), secret);
  assert.equal((await api('development-plans/preview', { ...previewBody, snapshotRevision: previewBody.snapshotRevision + 1 })).status, 409);
  assert.equal((await api('development-plans/preview', { ...previewBody, candidateId: '0'.repeat(64) })).status, 409);
  assert.equal((await api('development-plans/preview', { ...previewBody, maxExp: -1 })).status, 400);
  assert.equal((await api('development-plans/preview', { ...previewBody, extra: true })).status, 400);
  assert.equal((await api('development-plans/preview', previewBody, bId)).status, 409);
  const zeroPreview = await api('development-plans/preview', { ...previewBody, maxExp: 0 });
  assert.equal(zeroPreview.status, 200); assert.equal(zeroPreview.data.state, 'blocked');
  const pendingExp = beginOrderMaterialSpend(a.session.player, [{ id: '英雄经验', have: 100, need: 10 }], '待确认', { operation: { request: 'HeroLevelUpRequest' } });
  try { assert.equal((await api('development-plans/preview', previewBody)).status, 409); }
  finally { cancelOrderMaterialSpend(pendingExp); }
  assert.equal(a.client.requests.length, beforePreviewReads, '方案预览不能查询或操作游戏');
  assert.deepEqual(localFiles(), beforePreviewFiles, '方案预览不能保存配置或账本');
  assert.equal(fs.existsSync(path.join(directory, 'development-plans')), false);
  // Saving a review is explicit, idempotent, account/role-scoped and never authorizes execution.
  const roleQuery = 'development-plans/saved?role=' + encodeURIComponent(largeId + '@18');
  assert.equal(ok(await api(roleQuery)).record, null);
  const saveBody = { ...previewBody, fingerprint: preview.data.fingerprint };
  assert.equal((await api('development-plans/save', { ...saveBody, fingerprint: '0'.repeat(64) })).status, 409);
  assert.equal((await api('development-plans/save', { ...saveBody, extra: true })).status, 400);
  assert.equal((await api('development-plans/save', saveBody, bId)).status, 409);
  assert.equal((await api('development-plans/save', saveBody, aId, { 'x-cw-console-version': 'old-version', origin: base })).status, 409);
  assert.equal(fs.existsSync(path.join(directory, 'development-plan-drafts.json')), false);
  const lockedSaved = ok(await api('development-plans/save', { ...lockedBody, fingerprint: lockedPreview.data.fingerprint })).record;
  assert.deepEqual(lockedSaved.preview.lockedHeroIds, [heroId]);
  assert.equal(ok(await api('development-plans/delete', { id: lockedSaved.id, instance: lockedSaved.instance, confirm: true })).removed, true);
  const storedPlan = ok(await api('development-plans/save', saveBody));
  assert.equal(storedPlan.record.id, preview.data.fingerprint); assert.equal(storedPlan.record.preview.state, 'review_only');
  assert.equal(storedPlan.record.expired, false);
  assert.deepEqual(ok(await api('development-plans/save', saveBody)).record, storedPlan.record);
  assert.deepEqual(ok(await api(roleQuery)).record, storedPlan.record);
  assert.deepEqual(ok(await api('development-plans/saved')).record, storedPlan.record, '尚未连接时可查看属于账号的最近预览');
  const restarted = createConsole({ port: 0, protocol, resourceUpdates: false });
  try {
    await new Promise((resolve, reject) => { restarted.server.once('error', reject); restarted.server.listen(0, '127.0.0.1', resolve); });
    const restartedBase = 'http://127.0.0.1:' + restarted.server.address().port, sessionsBefore = restarted.sessions.size, forbiddenBefore = forbiddenConnections;
    const restored = await fetch(restartedBase + '/api/development-plans/saved?account=' + aId);
    assert.equal(restored.status, 200); assert.deepEqual((await restored.json()).record, storedPlan.record);
    assert.equal(restarted.sessions.size, sessionsBefore, '查看保存记录不能额外创建会话');
    assert.equal(forbiddenConnections, forbiddenBefore, '查看保存记录不能登录游戏');
  } finally { restarted.server.closeAllConnections(); await restarted.close(); }
  assert.equal(ok(await api(roleQuery, undefined, bId)).record, null);
  assert.equal(ok(await api('development-plans/saved?role=22%4018')).record, null);
  assert.equal((await api('development-plans/saved?role=bad')).status, 400);
  const second = ok(await api('development-plans/save', { ...previewBody, maxExp: 20, fingerprint: smallerPreview.data.fingerprint })).record;
  const history = ok(await api('development-plans/history')).records;
  assert.deepEqual(history.map(row => row.id), [second.id, storedPlan.record.id]);
  assert.equal(history[0].estimatedExp, 20); assert.equal(history[0].accountId, aId);
  assert.equal(ok(await api('development-plans/history?role=22%4018')).records.length, 0);
  assert.equal(ok(await api('development-plans/history', undefined, bId)).records.length, 0);
  assert.equal(ok(await api('development-plans/saved-detail?id=' + second.id)).record.id, second.id);
  assert.equal((await api('development-plans/saved-detail?id=' + second.id, undefined, bId)).status, 404);
  const deleteBody = { id: second.id, instance: second.instance, confirm: true };
  assert.equal((await api('development-plans/delete', { ...deleteBody, confirm: false })).status, 400);
  assert.equal((await api('development-plans/delete', deleteBody, aId, { 'x-cw-console-version': 'old-version', origin: base })).status, 409, '旧页面不能删除预览');
  assert.equal(ok(await api('development-plans/saved-detail?id=' + second.id)).record.id, second.id);
  assert.equal((await api('development-plans/delete', { ...deleteBody, instance: '0'.repeat(48) })).status, 409);
  assert.equal(ok(await api('development-plans/delete', deleteBody, bId)).removed, false);
  assert.equal(ok(await api('development-plans/delete', deleteBody)).removed, true);
  assert.equal(ok(await api('development-plans/delete', deleteBody)).removed, false);
  const recreated = ok(await api('development-plans/save', { ...previewBody, maxExp: 20, fingerprint: smallerPreview.data.fingerprint })).record;
  assert.notEqual(recreated.instance, second.instance);
  assert.equal((await api('development-plans/delete', deleteBody)).status, 409, '迟到删除不能删除新保存的记录');
  assert.equal(ok(await api('development-plans/delete', { ...deleteBody, instance: recreated.instance })).removed, true);
  assert.equal(ok(await api('development-plans/history')).records.length, 1);
  const duplicateSavedAccount = await fetch(base + '/api/development-plans/saved?account=' + aId + '&account=' + bId);
  assert.equal(duplicateSavedAccount.status, 400); await duplicateSavedAccount.text();
  const duplicateSavedRole = await fetch(base + '/api/development-plans/saved?account=' + aId + '&role=1%402&role=9%402');
  assert.equal(duplicateSavedRole.status, 400); await duplicateSavedRole.text();
  assert.equal(a.client.requests.length, beforePreviewReads, '保存预览不能读取或操作游戏');
  assert.deepEqual(localFiles(), beforePreviewFiles, '保存预览不能修改账号、设置或阵容');
  assert.equal(a.session.loop.running, false); assert.equal(fs.existsSync(path.join(directory, 'development-plans')), false, '保存不能创建执行账本');
  for (const secret of ['secret-token', 'secret-openid', 'secret-frame', 'secret-player', 'secret-url'])
    assert(!fs.readFileSync(path.join(directory, 'development-plan-drafts.json'), 'utf8').includes(secret), secret);
  const readCount = a.client.requests.length; const unchanged = ok(await api('account-profile')); assert.equal(unchanged.taskId, complete.taskId); assert.equal(a.client.requests.length, readCount); assert.deepEqual(localFiles(), pendingFiles);
  assert.equal((await api('account-profile/refresh-status?taskId=' + complete.taskId, undefined, bId)).status, 404);
  assert.equal((await api('account-profile/refresh', { groups: ['heroes'] })).status, 429);
  a.session.paused = true; const paused = ok(await api('account-profile')); assert.equal(paused.canRefresh, false); assert.equal(paused.reason.code, 'paused'); assert.equal(paused.snapshot.groups.heroes.status, 'stale'); assert(paused.snapshot.groups.heroes.data); assert.equal((await api('account-profile/refresh', { groups: ['heroes'] })).status, 409); assert.equal(a.client.requests.length, readCount); a.session.paused = false;
  a.client.connected = false; assert.equal((await api('account-profile/refresh', { groups: ['heroes'] })).status, 409); assert.equal(forbiddenConnections, 0); a.client.connected = true;

  // HTTP must preserve unknowns from decoded prototypes, not publish fabricated zeros.
  await ready();
  a.client.hook = name => name === 'AllHeroRequest' ? { heroes: [Object.assign(Object.create({ level: 0, star: 0, power: 0, skinId: 0, skillLevels: [] }), { heroId: 'captain' })] }
    : name === 'GetFormationRequest' ? { formation: Object.assign(Object.create({ petUid: 0 }), { presetId: 1, heroPositions: [] }) }
    : name === 'AllItemRequest' ? { items: [Object.assign(Object.create({ num: 0 }), { itemId: 'iron' })] } : undefined;
  const unknownRead = await api('account-profile/refresh', { groups: ['heroes', 'lineup', 'inventory'] }); assert.equal(unknownRead.status, 202);
  const unknown = (await finished(unknownRead.data.taskId)).snapshot.groups;
  assert.equal(unknown.heroes.status, 'fresh'); for (const field of ['level', 'star', 'power', 'skinId', 'skillLevels']) assert.equal(unknown.heroes.data.heroes[0][field], null, field);
  assert.equal(unknown.lineup.status, 'fresh'); assert.equal(unknown.lineup.data.formation.petUid, null);
  assert.equal(unknown.inventory.status, 'failed'); assert.deepEqual(unknown.inventory.data, groups.inventory.data); assert.equal(unknown.inventory.readAt, groups.inventory.readAt);
  a.client.hook = null;

  // Busy loop: use the real GameClient read gate, without a network socket.
  await ready(); const loopGate = deferred(), externalGate = deferred(), externalEntered = deferred(), heroGate = deferred(), heroEntered = deferred();
  a.session.queueTail = loopGate.promise;
  a.client.hook = async name => { if (name === 'MainTaskInfoRequest') { externalEntered.resolve(); await externalGate.promise; } if (name === 'AllHeroRequest') { heroEntered.resolve(); await heroGate.promise; } };
  const externalRead = a.client.request('MainTaskInfoRequest', {}); await externalEntered.promise; const callsBeforeBusy = a.client.requests.length;
  const busy = await api('account-profile/refresh', { groups: ['heroes', 'lineup'] }); assert.equal(busy.status, 202); await until(() => a.client.readGate !== null); assert.equal(a.client.requests.length, callsBeforeBusy, 'profile must await existing PromptResponse');
  const duplicate = await api('account-profile/refresh', { groups: ['heroes'] }); assert.equal(duplicate.status, 200); assert.equal(duplicate.data.taskId, busy.data.taskId); assert.equal(duplicate.data.deduplicated, true);
  assert.equal((await api('account-profile/refresh', { groups: ['inventory'] })).status, 409);
  externalGate.resolve(); await externalRead; await heroEntered.promise; assert(a.client.readGate, 'read gate must remain held while profile request is in flight');
  // Selecting account B is only a UI target change: old A response remains scoped to A.
  saveStore({ version: 1, activeId: bId, accounts }); const selectedB = ok(await api('account-profile', undefined, null)); assert.equal(selectedB.account.id, bId); assert.equal(selectedB.snapshot.groups.heroes.data, null);
  heroGate.resolve(); const busyDone = await finished(busy.data.taskId); assert.equal(busyDone.task.completed, 2); assert.equal(busyDone.snapshot.accountId, aId); assert.equal(a.client.maximumPending, 1); assert(a.client.options.length >= 2);
  loopGate.resolve(); a.session.queueTail = null; a.client.hook = null; saveStore({ version: 1, activeId: aId, accounts });

  const invalidations = [
    ['pause', 'paused', () => { a.session.paused = true; }],
    ['generation', 'session_changed', () => { a.session.generation++; }],
    ['configuration', 'config_changed', () => {
      const file = process.env.CW_CONFIG_PACK, stat = fs.statSync(file);
      fs.utimesSync(file, stat.atime, new Date(stat.mtimeMs + 1000)); // Only our temporary fixture config.
    }],
  ];
  const idle = () => !a.session.queueTail && !a.client.readTail && a.client.readGate === null && a.client.pending.length === 0;
  // An idle-start group must keep its gate between requests and until its own late reply drains.
  // A competing reader is deliberately queued after AllItem but before AllResource.
  for (const [label, code, invalidate] of invalidations) {
    await ready(); await until(idle);
    const old = ok(await api('account-profile')).snapshot.groups.inventory;
    const itemGate = deferred(), resourceGate = deferred(), competitorGate = deferred();
    let itemEntered = false, resourceEntered = false, competitorEntered = false;
    a.client.hook = async name => {
      if (name === 'AllItemRequest') { itemEntered = true; await itemGate.promise; }
      if (name === 'AllResourceRequest') { resourceEntered = true; await resourceGate.promise; }
    };
    const before = a.client.requests.length, generation = a.session.generation;
    const read = await api('account-profile/refresh', { groups: ['inventory'] }); assert.equal(read.status, 202); await until(() => itemEntered);
    const profileGate = a.client.readGate;
    const competitor = GameClient.prototype.interleaveRead.call(a.client, async () => { competitorEntered = true; await competitorGate.promise; });
    itemGate.resolve(); await until(() => resourceEntered || competitorEntered);
    const groupKeptGate = resourceEntered && !competitorEntered;
    invalidate(); const sendsAtInvalidation = a.client.requests.length;
    const cancelled = ok(await api('account-profile/refresh-status?taskId=' + read.data.taskId));
    assert.equal(cancelled.task.status, 'cancelled', label); assert.equal(cancelled.task.reason.code, code, label);
    assert.deepEqual(cancelled.snapshot.groups.inventory.data, old.data, label); assert.equal(cancelled.snapshot.groups.inventory.readAt, old.readAt, label);
    assert.equal((await api('account-profile/refresh', { groups: ['inventory'] })).status, 409, 'cancelled in-flight group must drain: ' + label);
    const gateHeldUntilDrain = profileGate !== null && a.client.readGate === profileGate && !competitorEntered;
    resourceGate.resolve(); competitorGate.resolve(); await competitor; await until(idle);
    assert(groupKeptGate, 'another reader entered between the two group requests: ' + label);
    assert(gateHeldUntilDrain, 'profile released its gate before the in-flight reply drained: ' + label);
    assert.equal(a.client.requests.length, sendsAtInvalidation, 'stale request sent after invalidation: ' + label);
    assert.deepEqual(a.client.requests.slice(before).map(row => row.name), ['AllItemRequest', 'AllResourceRequest'], label);
    assert(a.client.requests.slice(before).every(row => row.generation === generation && !row.paused), label);
    a.session.paused = false; a.client.hook = null;
  }

  // Cancel while queued behind an existing readTail: real request() must never resume a stale send.
  for (const [label, code, invalidate] of invalidations) {
    await ready(); await until(idle); const otherGate = deferred(); let otherEntered = false;
    const otherRead = GameClient.prototype.interleaveRead.call(a.client, async () => { otherEntered = true; await otherGate.promise; });
    await until(() => otherEntered); assert.equal(a.session.queueTail, null, 'case must begin with an empty account queue');
    const before = a.client.requests.length;
    const read = await api('account-profile/refresh', { groups: ['inventory'] }); assert.equal(read.status, 202); await until(() => a.session.queueTail !== null);
    assert.equal(a.client.requests.length, before, label); invalidate();
    const cancelled = ok(await api('account-profile/refresh-status?taskId=' + read.data.taskId));
    assert.equal(cancelled.task.status, 'cancelled', label); assert.equal(cancelled.task.reason.code, code, label);
    assert.equal((await api('account-profile/refresh', { groups: ['inventory'] })).status, 409, 'cancelled queued gate must drain: ' + label);
    otherGate.resolve(); await otherRead; await until(idle);
    assert.equal(a.client.requests.length, before, 'request recursively sent after cancelled gate wait: ' + label);
    a.session.paused = false;
  }

  // A gate waiting for someone else's in-flight request can cancel without waiting for its reply.
  await ready(); await until(idle); const pendingGate = deferred(); let pendingEntered = false;
  a.client.hook = async name => { if (name === 'MainTaskInfoRequest') { pendingEntered = true; await pendingGate.promise; } };
  const pendingRead = a.client.request('MainTaskInfoRequest', {}); await until(() => pendingEntered);
  const beforePending = a.client.requests.length, waiting = await api('account-profile/refresh', { groups: ['heroes'] }); assert.equal(waiting.status, 202);
  await until(() => a.client.readGate !== null); a.session.generation++;
  const waitingCancelled = ok(await api('account-profile/refresh-status?taskId=' + waiting.data.taskId)); assert.equal(waitingCancelled.task.status, 'cancelled');
  await until(() => !a.session.queueTail && !a.client.readTail && a.client.readGate === null);
  assert.equal(a.client.pending.length, 1, 'only the unrelated request remains in flight'); assert.equal(a.client.requests.length, beforePending);
  pendingGate.resolve(); await pendingRead; a.client.hook = null; await until(idle);
  assert.equal(a.client.maximumPending, 1); assert.deepEqual(localFiles(), pendingFiles, 'all guarded reads still leave local account/runtime files untouched');

  // Generation replacement during an in-flight reply must not publish or continue.
  await ready(); const lateGate = deferred(), lateEntered = deferred(); a.client.hook = async name => { if (name === 'AllHeroRequest') { lateEntered.resolve(); await lateGate.promise; } };
  const late = await api('account-profile/refresh', { groups: ['heroes', 'inventory'] }); assert.equal(late.status, 202); await lateEntered.promise; const callsBeforeCancel = a.client.requests.length; a.session.generation++;
  const cancelled = ok(await api('account-profile/refresh-status?taskId=' + late.data.taskId)); assert.equal(cancelled.task.status, 'cancelled'); assert.equal(cancelled.task.completed, 0); assert.equal(cancelled.snapshot.groups.heroes.status, 'stale');
  assert.equal((await api('account-profile/refresh', { groups: ['heroes'] })).status, 409, 'cannot overlap an undrained cancelled reply');
  lateGate.resolve(); await until(() => !a.session.queueTail); a.client.hook = null; assert.equal(a.client.requests.length, callsBeforeCancel);
  assert.equal((await api('account-profile/refresh-status?taskId=' + late.data.taskId, undefined, bId)).status, 404);

  // Neighbor readJob callers remain opt-out: idle uses enqueue, busy uses the ordinary gate,
  // and a client without interleaveRead still queues. This route explicitly skips lineup recovery.
  await until(idle);
  const profileRequest = a.client.request, profileInterleave = a.client.interleaveRead;
  let neighborReads = 0, neighborGates = 0;
  a.client.request = async (name, body, response) => {
    assert.equal(name, 'OnWaterRequest'); assert.equal(response, 'OnWaterResponse'); neighborReads++;
    return { building: [{ buildingId: '1远征船', level: 1, fleet: { formation: null } }] };
  };
  a.client.interleaveRead = function (work, options) {
    assert.equal(options, undefined, 'non-profile caller must not acquire profile-only guard options'); neighborGates++;
    return GameClient.prototype.interleaveRead.call(this, work, options);
  };
  const neighborRoute = 'fleets/current-formation?buildingId=' + encodeURIComponent('1远征船');
  assert.deepEqual(ok(await api(neighborRoute)), { formation: null }); assert.equal(neighborReads, 1); assert.equal(neighborGates, 0);
  const neighborLoop = deferred(); a.session.queueTail = neighborLoop.promise;
  assert.deepEqual(ok(await api(neighborRoute)), { formation: null }); assert.equal(neighborReads, 2); assert.equal(neighborGates, 1);
  assert.equal(a.session.queueTail, neighborLoop.promise, 'busy read must not wait for or replace the loop queue');
  neighborLoop.resolve(); a.session.queueTail = null;
  a.client.interleaveRead = undefined; const fallbackGate = deferred(); a.session.queueTail = fallbackGate.promise;
  let fallbackFinished = false; const fallback = api(neighborRoute).then(result => { fallbackFinished = true; return result; });
  await until(() => a.session.queueTail !== fallbackGate.promise); assert.equal(fallbackFinished, false); assert.equal(neighborReads, 2);
  fallbackGate.resolve(); assert.deepEqual(ok(await fallback), { formation: null }); await until(idle);
  assert.equal(neighborReads, 3); assert.equal(neighborGates, 1);
  a.client.request = profileRequest; a.client.interleaveRead = profileInterleave; assert.deepEqual(localFiles(), pendingFiles);

  // Guild read stays bound to its captured alliance, including a real HTTP/gate race.
  await ready(); a.session.player.guildId = '1001';
  const guildReplies = { GuildInfoRequest: { guild: { guildId: '1001', name: '隔离联盟', level: 2, memberCount: 3 } },
    GuildTechInfoRequest: { tech: [{ techId: 7, level: 2 }] }, SeasonTaskStageRequest: { stage: 1 },
    MyGuildAidRequest: { aids: [{ reqId: '9007199254741011', reqItemId: 'iron', helper: { playerId: 0 } }] },
    GuildAidListRequest: { askItems: [] } };
  a.client.hook = name => guildReplies[name];
  const guildStart = await api('account-profile/refresh', { groups: ['guild'] }); assert.equal(guildStart.status, 202);
  const guildView = await finished(guildStart.data.taskId);
  assert.equal(guildView.snapshot.groups.guild.data.guildId, '1001');
  assert.equal(guildView.snapshot.groups.guild.data.technologies[0].level, 2);
  assert.equal(guildView.snapshot.groups.guild.data.myAids[0].id, '9007199254741011');
  assert.deepEqual(localFiles(), pendingFiles, '联盟资料查询不得修改本地配置、账本或阵容');
  await ready(); let serverGuildReads = 0;
  a.client.hook = name => name === 'GuildInfoRequest'
    ? { guild: { guildId: ++serverGuildReads === 1 ? '1001' : '1003', name: '服务器联盟' } }
    : guildReplies[name];
  const serverChanged = await api('account-profile/refresh', { groups: ['guild'] }); assert.equal(serverChanged.status, 202);
  const serverChangedResult = await finished(serverChanged.data.taskId);
  assert.equal(serverChangedResult.task.status, 'cancelled');
  assert.equal(serverChangedResult.snapshot.groups.guild.data, null, '服务器换联盟时必须清除已有旧缓存');
  assert(!JSON.stringify(serverChangedResult).includes('隔离联盟'));
  assert.equal(a.session.player.guildId, '1001', '此场景中本地会话尚未更新');
  await ready(); a.client.hook = name => guildReplies[name];
  const restoredGuild = await api('account-profile/refresh', { groups: ['guild'] }); assert.equal(restoredGuild.status, 202);
  assert.equal((await finished(restoredGuild.data.taskId)).snapshot.groups.guild.data.guildId, '1001');
  await ready(); const guildGate = deferred(), guildEntered = deferred();
  a.client.hook = async name => { if (name === 'GuildTechInfoRequest') { guildEntered.resolve(); await guildGate.promise; } return guildReplies[name]; };
  const changingGuild = await api('account-profile/refresh', { groups: ['guild'] }); assert.equal(changingGuild.status, 202);
  await guildEntered.promise; a.session.player.guildId = '1003'; guildGate.resolve();
  const changedGuild = await finished(changingGuild.data.taskId);
  assert.equal(changedGuild.task.status, 'cancelled'); assert.equal(changedGuild.snapshot.groups.guild.data, null);
  assert.equal(a.client.requests.at(-1).name, 'GuildTechInfoRequest', '联盟变化后不能继续查询其他分组');
  assert.deepEqual(localFiles(), pendingFiles); a.client.hook = null; a.session.player.guildId = 0;

  saveStore({ version: 1, activeId: bId, accounts: [accounts[1]] }); assert.equal((await api('account-profile/refresh-status?taskId=' + late.data.taskId)).status, 404); const removed = ok(await api('account-profile')); assert.equal(removed.account, null); assert.equal(removed.snapshot, null);
  const bTask = await api('account-profile/refresh', { groups: ['identity'] }, bId); assert.equal(bTask.status, 202); assert((await finished(bTask.data.taskId, bId)).snapshot.groups.identity.data);
  ok(await api('accounts/remove', { id: bId, confirm: true }, bId)); saveStore({ version: 1, activeId: bId, accounts: [accounts[1]] });
  const readded = ok(await api('account-profile', undefined, bId)); assert.equal(readded.snapshot.groups.identity.data, null); assert.equal((await api('account-profile/refresh-status?taskId=' + bTask.data.taskId, undefined, bId)).status, 404, 'real remove route must discard cached tasks even if an id is readded');
  assert.equal(forbiddenConnections, 0); assert.deepEqual(a.client.unexpected, []); assert.deepEqual(b.client.unexpected, []);
  console.log('account-profile HTTP selftest passed: zero-login cache, own-field unknowns, real request/gate idle races, queued cancellation, in-flight drain, default readJob neighbors and account/version guards');
} finally {
  for (const gate of [...gates]) gate.resolve();
  app.server.closeAllConnections(); await app.close(); GameClient.prototype.connect = originalConnect; fs.rmSync(directory, { recursive: true, force: true });
}
