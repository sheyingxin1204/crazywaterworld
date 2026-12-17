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
const errors = [], writes = [], unrelatedReads = [];
let expectedSettingsWrites = 0;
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
    let failLive = false, expireLive = false;
    let visitedPirateBoard = false, crossingMidnight = false, nextDay = false;
    const midnight = Date.parse('2026-12-18T00:00:00+08:00') / 1000;
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url()), account = url.searchParams.get('account') || 'activity-a';
      if (url.pathname === '/api/pirates/board') {
        if (!visitedPirateBoard) unrelatedReads.push(url.pathname);
        return route.fulfill({ json: { formation: { locked:true, requiredLevel:1 }, tracker: { error:'模拟目标尚未同步' },
          hunt: { fleets:[], targets:[] }, reports: { pirates:[] }, rank: { open:false } } });
      }
      if (url.pathname === '/api/activities' || url.pathname === '/api/activities/catalog') {
        if (failLive && url.pathname === '/api/activities') return route.fulfill({ status: 503, json: { error: '模拟同步失败' } });
        const data = activityData(account);
        if (expireLive) data.activities[0].endTime = now - 1;
        if (crossingMidnight) {
          data.serverNow = midnight + (nextDay ? 2 : -3);
          Object.assign(data.activities[0], { startTime: midnight - 3600, endTime: midnight + 3600, taskKeys:['festivalSign'] });
          data.eventTasks = [{key:'festivalSign',label:'联动签到',enabled:false}];
          data.status[data.activities[0].id] = { lines: [nextDay ? '今天尚未签到' : '昨天的测试日已签到'] };
        }
        return route.fulfill({ json: { ...data, catalogOnly: url.pathname.endsWith('/catalog') } });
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
    const chooseActivity = async id => {
      if (width < 600) await page.locator('#activity-mobile-select').selectOption(id);
      else await tabs.locator('[data-activity="' + id + '"]').click();
    };
    for (const [group, title] of [['upcoming','即将开放'],['ended','已结束'],['unknown','时间待确认'],['settings','仅可配置']]) {
      if (width >= 600) await tabs.locator('[data-activity-group=' + group + ']').click();
      assert.match(await tabs.locator('#activity-group-' + group).innerText(),
        group === 'settings' ? /海商王/ : new RegExp(title + '甲'));
    }
    await chooseActivity('future-甲');
    assert.equal(await panel.locator('#activity-state').innerText(), '即将开放');
    await page.locator('#activities-filter-active').click();
    assert.equal(await tabs.locator('[data-activity="future-甲"]').count(), 0);
    assert.equal(await tabs.locator('[data-activity-group=settings]').count(), 0);
    await chooseActivity('live-甲');
    assert.equal(await panel.locator('#activity-state').innerText(), '开放中');
    await page.locator('#activities-filter-all').click();
    assert.equal(await panel.locator('#activity-title').innerText(), '即将开放甲', '恢复筛选前选择');
    await chooseActivity('hero-raid');
    assert.equal(await panel.locator('#activity-state').innerText(), '仅可配置');
    assert.equal(await panel.locator('[data-activity-run]').count(), 0);
    assert.equal(await panel.locator('[data-hero-raid-setting]').count(), 6, '预配置入口完整保留');
    await page.screenshot({ path: path.join(output, 'all-' + width + '.png'), animations: 'disabled' });
    for (const [key, selector, title] of [
      ['schedule.merchantTrade','#sea-merchant-schedule-merchantTrade','海商王'],
      ['heroRaid.lottery','[data-hero-raid-setting="lottery"]','超凡英雄活动'],
      ['schedule.weekOrderFinal','[data-merchant-setting="autoFinal"]','不差钱商人'],
      ['guildShip.enabled','#guild-ship-guildShip-enabled','联盟商船'],
    ]) {
      const beforeNavigation = writes.length;
      await page.evaluate(key => document.getElementById('home-root').dispatchEvent(new CustomEvent('home-setting', { detail: { account:'activity-a',key } })), key);
      await panel.locator('#activity-title').getByText(title, { exact:true }).waitFor();
      await page.waitForFunction(selector => document.querySelector(selector) === document.activeElement, selector);
      assert.equal(writes.length, beforeNavigation, '任务配置跳转不修改配置');
    }
    const mutateSetting = async (route, key, selector, work, readySelector) => {
      const response = page.waitForResponse(response => new URL(response.url()).pathname === route && response.request().method() === 'POST');
      await work(page.locator(selector));
      const result = await response;
      assert.equal(result.ok(), true);
      assert.equal(result.request().postDataJSON().key, key);
      expectedSettingsWrites++;
      await page.waitForFunction(selector => {
        const control = document.querySelector(selector);
        return control && !control.disabled;
      }, readySelector);
    };
    await chooseActivity('merchant');
    let settings = panel.locator('.activity-settings');
    assert.equal(await settings.locator('.activity-form-section').count(), 5);
    const originalMerchant = loadAutomationSettings('activity-a').settings.merchant;
    const merchantRoute = '/api/merchant/settings', merchantMain = '#sea-merchant-merchant-enabled';
    const acceleration = settings.locator('[data-activity-settings-section="指针与行军加速"]');
    await acceleration.locator(':scope > summary').click();
    if (!originalMerchant.autoSpeedUp) await mutateSetting(merchantRoute, 'merchant.autoSpeedUp', '#sea-merchant-merchant-autoSpeedUp', control => control.click(), merchantMain);
    if (!originalMerchant.autoBuyPointers) await mutateSetting(merchantRoute, 'merchant.autoBuyPointers', '#sea-merchant-merchant-autoBuyPointers', control => control.click(), merchantMain);
    const pointerBudget = '#sea-merchant-merchant-pointerDailyDiamondLimit';
    const trialBudget = originalMerchant.pointerDailyDiamondLimit === 17 ? 18 : 17;
    await mutateSetting(merchantRoute, 'merchant.pointerDailyDiamondLimit', pointerBudget, async control => {
      await control.fill(String(trialBudget)); await control.press('Tab');
    }, merchantMain);
    await settings.locator('.activity-policy-summary').getByText('购买指针已勾选 · 每日钻石预算 ' + trialBudget).waitFor();
    const beforeCollapse = writes.length;
    await acceleration.locator(':scope > summary').click();
    await acceleration.locator(':scope > summary').click();
    assert.equal(writes.length, beforeCollapse, '展开和收起不保存配置');
    assert.equal(await page.locator(pointerBudget).inputValue(), String(trialBudget));
    assert.equal(loadAutomationSettings('activity-a').settings.merchant.enabled, originalMerchant.enabled, '调整预算不会改变活动总开关');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await settings.locator('.activity-policy-summary').screenshot({ path: path.join(output, 'merchant-summary-' + width + '.png'), animations: 'disabled' });
    await page.screenshot({ path: path.join(output, 'merchant-form-' + width + '.png'), animations: 'disabled', fullPage: true });
    await mutateSetting(merchantRoute, 'merchant.pointerDailyDiamondLimit', pointerBudget, async control => {
      await control.fill(String(originalMerchant.pointerDailyDiamondLimit)); await control.press('Tab');
    }, merchantMain);
    if (!originalMerchant.autoBuyPointers) await mutateSetting(merchantRoute, 'merchant.autoBuyPointers', '#sea-merchant-merchant-autoBuyPointers', control => control.click(), merchantMain);
    if (!originalMerchant.autoSpeedUp) await mutateSetting(merchantRoute, 'merchant.autoSpeedUp', '#sea-merchant-merchant-autoSpeedUp', control => control.click(), merchantMain);

    await chooseActivity('guildShip');
    settings = panel.locator('.activity-settings');
    assert.equal(await settings.locator('.activity-form-section').count(), 4);
    const originalShip = loadAutomationSettings('activity-a').settings.guildShip;
    const shipMode = '#guild-ship-guildShip-mode', shipMain = '#guild-ship-guildShip-enabled';
    const temporaryMode = originalShip.mode === 'small' ? 'redFirst' : 'small';
    await mutateSetting('/api/guild-ship/settings', 'guildShip.mode', shipMode, control => control.selectOption(temporaryMode), shipMain);
    assert.equal(loadAutomationSettings('activity-a').settings.guildShip.enabled, originalShip.enabled);
    await settings.locator('.activity-policy-summary').getByText('加入商船按实际需求交付库存物料。').waitFor();
    await page.screenshot({ path: path.join(output, 'guild-ship-form-' + width + '.png'), animations: 'disabled' });
    await mutateSetting('/api/guild-ship/settings', 'guildShip.mode', shipMode, control => control.selectOption(originalShip.mode), shipMain);
    await chooseActivity('rich-merchant');
    await panel.locator('.activity-policy-summary').getByText('钻石补料关闭').waitFor();
    assert.equal(await panel.locator('[data-merchant-setting]').count(), 4);
    await chooseActivity('hero-raid');
    await panel.locator('.activity-policy-summary').getByText('订单使用库存物料，转盘抽奖使用英雄副本抽卡券。').waitFor();
    await panel.locator('.activity-policy-summary').getByText('自动化总开关关闭，已选细项保留。', {exact:true}).waitFor();
    assert.equal(await panel.locator('[data-hero-raid-setting]').count(), 6);

    await page.locator('#activities-filter-active').click();
    await chooseActivity('live-甲');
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
    await chooseActivity('live-甲');
    expireLive = true;
    await page.locator('#activities-refresh').click();
    await page.waitForFunction(() => !activitiesData?.catalogOnly && activitiesData?.activities.find(row => row.id === 'live-甲')?.endTime < activitiesData.serverNow);
    await page.locator('#activities-filter-all').click();
    await chooseActivity('live-甲');
    await panel.locator('#activity-state').filter({ hasText: /^已结束$/ }).waitFor();
    assert.equal(await panel.locator('[data-activity-run]:enabled').count(), 0);
    expireLive = false;
    crossingMidnight = true;
    await page.clock.install();
    await page.locator('#activities-refresh').click();
    await chooseActivity('live-甲');
    await panel.getByText('昨天的测试日已签到', {exact:true}).waitFor();
    await page.evaluate(() => { window.legacySignButton = document.querySelector('[data-activity-run="festivalSign"]'); });
    const beforeMidnightWrites = writes.length;
    nextDay = true;
    await page.clock.fastForward(5000);
    await panel.getByText('今天尚未签到', {exact:true}).waitFor();
    assert.equal(await panel.getByText('昨天的测试日已签到', {exact:true}).count(), 0);
    await page.evaluate(() => window.legacySignButton.click());
    assert.equal(writes.length, beforeMidnightWrites, '换日后的旧签到入口不能提交');
    crossingMidnight = false;
    visitedPirateBoard = true;
    const pirateRead = page.waitForResponse(response => new URL(response.url()).pathname === '/api/pirates/board');
    await chooseActivity('pirates'); await pirateRead;
    await page.locator('#pirate-board-view').getByText('目标读取失败，详情见运行日志').waitFor();
    await context.close();
    console.log('通过：' + width + 'px 五种状态、筛选恢复、账号隔离、刷新失败及恢复');
  }
  assert.equal(connections, 0);
  assert.deepEqual(unrelatedReads, [], '编辑其他活动时不读取隐藏的海盗首杀页');
  assert.equal(writes.filter(route => route === '/api/accounts/active').length, 4);
  const settingWrites = writes.filter(route => ['/api/merchant/settings','/api/guild-ship/settings'].includes(route));
  assert.equal(settingWrites.length, expectedSettingsWrites, '每次显式修改只保存一次');
  assert.deepEqual(writes.filter(route => !['/api/accounts/active','/api/merchant/settings','/api/guild-ship/settings'].includes(route)), [], '未执行其他任务或配置写入');
  assert.deepEqual(loadAutomationSettings('activity-a').settings, baseline[0].settings);
  assert.deepEqual(loadAutomationSettings('activity-b'), baseline[1]);
  assert.deepEqual(errors, []);
  console.log('活动中心与专属表单浏览器验收通过，筛选和折叠零保存，参数修改按账号保存');
} finally {
  await browser?.close();
  for (const session of app.sessions.values()) session.client = null;
  app.server.closeAllConnections(); await app.close();
  assert.equal(path.dirname(directory), path.resolve(os.tmpdir()));
  assert(path.basename(directory).startsWith('cw-activities-browser-'));
  fs.rmSync(directory, { recursive: true, force: true });
}
