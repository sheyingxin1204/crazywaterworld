// 首页自动读取只使用隔离账号、随机端口及声明的假协议。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { chromium } from 'playwright-core';
import { createDeclaredProtocol } from './fixtures/declared-protocol.mjs';

const temp = fs.realpathSync(os.tmpdir());
const directory = fs.mkdtempSync(path.join(temp, 'cw-home-auto-'));
process.env.CW_DATA_DIR = directory;
process.env.CW_CONFIG_PACK = path.join(directory, 'config.json');
process.env.CW_RESOURCE_AUTO_UPDATE = '0';
const tables = {
  HeroCfg: [{ id: 'captain', name: '测试船长', career: '坦克', quality: 'BLUE', skillNames: ['海浪'] }, { id: 'other', name: '另一位船长', career: '战士' }],
  ModuleOpenCfg: [{ moduleId: '英雄装备', playerLevel: 1 }],
  EquipCfg: [{ id: 'fixture-weapon', name: '测试武器', type: '武器', qualityIndex: 2 }],
  EquipAttrCfg: [{ id: 'fixture-weapon', star: '1', maxLv: 3 }], EquipUpDecomposeCfg: [{ level: 3, upgradeCost: 5 }],
  HeroStarCfg: [{ star: 1, maxSkillLevel: [2] }, { star: 2, consumeBlue: 2, maxSkillLevel: [3] }],
  WeekHeroStarPeriodCfg: [{ periodId: 2, showHero1: 'captain', showHero2: 'other' }],
  WeekHeroStarRwdCfg: [{ periodId: 2, rwdId: 1, hero1Star: 2, hero2Star: 2 }],
  HeroSkillUpCfg: [{ quality: 'BLUE', level: 2, costArr: [['book', 2]] }],
  ItemCfg: [{ id: 'book', show_name: '蓝技能书' }],
  FormationHeroNumCfg: [{ mainlineStage: 0, heroNum: 1 }],
  FormationTypePositionCfg: [{ id: 1, position: [1, 1] }],
  HeroUpgradeCfg: [{ level: 1, reqPlayerLv: 1, exp: 0 }, { level: 2, reqPlayerLv: 1, exp: 10 }],
  BuildingUnlockCfg: [{ buildingType: '博物馆', buildingId: '1博物馆' }],
};
fs.writeFileSync(process.env.CW_CONFIG_PACK, JSON.stringify(Object.entries(tables).map(([name, data], index) => [index, name, { data }])));
const { PROFILE_READ_REQUESTS } = await import('../src/account-profile.mjs');
const { saveStore, loadStore } = await import('../src/accounts.mjs');
const { GameClient } = await import('../src/client.mjs');
const { createConsole } = await import('../src/server.mjs');
GameClient.prototype.connect = async () => { throw Error('禁止真实游戏连接'); };
const protocol = createDeclaredProtocol(Object.entries(PROFILE_READ_REQUESTS).flat());
const executablePath = [process.env.CW_BROWSER_TEST_EXECUTABLE, chromium.executablePath(), 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(file => file && fs.existsSync(file));
assert(executablePath);
const output = path.resolve('output/home-auto-profile'); fs.mkdirSync(output, { recursive: true });
let browser;
try {
  browser = await chromium.launch({ executablePath, headless: true });
  for (const width of [320, 1440]) {
    const id = 'auto-' + width;
    saveStore({ version: 1, activeId: id, accounts: [{ id, label: '自动资料测试', url: 'wss://fixture.invalid', login: {}, automation: { enabled: false, autoStart: false } }] });
    const app = createConsole({ port: 0, protocol, resourceUpdates: false }); let context;
    try {
      const base = await app.listen(), origin = new URL(base).origin;
      await fetch(base + '/api/settings?account=' + id);
      const session = app.sessions.get(id), client = new EventEmitter();
      const requests = [], writes = [], external = [], errors = [];
      let failActivity = false, holdAdvice = null;
      let releaseActivity; const activityGate = new Promise(resolve => { releaseActivity = resolve; });
      let activityEntered; const activityStarted = new Promise(resolve => { activityEntered = resolve; });
      const eventEndTime = Math.floor(Date.now() / 1000) + 45;
      const replies = {
        AllHeroRequest: { heroes: [{ heroId: 'captain', level: 1, star: 1, power: 100, skillLevels: [1], equips: [] }, { heroId: 'other', level: 1, star: 2, power: 90, equips: [{ uid: '9007199254741002' }] }] },
        GetFormationRequest: { formation: { presetId: 1, heroPositions: [{ heroId: 'captain', pos: { x: 1, y: 1 } }], petUid: 0 } },
        MyFormationPresetRequest: { ids: [1] },
        AllItemRequest: { items: [{ itemId: '英雄经验', num: 20 }, { itemId: 'book', num: 5 }, { itemId: 'captain碎片', num: 3 }, { itemId: '精铁', num: 7 }] },
        EquipsRequest: { equip: [{ uid: '9007199254741002', equipId: 'fixture-weapon', level: 2, star: 1 }] },
        AllResourceRequest: { list: [] },
        OnWaterRequest: { building: [] },
        WeekInfoRequest: { activityTime: [{ type: 3, period: 2, startTime: 1600000000, endTime: eventEndTime }] },
        WeekHeroStarInfoRequest: { gotStage: 0 },
      };
      Object.assign(client, { connected: true, protocol, pending: [], watchers: [], readGate: null, readTail: null,
        heldByRead() { return GameClient.prototype.heldByRead.call(this); },
        interleaveRead(work, options) { return GameClient.prototype.interleaveRead.call(this, work, options); },
        async request(name) {
          requests.push(name); assert(Object.hasOwn(replies, name), '非预期游戏读取：' + name);
          if (name === 'WeekInfoRequest') { activityEntered(); await activityGate; if (failActivity) throw Error('模拟活动读取失败'); }
          if (session.player?.playerId === 124 && name === 'AllHeroRequest') return { heroes: [{ heroId: 'other', level: 1, star: 1, power: 90, equips: [{ uid: '9007199254741002' }] }] };
          if (session.player?.playerId === 124 && name === 'GetFormationRequest') return { formation: { presetId: 1, heroPositions: [{ heroId: 'other', pos: { x: 1, y: 1 } }], petUid: 0 } };
          return structuredClone(replies[name]);
        },
        connect() { throw Error('禁止隐式登录'); }, send() { throw Error('禁止游戏写入'); }, sendWatch() { throw Error('禁止游戏写入'); }, stop() {},
      });
      const player = { playerId: 123, worldId: 456, nickname: '测试船长', level: 10, mainlineStage: 5 };
      Object.assign(session, { client, player, paused: false, syncingProduction: true, generation: 1, profilePlayerObservation: { player, at: Date.now() } });
      context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 600 });
      const page = await context.newPage(); page.setDefaultTimeout(12000);
      await page.clock.install({ time: new Date() });
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => { const url = new URL(request.url()); if (request.method() === 'POST') writes.push({ path: url.pathname, body: request.postDataJSON() }); });
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) { external.push(url.origin); await route.abort(); return; }
        if (url.pathname === '/api/lineup-advice') {
          const response = await route.fetch(), advice = await response.json();
          advice.warnings.push('1远征船编队未完整读取');
          if (holdAdvice && url.searchParams.getAll('lockedHero').includes('other')) {
            const held = holdAdvice; holdAdvice = null; held.entered(); await held.wait;
            try { await route.fulfill({ response, json: advice }); } catch { /* The old request was aborted. */ }
            return;
          }
          await route.fulfill({ response, json: advice }); return;
        }
        if (url.pathname === '/api/dailies') { await route.fulfill({ json: { tasks: [] } }); return; }
        if (url.pathname === '/api/overview') { await route.fulfill({ json: { base: { ok: true, connected: true, player, resources: [], world: [] }, quests: { ok: true, list: [] } } }); return; }
        if (url.pathname === '/api/loop') { await route.fulfill({ json: { running: false, controls: [] } }); return; }
        if (['/api/silicon/overview', '/api/resource-fields/overview'].includes(url.pathname)) { await route.fulfill({ status: 503, json: { error: '隔离测试不读取世界状态' } }); return; }
        if (url.pathname === '/api/world/overview') { await route.fulfill({ json: { width: 1, height: 1, scenario: 1, checkedAt: Date.now() / 1000, regions: [], points: [], fleets: [], routes: [], layers: {}, notes: [], owners: [] } }); return; }
        await route.continue();
      });
      await page.goto(base);
      const advice = page.getByRole('region', { name: '账号发展建议' });
      await page.waitForTimeout(1000);
      assert.equal(writes.length, 0, '安全同步期间不创建资料读取');
      assert.equal(requests.length, 0, '安全同步期间不读取游戏');
      session.syncingProduction = false;
      await advice.getByText(/主线阵容参考：测试船长/).waitFor();
      await advice.getByText('部分英雄占用尚未确认，请更新资料后再决定。').waitFor();
      await advice.getByText(/下一步参考：测试船长：1 → 2 级，预计需要 10 英雄经验/).waitFor();
      await advice.getByText(/按当前库存和角色等级上限估算。.*不代表实战最优/).waitFor();
      await advice.getByText('仅供参考，不会自动执行。').waitFor();
      assert.doesNotMatch(await advice.innerText(), /技能材料参考|参考依据/, '首页只突出一条下一步，细节保留在资料页');
      const clipped = await advice.locator('.harbor-next-detail').evaluateAll(nodes => nodes.filter(node => node.scrollHeight > node.clientHeight + 1).length);
      assert.equal(clipped, 0, '窄屏必须完整显示下一步成本和依据');
      let activityTimeout;
      try { await Promise.race([activityStarted, new Promise((_, reject) => { activityTimeout = setTimeout(() => reject(Error('活动读取未启动')), 12000); })]); }
      finally { clearTimeout(activityTimeout); }
      assert.match(await advice.innerText(), /主线阵容参考：测试船长/, '活动读取等待时核心建议仍可见');
      assert.equal(writes.length, 2); assert.deepEqual(writes.map(row => row.path), ['/api/account-profile/refresh', '/api/account-profile/refresh']);
      assert.deepEqual(writes[0].body.groups, ['heroes', 'lineup', 'inventory', 'base', 'museum']);
      assert.deepEqual(writes[1].body.groups, ['activities']);
      releaseActivity();
      const eventTip = advice.getByText(/活动参考：测试船长升至 2 星可满足本期第 1 档/);
      await eventTip.waitFor();
      const currentTime = await page.evaluate(() => Date.now());
      assert(eventEndTime * 1000 > currentTime, '活动必须先处于有效期');
      const beforeExpiryReads = requests.length, beforeExpiryWrites = writes.length;
      await page.clock.setSystemTime(eventEndTime * 1000 + 1);
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await eventTip.waitFor({ state: 'hidden' });
      await advice.getByText(/主线阵容参考：测试船长/).waitFor();
      assert.equal(requests.length, beforeExpiryReads); assert.equal(writes.length, beforeExpiryWrites);
      await page.clock.setSystemTime(currentTime);
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await eventTip.waitFor();
      assert.deepEqual(requests, ['AllHeroRequest', 'GetFormationRequest', 'MyFormationPresetRequest', 'OnWaterRequest', 'OnWaterRequest', 'AllItemRequest', 'AllResourceRequest', 'WeekInfoRequest', 'WeekHeroStarInfoRequest', 'AllHeroRequest', 'WeekInfoRequest']);
      await page.screenshot({ path: path.join(output, 'home-' + width + '.png'), animations: 'disabled' });
      const beforePreferences = { reads: requests.length, writes: writes.length };
      const setLock = async (ids) => page.evaluate(({ id, ids }) => {
        const key = 'cw-lineup-locks-v1:' + JSON.stringify([id, '123@456']);
        localStorage.setItem(key, JSON.stringify(ids));
        window.dispatchEvent(new StorageEvent('storage', { key }));
      }, { id, ids });
      await setLock(['missing']);
      await advice.getByText(/指定英雄超过上阵人数或不在已读取名单/).waitFor();
      await advice.getByRole('button', { name: '调整英雄选择' }).waitFor();
      assert.doesNotMatch(await advice.innerText(), /主线阵容参考：测试船长/, '不能用无约束建议代替无效选择');
      await setLock(['other']);
      await advice.getByText(/主线阵容参考：另一位船长/).waitFor();
      await advice.getByText('已保留你指定的英雄。').waitFor();
      await setLock([]); await advice.getByText(/主线阵容参考：测试船长/).waitFor();
      let heldEntered, releaseHeld;
      const heldSeen = new Promise(resolve => { heldEntered = resolve; });
      const heldWait = new Promise(resolve => { releaseHeld = resolve; });
      holdAdvice = { entered: heldEntered, wait: heldWait };
      await setLock(['other']);
      let heldTimeout;
      try { await Promise.race([heldSeen, new Promise((_, reject) => { heldTimeout = setTimeout(() => reject(Error('旧偏好请求未进入')), 10000); })]); }
      finally { clearTimeout(heldTimeout); }
      await setLock([]); await advice.getByText(/主线阵容参考：测试船长/).waitFor();
      releaseHeld(); await page.waitForTimeout(200);
      assert.doesNotMatch(await advice.innerText(), /主线阵容参考：另一位船长/, '迟到建议不能覆盖最新选择');
      assert.equal(requests.length, beforePreferences.reads, '更改推荐偏好不能读取游戏');
      assert.equal(writes.length, beforePreferences.writes, '更改推荐偏好不能修改设置或游戏');
      await setLock(['captain']); await advice.getByText('已保留你指定的英雄。').waitFor();
      const before = requests.length;
      await page.locator('#tabs [data-tab="automation"]').click();
      await page.locator('#tabs [data-tab="overview"]').click();
      await advice.getByText(/主线阵容参考：测试船长/).waitFor();
      assert.equal(requests.length, before, '往返首页复用有效资料');
      assert.equal(writes.length, 2, '往返首页不重复提交资料读取');
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      const changedPlayer = { ...player, playerId: 124, worldId: 789, nickname: '另一位船长' };
      session.player = changedPlayer; session.profilePlayerObservation = { player: changedPlayer, at: Date.now() }; // Same connection generation, different role.
      const stored = loadStore(); stored.accounts[0].lastSeen = { playerId: '124', worldId: 789, nickname: '另一位船长' }; saveStore(stored);
      await page.evaluate(({ id }) => {
        const store = window.cwConsoleStore, current = store.getState().accountsById[id];
        store.getState().actions.mergeStatuses([{ id, status: current.status, lastSeen: { playerId: '124', worldId: 789, nickname: '另一位船长' } }]);
      }, { id });
      await page.waitForTimeout(1000);
      assert.equal(writes.length, 2, '页面隐藏时换角色不应启动读取');
      assert.equal(requests.length, before);
      await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
      await advice.getByText(/主线阵容参考：另一位船长/).waitFor();
      assert.doesNotMatch(await advice.innerText(), /测试船长/);
      assert.doesNotMatch(await advice.innerText(), /已保留你指定的英雄/, '旧角色偏好不能带到新角色');
      await page.waitForFunction(() => document.body.innerText.includes('主线阵容参考：另一位船长'));
      await page.waitForTimeout(2500);
      assert.equal(writes.length, 4, '同账号换角色后分别读取核心资料和活动资料');
      assert.doesNotMatch(await advice.innerText(), /活动参考：测试船长/, '新角色不能沿用旧角色活动建议');
      const afterSwitch = requests.length;
      session.paused = true;
      await page.reload();
      await page.waitForFunction(() => document.getElementById('account-pause')?.dataset.controlAction === 'resume');
      await page.waitForTimeout(1200);
      assert.equal(requests.length, afterSwitch, '暂停时首页不会读取游戏');
      assert.equal(writes.length, 4, '暂停时首页不会自动创建读取任务');
      session.paused = false; session.generation = 3; failActivity = true;
      const activityFailure = page.waitForResponse(async response => {
        if (!response.url().includes('/api/account-profile/refresh-status')) return false;
        const body = await response.json().catch(() => null);
        return body?.task?.status === 'completed' && body.task.groups.includes('activities');
      });
      await page.reload();
      await advice.getByText(/主线阵容参考：另一位船长/).waitFor();
      const failedActivity = await (await activityFailure).json();
      assert.equal(failedActivity.snapshot.groups.activities.status, 'failed');
      await advice.getByText(/主线阵容参考：另一位船长/).waitFor();
      assert.doesNotMatch(await advice.innerText(), /活动参考/, '活动读取失败不能伪造提示，也不能清除核心建议');
      const afterFailureWrites = writes.length;
      await page.locator('#tabs [data-tab="automation"]').click();
      await page.locator('#tabs [data-tab="overview"]').click();
      await advice.getByText(/主线阵容参考：另一位船长/).waitFor();
      await page.waitForTimeout(1200);
      assert.equal(writes.length, afterFailureWrites, '失败后返回首页不能反复请求活动');
      // Real isolated profile + advice endpoints, not a mocked recommendation.
      const beforeGearReads = requests.length, beforeGearWrites = writes.length;
      await advice.getByRole('button', { name: '查看完整建议' }).click();
      const profileRoot = page.locator('#account-profile-root');
      const refreshGear = profileRoot.locator('[data-profile-refresh="equipment"]');
      await page.waitForFunction(() => { const button = document.querySelector('[data-profile-refresh="equipment"]'); return button && !button.disabled; });
      await refreshGear.click();
      const enhancement = profileRoot.getByRole('region', { name: '装备强化参考' });
      await enhancement.getByText('可核对：另一位船长的测试武器提升一级，需要 5 精铁。').waitFor();
      await enhancement.locator('summary').click();
      await enhancement.getByText(/读取时精铁库存 7，不等于可用余额/).waitFor();
      await enhancement.getByText(/不会自动强化，也不纳入等级培养方案/).waitFor();
      await enhancement.screenshot({ path: path.join(output, 'real-enhancement-' + width + '.png'), animations: 'disabled' });
      assert.deepEqual(requests.slice(beforeGearReads), ['EquipsRequest'], '装备建议只读取明确请求的装备资料');
      assert.equal(writes.length, beforeGearWrites + 1);
      assert.deepEqual(writes.at(-1), { path: '/api/account-profile/refresh', body: { groups: ['equipment'] } });
      assert.deepEqual(errors, []); assert.deepEqual(external, []);
      console.log('通过：' + width + 'px 已连接自动读取核心资料、生成建议、往返复用且无游戏写入');
    } finally { await context?.close(); app.server.closeAllConnections(); await app.close(); }
  }
} finally {
  await browser?.close();
  assert.equal(path.dirname(directory), temp);
  fs.rmSync(directory, { recursive: true, force: true });
}
