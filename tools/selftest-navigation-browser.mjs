// 隔离账号验证刷新后的导航恢复；仅操作界面，不连接游戏或保存配置。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-navigation-browser-'));
process.env.CW_DATA_DIR = directory;
process.env.CW_CONFIG_PACK = path.join(directory, 'config.json');
process.env.CW_RESOURCE_AUTO_UPDATE = '0';
fs.writeFileSync(process.env.CW_CONFIG_PACK, '[]');
const { saveStore } = await import('../src/accounts.mjs');
const { defaultSettings, saveAutomationSettings, loadAutomationSettings } = await import('../src/automation-settings.mjs');
const { GameClient } = await import('../src/client.mjs');
const { createConsole } = await import('../src/server.mjs');
let connections = 0;
const originalConnect = GameClient.prototype.connect;
GameClient.prototype.connect = async () => { connections++; throw new Error('导航验收禁止连接游戏'); };
const account = 'navigation-browser', label = '导航验收账号';
saveStore({ activeId: account, accounts: [{ id: account, label, url: 'wss://fixture.invalid', login: {},
  automation: { enabled: false, autoStart: false, paused: true } }] });
const settings = defaultSettings();
settings.building.collect = true;
saveAutomationSettings(account, settings, { revision: 0 });
const baseline = loadAutomationSettings(account);
const app = createConsole({ port: 0, protocol: {} });
const output=path.resolve('output/navigation');fs.mkdirSync(output,{recursive:true});
let browser;
const errors = [];
let settingsWrites = 0;
try {
  const base = await app.listen();
  const executablePath = process.env.CW_BROWSER_TEST_EXECUTABLE || [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ].find(fs.existsSync);
  assert(executablePath, '未找到测试浏览器');
  browser = await chromium.launch({ executablePath, headless: true });
  for (const [name, viewport] of [['desktop', { width: 1440, height: 1000 }], ['mobile', { width: 390, height: 844 }]]) {
    const context = await browser.newContext({ viewport, hasTouch: name === 'mobile' });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/settings') settingsWrites++;
    });
    const tab = async (id, resource) => {
      await page.locator('#account-picker-title').filter({ hasText: label }).waitFor();
      await page.locator('#tabs [data-tab="' + id + '"][aria-current="page"]').waitFor({state:'attached'});
      await page.locator('#tab-' + (resource || id)).waitFor({ state: 'visible' });
      if (resource) await page.locator('[data-resource-tab="' + resource + '"][aria-current="page"]').waitFor({state:'attached'});
    };
    const config = async (category, group) => {
      await tab('settings');
      await page.locator('[data-config-tab="' + category + '"][aria-selected="true"]').waitFor();
      await page.locator('#config-group-' + group).waitFor({ state: 'visible' });
      await page.locator('#config-state').filter({ hasText: '配置已同步' }).waitFor();
    };
    const main = async id => {
      if(id==='resources'){
        await page.locator('#console-quick-open').click();
        await page.locator('#console-quick-query').fill('杂项');
        await page.getByRole('option').filter({hasText:'更多功能'}).first().click();
      } else if(id==='activities'){
        await page.locator('.harbor-more').click();
        await page.locator('#home-menu .menu-activities').click();
      } else await page.locator('#tabs [data-tab="' + id + '"]').click();
    };
    const cityWar = async () => {
      await main('settings');
      await page.locator('[data-config-tab="world"]').click();
      await page.locator('[data-config-group="cityWar"]').click();
      await config('world', 'cityWar');
    };
    const reloadFrom = async (state, hash = '') => {
      await page.evaluate(({ state, hash }) => history.replaceState(state, '', location.pathname + location.search + hash), { state, hash });
      await page.reload();
    };

    await page.addInitScript(()=>localStorage.setItem('cw-theme','dark'));
    await page.emulateMedia({colorScheme:'dark'});
    await page.goto(base);
    assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).colorScheme),'light');
    await tab('overview');
    await page.locator('#home-root').getByText('今日任务').waitFor();
    const search = page.getByRole('button', { name: '站内搜索', exact: true });
    const dialog = page.getByRole('dialog', { name: '站内搜索' });
    const query = dialog.getByRole('combobox');
    const searchBox = await search.boundingBox();
    const accountBox = await page.locator('#tabs [data-tab=account]').boundingBox();
    assert(searchBox.x + searchBox.width <= accountBox.x, '搜索和头像不重叠');
    assert.equal(await page.locator('#theme-trigger, #theme-menu, #theme-init').count(),0);
    if (name === 'desktop') {
      const logBox = await page.locator('#logs-open').boundingBox();
      assert(logBox.x + logBox.width <= searchBox.x && Math.abs(logBox.y - searchBox.y) <= 1);
    }
    await search.click();
    assert(await query.evaluate(input => input === document.activeElement));
    await query.fill('自动激活藏品');
    await dialog.getByRole('option', { selected: true }).filter({ hasText: '自动激活藏品' }).waitFor();
    await query.press('Enter');
    await config('antique', 'antique');
    await page.waitForFunction(() => {
      const bounds = document.getElementById('config-field-antique-activate').getBoundingClientRect();
      return bounds.height > 0 && bounds.top >= 0 && bounds.bottom <= innerHeight;
    });
    assert(await page.locator('#config-field-antique-activate').evaluate(field => {
      const row = field.closest('.config-row');
      return !row.matches(':focus-within') && getComputedStyle(row).outlineStyle === 'none';
    }), '配置项应滚入视口，不获得焦点或显示外框');
    await page.keyboard.press('Control+k');
    await query.fill('无此功能xyz');
    await dialog.getByRole('status').filter({ hasText: '没有找到匹配的结果' }).waitFor();
    await page.locator('#console-quick-reset').click();
    assert.equal(await query.inputValue(), '');
    assert(await query.evaluate(input => input === document.activeElement));
    await query.fill('首页');
    await dialog.getByRole('option', { selected: true }).filter({ hasText: '首页' }).waitFor();
    await query.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
    assert(await dialog.isVisible(), '中文输入法确认不会跳转');
    for (const [word, area] of [['世界地图', 'world-map-fleets'], ['资源田', 'resource-fields-overview'], ['硅矿', 'silicon-overview'], ['运行概览', 'overview-task-groups']]) {
      await query.fill(word);
      await query.press('Enter');
      await page.waitForFunction(area => window.cwConsoleStore.getState().view.area === area, area);
      await page.locator('.island-title h2').filter({ hasText: word }).waitFor({ state: 'visible' });
      assert(await page.locator('#' + area).evaluate(node => node.closest('[data-slot=card]').getBoundingClientRect().height > 0), '无游戏数据时仍显示目标页面');
      await search.click();
    }
    for (const word of ['收取建筑产出', '自动领取产出']) {
      await query.fill(word);
      await dialog.getByRole('option').filter({ hasText: '自动领取产出' }).first().click();
      await config('base', 'building');
      await page.waitForFunction(() => { const field = document.getElementById('config-field-building-collect').getBoundingClientRect(); return field.top >= 0 && field.bottom <= innerHeight; });
      await search.click();
    }
    await query.fill('巨轮');
    await dialog.getByRole('option').filter({ hasText: '万吨巨轮' }).first().click();
    await config('world', 'treasure');
    await search.click();
    await query.fill('杂项 仓库');
    const first = await query.getAttribute('aria-activedescendant');
    await query.press('ArrowDown');
    assert.notEqual(await query.getAttribute('aria-activedescendant'), first);
    await dialog.getByRole('option').filter({ hasText: '养成材料' }).click();
    await tab('resources', 'inventory');
    await page.locator('#inventory-tab-growth[aria-selected="true"]').waitFor();
    await search.click();
    await query.fill('总览');
    await dialog.getByRole('option', { selected: true }).click();
    await tab('overview');
    assert(await page.locator('#tab-overview').evaluate(async section => {
      await new Promise(requestAnimationFrame);
      return !section.matches(':focus-within') && getComputedStyle(section).outlineStyle === 'none';
    }), '跳回总览后整页不获得焦点或显示外框');
    await search.click();
    await query.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert(await search.evaluate(button => button === document.activeElement));
    await reloadFrom(null);
    await tab('overview');
    assert.equal(await page.locator('#tabs [data-tab="activities"]').getAttribute('aria-label'), '活动');
    assert.equal(await page.locator('#tabs [data-tab="resources"]').getAttribute('aria-label'), '杂项');
    assert.deepEqual(await page.locator('[data-resource-tab]').allTextContents(), ['联盟', '仓库', '英雄与装备', '礼包兑换', '日常任务']);
    await main('settings');
    await config('base', 'building');
    const blocked = page.locator('#config-field-building-collect-note');
    await blocked.filter({hasText:/基地执行总开关、建筑总开关/}).waitFor();
    await blocked.getByRole('button', {name:'定位开关'}).click();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'config-field-loop-world');
    if (name === 'mobile') {
      await page.locator('.preview-jump').click();
      assert.equal(await page.evaluate(()=>document.activeElement.id),'config-preview-scope');
    }
    await page.reload();
    await config('base', 'building');

    await cityWar();
    assert.equal(new URL(page.url()).hash, '#config-group-cityWar');
    await page.reload();
    await config('world', 'cityWar');
    await page.locator('[data-config-tab="base"]').click();
    await page.locator('[data-config-family="production"]').click();
    await page.locator('[data-config-group="farm"]').click();
    await config('base', 'farm');
    await page.reload();
    await config('base', 'farm');

    // 已载入的草稿返回配置时可能不重绘，仍须恢复当前分组的 URL。
    await cityWar();
    await main('overview');
    await tab('overview');
    assert.equal(new URL(page.url()).hash, '');
    await main('settings');
    await config('world', 'cityWar');
    assert.equal(new URL(page.url()).hash, '#config-group-cityWar');
    await page.reload();
    await config('world', 'cityWar');
    await main('overview');
    await page.reload();
    await tab('overview');
    assert.equal(new URL(page.url()).hash, '');

    await cityWar();
    await main('resources');
    if(await page.locator('.harbor-heroes').isVisible()) await page.locator('.harbor-heroes').click();
    else {await page.locator('.harbor-more').click();await page.locator('#home-menu .menu-heroes').click();}
    await tab('resources', 'heroes');
    assert.equal(new URL(page.url()).hash, '');
    await main('settings');
    await config('world', 'cityWar');
    assert.equal(new URL(page.url()).hash, '#config-group-cityWar');
    await main('resources');
    await tab('resources', 'heroes');
    await page.reload();
    await tab('resources', 'heroes');
    await page.locator('.harbor-daily').click();
    await page.reload();
    await tab('resources', 'dailies');
    await page.locator('#tab-dailies').getByText('账号已暂停，请先恢复托管').waitFor();
    if(await page.locator('.harbor-heroes').isVisible()) await page.locator('.harbor-heroes').click();
    else {await page.locator('.harbor-more').click();await page.locator('#home-menu .menu-heroes').click();}

    // 活动独立为顶级页面，返回杂项继续显示原子页。
    await main('activities');
    await tab('activities');
    assert.equal(await page.locator('#resource-tabs').isVisible(), false);
    await main('resources');
    await tab('resources', 'heroes');
    await main('activities');
    await page.reload();
    await tab('activities');
    assert.equal(await page.locator('#resource-tabs').isVisible(), false);

    // 旧版保存在资源与玩法中的活动位置迁移到顶级活动；杂项仍默认打开联盟。
    await reloadFrom({ consoleView: { tab: 'resources', resource: 'activities' } });
    await tab('activities');
    assert.equal(await page.locator('#resource-tabs').isVisible(), false);
    await page.waitForFunction(() => history.state?.consoleView?.tab === 'activities');
    await main('resources');
    await tab('resources', 'guild');

    // 独立登录设置入口已并入账号，旧页面记录恢复到账号列表。
    await reloadFrom({ consoleView: { tab: 'login-settings', resource: 'guild' } });
    await tab('account');
    assert.equal(await page.locator('#tabs [data-tab="login-settings"]').count(), 0);
    await page.locator('#accounts [data-account-action="login-settings"]').waitFor();
    assert.equal(await page.locator('#account-login-dialog').isVisible(), false);
    await page.waitForFunction(() => history.state?.consoleView?.tab === 'account');

    // 显式配置深链优先于原来的主页面；旧版分组链接沿用现有迁移。
    await reloadFrom({ consoleView: { tab: 'overview', resource: 'guild' } }, '#config-group-cityWar');
    await config('world', 'cityWar');
    await reloadFrom({ consoleView: { tab: 'resources', resource: 'heroes' } }, '#config-group-equipment-legacy');
    await config('equipment', 'forge');
    await reloadFrom({ consoleView: { tab: 'missing-page', resource: 'heroes' } });
    await tab('overview');
    await page.waitForFunction(() => history.state?.consoleView?.tab === 'overview');
    await reloadFrom({ consoleView: { tab: 'resources', resource: 'missing-resource' } });
    await tab('resources', 'guild');
    await reloadFrom(null, '#journal');
    await tab('overview');
    await page.locator('#journal-dialog[open]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.harbor-more').click();
    await page.locator('#home-menu').getByRole('button', { name: '联盟' }).click();
    await page.reload();
    await tab('resources', 'guild');
    assert.equal(new URL(page.url()).hash, '');
    await reloadFrom(null, '#pirate-first-kill');
    await tab('stages');
    await main('overview');
    await page.reload();
    await tab('overview');
    assert.equal(new URL(page.url()).hash, '');
    // Use the public navigation for each view. No fixture script may force a route.
    const shell = page.locator('#island-root');
    const chooseMore = async key => {
      await page.locator('.harbor-more').click();
      await page.locator('#home-menu .menu-' + key).click();
    };
    const verifyShell = async (route, title) => {
      await shell.getByRole('heading', { name: title, exact: true }).waitFor();
      await page.locator('#tab-' + route).waitFor();
      assert(await page.locator('#account-picker-trigger').isVisible(), route);
      assert.equal(await page.locator('#account-pause').textContent(), '恢复托管');
      assert.equal(await page.locator('#tabs').count(), 1);
      assert.equal(await page.locator('#account-picker-list').count(), 1);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ' ' + route + ' 无横向溢出');
    };
    if (name === 'mobile') await chooseMore('manual'); else await main('manual');
    await verifyShell('manual','基地');
    await shell.getByRole('button',{name:'仓库'}).click();
    await verifyShell('inventory','仓库');
    await page.locator('.harbor-daily').click();
    await verifyShell('dailies','日常任务');
    if (name === 'mobile') await chooseMore('heroes');
    else await page.locator('.harbor-heroes').click();
    await verifyShell('heroes','英雄与装备');
    await shell.getByRole('button',{name:'我的阵容'}).click();
    await verifyShell('lineups','我的阵容');
    for (const [key,title] of [['stages','挑战'],['activities','活动中心'],['guild','联盟'],['giftcodes','礼包兑换'],['account','账号管理']]) {
      await chooseMore(key);
      await verifyShell(key,title);
    }
    if (name === 'mobile') await chooseMore('world-map-fleets'); else await page.locator('.harbor-map').click();
    await verifyShell('overview','世界地图');
    await shell.getByRole('button',{name:'资源田'}).click();
    await verifyShell('overview','资源田');
    await page.reload();
    await verifyShell('overview','资源田');
    await shell.getByRole('button',{name:'硅矿'}).click();
    await verifyShell('overview','硅矿');
    await main('overview');
    await page.locator('#home-root .harbor-summary').waitFor();
    if (name === 'desktop') {
      for (const width of [320, 360, 390, 768, 1024, 1280, 1440, 1672]) {
        await page.setViewportSize({ width, height: 720 });
        await search.click();
        await query.fill('领取');
        await dialog.getByRole('option').first().waitFor();
        const layout = await page.evaluate(() => {
          const dialog = document.getElementById('console-quick-dialog'), bounds = dialog.getBoundingClientRect(), results = document.getElementById('console-quick-results').getBoundingClientRect();
          return { fits: document.documentElement.scrollWidth <= innerWidth && dialog.scrollWidth <= dialog.clientWidth,
            dialog: bounds.top >= 0 && bounds.bottom <= innerHeight, results: results.height > 0 && results.bottom <= bounds.bottom };
        });
        assert.deepEqual(layout, { fits: true, dialog: true, results: true }, '搜索弹窗 ' + width);
        await page.screenshot({ path: path.join(output, 'search-' + width + '.png'), animations: 'disabled' });
        await query.fill('无此功能xyz');
        await page.locator('#console-quick-reset').click();
        await query.press('Escape');
        assert(await search.evaluate(button => button === document.activeElement));
      }
    }
    await context.close();
    console.log('通过：' + name + ' 页头搜索位置、快捷键、配置项滚动定位、总览与仓库分类跳转，导航刷新恢复、深链与无效状态回退');
  }
  assert.deepEqual(errors, []);
  assert.equal(settingsWrites, 0, '导航不保存配置');
  assert.equal(connections, 0, '导航不连接游戏');
  const after = loadAutomationSettings(account);
  assert.equal(after.revision, baseline.revision);
  assert.deepEqual(after.settings, baseline.settings);
  for (const session of app.sessions.values()) {
    assert.equal(session.client, null);
    assert.equal(session.loop.running, false);
  }
  console.log('通过：零配置写入、零游戏连接，导航恢复不改变账号设置');
} finally {
  await browser?.close();
  app.server.closeAllConnections();
  await app.close();
  GameClient.prototype.connect = originalConnect;
  if (path.dirname(directory) !== path.resolve(os.tmpdir()) || !path.basename(directory).startsWith('cw-navigation-browser-')) throw new Error('拒绝清理意外目录');
  fs.rmSync(directory, { recursive: true, force: true });
}
