// Run after the lead's UI build. Real profile HTTP/service + isolated game replies; no game login.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { createDeclaredProtocol } from './fixtures/declared-protocol.mjs';

const temporaryRoot = fs.realpathSync(os.tmpdir());
const directory = fs.mkdtempSync(path.join(temporaryRoot, 'cw-account-profile-browser-'));
process.env.CW_DATA_DIR = directory;
process.env.CW_CONFIG_PACK = path.join(directory, 'config.json');
process.env.CW_RESOURCE_DIR = path.join(directory, 'resources');
process.env.CW_PROTO_BUNDLE = path.join(directory, 'no-real-game-protocol.js');
process.env.CW_RESOURCE_AUTO_UPDATE = '0';
const tables = {
  ModuleOpenCfg: [{ moduleId: '英雄装备', playerLevel: 16 }, { moduleId: '英雄徽章', playerLevel: 16 }, { moduleId: '世界', playerLevel: 20 }, { moduleId: '藏品', playerLevel: 20 }, { moduleId: '联盟商船', playerLevel: 18 }],
  BuildingUnlockCfg: [{ buildingType: '博物馆', buildingId: '1博物馆' }],
  HeroCfg: [
    { id: 'a-captain', name: '甲专属船长', quality: 'BLUE', career: '辅助', faction: '海洋', skillNames: ['海浪', '航行'] },
    { id: 'b-captain', name: '乙专属船长', quality: 'SSR', career: '输出', faction: '海洋' },
    { id: 'unknown-hero', name: '未知字段船长' },
  ],
  HeroStrategyFormationCfg: [
    { formId: 1, formInfo: '主线稳健', heros: [['a-captain']], heroPos: [['前']], heroStance: [['1,1']] },
    { formId: 1, formInfo: '备用搭配', heros: [['unknown-hero']], heroPos: [['前']], heroStance: [['1,1']] },
  ],
  FormationTypePositionCfg: [{ id: 1, position: [1, 1] }, { id: 1, position: [2, 1] }, { id: 1, position: [3, 1] }],
  HeroUpgradeCfg: Array.from({ length: 60 }, (_, index) => ({ level: index + 1, reqPlayerLv: 1, exp: 10 })),
  HeroStarCfg: [{ star: 1, maxSkillLevel: [2] }, { star: 3, maxSkillLevel: [3, 3] }, { star: 4, consumeBlue: 3, maxSkillLevel: [4, 4] }],
  HeroSkillUpCfg: [{ quality: 'BLUE', level: 3, costArr: [['iron', 2], ['iron', 3]] }, { quality: 'BLUE', level: 4, costArr: [['iron', 2], ['iron', 4]] }],
  FormationHeroNumCfg: [{ mainlineStage: 0, heroNum: 3 }],
  WeekHeroStarPeriodCfg: [{ periodId: 2, showHero1: 'a-captain', showHero2: 'unknown-hero' }],
  WeekHeroStarRwdCfg: [{ periodId: 2, rwdId: 1, hero1Star: 2, hero2Star: 2 }, { periodId: 2, rwdId: 2, hero1Star: 4, hero2Star: 2 }],
  GuildTechCfg: [{ techId: 7, name: '联盟生产科技' }],
  ResourceCfg: [{ id: 'GOLD', show_name: '金币' }],
  ItemAccessCfg: [{ id: 1, name: '测试招募' }],
  ItemJumpCfg: [{ id: 'a-captain碎片', accessList: [1] }],
  ItemCfg: [{ id: 'iron', show_name: '铁矿' }, { id: 'empty', show_name: '已确认空库存' }, { id: 'a-captain碎片', show_name: '甲专属碎片' }],
  TrialRaidCfg: [{ raidId: 2, title: '开放试炼' }, { raidId: 3, title: '等级未解锁试炼' }, { raidId: 4, title: '条件未知试炼' }],
  TrialRaidStageCfg: [
    { raidId: 2, stageId: 2001, stageLevel: 1, openLevel: 10 },
    { raidId: 3, stageId: 3001, stageLevel: 1, openLevel: 80 },
    { raidId: 4, stageId: 4001, stageLevel: 1 },
  ],
};
fs.writeFileSync(process.env.CW_CONFIG_PACK, JSON.stringify(Object.entries(tables).map(([name, data], i) => [i, name, { data }])));
const { PROFILE_GROUPS, PROFILE_READ_REQUESTS, PROFILE_TTL_MS } = await import('../src/account-profile.mjs');
const { GameClient } = await import('../src/client.mjs');
const { saveStore, loadStore } = await import('../src/accounts.mjs');
const { loadAutomationSettings, saveAutomationSettings } = await import('../src/automation-settings.mjs');
const { beginOrderMaterialSpend, cancelOrderMaterialSpend } = await import('../src/order-reservations.mjs');
const { createConsole } = await import('../src/server.mjs');
const protocol = createDeclaredProtocol(Object.entries(PROFILE_READ_REQUESTS).flat());
const originalConnect = GameClient.prototype.connect;
let forbiddenConnections = 0;
GameClient.prototype.connect = async () => { forbiddenConnections++; throw new Error('资料浏览器验收禁止连接游戏'); };
const exact = { uid: '9007199254740993', power: '9007199254740995', stock: '9007199254740997' };
const accounts = ['a', 'b'].map((id, index) => ({
  id, label: index ? '资料乙账号' : '资料甲账号', roleId: index ? '22' : exact.uid,
  url: 'wss://fixture.invalid/profile-secret-url', loginFrameHex: 'profile-secret-frame',
  login: { worldId: index ? 22 : 12, token: 'profile-secret-token', eworldParams: { openId: 'profile-secret-openid' } },
  lastSeen: { nickname: '同名船长', worldId: index ? 28 : 18, worldName: index ? '乙测试服' : '甲测试服' },
  automation: { enabled: false, autoStart: false },
}));
const endpoint = '/api/account-profile';
const refreshPath = endpoint + '/refresh', statusPath = endpoint + '/refresh-status', previewPath = '/api/development-plans/preview', savePath = '/api/development-plans/save', deletePath = '/api/development-plans/delete';
const output = path.resolve('output/account-profile');
const executablePath = [process.env.CW_BROWSER_TEST_EXECUTABLE, chromium.executablePath(),
  'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium', '/usr/bin/google-chrome',
].find(file => file && fs.existsSync(file));
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
async function until(read, message, timeout = 10000) {
  const deadline = Date.now() + timeout;
  for (;;) { const value = read(); if (value) return value; assert(Date.now() < deadline, typeof message === 'function' ? message() : message); await sleep(10); }
}
async function bounded(promise, message) {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), 10000); })]); }
  finally { clearTimeout(timer); }
}
function localSettings() {
  return Object.fromEntries(['automation-settings.json', 'lineup-runtime.json', 'usage-ledger.json'].map(name => {
    const file = path.join(directory, name); return [name, fs.existsSync(file) ? fs.readFileSync(file).toString('base64') : null];
  }));
}
function installClient(app, id, { manyAids = false } = {}) {
  const session = app.sessions.get(id); assert(session, 'GET settings only prepares the isolated fixture session');
  const client = new EventEmitter(), state = { heroLevel: id === 'a' ? 42 : 52, petUid: '0', failHeroes: false, holdHero: null };
  const starEndTime = Math.floor(Date.now() / 1000) + 50;
  const clientProtocol = { ...protocol };
  if (id === 'b') delete clientProtocol.MyFormationPresetResponse; // Real backend produces unsupported, not a fabricated frontend DTO.
  const player = { playerId: id === 'a' ? { low: 1, high: 2097152, unsigned: false } : '22',
    worldId: id === 'a' ? 18 : 28, guildId: id === 'a' ? '9007199254742000' : 0, bornWorldId: id === 'a' ? 12 : 22, nickname: '同名船长',
    level: state.heroLevel, mainlineStage: id === 'a' ? 25 : 35, power: exact.power, vip: { vipLevel: 3 }, token: 'profile-secret-player' };
  Object.assign(client, { connected: true, protocol: clientProtocol, pending: [], watchers: [], readGate: null, readTail: null,
    calls: [], unexpected: [], maximumPending: 0, freeRecruitTimes: { hero: 0, antique: 0 },
    heldByRead() { return GameClient.prototype.heldByRead.call(this); },
    interleaveRead(work, options) {
      assert.equal(typeof options?.whileCurrent, 'function', 'profile reads must retain cancellation-aware queue ownership');
      return GameClient.prototype.interleaveRead.call(this, work, options);
    },
    async request(name, body, responseName = PROFILE_READ_REQUESTS[name]) {
      if (this.heldByRead()) { await this.readGate; return this.request(name, body, responseName); }
      this.calls.push({ name, body: structuredClone(body) });
      if (!Object.hasOwn(PROFILE_READ_REQUESTS, name)) { this.unexpected.push(name); throw new Error('非资料纯读白名单请求：' + name); }
      assert.equal(responseName, PROFILE_READ_REQUESTS[name]); assert(this.protocol[name] && this.protocol[responseName]);
      assert(this.connected); const marker = {}; this.pending.push(marker);
      this.maximumPending = Math.max(this.maximumPending, this.pending.length);
      assert.equal(this.pending.length, 1, 'shared PromptResponse channel must stay serial');
      try {
        if (name === 'AllHeroRequest') {
          if (state.holdHero) { const hold = state.holdHero; hold.entered.resolve(); await hold.release.promise; }
          if (state.failHeroes) throw new Error('离线夹具英雄读取失败');
          return { heroes: [{ heroId: id + '-captain', level: state.heroLevel, star: 3, power: exact.power, skillLevels: [2, 3], skinId: 0, equips: [{ uid: '9007199254741001' }], secret: 'profile-secret-hero' },
            ...(id === 'a' ? [{ heroId: 'unknown-hero', star: 2 }] : [])] };
        }
        const replies = {
          GetFormationRequest: { formation: { presetId: 1, ...(state.petUid === undefined ? {} : { petUid: state.petUid }), heroPositions: [{ heroId: id + '-captain', pos: { x: 1, y: 1 } }] } },
          MyFormationPresetRequest: { ids: [1, 2] },
          AllItemRequest: { items: [{ itemId: 'iron', num: id === 'a' ? { low: 5, high: 2097152, unsigned: false } : '222' }, { itemId: 'empty', num: '0' }, { itemId: '英雄经验', num: '100' }, ...(id === 'a' ? [{ itemId: 'a-captain碎片', num: '2' }] : [])] },
          AllResourceRequest: { list: [{ res: 1, amount: id === 'a' ? exact.power : '333' }] },
          MainTaskInfoRequest: { task: { taskId: id === 'a' ? 1001 : 1002, progress: '3' } },
          AllAntiqueRequest: { antiques: [{ id: 'test-antique', star: 2 }], suits: [{ id: 1, level: 3 }], masterLv: 4 },
          MyFleetsRequest: { fleets: [{ buildingId: '1远征船', state: 1, durability: 100, maxDura: 200 }] },
          GuildInfoRequest: { guild: { guildId: '9007199254742000', name: '甲测试联盟', level: 7, memberCount: 12, gotWelfareTime: 10, welfarePack: [{ createTime: 20 }] }, myTitle: 2 },
          GuildTechInfoRequest: { tech: [{ techId: 7, level: 3 }] },
          GuildAidListRequest: { askItems: Array.from({ length: manyAids ? 21 : 1 }, (_, index) => ({ reqId: String(9007199254741015n + BigInt(index)), reqItemId: 'iron', asker: { playerId: '22', nickname: index ? '盟友' + index : '离线盟友' }, endTime: 1800000000 })) },
          GuildShipRequest: { period: 3, ship: [{ shipId: 10, type: 3, state: 1, preparedEndTime: 1800000000, mvEndTime: 0, cabin: [{ crewId: 1, player: null, order: [{ id: 'iron', num: 4, type: 0 }] }, { crewId: 2, player: { playerId: '22' } }], reward: { asset: [{ id: 'iron', num: 5, type: 0 }] } }], ownRun: [{ shipId: 11, type: 2, state: 2, mvEndTime: 1800000100 }] },
          SeasonTaskStageRequest: { stage: 2 },
          MyGuildAidRequest: { aids: [{ reqId: '9007199254741011', reqItemId: 'iron', endTime: 1800000000, helper: { playerId: '22' } }] },
          DailyTaskInfoRequest: { dailyTask: [{ id: 1001, progress: 3, targetProgress: 3, rewardClaimed: false }], dailyActivity: 30, weeklyActivity: 50, dailyRewardClaimed: [1], weeklyRewardClaimed: [] },
          WeekInfoRequest: { activityTime: [{ type: 1, period: 2, startTime: 1600000000, endTime: 2000000000 }, { type: 3, period: 2, startTime: 1600000000, endTime: starEndTime }, { type: 5, period: 2, startTime: 1600000000, endTime: 2000000000 }] },
          WeekHeroStarInfoRequest: { gotStage: 1 },
          WeekOrderInfoRequest: { gotRwdId: [1], order: [{ id: '面包', num: 3 }], isGotFinal: false },
          WeekBattlePassInfoRequest: { score: 30, activePay: false, task: [{ taskId: 8, progress: 2, isGot: false }], got: [{ stage: 1, freeGot: true, payGot: false }] },
          MuseumInfoRequest: { exploreStages: [{ stageId: 1, progress: 2 }] },
          OnWaterRequest: { building: [{ buildingId: '1博物馆', level: 3, buildStartTime: 0, buildFinishTime: 0 }] },
          BadgesRequest: { badge: [{ uid: '9007199254741003', badgeId: 'test-badge', level: 3, star: 1, exp: 4 }] },
          EquipsRequest: { equip: [{ uid: '9007199254741001', equipId: 'test-gear', level: 3, star: 1 }] },
          AllPetRequest: { pets: [{ uid: id === 'a' ? '9007199254740997' : '9007199254741997', petId: 'test-pet', level: 5, star: 2 }] },
          TrialRaidInfoRequest: { raid: { raidId: 2, passedStage: 0, buySweepTimes: 0, sweepTimes: 2 } },
        };
        return structuredClone(replies[name]);
      } finally { this.pending.splice(this.pending.indexOf(marker), 1); }
    },
    stop() { this.connected = false; this.stopping = true; },
    connect() { forbiddenConnections++; throw new Error('禁止夹具登录'); },
    send(name) { this.unexpected.push(name); throw new Error('禁止游戏写入：' + name); },
    sendWatch(name) { this.unexpected.push(name); throw new Error('禁止游戏写入：' + name); },
  });
  Object.assign(session, { client, player, paused: false, generation: 7 });
  session.profilePlayerObservation = { player, at: Date.now() - 120000 };
  return { session, client, state, observedAt: session.profilePlayerObservation.at };
}

