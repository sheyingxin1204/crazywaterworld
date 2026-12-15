// Full console rendering with isolated accounts and local activity responses.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { chromium } from 'playwright-core';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-activities-browser-'));
process.env.CW_DATA_DIR = directory;
process.env.CW_CONFIG_PACK = path.join(directory, 'config.json');
process.env.CW_RESOURCE_AUTO_UPDATE = '0';
fs.writeFileSync(process.env.CW_CONFIG_PACK, '[]');
const { saveStore } = await import('../src/accounts.mjs');
const { defaultSettings, saveAutomationSettings, loadAutomationSettings } = await import('../src/automation-settings.mjs');
const { GameClient } = await import('../src/client.mjs');
const { createConsole } = await import('../src/server.mjs');
let connections = 0;
GameClient.prototype.connect = async () => { connections++; throw Error('禁止真实游戏连接'); };
const accounts = ['activity-a', 'activity-b'];
saveStore({ activeId: accounts[0], accounts: accounts.map(id => ({
  id, label: id === accounts[0] ? '活动验收甲' : '活动验收乙',
  url: 'wss://invalid.invalid', login: {}, automation: { enabled: false, paused: true },
})) });
for (const account of accounts) saveAutomationSettings(account, defaultSettings(), { revision: 0 });
const baseline = accounts.map(account => loadAutomationSettings(account));
const app = createConsole({ port: 0, protocol: {}, resourceUpdates: false });
let browser;
const errors = [], writes = [];
const now = Math.floor(Date.now() / 1000);
const activityData = account => {
  const suffix = account === 'activity-a' ? '甲' : '乙';
  return {
    catalogOnly: false, serverNow: now, vipLevel: 0, notes: [], eventTasks: [], status: {},
    activities: [
      { id: 'live-' + suffix, name: '正在开放' + suffix, kind: 'limited', startTime: now - 120, endTime: now + 3600, taskKeys: [] },
      { id: 'future-' + suffix, name: '即将开放' + suffix, kind: 'limited', startTime: now + 7200, endTime: now + 10800, taskKeys: [] },
      { id: 'ended-' + suffix, name: '已结束' + suffix, kind: 'weekly', startTime: now - 4000, endTime: now - 60, taskKeys: [] },
      { id: 'unknown-' + suffix, name: '时间待确认' + suffix, kind: 'limited', observed: false, taskKeys: [] },
    ],
  };
};
const output = path.resolve('output/activities');
fs.mkdirSync(output, { recursive: true });
try {
  const base = await app.listen();
  for (const account of accounts) {
    await fetch(base + '/api/settings?account=' + account);
    const client = new EventEmitter();
    Object.assign(client, { connected: true, serverClockOffsetMs: 0,
      async request() { throw Error('活动测试只使用本地响应'); },
      interleaveRead(work) { return work(); },
    });
    const session = app.sessions.get(account);
    session.client = client; session.paused = false;
    session.player = { playerId: account === accounts[0] ? '1001' : '1002', worldId: 1000001, level: 33 };
  }
  const executablePath = [process.env.CW_BROWSER_TEST_EXECUTABLE, chromium.executablePath(),
    'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ].find(file => file && fs.existsSync(file));
  browser = await chromium.launch({ executablePath, headless: true });
  for (const width of [1440, 360]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: width < 600, hasTouch: width < 600 });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => { if (request.method() === 'POST') writes.push(new URL(request.url()).pathname); });
    let failLive = false;
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url()), account = url.searchParams.get('account') || 'activity-a';
      if (url.pathname === '/api/activities' || url.pathname === '/api/activities/catalog') {
        if (failLive && url.pathname === '/api/activities') return route.fulfill({ status: 503, json: { error: '模拟同步失败' } });
        return route.fulfill({ json: { ...activityData(account), catalogOnly: url.pathname.endsWith('/catalog') } });
      }
      if (url.pathname === '/api/overview') return route.fulfill({ json: { player: { nickname: '活动验收船长', level: 33 },
        status: { connected: true, paused: false, looping: false }, resources: [] } });
      if (url.pathname === '/api/world/overview') return route.fulfill({ json: { checkedAt: now, scenario: 1, width: 1000, height: 1000,
        layers: {}, points: [], fleets: [], notes: [], regions: [], routes: [], owners: [] } });
      return route.continue();
    });
    await page.goto(base);
    await page.locator('#tabs .harbor-more').click();
    await page.locator('#home-menu .menu-activities').click();
    await page.waitForFunction(() => activitiesAccount === 'activity-a' && activitiesData?.catalogOnly === false);
    const tabs = page.locator('#activity-tabs'), panel = page.locator('#activity-panel');
    for (const [group, title] of [['upcoming','即将开放'],['ended','已结束'],['unknown','时间待确认'],['settings','仅可配置']]) {
      await tabs.locator('[data-activity-group=' + group + ']').click();
      assert.match(await tabs.locator('#activity-group-' + group).innerText(),
        group === 'settings' ? /海商王/ : new RegExp(title + '甲'));
    }
    await tabs.locator('[data-activity="future-甲"]').click();
    assert.equal(await panel.locator('#activity-state').innerText(), '即将开放');
    await page.locator('#activities-filter-active').click();
    assert.equal(await tabs.locator('[data-activity="future-甲"]').count(), 0);
    assert.equal(await tabs.locator('[data-activity-group=settings]').count(), 0);
    await tabs.locator('[data-activity="live-甲"]').click();
    assert.equal(await panel.locator('#activity-state').innerText(), '开放中');
    await page.locator('#activities-filter-all').click();
    assert.equal(await panel.locator('#activity-title').innerText(), '即将开放甲', '恢复筛选前选择');
    await tabs.locator('[data-activity=hero-raid]').click();
    assert.equal(await panel.locator('#activity-state').innerText(), '仅可配置');
    assert.equal(await panel.locator('[data-activity-run]').count(), 0);
    assert.equal(await panel.locator('[data-hero-raid-setting]').count(), 6, '预配置入口完整保留');
    await page.screenshot({ path: path.join(output, 'all-' + width + '.png'), animations: 'disabled' });
    await page.locator('#activities-filter-active').click();
    await tabs.locator('[data-activity="live-甲"]').click();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({ path: path.join(output, 'active-' + width + '.png'), animations: 'disabled' });
    await page.locator('#activities-refresh').click();
    await page.waitForFunction(() => activitiesData?.catalogOnly === false);
    assert.equal(await panel.locator('#activity-title').innerText(), '正在开放甲');
    await page.locator('#account-picker-trigger').click();
    await page.locator('#account-picker-list [role=option]').filter({ hasText: '活动验收乙' }).click();
    await page.waitForFunction(() => activitiesAccount === 'activity-b' && activitiesData?.catalogOnly === false);
    assert.equal(await page.locator('#activities-filter-all').getAttribute('aria-pressed'), 'true');
    assert.equal(await tabs.locator('[data-activity="live-甲"]').count(), 0);
    await page.locator('#account-picker-trigger').click();
    await page.locator('#account-picker-list [role=option]').filter({ hasText: '活动验收甲' }).click();
    await page.waitForFunction(() => activitiesAccount === 'activity-a' && activitiesData?.catalogOnly === false);
    assert.equal(await page.locator('#activities-filter-active').getAttribute('aria-pressed'), 'true');
    failLive = true;
    await page.locator('#activities-refresh').click();
    await page.locator('#activities-status').getByText(/活动同步失败/).waitFor();
    assert.equal(await panel.locator('#activity-state').innerText(), '执行条件待同步');
    assert.equal(await panel.locator('[data-activity-run]:enabled').count(), 0);
    await page.locator('#activities-filter-all').click();
    await page.screenshot({ path: path.join(output, 'catalog-' + width + '.png'), animations: 'disabled' });
    failLive = false;
    await page.locator('#activities-refresh').click();
    await page.waitForFunction(() => activitiesData?.catalogOnly === false);
    await context.close();
    console.log('通过：' + width + 'px 五种状态、筛选恢复、账号隔离、刷新失败及恢复');
  }
  assert.equal(connections, 0);
  assert.deepEqual(writes, Array(4).fill('/api/accounts/active'), '仅显式切换当前账号，活动筛选不修改设置或执行任务');
  assert.deepEqual(accounts.map(account => loadAutomationSettings(account)), baseline);
  assert.deepEqual(errors, []);
  console.log('活动中心浏览器验收通过，筛选不修改配置或执行任务');
} finally {
  await browser?.close();
  for (const session of app.sessions.values()) session.client = null;
  app.server.closeAllConnections(); await app.close();
  assert.equal(path.dirname(directory), path.resolve(os.tmpdir()));
  assert(path.basename(directory).startsWith('cw-activities-browser-'));
  fs.rmSync(directory, { recursive: true, force: true });
}
