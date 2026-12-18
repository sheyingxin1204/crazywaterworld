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
  HeroStarCfg: [{ star: 1, maxSkillLevel: [2] }],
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
      const replies = {
        AllHeroRequest: { heroes: [{ heroId: 'captain', level: 1, star: 1, power: 100, skillLevels: [1] }] },
        GetFormationRequest: { formation: { presetId: 1, heroPositions: [{ heroId: 'captain', pos: { x: 1, y: 1 } }], petUid: 0 } },
        MyFormationPresetRequest: { ids: [1] },
        AllItemRequest: { items: [{ itemId: '英雄经验', num: 20 }, { itemId: 'book', num: 5 }] },
        AllResourceRequest: { list: [] },
        OnWaterRequest: { building: [] },
      };
      Object.assign(client, { connected: true, protocol, pending: [], watchers: [], readGate: null, readTail: null,
        heldByRead() { return GameClient.prototype.heldByRead.call(this); },
        interleaveRead(work, options) { return GameClient.prototype.interleaveRead.call(this, work, options); },
        async request(name) {
          requests.push(name); assert(Object.hasOwn(replies, name), '非预期游戏读取：' + name);
          if (session.player?.playerId === 124 && name === 'AllHeroRequest') return { heroes: [{ heroId: 'other', level: 1, star: 1, power: 90 }] };
          if (session.player?.playerId === 124 && name === 'GetFormationRequest') return { formation: { presetId: 1, heroPositions: [{ heroId: 'other', pos: { x: 1, y: 1 } }], petUid: 0 } };
          return structuredClone(replies[name]);
        },
        connect() { throw Error('禁止隐式登录'); }, send() { throw Error('禁止游戏写入'); }, sendWatch() { throw Error('禁止游戏写入'); }, stop() {},
      });
      const player = { playerId: 123, worldId: 456, nickname: '测试船长', level: 10, mainlineStage: 5 };
      Object.assign(session, { client, player, paused: false, syncingProduction: true, generation: 1, profilePlayerObservation: { player, at: Date.now() } });
      context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 600 });
      const page = await context.newPage(); page.setDefaultTimeout(12000);
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => { const url = new URL(request.url()); if (request.method() === 'POST') writes.push({ path: url.pathname, body: request.postDataJSON() }); });
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) { external.push(url.origin); await route.abort(); return; }
        if (url.pathname === '/api/lineup-advice') {
          const response = await route.fetch(), advice = await response.json();
          advice.warnings.push('1远征船编队未完整读取');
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
      await advice.getByText(/参考依据：上阵 1\/1 人；未评估实战/).waitFor();
      await advice.getByText('英雄、站位和阵型与当前相同；海兽未纳入对比。').waitFor();
      await advice.getByText('部分英雄占用尚未确认，请更新资料后再决定。').waitFor();
      assert.match(await advice.innerText(), /优先培养参考：测试船长 提升至 2 级/);
      await advice.getByText('测试船长是当前参考队伍的唯一队员。').waitFor();
      await advice.getByText('技能材料参考：测试船长「海浪」需 蓝技能书 2；未计入其他待确认消耗。').waitFor();
      const skillVisible = await advice.locator('.harbor-skill-reference').evaluate(node => ({ scroll: node.scrollHeight, client: node.clientHeight }));
      assert(skillVisible.scroll <= skillVisible.client + 1, '窄屏必须完整显示技能材料及待确认消耗说明');
      assert.deepEqual(writes.map(row => row.path), ['/api/account-profile/refresh']);
      assert.deepEqual(writes[0].body.groups, ['heroes', 'lineup', 'inventory', 'base', 'museum']);
      assert.deepEqual(requests, ['AllHeroRequest', 'GetFormationRequest', 'MyFormationPresetRequest', 'OnWaterRequest', 'OnWaterRequest', 'AllItemRequest', 'AllResourceRequest']);
      await page.screenshot({ path: path.join(output, 'home-' + width + '.png'), animations: 'disabled' });
      const before = requests.length;
      await page.locator('#tabs [data-tab="automation"]').click();
      await page.locator('#tabs [data-tab="overview"]').click();
      await advice.getByText(/主线阵容参考：测试船长/).waitFor();
      assert.equal(requests.length, before, '往返首页复用有效资料');
      assert.equal(writes.length, 1, '往返首页不重复提交资料读取');
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      const changedPlayer = { ...player, playerId: 124, worldId: 789, nickname: '另一位船长' };
      session.player = changedPlayer; session.generation = 2; session.profilePlayerObservation = { player: changedPlayer, at: Date.now() };
      const stored = loadStore(); stored.accounts[0].lastSeen = { playerId: '124', worldId: 789, nickname: '另一位船长' }; saveStore(stored);
      await page.evaluate(({ id }) => {
        const store = window.cwConsoleStore, current = store.getState().accountsById[id];
        store.getState().actions.mergeStatuses([{ id, status: current.status, lastSeen: { playerId: '124', worldId: 789, nickname: '另一位船长' } }]);
      }, { id });
      await page.waitForTimeout(1000);
      assert.equal(writes.length, 1, '页面隐藏时换角色不应启动读取');
      assert.equal(requests.length, before);
      await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
      await advice.getByText(/主线阵容参考：另一位船长/).waitFor();
      assert.doesNotMatch(await advice.innerText(), /测试船长/);
      assert.equal(writes.length, 2, '同账号换角色后只创建一次新读取');
      const afterSwitch = requests.length;
      session.paused = true;
      await page.reload();
      await page.waitForFunction(() => document.getElementById('account-pause')?.dataset.controlAction === 'resume');
      await page.waitForTimeout(1200);
      assert.equal(requests.length, afterSwitch, '暂停时首页不会读取游戏');
      assert.equal(writes.length, 2, '暂停时首页不会自动创建读取任务');
      assert.deepEqual(errors, []); assert.deepEqual(external, []);
      console.log('通过：' + width + 'px 已连接自动读取核心资料、生成建议、往返复用且无游戏写入');
    } finally { await context?.close(); app.server.closeAllConnections(); await app.close(); }
  }
} finally {
  await browser?.close();
  assert.equal(path.dirname(directory), temp);
  fs.rmSync(directory, { recursive: true, force: true });
}