let browser;
try {
  assert(executablePath, '未找到浏览器；请设置 CW_BROWSER_TEST_EXECUTABLE');
  fs.mkdirSync(output, { recursive: true });
  browser = await chromium.launch({ executablePath, headless: true });
  const allowedWidths = [320, 360, 768, 1440];
  const widths = process.env.CW_PROFILE_TEST_WIDTHS ? process.env.CW_PROFILE_TEST_WIDTHS.split(',').map(Number) : allowedWidths;
  assert(widths.length && new Set(widths).size === widths.length && widths.every(width => allowedWidths.includes(width)), '无效的资料页测试宽度');
  for (const width of widths) {
    let stage = '建立隔离服务', context;
    const previousDrafts = path.join(directory, 'development-plan-drafts.json');
    assert.equal(path.dirname(previousDrafts), directory);
    if (fs.existsSync(previousDrafts)) fs.unlinkSync(previousDrafts); // Each viewport owns its isolated temporary records.
    saveStore({ version: 1, activeId: 'a', accounts: structuredClone(accounts) });
    const existingSettings = loadAutomationSettings('a');
    existingSettings.settings.heroes.keepExp = 20;
    existingSettings.settings.resources.allowDiamonds = true;
    saveAutomationSettings('a', existingSettings.settings, { revision: existingSettings.revision });
    const app = createConsole({ port: 0, protocol, resourceUpdates: false });
    const gates = new Set(), routeJobs = new Set(), clients = new Map();
    const browserRequests = [], profileReplies = [], planReplies = [], serverWrites = [], errors = [], routeErrors = [], external = [];
    let unknownAdviceOnce = false, equipmentAdviceFixture = false;
    try {
      const base = await app.listen(), origin = new URL(base).origin;
      // Setup only: never use this helper to enter, read or refresh the profile under test.
      async function setupGet(name, id) {
        assert(['settings', 'loop'].includes(name));
        const response = await fetch(new URL('/api/' + name + '?account=' + id, base));
        assert.equal(response.status, 200); return response.json();
      }
      const loops = {};
      for (const account of accounts) { await setupGet('settings', account.id); loops[account.id] = await setupGet('loop', account.id); }
      const beforeSettings = localSettings(), beforeAccounts = structuredClone(loadStore().accounts);
      const a = installClient(app, 'a', { manyAids: width === 1440 }); clients.set('a', a);
      a.client.connected = false; // 初始断开，单独验证资料页本身不触发连接或读取。
      app.server.on('request', (request, response) => {
        if (request.method === 'POST') {
          const row = { path: new URL(request.url, base).pathname, status: null }; serverWrites.push(row);
          response.once('finish', () => { row.status = response.statusCode; });
        }
      });
      context = await browser.newContext({ viewport: { width, height: width < 768 ? 900 : 1080 }, reducedMotion: 'reduce' });
      const page = await context.newPage(); page.setDefaultTimeout(10000);
      await page.clock.install({ time: new Date() });
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => {
        const url = new URL(request.url());
        if (url.origin === origin && url.pathname.startsWith('/api/')) browserRequests.push({
          method: request.method(), path: url.pathname, account: url.searchParams.get('account'), taskId: url.searchParams.get('taskId'),
          body: request.method() === 'POST' ? request.postDataJSON() : undefined,
        });
      });
      // Observe the UI's real AbortController; the wrapper delegates fetch unchanged and never supplies data.
      await page.addInitScript(() => {
        const original = window.fetch.bind(window); window.__profileFetchAudit = [];
        window.fetch = (input, init) => {
          const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
          if (url.pathname.startsWith('/api/account-profile') || ['/api/development-plans/preview', '/api/development-plans/save', '/api/development-plans/delete'].includes(url.pathname)) {
            const signal = init?.signal || (input instanceof Request ? input.signal : null);
            const row = { path: url.pathname, account: url.searchParams.get('account'), taskId: url.searchParams.get('taskId'), method: init?.method || 'GET', signal: Boolean(signal), aborted: Boolean(signal?.aborted) };
            window.__profileFetchAudit.push(row); signal?.addEventListener('abort', () => { row.aborted = true; }, { once: true });
          }
          return original(input, init);
        };
      });
      function holdResponse(requestPath, account) {
        const hold = { path: requestPath, account, used: false, entered: deferred(), release: deferred(), done: deferred() };
        gates.add(hold); return hold;
      }
      function holdGame(fixture) {
        const hold = { entered: deferred(), release: deferred() }; gates.add(hold); fixture.state.holdHero = hold; return hold;
      }
      await page.route('**/*', route => {
        const work = (async () => {
          const request = route.request(), url = new URL(request.url());
          if (url.origin !== origin) { external.push(url.origin + url.pathname); await route.abort(); return; }
          const id = url.searchParams.get('account') || loadStore().activeId, fixture = clients.get(id);
          if (url.pathname.startsWith(endpoint)) {
            const response = await route.fetch();
            const row = { path: url.pathname, method: request.method(), account: url.searchParams.get('account'),
              taskId: url.searchParams.get('taskId'), body: request.method() === 'POST' ? request.postDataJSON() : undefined,
              status: response.status(), data: await response.json(), sent: false };
            profileReplies.push(row);
            const hold = [...gates].find(candidate => !candidate.used && candidate.path === row.path && candidate.account === row.account);
            if (hold) { hold.used = true; hold.entered.resolve(row); await hold.release.promise; }
            try { await route.fulfill({ response }); row.sent = true; }
            catch (error) {
              if (hold && /ERR_ABORTED|NS_BINDING_ABORTED/.test(request.failure()?.errorText || '')) row.aborted = true;
              else throw error;
            }
            finally { hold?.done.resolve(); }
            return;
          }
          if (url.pathname === '/api/lineup-advice' && request.method() === 'GET') {
            if (equipmentAdviceFixture) {
              const response = await route.fetch(), data = await response.json(), observedAt = Date.now();
              for (const candidate of data.candidates ?? []) {
                candidate.equipmentAdvice = {
                  state: 'ready', message: '发现 1 个空位，其中 1 项有可核对候选。',
                  heroReadAt: observedAt, equipmentReadAt: observedAt, expiresAt: observedAt + 60000,
                  note: '英雄和装备分开读取；请先核对归属、锁定和职业适配。不会自动穿戴。',
                  suggestions: [{ heroId: 'a-captain', heroName: '甲专属船长', slot: '防具', name: '测试防具', uid: '9007199254741002', star: 1, level: 3 }], gaps: [],
                };
                candidate.equipmentEnhancement = {
                  state: 'ready', message: '按队伍和装备位置顺序估算，每件先提升一级，共用精铁库存。',
                  inventory: '7', inventoryReadAt: observedAt, expiresAt: observedAt + 60000, warnings: [],
                  note: '其他用途的保留量和占用未计入。实际费用、归属和效果需核对，不会自动强化。',
                  suggestions: [{ heroName: '甲专属船长', name: '测试武器', uid: '9007199254741001', from: 2, to: 3, cost: 5 }],
                  shortages: [{ heroName: '甲专属船长', name: '备用装备', uid: '9007199254741003', from: 1, to: 2, missing: '3' }],
                };
              }
              await route.fulfill({ response, json: data }); return;
            }
            if (unknownAdviceOnce) {
              unknownAdviceOnce = false;
              const response = await route.fetch(), data = await response.json();
              for (const candidate of data.candidates ?? []) if (candidate.development) {
                candidate.development.settingsRevision = null; candidate.development.settingsToken = null; candidate.development.state = 'waiting';
              }
              await route.fulfill({ response, json: data }); return;
            }
            const hold = [...gates].find(candidate => !candidate.used && candidate.path === url.pathname && candidate.account === url.searchParams.get('account'));
            if (hold) {
              const response = await route.fetch(); hold.used = true; hold.entered.resolve({ status: response.status() });
              await hold.release.promise;
              try { await route.fulfill({ response }); }
              catch (error) { if (!/ERR_ABORTED|NS_BINDING_ABORTED/.test(request.failure()?.errorText || '')) throw error; }
              finally { hold.done.resolve(); }
              return;
            }
          }
          if ([previewPath, savePath, deletePath].includes(url.pathname) && request.method() === 'POST') {
            const response = await route.fetch();
            const row = { status: response.status(), account: url.searchParams.get('account'), data: await response.json() };
            if (url.pathname === previewPath) planReplies.push(row);
            const hold = [...gates].find(candidate => !candidate.used && candidate.path === url.pathname && candidate.account === row.account);
            if (hold) { hold.used = true; hold.entered.resolve(row); await hold.release.promise; }
            try { await route.fulfill({ response }); }
            catch (error) { if (!hold || !/ERR_ABORTED|NS_BINDING_ABORTED/.test(request.failure()?.errorText || '')) throw error; }
            finally { hold?.done.resolve(); }
            return;
          }
          // Unrelated home widgets have their own game readers. Keep those widgets offline, not the profile APIs.
          if (request.method() === 'GET' && url.pathname === '/api/loop') {
            await route.fulfill({ json: { ...loops[id], connected: Boolean(fixture?.client.connected), paused: Boolean(fixture?.session.paused), running: false } }); return;
          }
          if (request.method() === 'GET' && url.pathname === '/api/overview') {
            const player = fixture ? { nickname: fixture.session.player.nickname, worldId: fixture.session.player.worldId, level: fixture.session.player.level } : null;
            await route.fulfill({ json: { base: { ok: true, connected: Boolean(fixture?.client.connected), paused: Boolean(fixture?.session.paused), player, resources: [], world: [] }, quests: { ok: true, list: [] } } }); return;
          }
         if (request.method() === 'GET' && url.pathname === '/api/dailies') { await route.fulfill({ json: { tasks: [] } }); return; }
          if (request.method() === 'GET' && url.pathname === '/api/world/overview') {
            await route.fulfill({ json: { width: 1, height: 1, scenario: 1, checkedAt: Date.now() / 1000, regions: [], points: [], fleets: [], routes: [], layers: {}, notes: [], owners: [] } }); return;
          }
          await route.continue();
        })();
        routeJobs.add(work);
        return work.catch(error => routeErrors.push(error.message)).finally(() => routeJobs.delete(work));
      });
      const root = page.locator('#account-profile-root');
      const group = key => root.locator('[data-profile-group="' + key + '"]');
      const profileRows = () => browserRequests.filter(row => row.path.startsWith(endpoint));
      const posts = () => profileRows().filter(row => row.method === 'POST');
      const polls = id => profileRows().filter(row => row.path === statusPath && (!id || row.account === id));
      const gameCount = () => [...clients.values()].reduce((count, fixture) => count + fixture.client.calls.length, 0);
      async function accountReady(id) {
        await root.locator('[data-profile-account="' + id + '"]').waitFor();
        await group('identity').waitFor(); assert.equal(await root.locator('[data-profile-group]').count(), PROFILE_GROUPS.length);
      }
      async function cacheByUi(id, action) {
        const start = profileReplies.length, postCount = posts().length, count = gameCount();
        await action();
        const row = await until(() => profileReplies.slice(start).find(item => item.method === 'GET' && item.path === endpoint && item.account === id && item.sent), 'UI did not finish account-bound cache GET');
        assert.equal(row.status, 200); await accountReady(id);
        assert.equal(posts().length, postCount, '查看/进入缓存不得发 POST'); assert.equal(gameCount(), count, '缓存 GET 不得读取游戏');
        return row.data;
      }
      async function openProfile(id) {
        return cacheByUi(id, async () => { await page.locator('.harbor-more').click(); await page.locator('#home-menu .menu-account-profile').click(); });
      }
      async function readCache(id) { return cacheByUi(id, () => root.getByRole('button', { name: '重新查看缓存', exact: true }).click()); }
      async function chooseAccount(id) {
        await page.locator('#account-picker-trigger').click();
        const response = page.waitForResponse(item => item.request().method() === 'POST' && new URL(item.url()).pathname === '/api/accounts/active' && item.request().postDataJSON()?.id === id);
        await page.locator('#account-picker-list').getByRole('option', { name: new RegExp(accounts.find(account => account.id === id).label) }).click();
        const reply = await response; assert.equal(reply.status(), 200); assert.equal((await reply.json()).activeId, id);
      }
      async function switchProfile(id) { return cacheByUi(id, () => chooseAccount(id)); }
      async function expandDetails() {
        const summaries = root.locator('details > summary'); assert(await summaries.count() >= 5, '分组详情必须可按需展开');
        const closed = root.locator('details:not([open]):not([data-profile-protocol-details]) > summary');
        for (let attempt = 0; attempt < 50; attempt++) {
          if (!await closed.count()) return;
          await closed.first().click(); // Re-observe after each click: connection hints may legitimately remount the view.
        }
        assert.equal(await closed.count(), 0, '资料详情应能稳定展开');
      }
      async function startRefresh(id, groups = PROFILE_GROUPS) {
        const button = groups.length === 1 ? root.locator('[data-profile-refresh="' + groups[0] + '"]') : root.locator('#account-profile-refresh');
        assert.equal(await button.innerText(), groups.length === 1 ? '重新读取本组' : '更新全部资料');
        await page.waitForFunction(selector => { const node = document.querySelector(selector); return node && !node.disabled; },
          groups.length === 1 ? '[data-profile-refresh="' + groups[0] + '"]' : '#account-profile-refresh');
        const start = profileReplies.length, before = posts().length;
        if (groups.length === PROFILE_GROUPS.length && id === 'a') await button.dblclick(); else await button.click();
        const row = await until(() => profileReplies.slice(start).find(item => item.method === 'POST' && item.path === refreshPath && item.account === id && item.sent), '显式更新未返回真实 HTTP task');
        assert.equal(row.status, 202, JSON.stringify(row.data)); assert(row.data.taskId);
        assert.deepEqual(row.body.groups || PROFILE_GROUPS, groups); assert.deepEqual(Object.keys(row.body).filter(key => key !== 'groups'), []);
        assert.equal(posts().length, before + 1, '一次显式更新只能发送一次 POST'); return row;
      }
      async function finishRefresh(started) {
        const row = await until(() => profileReplies.find(item => item.sent && item.method === 'GET' && [endpoint, statusPath].includes(item.path) && item.account === started.account && item.data.taskId === started.data.taskId && item.data.task?.status === 'completed'),
          () => 'UI未取得真实task完成态：' + JSON.stringify({ taskId: started.data.taskId, latest: profileReplies.slice(-3).map(item => ({ path: item.path, status: item.status, task: item.data.task, reason: item.data.reason, sent: item.sent })), http: profileRows().slice(-6), errors, routeErrors }));
        assert.equal(row.status, 200);
        for (const key of PROFILE_GROUPS) await root.locator('[data-profile-group="' + key + '"][data-profile-status="' + row.data.snapshot.groups[key].status + '"]').waitFor();
        return row.data;
      }
      async function refresh(id, groups) { return finishRefresh(await startRefresh(id, groups)); }
      async function disabledRefresh() {
        assert(await root.locator('#account-profile-refresh').isDisabled());
        for (const key of PROFILE_GROUPS) assert(await root.locator('[data-profile-refresh="' + key + '"]').isDisabled());
        assert.equal(await root.locator('#account-profile-cache').isDisabled(), false, '暂停/断开仍允许重新查看缓存');
      }
      async function assertAborted(since, requestPath, id) {
        await page.waitForFunction(({ since, requestPath, id }) => window.__profileFetchAudit.slice(since).some(row => row.path === requestPath && row.account === id && row.signal && row.aborted), { since, requestPath, id });
      }
      const auditLength = () => page.evaluate(() => window.__profileFetchAudit.length);
      function report(name) { console.log('通过：' + width + 'px ' + name); }

      stage = 'N01 初始缓存与未知值，不隐式登录或读取';
      await page.goto(base); await page.locator('#account-picker-title').filter({ hasText: /同名船长|资料甲账号/ }).waitFor();
      assert.equal(profileRows().length, 0, '未进入资料页不预取资料');
      const initial = await openProfile('a');
      assert.equal(initial.snapshot.identity, null); assert.equal(initial.snapshot.sessionGeneration, null);
      for (const key of PROFILE_GROUPS) {
        assert.equal(initial.snapshot.groups[key].status, 'pending'); assert.equal(initial.snapshot.groups[key].data, null);
        assert.equal(initial.snapshot.groups[key].source, null); await root.locator('[data-profile-group="' + key + '"][data-profile-status="pending"]').waitFor();
      }
      assert.match(await root.innerText(), /未读取|尚未读取/);
      assert.equal(gameCount(), 0, JSON.stringify({ requests: browserRequests, game: a.client.calls })); assert.equal(forbiddenConnections, 0);
      assert.equal(await root.getByRole('button', { name: /推荐|应用|启动/ }).count(), 0);
      const reloadStart = browserRequests.length; const restored = await cacheByUi('a', () => page.reload());
      assert.equal(restored.snapshot.id, initial.snapshot.id, 'F5/历史恢复只复用已有资料缓存');
      assert.deepEqual(browserRequests.slice(reloadStart).filter(row => ['/api/overview', '/api/world/overview', '/api/dailies'].includes(row.path)), [], '资料页F5不能先激活总览并间接读取游戏');
      const restoreSafePaths = new Set([endpoint, '/api/lineup-advice', '/api/development-plans/saved', '/api/development-plans/history', '/api/development-plans/recovery', '/api/accounts', '/api/events', '/api/loop', '/api/capture', '/api/lineup-presets']);
      assert.deepEqual(browserRequests.slice(reloadStart).filter(row => !restoreSafePaths.has(row.path)), [], 'F5不得旁路到任何非缓存/本地元数据API，即使外壳夹具拦截也判失败');
      assert.equal(posts().length, 0); assert.equal(gameCount(), 0); report(stage);
      a.client.connected = true;
      await page.evaluate(() => refreshAccountStatuses());
      await readCache('a');

      stage = 'N02 显式全组纯读、精确ID和库存、来源与原始时间';
      const full = await refresh('a');
      const guildCard = group('guild'), guildDetail = guildCard.locator('details').first();
      if (!(await guildDetail.evaluate(node => node.open))) await guildDetail.locator('summary').first().click();
      await guildCard.getByText('离线盟友').waitFor();
      const technical = guildCard.locator('[data-profile-protocol-details]');
      assert.equal(await technical.evaluate(node => node.open), false, '原始协议名称默认折叠');
      assert.equal(await technical.locator('dd').first().isVisible(), false);
      assert.equal(await guildCard.getByLabel('联盟商船筛选').count(), 0, '少量新商船记录不显示多余筛选框');
      assert.equal(await guildCard.getByLabel('我的商船记录筛选').count(), 0);
      const memberSearch = guildCard.getByLabel('联盟成员求助筛选');
      if (width === 1440) {
        assert.equal(await memberSearch.count(), 1, '多页成员求助保留筛选');
        await memberSearch.fill('盟友20'); await guildCard.getByText('盟友20', { exact: true }).waitFor();
        assert.equal(await guildCard.getByText('离线盟友', { exact: true }).count(), 0);
        await memberSearch.fill(''); await guildCard.getByText('离线盟友', { exact: true }).waitFor();
      } else assert.equal(await memberSearch.count(), 0, '少量成员求助不显示多余筛选框');
      if (width === 320 || width === 1440) {
        const originalScroll = await page.evaluate(() => scrollY);
        await guildCard.screenshot({ path: path.join(output, 'guild-profile-' + width + '.png'), animations: 'disabled' });
        await page.evaluate(value => scrollTo(0, value), originalScroll);
      }
      await technical.locator('summary').click(); assert.equal(await technical.locator('dd').first().isVisible(), true, '技术详情仍可按需查看');
      assert(profileReplies.some(row => row.path === statusPath && row.account === 'a' && row.data.taskId === full.taskId && row.sent), '显式全组更新必须实际产生账号/task绑定的状态GET');
      assert.deepEqual(a.client.calls.map(call => call.name), ['AllHeroRequest','GetFormationRequest','MyFormationPresetRequest','AllPetRequest','EquipsRequest','BadgesRequest','OnWaterRequest','MyFleetsRequest','AllAntiqueRequest','OnWaterRequest','MuseumInfoRequest','WeekInfoRequest','WeekBattlePassInfoRequest','WeekInfoRequest','WeekHeroStarInfoRequest','AllHeroRequest','WeekInfoRequest','WeekOrderInfoRequest','WeekInfoRequest','GuildInfoRequest','GuildTechInfoRequest','SeasonTaskStageRequest','MyGuildAidRequest','GuildAidListRequest','GuildShipRequest','GuildInfoRequest','DailyTaskInfoRequest','AllItemRequest','AllResourceRequest','MainTaskInfoRequest','TrialRaidInfoRequest']);
      assert.equal(full.snapshot.groups.identity.readAt, a.observedAt); assert.equal(full.snapshot.groups.progression.readAt, a.observedAt);
      assert.equal(full.snapshot.groups.identity.data.playerId, exact.uid); assert.equal(full.snapshot.groups.inventory.data.items[0].quantity, exact.stock);
      assert.equal(full.snapshot.groups.inventory.data.resources[0].quantity, exact.power);
      assert.equal(full.snapshot.groups.inventory.data.reservationStatus, 'not_included');
      await root.getByRole('heading', { name: '主线阵容参考' }).waitFor();
      if (width === 320 || width === 1440) {
        const gameBeforeLock = gameCount();
        const gear = root.getByRole('region', { name: '装备搭配参考' });
        await gear.getByText('部分英雄穿戴尚未确认，不能判断装备是否空闲。').waitFor();
        assert.equal(await gear.getByText(/测试防具/).count(), 0, '归属未知时不能编造装备候选');
        equipmentAdviceFixture = true;
        const lockPanel = root.locator('details').filter({ has: page.locator('summary', { hasText: '指定想保留的英雄' }) });
        await lockPanel.locator('summary').click();
        await lockPanel.getByLabel('甲专属船长').check();
        await lockPanel.getByRole('button', { name: '按所选英雄重新推荐' }).click();
        await root.getByText('已按指定英雄生成主线阵容参考。').waitFor();
        await gear.getByText('发现 1 个空位，其中 1 项有可核对候选。').waitFor();
        await gear.locator('summary').click();
        await gear.getByText(/甲专属船长 · 防具空位：测试防具.*9007199254741002/).waitFor();
        await gear.getByText(/不会自动穿戴/).waitFor();
        await gear.screenshot({ path: path.join(output, 'team-equipment-' + width + '.png'), animations: 'disabled' });
        const enhancement = root.getByRole('region', { name: '装备强化参考' });
        await enhancement.getByText('可核对：甲专属船长的测试武器提升一级，需要 5 精铁。').waitFor();
        await enhancement.locator('summary').click();
        await enhancement.getByText(/甲专属船长 · 测试武器：2 → 3 级，需要 5 精铁/).waitFor();
        await enhancement.getByText(/备用装备：1 → 2 级，还差 3 精铁/).waitFor();
        await enhancement.getByText(/不会自动强化/).waitFor();
        await enhancement.screenshot({ path: path.join(output, 'team-enhancement-' + width + '.png'), animations: 'disabled' });
        await root.getByRole('button', { name: '查看培养方案' }).click();
        await root.getByRole('region', { name: '培养方案预览' }).getByText(/预计使用 80 英雄经验/).waitFor();
        assert.deepEqual(planReplies.at(-1).data.lockedHeroIds, ['a-captain']);
        await lockPanel.screenshot({ path: path.join(output, 'lock-hero-' + width + '.png'), animations: 'disabled' });
        await page.locator('#tabs [data-tab="overview"]').click();
        const lockHome = page.getByRole('region', { name: '账号发展建议' });
        await lockHome.getByRole('button', { name: '查看完整建议' }).waitFor();
        await lockHome.getByText('已保留你指定的英雄。').waitFor();
        await cacheByUi('a', () => lockHome.getByRole('button', { name: '查看完整建议' }).click());
        await lockPanel.locator('summary').click();
        assert.equal(await lockPanel.getByLabel('甲专属船长').isChecked(), true, '离开资料页后保留所选英雄');
        await root.getByText('已按指定英雄生成主线阵容参考。').waitFor();
        equipmentAdviceFixture = false;
        await lockPanel.getByLabel('甲专属船长').uncheck();
        await lockPanel.getByRole('button', { name: '按所选英雄重新推荐' }).click();
        await root.getByText('根据当前资料生成主线阵容参考。').waitFor();
        assert.equal(await root.getByRole('region', { name: '培养方案预览' }).count(), 0, '更改指定英雄须隐藏旧预览');
        assert.equal(gameCount(), gameBeforeLock, '指定英雄及预览不能操作游戏');
        await lockPanel.locator('summary').click();
      }
      const trialAdvice = root.locator('details').filter({ has: page.locator('summary', { hasText: '查看各试炼的阵容参考' }) });
      await trialAdvice.locator('summary').click();
      await trialAdvice.getByText('更新试炼进度后查看各副本参考。').waitFor();
      await trialAdvice.locator('summary').click();
      await root.locator('summary').filter({ hasText: /^首选参考 · 主线稳健/ }).waitFor();
      await root.getByText(/参考依据：上阵 1\/3 人/).first().waitFor();
      await root.getByText('英雄、站位和阵型与当前相同；海兽未纳入对比。').waitFor();
      assert.match(await root.innerText(), /攻略阵容与已拥有英雄/);
      await root.getByRole('heading', { name: '优先培养' }).waitFor();
      assert.match(await root.innerText(), /甲专属船长：42 级 → 50 级，预计需要 80 英雄经验/);
      const skills = root.getByRole('region', { name: '技能材料参考' });
      await skills.getByText(/可核对：甲专属船长「海浪」2 级 → 3 级/).waitFor();
      await skills.locator('summary').click();
      await skills.getByText(/与等级培养分别估算。生成建议时已排除本次会话已知待确认材料/).waitFor();
      await skills.getByText(/甲专属船长「航行」：需要 4 星，当前 3 星/).waitFor();
      if (width === 320 || width === 1440) await skills.screenshot({ path: path.join(output, 'skill-advice-' + width + '.png'), animations: 'disabled' });
      await skills.locator('summary').click();
      const stars = root.getByRole('region', { name: '升星碎片参考' });
      await stars.getByText(/甲专属船长：3 → 4 星.*甲专属碎片 3.*账面还差 1/).waitFor();
      await stars.getByText(/下一星可满足「航行」的已知星级门槛/).waitFor();
      await stars.getByText(/可查找：测试招募；是否消耗资源请先核对/).waitFor();
      const eventTip = stars.getByText(/这一星可满足本期第 2 档的已知星级条件/);
      await eventTip.waitFor();
      const eventClock = await page.evaluate(() => Date.now()), eventExpiry = full.snapshot.groups.activities.data.heroStar.expiresAt;
      assert(eventExpiry > eventClock && eventExpiry < full.snapshot.groups.inventory.expiresAt, '活动结束早于资料过期');
      await page.clock.setSystemTime(eventExpiry + 1);
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await eventTip.waitFor({ state: 'hidden' });
      assert.equal(await stars.isVisible(), true, '仅隐藏过期活动提示，保留升星建议');
      await page.clock.setSystemTime(eventClock);
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await eventTip.waitFor();
      await stars.locator('summary').click();
      await stars.getByText(/不使用万能碎片/).waitFor();
      if (width === 320 || width === 1440) await stars.screenshot({ path: path.join(output, 'star-advice-' + width + '.png'), animations: 'disabled' });
      await stars.locator('summary').click();
      const pendingSkillBook = beginOrderMaterialSpend(a.session.player, [{ id: 'iron', have: 5, need: 1 }], '隔离技能材料', { operation: { request: 'HeroSkillLevelUpRequest' } });
      try {
        const skillBudget = root.locator('details').filter({ has: page.locator('summary', { hasText: '调整这次预览的经验上限' }) });
        if (!(await skillBudget.evaluate(node => node.open))) await skillBudget.locator('summary').click();
        await skillBudget.getByLabel('英雄经验使用上限').fill('1');
        await skillBudget.getByRole('button', { name: '重新估算' }).click();
        await root.getByText('相关材料存在待确认消费，核对后再估算。').waitFor();
      } finally { cancelOrderMaterialSpend(pendingSkillBook); }
      const skillBudget = root.locator('details').filter({ has: page.locator('summary', { hasText: '调整这次预览的经验上限' }) });
      if (!(await skillBudget.evaluate(node => node.open))) await skillBudget.locator('summary').click();
      await skillBudget.getByLabel('英雄经验使用上限').fill('');
      await skillBudget.getByRole('button', { name: '重新估算' }).click();
      await root.getByRole('region', { name: '技能材料参考' }).getByText(/可核对：甲专属船长「海浪」/).waitFor();
      assert.match(await root.innerText(), /读取时的经验保留量：20/);
      const beforeChoicePosts = posts().length, beforeChoiceGame = gameCount();
      const alternate = root.locator('details').filter({ has: page.locator('summary', { hasText: '备用搭配' }) });
      if (!(await alternate.evaluate(node => node.open))) await alternate.locator('summary').click();
      await alternate.getByText(/相比当前阵容，上阵：未知字段船长；下阵：甲专属船长。海兽未纳入对比/).waitFor();
      await alternate.getByRole('button', { name: '查看这套的培养建议' }).click();
      await root.getByText('队员等级尚未确认，请更新英雄资料。').waitFor();
      await root.getByText(/技能参考：当前未找到条件和材料均可核对的技能提升。.*部分队员.*未知/).waitFor();
      const primary = root.locator('details').filter({ has: page.locator('summary', { hasText: /^首选参考 · 主线稳健/ }) });
      await primary.getByRole('button', { name: '查看这套的培养建议' }).click();
      await root.getByText(/甲专属船长：42 级 → 50 级/).waitFor();
      assert.equal(posts().length, beforeChoicePosts, '切换查看的候选不保存设置');
      assert.equal(gameCount(), beforeChoiceGame, '切换候选不读取或操作游戏');
      assert.match(await root.innerText(), /下一步：甲专属船长 升至 51 级，在当前保留量下还需 10 英雄经验/);
      const budget = root.locator('details').filter({ has: page.locator('summary', { hasText: '调整这次预览的经验上限' }) });
      if (!(await budget.evaluate(node => node.open))) await budget.locator('summary').click();
      const budgetInput = budget.getByLabel('英雄经验使用上限');
      await budgetInput.fill('-1'); await budget.getByRole('button', { name: '重新估算' }).click();
      await budget.getByRole('alert').getByText(/非负整数/).waitFor();
      await budgetInput.fill('40'); await budget.getByRole('button', { name: '重新估算' }).click();
      await root.getByText(/甲专属船长：42 级 → 46 级，预计需要 40 英雄经验/).waitFor();
      assert.match(await root.innerText(), /可用于本次预览：40 英雄经验，预计消耗 40/);
      assert.match(await root.innerText(), /在本次预览上限内还需 10 英雄经验/);
      const cappedResponse = await page.evaluate(async () => {
        const valid = await (await fetch('/api/lineup-advice?account=a&maxExp=0')).json();
        const invalid = await Promise.all(['-1', '1.5', '9007199254740992', '1&maxExp=2'].map(value => fetch('/api/lineup-advice?account=a&maxExp=' + value).then(response => response.status)));
        return { valid, invalid };
      });
      assert.equal(cappedResponse.valid.growth.budget, 0); assert.equal(cappedResponse.valid.growth.total, 0);
      assert.deepEqual(cappedResponse.invalid, [400, 400, 400, 400]);
      const beforeManualGame = gameCount(), beforeManualFiles = localSettings();
      if (!(await budget.evaluate(node => node.open))) await budget.locator('summary').click();
      await budgetInput.fill('0'); await budget.getByRole('button', { name: '重新估算' }).click();
      await root.getByText(/本次预览的经验上限不足/).waitFor();
      await root.getByRole('button', { name: '查看培养方案' }).click();
      const manualRegion = root.getByRole('region', { name: '培养方案预览' });
      await manualRegion.getByText(/下一步：甲专属船长「海浪」.*铁矿 2/).waitFor();
      await manualRegion.getByText(/尚未纳入自动托管或可保存的等级预算/).waitFor();
      if (width === 320 || width === 1440) await manualRegion.screenshot({ path: path.join(output, 'manual-plan-' + width + '.png'), animations: 'disabled' });
      assert.equal(await manualRegion.getByRole('button', { name: '保存这份预览' }).count(), 0);
      const manualClock = await page.evaluate(() => Date.now()), manualExpiry = planReplies.at(-1).data.expiresAt;
      assert(Number.isSafeInteger(manualExpiry) && manualExpiry > manualClock);
      await page.clock.setSystemTime(manualExpiry + 1);
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await root.getByText('方案已过期，请重新生成。').waitFor();
      assert.equal(await root.getByRole('region', { name: '培养方案预览' }).count(), 0, '手动参考过期后不能继续显示');
      await page.clock.setSystemTime(manualClock);
      assert.equal(gameCount(), beforeManualGame, '手动核对预览不能读取或操作游戏');
      assert.deepEqual(localSettings(), beforeManualFiles, '手动核对预览不能修改设置');
      if (!(await budget.evaluate(node => node.open))) await budget.locator('summary').click();
      await budgetInput.fill('40'); await budget.getByRole('button', { name: '重新估算' }).click();
      await root.getByText(/甲专属船长：42 级 → 46 级，预计需要 40 英雄经验/).waitFor();
      await page.evaluate(revision => {
        const store = window.cwConsoleStore, state = store.getState(), current = state.gameByAccount.a ?? {};
        store.setState({ gameByAccount: { ...state.gameByAccount, a: { ...current, loop: { ...current.loop, settingsRevision: revision } } } });
      }, loadAutomationSettings('a').revision);
      await page.waitForTimeout(50);
      if (!(await budget.evaluate(node => node.open))) await budget.locator('summary').click();
      const adviceCount = () => browserRequests.filter(row => row.path === '/api/lineup-advice' && row.account === 'a').length;
      const beforeUnknown = adviceCount(); unknownAdviceOnce = true;
      await budgetInput.fill('41'); await budget.getByRole('button', { name: '重新估算' }).click();
      await until(() => adviceCount() >= beforeUnknown + 2, '设置资料暂缺时应重新读取一次建议');
      await page.waitForTimeout(250); assert.equal(adviceCount() - beforeUnknown, 2, '设置资料暂缺不能无限重试');
      const resetBudget = root.locator('details').filter({ has: page.locator('summary', { hasText: '调整这次预览的经验上限' }) });
      if (!(await resetBudget.evaluate(node => node.open))) await resetBudget.locator('summary').click();
      await resetBudget.getByLabel('英雄经验使用上限').fill('');
      const delayedAdvice = holdResponse('/api/lineup-advice', 'a');
      await resetBudget.getByRole('button', { name: '重新估算' }).click();
      assert.equal((await bounded(delayedAdvice.entered.promise, '必须实际发出新预算建议读取')).status, 200);
      assert.equal(await root.getByRole('button', { name: '查看培养方案' }).count(), 0, '新预算建议返回前不能用旧建议生成方案');
      delayedAdvice.release.resolve(); await bounded(delayedAdvice.done.promise, '新预算建议响应没有结束');
      await root.getByText(/甲专属船长：42 级 → 50 级/).waitFor();
      assert.equal(posts().length, beforeChoicePosts, '经验上限预览不保存设置');
      assert.equal(gameCount(), beforeChoiceGame, '经验上限预览不读取或操作游戏');
      const beforePlanFiles = localSettings(), beforePlanGame = gameCount();
      await root.getByRole('button', { name: '查看培养方案' }).click();
      const planRegion = root.getByRole('region', { name: '培养方案预览' });
      try { await planRegion.getByText(/预计使用 80 英雄经验，至少保留 20/).waitFor(); }
      catch (error) { throw new Error('培养预览未显示：' + (await root.innerText()).slice(0, 6000), { cause: error }); }
      assert.match(await planRegion.innerText(), /8 次等级提升/);
      await planRegion.getByText(/后续手动核对：甲专属船长「海浪」.*此项不会随等级方案自动执行/).waitFor();
      await planRegion.getByText(/甲专属船长：42 级 → 50 级，预计 80 英雄经验/).waitFor();
      assert.match(await planRegion.innerText(), /暂不能应用或启动/);
      await planRegion.getByText(/甲专属船长是当前参考队伍的唯一队员/).waitFor();
      await planRegion.getByText(/并非逐级均衡/).waitFor();
      await planRegion.getByText(/主线阵容绑定计划：使用当前阵容 → 推荐主线 · 主线稳健；当前未携带海兽/).waitFor();
      const liveRevisionForRace = loadAutomationSettings('a').revision;
      const updateLiveRevision = value => page.evaluate(revision => {
        const store = window.cwConsoleStore, state = store.getState(), current = state.gameByAccount.a ?? {};
        store.setState({ gameByAccount: { ...state.gameByAccount, a: { ...current, loop: { ...current.loop, settingsRevision: revision } } } });
      }, value);
      await updateLiveRevision(undefined); await page.waitForTimeout(50);
      const sameRevision = holdResponse(previewPath, 'a'), sameRevisionAudit = await auditLength();
      await root.getByRole('button', { name: '查看培养方案' }).click();
      assert.equal((await bounded(sameRevision.entered.promise, '必须真实发出版本到达前的预览请求')).status, 200);
      await updateLiveRevision(liveRevisionForRace); await page.waitForTimeout(100);
      const abortedSame = await page.evaluate(index => window.__profileFetchAudit.slice(index).some(row => row.path === '/api/development-plans/preview' && row.aborted), sameRevisionAudit);
      assert.equal(abortedSame, false, '已确认的相同设置版本到达不能中断正在生成的预览');
      sameRevision.release.resolve(); await bounded(sameRevision.done.promise, '版本到达后的预览响应没有结束');
      await planRegion.getByText(/预计使用 80 英雄经验，至少保留 20/).waitFor();
      await planRegion.getByRole('button', { name: '保存这份预览' }).click();
      await root.getByText('培养预览已保存，尚未应用或启动托管。').waitFor();
      await root.getByText(/已保存的培养预览：主线稳健 · 预计 80 英雄经验/).waitFor();
      const historySection = root.locator('details').filter({ has: page.locator('summary', { hasText: '查看已保存预览' }) }).first();
      if (!(await historySection.evaluate(node => node.open))) await historySection.locator('summary').first().click();
      const savedEntry = historySection.locator('details').first();
      await savedEntry.locator('summary').focus(); await page.keyboard.press('Space');
      await savedEntry.getByText('队伍：甲专属船长').waitFor();
      await savedEntry.getByText('甲专属船长是当前参考队伍的唯一队员。').waitFor();
      await savedEntry.getByText(/保存时的后续手动参考：甲专属船长「海浪」.*此项不会随等级方案自动执行/).waitFor();
      await savedEntry.getByText(/主线阵容绑定计划：使用当前阵容 → 推荐主线 · 主线稳健；当前未携带海兽/).waitFor();
      if (width === 320 || width === 1440) await historySection.screenshot({ path: path.join(output, 'saved-history-' + width + '.png'), animations: 'disabled' });
      await savedEntry.getByText(/预计使用 80 英雄经验，至少保留 20/).waitFor();
      await savedEntry.getByRole('button', { name: '删除这条预览' }).click();
      await savedEntry.getByText('确认删除这条预览？').waitFor();
      await savedEntry.getByRole('button', { name: '取消' }).click();
      await savedEntry.getByRole('button', { name: '删除这条预览' }).click();
      await savedEntry.getByRole('button', { name: '确认删除' }).click();
      await until(() => !(JSON.parse(fs.readFileSync(path.join(directory, 'development-plan-drafts.json'), 'utf8')).accounts.a ?? []).some(row => row.id === planReplies.at(-1).data.fingerprint), '选中的预览没有删除');
      assert.equal(gameCount(), beforePlanGame, '查看和删除保存预览不能操作游戏');
      assert.deepEqual(localSettings(), beforePlanFiles, '删除预览不能修改原配置或执行账本');
      await planRegion.getByRole('button', { name: '保存这份预览' }).click();
      await root.getByText(/已保存的培养预览：主线稳健 · 预计 80 英雄经验/).waitFor();
      const refreshedHistory = root.locator('details').filter({ has: page.locator('summary', { hasText: '查看已保存预览' }) }).first();
      if (!(await refreshedHistory.evaluate(node => node.open))) await refreshedHistory.locator('summary').first().click();
      const removable = refreshedHistory.locator('details').first();
      if (!(await removable.evaluate(node => node.open))) await removable.locator('summary').click();
      await removable.getByRole('button', { name: '删除这条预览' }).click();
      const heldDelete = holdResponse(deletePath, 'a'), deleteAudit = await auditLength();
      await removable.getByRole('button', { name: '确认删除' }).click();
      assert.equal((await bounded(heldDelete.entered.promise, '必须真实发出待切号的删除请求')).status, 200);
      await switchProfile('b'); await assertAborted(deleteAudit, deletePath, 'a'); heldDelete.release.resolve();
      await bounded(heldDelete.done.promise, '迟到删除响应没有结束');
      assert.equal(await root.getByRole('heading', { name: '预览记录' }).count(), 0, '删除响应不能显示到其他账号');
      await switchProfile('a'); await root.getByText(/甲专属船长：42 级 → 50 级/).waitFor();
      await root.getByRole('button', { name: '查看培养方案' }).click();
      await planRegion.getByText(/预计使用 80 英雄经验，至少保留 20/).waitFor();
      await planRegion.getByRole('button', { name: '保存这份预览' }).click();
      await root.getByText(/已保存的培养预览：主线稳健 · 预计 80 英雄经验/).waitFor();
      assert.equal(gameCount(), beforePlanGame, '保存预览不能发送游戏请求');
      assert.deepEqual(localSettings(), beforePlanFiles, '保存预览不能修改已有设置或执行账本');
      const draftFile = path.join(directory, 'development-plan-drafts.json');
      assert(fs.existsSync(draftFile));
      for (const secret of ['profile-secret-token', 'profile-secret-frame', 'profile-secret-openid', 'profile-secret-player'])
        assert(!fs.readFileSync(draftFile, 'utf8').includes(secret));
      const heldSave = holdResponse(savePath, 'a'), saveAudit = await auditLength();
      await planRegion.getByRole('button', { name: '保存这份预览' }).click();
      assert.equal((await bounded(heldSave.entered.promise, '必须真的发出待切号的保存请求')).status, 200);
      await switchProfile('b'); await assertAborted(saveAudit, savePath, 'a'); heldSave.release.resolve();
      await bounded(heldSave.done.promise, '迟到保存响应没有结束');
      assert.equal(await root.getByText(/已保存的培养预览：主线稳健/).count(), 0, '迟到的保存响应不能显示在其他账号');
      await switchProfile('a'); await root.getByText(/已保存的培养预览：主线稳健 · 预计 80 英雄经验/).waitFor();
      await root.getByRole('button', { name: '查看培养方案' }).click();
      await planRegion.getByText(/预计使用 80 英雄经验，至少保留 20/).waitFor();
      const pageTime = await page.evaluate(() => Date.now()), planExpiry = planReplies.at(-1).data.expiresAt;
      assert(Number.isSafeInteger(planExpiry) && planExpiry > pageTime);
      await page.clock.setSystemTime(planExpiry + 1);
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await root.getByText('方案已过期，请重新生成。').waitFor();
      assert.equal(await root.getByRole('region', { name: '培养方案预览' }).count(), 0, '过期方案不能继续显示');
      await page.clock.setSystemTime(pageTime);
      await root.getByRole('button', { name: '查看培养方案' }).click();
      await planRegion.getByText(/预计使用 80 英雄经验，至少保留 20/).waitFor();
      if (width === 320 || width === 1440) await planRegion.screenshot({ path: path.join(output, 'growth-plan-preview-' + width + '.png'), animations: 'disabled' });
      assert.equal(gameCount(), beforePlanGame, '生成方案不查询或操作游戏');
      assert.deepEqual(localSettings(), beforePlanFiles, '生成方案不保存配置或账本');
      assert.equal(fs.existsSync(path.join(directory, 'development-plans')), false);
      const liveRevision = loadAutomationSettings('a').revision;
      assert(Number.isSafeInteger(liveRevision), '需要保存版本以模拟跨窗口变化');
      const updateRevision = updateLiveRevision;
      const adviceBeforeMismatch = browserRequests.filter(row => row.path === '/api/lineup-advice' && row.account === 'a').length;
      await updateRevision(liveRevision + 1);
      await planRegion.waitFor({ state: 'detached' });
      await page.waitForFunction(() => { const button = [...document.querySelectorAll('button')].find(item => item.textContent.trim() === '查看培养方案'); return !button || button.disabled; });
      await page.waitForTimeout(250);
      assert(browserRequests.filter(row => row.path === '/api/lineup-advice' && row.account === 'a').length - adviceBeforeMismatch <= 1, '配置版本冲突不能造成建议无限重试');
      await updateRevision(liveRevision);
      await page.waitForFunction(() => [...document.querySelectorAll('button')].some(button => button.textContent.trim() === '查看培养方案' && !button.disabled));
      await root.getByRole('button', { name: '查看培养方案' }).click();
      await planRegion.getByText(/预计使用 80 英雄经验，至少保留 20/).waitFor();
      const delayedSettings = holdResponse(previewPath, 'a'), settingsAudit = await auditLength();
      await root.getByRole('button', { name: '查看培养方案' }).click();
      assert.equal((await bounded(delayedSettings.entered.promise, '必须真实发出配置变化前的预览')).status, 200);
      await updateRevision(liveRevision + 1); await assertAborted(settingsAudit, previewPath, 'a');
      delayedSettings.release.resolve(); await bounded(delayedSettings.done.promise, '配置变化后的旧预览没有结束');
      assert.equal(await root.getByRole('region', { name: '培养方案预览' }).count(), 0, '配置变化后迟到预览不能显示');
      await updateRevision(liveRevision);
      await page.waitForFunction(() => [...document.querySelectorAll('button')].some(button => button.textContent.trim() === '查看培养方案' && !button.disabled));
      await root.getByRole('button', { name: '查看培养方案' }).click();
      await planRegion.getByText(/预计使用 80 英雄经验，至少保留 20/).waitFor();
      const delayedSelection = holdResponse(previewPath, 'a'), selectionAudit = await auditLength();
      await root.getByRole('button', { name: '查看培养方案' }).click();
      assert.equal((await bounded(delayedSelection.entered.promise, '必须真的发出待切换队伍的方案请求')).status, 200);
      if (!(await alternate.evaluate(node => node.open))) await alternate.locator('summary').click();
      await alternate.getByRole('button', { name: '查看这套的培养建议' }).click();
      await root.getByText('队员等级尚未确认，请更新英雄资料。').waitFor();
      await assertAborted(selectionAudit, previewPath, 'a'); delayedSelection.release.resolve();
      await bounded(delayedSelection.done.promise, '迟到的旧队伍方案响应没有结束');
      assert.equal(await root.getByRole('region', { name: '培养方案预览' }).count(), 0, '换队伍立即隐藏旧方案');
      await root.getByRole('button', { name: '查看培养方案' }).click();
      await root.getByRole('region', { name: '培养方案预览' }).getByText('队员等级尚未确认，请更新英雄资料。').waitFor();
      assert.equal(gameCount(), beforePlanGame, '资料不足的方案预览也不能操作游戏');
      await primary.getByRole('button', { name: '查看这套的培养建议' }).click();
      await root.getByText(/甲专属船长：42 级 → 50 级/).waitFor();
      const delayedPlan = holdResponse(previewPath, 'a'), delayedAudit = await auditLength();
      await root.getByRole('button', { name: '查看培养方案' }).click();
      const delayedPlanRow = await bounded(delayedPlan.entered.promise, '必须真的发出旧账号方案预览');
      assert.equal(delayedPlanRow.status, 200); assert.equal(delayedPlanRow.account, 'a');
      await switchProfile('b'); await assertAborted(delayedAudit, previewPath, 'a'); delayedPlan.release.resolve();
      assert.equal(await root.getByText(/已保存的培养预览：主线稳健/).count(), 0, '切换账号不能显示其他角色保存的方案');
      await bounded(delayedPlan.done.promise, '迟到方案响应没有完成释放');
      assert.equal(await root.getByRole('region', { name: '培养方案预览' }).count(), 0, '旧账号方案不能显示在新账号');
      await switchProfile('a'); await root.getByText(/甲专属船长：42 级 → 50 级/).waitFor();
      await root.getByText(/已保存的培养预览：主线稳健 · 预计 80 英雄经验/).waitFor();
      const development = root.locator('details').filter({ has: page.locator('summary', { hasText: '查看托管前需要调整什么' }) });
      if (!(await development.evaluate(node => node.open))) await development.locator('summary').click();
      await development.getByText(/以下是按当前建议推算的配置变化/).waitFor();
      assert.match(await development.innerText(), /培养英雄名单：无 → 甲专属船长/);
      assert.match(await development.innerText(), /累计经验额度的执行保护尚未接入/);
      assert.match(await development.innerText(), /当前配置允许使用钻石/);
      assert.match(await development.innerText(), /需先接入逐步执行控制/);
      assert.match(await development.innerText(), /不会更改设置、阵容或启动托管/);
      if (width === 320 || width === 1440) await development.screenshot({ path: path.join(output, 'development-preview-' + width + '.png') });
      assert.equal(posts().length, beforeChoicePosts); assert.equal(gameCount(), beforeChoiceGame);
      const pendingExp = beginOrderMaterialSpend(a.session.player, [{ id: '英雄经验', have: 100, need: 10 }], '测试待确认', { operation: { request: 'HeroLevelUpRequest' } });
      try {
        const pendingAdvice = await page.evaluate(async () => (await fetch('/api/lineup-advice?account=a')).json());
        assert.match(pendingAdvice.growth.message, /尚待确认/);
        assert.deepEqual(pendingAdvice.growth.steps, []);
      } finally { cancelOrderMaterialSpend(pendingExp); }
      const homeWrites = serverWrites.length, homeGameReads = gameCount();
      await page.locator('#tabs [data-tab="overview"]').click();
      const homeAdvice = page.getByRole('region', { name: '账号发展建议' });
      await homeAdvice.getByText(/主线阵容参考：甲专属船长/).waitFor();
      await homeAdvice.getByText(/下一步参考：甲专属船长：42 → 50 级，预计需要 80 英雄经验/).waitFor();
      if (width === 320 || width === 1440) await page.screenshot({ path: path.join(output, 'home-development-' + width + '.png'), animations: 'disabled' });
      const returned = await cacheByUi('a', () => homeAdvice.getByRole('button', { name: '查看完整建议' }).click());
      for (const key of PROFILE_GROUPS) await root.locator('[data-profile-group="' + key + '"][data-profile-status="' + returned.snapshot.groups[key].status + '"]').waitFor();
      await expandDetails();
      assert.equal(serverWrites.length, homeWrites, '查看首页建议和返回资料不写入配置或游戏');
      assert.equal(gameCount(), homeGameReads, '首页建议只使用已读取的缓存');
      if (width === 320 || width === 1440) {
        const position = await page.evaluate(() => scrollY);
        try { await root.getByRole('heading', { name: '主线阵容参考' }).scrollIntoViewIfNeeded(); }
        catch (error) {
          if (!String(error.message).includes('not attached')) throw error;
          await root.getByRole('heading', { name: '主线阵容参考' }).scrollIntoViewIfNeeded();
        }
        await page.screenshot({ path: path.join(output, 'lineup-advice-' + width + '.png'), animations: 'disabled' });
        await page.evaluate(y => scrollTo(0, y), position);
      }
      assert.match(await group('heroes').innerText(), /test-gear.*9007199254741001/);
      assert.equal(full.snapshot.groups.guild.data.guildId, '9007199254742000');
      assert.match(await group('guild').innerText(), /甲测试联盟/);
      assert.match(await group('guild').innerText(), /联盟生产科技/);
      assert.match(await group('guild').innerText(), /已有援助/);
      assert.match(await group('guild').innerText(), /离线盟友/);
      assert.match(await group('guild').innerText(), /红船/);
      assert.match(await group('guild').innerText(), /舱位需求/);
      assert.match(await group('guild').innerText(), /铁矿 × 4/);
      assert.equal(full.snapshot.groups.guild.data.ships[0].occupiedCount, 1);
      assert.equal(full.snapshot.groups.guild.data.ownShips[0].occupiedCount, null);
      assert.equal(full.snapshot.groups.guild.data.welfareCount, 1);
      assert.equal(full.snapshot.groups.activities.data.weekOrder.materials[0].quantity, '3');
      assert.match(await group('activities').innerText(), /面包/);
      assert.equal(full.snapshot.groups.activities.data.battlePass.tasks[0].claimed, false);
      assert.equal(full.snapshot.groups.activities.data.battlePass.rewards[0].freeClaimed, true);
      assert.match(await group('activities').innerText(), /本期积分 30/);
      assert.equal(full.snapshot.groups.activities.data.heroStar.claimedStage, 1);
      assert.deepEqual(full.snapshot.groups.activities.data.heroStar.next.stars, [4, 2]);
      assert.match(await group('activities').innerText(), /英雄升星活动/);
      assert.match(await group('activities').innerText(), /未知字段船长/);
      assert.match(await group('activities').innerText(), /甲专属船长/);
      assert.match(await group('activities').innerText(), /下一档：第 2 档/);
      assert.match(await group('activities').innerText(), /甲专属船长：当前 3 星，下一档需 4 星/);
      assert.doesNotMatch(await group('activities').innerText(), /升星活动英雄筛选/);
      if (width === 320 || width === 1440) {
        const originalScroll = await page.evaluate(() => scrollY);
        await group('activities').getByText(/甲专属船长：当前 3 星，下一档需 4 星/).scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(output, 'hero-star-activity-' + width + '.png'), animations: 'disabled' });
        await page.evaluate(value => scrollTo(0, value), originalScroll);
        await expandDetails();
      }
      assert.match(await group('activities').innerText(), /已领取/);
      assert.equal(full.snapshot.groups.lineup.data.formation.petUid, '0');
      assert.equal(full.snapshot.groups.pets.data.pets[0].uid, '9007199254740997');
      assert.match(await group('pets').innerText(), /9007199254740997/);
      assert.equal(await group('lineup').locator('dl > div').filter({ has: page.locator('dt', { hasText: /^海兽 UID$/ }) }).locator('dd').innerText(), '未携带', '协议明确0才表示未携带');
      assert.equal(full.snapshot.groups.heroes.data.heroes[1].level, null); assert.equal(full.snapshot.groups.heroes.data.heroes[1].power, null);
      assert.equal(full.snapshot.groups.progression.data.trials.find(row => row.raidId === 3).status, 'locked');
      assert.equal(full.snapshot.groups.progression.data.trials.find(row => row.raidId === 4).status, 'unsupported');
      assert.equal(a.client.calls.filter(call => call.name === 'TrialRaidInfoRequest').length, 1, '未解锁/门槛未知试炼不得猜测查询');
      assert.match(await group('identity').innerText(), new RegExp(exact.uid));
      assert.match(await group('inventory').innerText(), new RegExp(exact.stock)); assert.match(await group('inventory').innerText(), new RegExp(exact.power));
      assert.match(await group('inventory').innerText(), /不.{0,6}(可用余额|可消费|可花费)|未.{0,6}(预留|占用)/);
     assert.match(await group('heroes').innerText(), /未知/); assert.match(await group('progression').innerText(), /未解锁|80.*级/);
      const unknownCells = await group('heroes').locator('tbody tr').filter({ hasText: '未知字段船长' }).locator('td').allTextContents();
      assert.deepEqual(unknownCells.slice(1), ['未知 / 2', '未知', '未知', '未知 / 未知 / 未知', '未知', '未知', '未知'], '缺失字段逐格未知，已知星级保留原值');
      const ironCell = group('inventory').locator('tbody tr').filter({ hasText: 'iron' }).locator('td').last();
      await ironCell.scrollIntoViewIfNeeded();
      assert.equal(await ironCell.innerText(), exact.stock, '库存必须保留原始精确十进制字串');
      assert.equal(await group('inventory').locator('tbody tr').filter({ hasText: '已确认空库存' }).locator('td').last().innerText(), '0', '已确认零与未知应明确区分');
      assert.equal(await group('identity').locator('[data-profile-read-at]').getAttribute('data-profile-read-at'), String(a.observedAt));
      for (const key of PROFILE_GROUPS) { const text = await group(key).innerText(); assert.match(text, /来源/); assert.match(text, /采集时间/); const technicalText = await group(key).locator('[data-profile-protocol-details]').textContent(); assert.match(technicalText, /来源请求窗口/); }
      assert.match(await group('identity').innerText(), /过期|较旧/);
      assert.doesNotMatch(await root.innerText(), /profile-secret|fixture[.]invalid/); report(stage);

      stage = 'N03 单组失败保留旧值与原时间，按组重试不串读';
      const originalHero = structuredClone(full.snapshot.groups.heroes), originalInventory = structuredClone(full.snapshot.groups.inventory);
      a.state.failHeroes = true; const beforeFailure = a.client.calls.length;
      const failed = await refresh('a', ['heroes']);
      assert.deepEqual(a.client.calls.slice(beforeFailure).map(call => call.name), ['AllHeroRequest']);
      assert.equal(failed.snapshot.groups.heroes.status, 'failed'); assert.deepEqual(failed.snapshot.groups.heroes.data, originalHero.data);
      assert.equal(failed.snapshot.groups.heroes.readAt, originalHero.readAt); assert.deepEqual(failed.snapshot.groups.heroes.source, originalHero.source);
      assert.deepEqual(failed.snapshot.groups.inventory, originalInventory);
      await expandDetails(); assert.match(await group('heroes').innerText(), /读取失败/); assert.match(await group('heroes').innerText(), /旧|保留|上次/);
      assert.match(await group('heroes').innerText(), /甲专属船长/);
      a.state.failHeroes = false; a.state.heroLevel = 43; const beforeRetry = a.client.calls.length;
      const retried = await refresh('a', ['heroes']);
      assert.deepEqual(a.client.calls.slice(beforeRetry).map(call => call.name), ['AllHeroRequest']);
      assert.equal(retried.snapshot.groups.heroes.data.heroes[0].level, 43); assert(retried.snapshot.groups.heroes.readAt > originalHero.readAt);
      assert.deepEqual(retried.snapshot.groups.inventory, originalInventory);
      a.state.petUid = undefined; const beforeAbsentPet = a.client.calls.length; const absentPet = await refresh('a', ['lineup']);
      assert.deepEqual(a.client.calls.slice(beforeAbsentPet).map(call => call.name), ['GetFormationRequest', 'MyFormationPresetRequest']);
      assert.equal(absentPet.snapshot.groups.lineup.data.formation.petUid, null); await expandDetails();
      assert.equal(await group('lineup').locator('dl > div').filter({ has: page.locator('dt', { hasText: /^海兽 UID$/ }) }).locator('dd').innerText(), '未知', '缺失海兽字段不能伪装成未携带');
      const beforeUnknownPetPreview = gameCount();
      await root.getByRole('button', { name: '查看培养方案' }).click();
      await root.getByText('阵容绑定待核对：当前海兽未确认，暂不能生成阵容绑定。').waitFor();
      assert.equal(gameCount(), beforeUnknownPetPreview, '海兽未知时的配置映射不能触发游戏请求');
      assert.deepEqual(absentPet.snapshot.groups.inventory, originalInventory); report(stage);

      stage = 'N04 账号隔离、断开/暂停、缺协议与真实迟到缓存GET';
      a.session.paused = true; const paused = await readCache('a'); assert.equal(paused.reason.code, 'paused'); await disabledRefresh();
      assert.match(await root.innerText(), /已暂停/); assert.equal(paused.snapshot.groups.heroes.data.heroes[0].level, 43);
      await root.getByRole('heading', { name: '已保存的培养预览' }).waitFor();
      const oldPlayer = a.session.player; a.session.player = null;
      try {
        await readCache('a');
        await root.getByText('当前角色尚未核对，连接后再确认这份预览是否属于当前角色。').waitFor();
        assert.match(await root.innerText(), /尚未应用配置或启动托管/);
      } finally { a.session.player = oldPlayer; }
      await readCache('a');
      a.session.paused = false; a.client.connected = false; const disconnected = await readCache('a');
      assert.equal(disconnected.reason.code, 'disconnected'); await disabledRefresh(); assert.match(await root.innerText(), /尚未连接|未连接/);
      a.client.connected = true; await readCache('a');
      const bEmpty = await switchProfile('b'); assert.equal(bEmpty.connected, false); assert.equal(bEmpty.snapshot.groups.heroes.data, null);
      await disabledRefresh(); assert.doesNotMatch(await root.innerText(), /甲专属船长|9007199254740993|9007199254740997/);
      assert.equal(await root.getByRole('heading', { name: '已保存的培养预览' }).count(), 0, '另一个账号不能看到旧账号保存的方案');
      const b = installClient(app, 'b'); clients.set('b', b);
      // Synchronize the real shell status after changing the fixture connection, before opening details.
      await page.waitForFunction(() => document.getElementById('busy')?.textContent === '已连接 · 未挂机');
      await readCache('b'); const bFull = await refresh('b'); await expandDetails();
      assert.equal(bFull.snapshot.groups.lineup.status, 'unsupported'); assert.equal(bFull.snapshot.groups.lineup.data, null);
      assert.equal(bFull.snapshot.groups.inventory.data.items[0].quantity, '222'); assert.match(await group('lineup').innerText(), /不支持|协议/);
      assert.equal(b.client.calls.some(call => call.name === 'GetFormationRequest' || call.name === 'MyFormationPresetRequest'), false);
      assert.match(await group('heroes').innerText(), /乙专属船长/); assert.doesNotMatch(await group('heroes').innerText(), /甲专属船长/);
      assert.doesNotMatch(await root.innerText(), /9007199254740993|9007199254740997/);
      assert.equal(bFull.snapshot.groups.activities.data.heroStar.heroes[0].owned, false, '共同活动英雄不代表属于当前账号');
      await switchProfile('a'); const late = holdResponse(endpoint, 'a'), lateAudit = await auditLength();
      await root.locator('#account-profile-cache').click(); const lateRow = await bounded(late.entered.promise, '必须真的触发甲缓存GET后才能测试迟到隔离');
      assert.equal(lateRow.status, 200); assert.equal(lateRow.data.account.id, 'a'); assert.equal(lateRow.data.snapshot.groups.inventory.data.items[0].quantity, exact.stock);
      await switchProfile('b'); await assertAborted(lateAudit, endpoint, 'a'); late.release.resolve(); await bounded(late.done.promise, '迟到缓存响应没有完成释放');
      await expandDetails(); assert.match(await group('heroes').innerText(), /乙专属船长/);
      assert.doesNotMatch(await group('heroes').innerText(), /甲专属船长/);
      assert.doesNotMatch(await root.innerText(), /9007199254740993|9007199254740997/);
      assert.equal(await root.locator('[data-profile-account="b"]').count(), 1); report(stage);

      stage = 'N05 在途任务切号/离页终止轮询，重入仅GET且不重复POST';
      await switchProfile('a');
      for (const departure of ['account', 'page', 'visibility']) {
        let cover, simulatedVisibility = false;
        const heldGame = holdGame(a), heldStatus = holdResponse(statusPath, 'a'), audit = await auditLength();
        const started = await startRefresh('a', ['heroes']); await bounded(heldGame.entered.promise, '读取任务未进入真实假客户端');
        const inFlight = await bounded(heldStatus.entered.promise, 'UI必须真的发起status轮询，不能用空等待冒充');
        assert.equal(inFlight.status, 200); assert.equal(inFlight.data.taskId, started.data.taskId);
        assert(['pending', 'running'].includes(inFlight.data.task.status));
        const activeStatus = await page.evaluate(({ audit, taskId }) => window.__profileFetchAudit.slice(audit).findLast(row => row.taskId === taskId), { audit, taskId: started.data.taskId });
        assert(activeStatus?.signal && !activeStatus.aborted, '离开前必须确有未被取消的在途status GET');
        const pollCount = polls('a').length, postCount = posts().length, trafficCount = profileRows().length;
        if (departure === 'account') await switchProfile('b');
        else if (departure === 'page') { await page.locator('#tabs [data-tab="overview"]').click(); await root.locator('[data-profile-account]').waitFor({ state: 'detached' }); }
        else {
          cover = await context.newPage(); await cover.bringToFront();
          if (!await page.evaluate(() => document.hidden)) {
            simulatedVisibility = true;
            await page.evaluate(() => {
              Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
              Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
              document.dispatchEvent(new Event('visibilitychange'));
            });
          }
          await root.locator('[data-profile-account]').waitFor({ state: 'detached' });
          console.log('证据：' + width + 'px 可见性回归=' + (simulatedVisibility ? '模拟Page Visibility事件（headless多tab仍报告visible）' : '实际多tab前后台切换'));
        }
        await assertAborted(audit, statusPath, 'a'); heldStatus.release.resolve(); await bounded(heldStatus.done.promise, '迟到status响应未释放');
        await page.waitForTimeout(1700);
        if (departure === 'page') assert(polls('a').slice(pollCount).every(row => row.taskId === started.data.taskId), '首页只能跟踪已有资料任务');
        else assert.equal(polls('a').length, pollCount, '切号或隐藏后必须停止旧账号轮询');
        assert.equal(posts().length, postCount, '已有读取进行中不能重复创建任务');
        if (departure === 'visibility') assert.equal(profileRows().length, trafficCount, 'document.hidden期间不能新增资料HTTP请求');
        if (departure === 'account') await switchProfile('a');
        else if (departure === 'page') await openProfile('a');
        else {
          await cacheByUi('a', async () => {
            await page.bringToFront();
            if (simulatedVisibility) await page.evaluate(() => { delete document.hidden; delete document.visibilityState; document.dispatchEvent(new Event('visibilitychange')); });
          });
          await cover.close();
        }
        const gameBeforeReentry = gameCount();
        await page.waitForTimeout(1700); assert.equal(posts().length, postCount, '重入只能GET已有缓存/任务，不重复POST');
        assert.equal(gameCount(), gameBeforeReentry, '重入不能新建游戏读取');
        assert(polls('a').slice(pollCount).every(row => row.taskId === started.data.taskId), '重入若恢复GET轮询，只能查看原账号既存任务');
        a.state.heroLevel++; heldGame.release.resolve(); a.state.holdHero = null;
        await until(() => a.client.pending.length === 0, '假客户端读取未结束'); if (a.session.queueTail) await a.session.queueTail;
        const completed = await readCache('a'); assert.equal(completed.task.status, 'completed');
        assert.equal(completed.snapshot.groups.heroes.data.heroes[0].level, a.state.heroLevel);
      }
      report(stage);

      // Refresh only the fake session observation so trial progress can be used.
      a.session.profilePlayerObservation.at = Date.now();
      await refresh('a');
      const trialGameCount = gameCount(), trialPosts = posts().length;
      const trialReady = root.locator('details').filter({ has: page.locator('summary', { hasText: '查看各试炼的阵容参考' }) });
      await trialReady.locator('summary').click();
      const readyRaid = trialReady.locator('section').filter({ has: page.getByRole('heading', { name: '开放试炼' }) });
      await readyRaid.getByText('已知下一关为第 1 关。').waitFor();
      await readyRaid.getByText(/当前参考：游戏当前主线阵容/).waitFor();
      await readyRaid.getByText(/通用候选 1/).waitFor();
      await trialReady.getByText(/试炼人数限制、英雄占用及实战效果仍需核对/).waitFor();
      await trialReady.locator('summary').click();
      assert.equal(gameCount(), trialGameCount, '展开试炼参考不能请求游戏');
      assert.equal(posts().length, trialPosts, '展开试炼参考不能修改设置或启动任务');

      stage = 'N06 本地TTL过期无自动请求、键盘详情和窄屏布局';
      await expandDetails();
      const cacheStart = profileReplies.length, postBeforeKeyboard = posts().length, readsBeforeKeyboard = gameCount();
      await root.locator('#account-profile-cache').focus(); await page.keyboard.press('Enter');
      await until(() => profileReplies.slice(cacheStart).some(row => row.path === endpoint && row.method === 'GET' && row.sent), '键盘缓存读取未发生');
      assert.equal(posts().length, postBeforeKeyboard); assert.equal(gameCount(), readsBeforeKeyboard);
      const summary = root.locator('details > summary').first(); await summary.focus(); const wasOpen = await summary.evaluate(node => node.parentElement.open);
      await page.keyboard.press('Space'); assert.equal(await summary.evaluate(node => node.parentElement.open), !wasOpen);
      await page.keyboard.press('Space'); assert.equal(await summary.evaluate(node => node.parentElement.open), wasOpen);
      await root.locator('[data-profile-group="heroes"][data-profile-status="fresh"]').waitFor();
      const beforeExpiry = profileRows().length, beforeExpiryGame = gameCount();
      await page.clock.fastForward(PROFILE_TTL_MS + 2000);
      await root.locator('[data-profile-group="heroes"][data-profile-status="stale"]').waitFor();
      await root.getByText('更新英雄和主线阵容资料后，可以查看基于当前账号的建议。').waitFor();
      assert.equal(await root.locator('details > summary').filter({ hasText: /^(首选参考|其他参考) · 主线稳健/ }).count(), 0, '资料过期后不能继续展示当前建议');
      await root.getByRole('heading', { name: '已保存的培养预览' }).waitFor();
      await root.getByText('资料已过期，使用前需重新读取并生成。').waitFor();
      await page.waitForTimeout(1200); assert.equal(profileRows().length, beforeExpiry, 'TTL到期只更新本地标签，不GET/POST/轮询');
      assert.equal(gameCount(), beforeExpiryGame); assert.match(await group('heroes').innerText(), /过期|较旧/);
      assert.match(await group('inventory').innerText(), new RegExp(exact.stock));
      const layout = await root.evaluate(node => {
        const viewport = innerWidth, visible = element => element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden';
        return { viewport, document: document.documentElement.scrollWidth, root: node.getBoundingClientRect().toJSON(),
          controls: [...node.querySelectorAll('button, summary, input, select')].filter(visible).map(element => { const rect = element.getBoundingClientRect(); return { text: element.textContent.trim().slice(0, 60), left: rect.left, right: rect.right, width: rect.width }; }) };
      });
      assert.equal(layout.viewport, width); assert(layout.document <= width + 1, JSON.stringify(layout));
      assert(layout.root.left >= -1 && layout.root.right <= width + 1, '资料页面不能撑破视口');
      assert.deepEqual(layout.controls.filter(control => control.width <= 0 || control.left < -1 || control.right > width + 1), [], '操作与summary应在窄屏内完整可达');
      if (width <= 360) {
        const compact = await group('heroes').evaluate((node, expectedPower) => {
          const table = node.querySelector('table'), bounds = node.getBoundingClientRect();
          const headings = [...table.querySelectorAll('thead th')].map(cell => cell.textContent.trim());
          const rows = [...table.querySelectorAll('tbody tr')].map(row => [...row.cells].map(cell => {
            const rect = cell.getBoundingClientRect(), style = getComputedStyle(cell);
            return { label: cell.dataset.label, text: cell.textContent.trim(), left: rect.left, right: rect.right, width: rect.width, height: rect.height, visible: style.visibility !== 'hidden' && style.display !== 'none', client: cell.clientWidth, scroll: cell.scrollWidth };
          }));
          const widths = [];
          for (let element = table; element && node.contains(element); element = element.parentElement) {
            widths.push({ tag: element.tagName, client: element.clientWidth, scroll: element.scrollWidth });
          }
          const powerCell = table.querySelector('tbody tr').cells[2], walker = document.createTreeWalker(powerCell, NodeFilter.SHOW_TEXT);
          let textNode, powerRects = [];
          while ((textNode = walker.nextNode())) if (textNode.textContent.trim() === expectedPower) {
            const range = document.createRange(); range.selectNodeContents(textNode);
            powerRects = [...range.getClientRects()].filter(rect => rect.width && rect.height).map(rect => rect.toJSON()); break;
          }
          return { headings, rows, widths, powerRects, left: bounds.left, right: bounds.right };
        }, exact.power);
        assert.equal(compact.headings.length, 8); assert.equal(compact.rows.length, 2);
        for (const row of compact.rows) {
          assert.deepEqual(row.map(cell => cell.label), compact.headings, '移动卡片每项保留对应列名');
          assert.deepEqual(row.filter(cell => !cell.visible || cell.width <= 0 || cell.height <= 0 || cell.left < compact.left - 1 || cell.right > compact.right + 1 || cell.scroll > cell.client + 1), [], '移动英雄八项都必须可读，不靠裁切隐藏右侧列');
        }
        assert.deepEqual(compact.widths.filter(element => element.scroll > element.client + 1), [], '移动英雄表及祖先容器不应再有内部横滚');
        assert.equal(compact.rows[0][2].text, exact.power);
        assert.equal(compact.powerRects.length, 1, '移动端精确战力应完整一行展示，不能拆成多行碎数字');
      }
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await page.screenshot({ path: path.join(output, 'account-profile-' + width + '.png'), fullPage: true });
      if (width <= 360) for (const key of ['heroes', 'inventory']) {
        await group(key).screenshot({ path: path.join(output, 'account-profile-' + width + '-' + key + '.png') });
      }
      if (width <= 360) await group('heroes').locator('tbody tr').first().screenshot({ path: path.join(output, 'account-profile-' + width + '-hero-card.png') });
      if (width === 320) {
        const beforeStaleHomeWrites = serverWrites.length, beforeStaleHomeReads = gameCount();
        await page.locator('#tabs [data-tab="overview"]').click();
        const staleHome = page.getByRole('region', { name: '账号发展建议' });
        await staleHome.getByText('更新账号资料后，可以获得阵容和培养建议。').waitFor();
        assert.doesNotMatch(await staleHome.innerText(), /甲专属船长/);
        await staleHome.getByRole('button', { name: '查看账号资料' }).click();
        await root.locator('[data-profile-account="a"]').waitFor();
        assert.equal(serverWrites.length, beforeStaleHomeWrites);
        assert.equal(gameCount(), beforeStaleHomeReads);
      }
      report(stage);

      stage = '汇总HTTP边界、协议白名单及零写入证据';
      const profileTraffic = profileRows(); assert(profileTraffic.length > 0);
      assert(profileTraffic.every(row => ['a', 'b'].includes(row.account)), '资料每个HTTP请求必须显式绑定账号');
      assert(profileTraffic.every(row => row.path === endpoint && row.method === 'GET' || row.path === refreshPath && row.method === 'POST' || row.path === statusPath && row.method === 'GET' && row.taskId), '资料页只能使用三路约定API');
      assert.equal(posts().length, 9, '原有八次显式更新，加一次试炼新鲜资料验收');
      const allowedWrites = new Set([refreshPath, '/api/accounts/active', previewPath, savePath, deletePath]);
      assert.deepEqual(browserRequests.filter(row => row.method !== 'GET' && !allowedWrites.has(row.path)), []);
      assert.deepEqual(serverWrites.filter(row => !allowedWrites.has(row.path)), []);
      assert.equal(serverWrites.filter(row => row.path === refreshPath).length, 9, '真实后端不能收到重复POST');
      assert(serverWrites.every(row => row.status === (row.path === refreshPath ? 202 : 200)));
      for (const fixture of clients.values()) {
        assert.deepEqual(fixture.client.unexpected, []); assert.equal(fixture.client.maximumPending, 1);
        assert(fixture.client.calls.every(call => Object.hasOwn(PROFILE_READ_REQUESTS, call.name))); assert.equal(fixture.session.loop.running, false);
      }
      assert.deepEqual(localSettings(), beforeSettings, '资料读取不得写设置、阵容运行时或用量账本');
      assert.deepEqual(loadStore().accounts, beforeAccounts); assert.equal(loadStore().activeId, 'a');
      assert.equal(forbiddenConnections, 0); assert.deepEqual(errors, []); assert.deepEqual(routeErrors, []); assert.deepEqual(external, []);
      console.log('证据：' + width + 'px 真实profile POST=' + posts().length + '，状态GET=' + polls().length + '，纯读协议=' + gameCount() + '，游戏连接/写请求=0。');
    } catch (error) { throw new Error(width + 'px：' + stage, { cause: error }); }
    finally {
      for (const hold of gates) hold.release.resolve();
      await Promise.allSettled([...routeJobs]);
      await context?.close(); app.server.closeAllConnections(); await app.close();
    }
  }
  console.log('账号资料浏览器专项通过：N01–N06 × ' + widths.join('/') + '，真实HTTP投影与UI操作，未连接真实游戏。');
} finally {
  await browser?.close(); GameClient.prototype.connect = originalConnect;
  assert.equal(path.dirname(directory), temporaryRoot); assert(path.basename(directory).startsWith('cw-account-profile-browser-'));
  fs.rmSync(directory, { recursive: true, force: true });
}
