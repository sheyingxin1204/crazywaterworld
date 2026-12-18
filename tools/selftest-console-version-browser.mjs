// Headless Chromium with an emulated short viewport; isolated files and zero game traffic.
// Keyboard events below do not validate a physical device, native IME or a human keyboard session.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const temporaryRoot = fs.realpathSync(os.tmpdir());
const directory = fs.mkdtempSync(path.join(temporaryRoot, 'cw-console-version-browser-'));
const environment = ['CW_DATA_DIR', 'CW_CONFIG_PACK', 'CW_RESOURCE_DIR'];
const previousEnvironment = Object.fromEntries(environment.map(key => [key, process.env[key]]));
process.env.CW_DATA_DIR = directory;
process.env.CW_CONFIG_PACK = path.join(directory, 'config.json');
process.env.CW_RESOURCE_DIR = path.join(directory, 'resources');
fs.writeFileSync(process.env.CW_CONFIG_PACK, '[]');
const { GameClient } = await import('../src/client.mjs');
let connections = 0;
GameClient.prototype.connect = async () => { connections++; throw Error('版本浏览器测试禁止连接真实游戏'); };
const { saveStore } = await import('../src/accounts.mjs');
const { defaultSettings, saveAutomationSettings, loadAutomationSettings, settingsFile, SETTINGS_FORMAT, SETTINGS_SCHEMA_VERSION } = await import('../src/automation-settings.mjs');
const { createConsole } = await import('../src/server.mjs');
const id = 'console-version-browser';
const fixture = { id, label: '版本验收专用账号', url: 'wss://version-draft-fixture.invalid/game',
  login: { worldId: 1001, eworldParams: { openId: 'VERSION_FIXTURE_OPEN_ID', token: 'VERSION_FIXTURE_TOKEN', sign: 'VERSION_FIXTURE_SIGN' } },
  loginFrameHex: Buffer.from('VERSION_FIXTURE_LOGIN_FRAME').toString('hex'),
  lastSeen: { nickname: '版本验收专用角色', playerId: '990012340056789012', worldId: 1001, level: 36 },
  automation: { enabled: false, autoStart: false, paused: true } };
saveStore({ activeId: id, accounts: [fixture] });
const settings = defaultSettings(); settings.resources.allowDiamonds = true; settings.gold.enabled = false;
saveAutomationSettings(id, settings, { revision: 0 });

let app, base, port = 0, browser;
const errors = [], writes = [], unexpectedRequests = [];
const open = async () => {
  app = createConsole({ host: '127.0.0.1', port, protocol: {}, resourceUpdates: false,
    captureController: { inspectCaptureRecovery: () => ({ pending: false }), captureState: () => ({ running: false }) } });
  base = await app.listen(); port = app.server.address().port;
};
const close = async () => {
  if (!app) return;
  const closing = app; app = null;
  closing.server.closeAllConnections(); await closing.close();
};
const executablePath = [process.env.CW_BROWSER_TEST_EXECUTABLE, chromium.executablePath(),
  'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe']
  .find(file => file && fs.existsSync(file));

async function browserContext(options) {
  const origin = new URL(base).origin;
  const context = await browser.newContext({ ...options, acceptDownloads: true, serviceWorkers: 'block',
    colorScheme: 'dark', reducedMotion: 'reduce',
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: 'cw-theme', value: 'dark' }] }] } });
  // Only known fixture routes. Never reach real map/art caches or external URLs.
  // Account loading also reads saved lineup settings; this endpoint does not connect to the game.
  const reads = new Set(['/', '/favicon.ico', '/api/accounts', '/api/capture', '/api/events', '/api/loop', '/api/settings', '/api/lineup-presets']);
  const posts = new Set(['/api/settings', '/api/loop/stop']);
  await context.route('**/*', route => {
    const request = route.request(), { origin: target, pathname } = new URL(request.url());
    if (target === origin && ((request.method() === 'GET' && (reads.has(pathname) || pathname.startsWith('/ui/')))
      || (request.method() === 'POST' && posts.has(pathname)))) return route.continue();
    unexpectedRequests.push(`${request.method()} ${pathname}`);
    return route.abort();
  });
  return context;
}

async function assertLegacyLight(page) {
  assert.deepEqual(await page.evaluate(() => ({ darkPreference: matchMedia('(prefers-color-scheme: dark)').matches,
    consoleScheme: getComputedStyle(document.documentElement).colorScheme })), { darkPreference: true, consoleScheme: 'light' });
  assert.equal(await page.locator('#theme-trigger, #theme-menu, #theme-init').count(), 0);
  assert.equal(await page.locator('header').getByRole('button', { name: /主题|切换.*(?:深色|浅色|明暗)/ }).count(), 0);
}

// Calculate sRGB contrast from actual painted styles of selected solid-color text surfaces.
// Composite transparent backgrounds; reject images, filters and groups with opacity rather than guessing.
async function assertContrast(text, label, { lightSurface = false } = {}) {
  await text.waitFor({ state: 'visible' });
  const colors = await text.evaluate(node => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const rgba = color => {
      ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data, x => x / 255);
    };
    const layers = [];
    for (let item = node; item; item = item.parentElement) {
      const style = getComputedStyle(item);
      if (style.opacity !== '1' || style.filter !== 'none' || style.mixBlendMode !== 'normal') return { unsupported: item.tagName };
      if (layers.at(-1)?.[3] !== 1) {
        if (style.backgroundImage !== 'none' || style.backdropFilter !== 'none') return { unsupported: item.tagName };
        layers.push(rgba(style.backgroundColor));
      }
      if (item.matches(':modal')) break; // the page under the top layer is not the dialog background
    }
    return { foreground: rgba(getComputedStyle(node).color), layers };
  });
  assert(!colors.unsupported && colors.layers.at(-1)?.[3] === 1, `${label}：没有可精确计算的纯色背景`);
  const over = (back, alphaLayer) => back.map((x, i) => alphaLayer[i] * alphaLayer[3] + x * (1 - alphaLayer[3]));
  const luminance = rgb => rgb.reduce((sum, x, i) => sum + [0.2126, 0.7152, 0.0722][i]
    * (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4), 0);
  const [opaque, ...overlays] = colors.layers.reverse();
  const background = overlays.reduce(over, opaque.slice(0, 3));
  const bg = luminance(background), fg = luminance(over(background, colors.foreground));
  const ratio = (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05);
  if (lightSurface) assert(bg >= 0.75, `${label}：实测背景不是浅色（亮度 ${bg.toFixed(2)}）`);
  assert(ratio >= 4.5, `${label}：文字对比度 ${ratio.toFixed(2)} < 4.5`);
  console.log(`通过：${label} 实测对比度 ${ratio.toFixed(2)}:1`);
}

async function assertFits(dialog) {
  assert(await dialog.evaluate(node => {
    const r = node.getBoundingClientRect();
    return node.matches(':modal') && r.top >= 0 && r.bottom <= innerHeight + 1 && r.left >= 0 && r.right <= innerWidth + 1
      && node.scrollWidth <= node.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1;
  }), '短屏模态和页面应在视口内，无整页横向溢出');
}

async function tabTo(dialog, target) {
  const page = dialog.page();
  for (let i = 0; i < 20; i++) {
    assert(await dialog.evaluate(node => node.contains(document.activeElement)), 'Tab 不应进入背景页');
    if (await target.evaluate(node => node === document.activeElement)) {
      assert(await target.evaluate(node => {
        const r = node.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return node.matches(':focus-visible') && r.x >= 0 && r.y >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1
          && (hit === node || node.contains(hit));
      }), `键盘焦点应在视口内且没有遮挡：${await target.textContent()}`);
      return;
    }
    await page.keyboard.press('Tab');
  }
  assert.fail(`Tab 无法到达：${await target.textContent()}`);
}

async function assertDownload(warning, name, expectedSettings) {
  const [download] = await Promise.all([warning.page().waitForEvent('download'),
    warning.getByRole('button', { name: '下载游戏配置草稿', exact: true }).click()]);
  const downloadedFile = path.join(directory, name);
  await download.saveAs(downloadedFile);
  const contents = fs.readFileSync(downloadedFile, 'utf8');
  for (const marker of [fixture.id, fixture.label, fixture.url, fixture.lastSeen.nickname, fixture.lastSeen.playerId,
    fixture.loginFrameHex, ...Object.values(fixture.login.eworldParams)]) {
    assert(!contents.includes(marker) && !download.suggestedFilename().includes(marker), '草稿内容和文件名不能带账号或凭据标记');
  }
  assert.deepEqual(JSON.parse(contents), { format: SETTINGS_FORMAT, version: SETTINGS_SCHEMA_VERSION, settings: expectedSettings },
    '仅导出完整的游戏设置，不能附带账号、角色、运行状态、修订号或账本');
}

try {
  assert(executablePath, '需要已安装Chrome或Edge以运行真实浏览器专项');
  await open();
  const originalBase = base;
  browser = await chromium.launch({ executablePath, headless: true });
  const context = await browserContext({ viewport: { width: 1280, height: 900 } });
  const mobile = await browserContext({ viewport: { width: 320, height: 480 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const short = await mobile.newPage(), shortWrites = [];
  short.on('pageerror', error => errors.push(error.message));
  short.on('request', request => { if (request.method() === 'POST') shortWrites.push(new URL(request.url()).pathname); });
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/settings') {
      writes.push({ version: request.headers()['x-cw-console-version'], payload: request.postDataJSON() });
    }
  });
  await page.goto(base);
  await assertLegacyLight(page);
  const openSettings = async () => {
    await page.locator('#tabs [data-tab=settings]').click();
    await page.locator('[data-config-tab=base]').click();
    await page.locator('[data-config-family=foundation]').click();
    await page.locator('[data-config-group=resources]').click();
    const disclosure = page.locator('[data-config-branch="resources.allowDiamonds"] > .config-row .config-disclosure');
    if (await disclosure.getAttribute('aria-expanded') !== 'true') await disclosure.click();
    await page.locator('#config-state').filter({ hasText: '配置已同步' }).waitFor();
  };
  await openSettings();
  const budget = page.locator('#config-field-resources-diamondDailyLimit');
  const warning = page.locator('#console-version-warning'), reopen = page.locator('#console-version-open');
  assert.equal(await warning.isVisible(), false);
  assert.equal(await reopen.isVisible(), false);
  const oldVersion = await page.evaluate(() => window.cwConsoleVersion.version);
  assert(oldVersion); assert.equal(await page.evaluate(() => window.cwConsoleVersion.isStale()), false);
  const before = fs.readFileSync(settingsFile()), savedBaseline = loadAutomationSettings(id);
  const initialRevision = savedBaseline.revision;
  assert.equal(writes.length, 0, '打开配置不会自动写入');

  // Another tab remains on the automation page and exercises the other stale-draft export path.
  await short.goto(base);
  await assertLegacyLight(short);
  await short.reload();
  await assertLegacyLight(short);
  assert.deepEqual(await short.evaluate(() => [innerWidth, innerHeight]), [320, 480]);
  await short.locator('#tabs [data-tab=automation]').click();
  const center = short.locator('#automation-root [data-plan-draft-ready=true]');
  const identity = center.locator('.plan-identity').filter({ hasText: fixture.label });
  await assertContrast(identity, '自动化中心动态账号及已保存版本', { lightSurface: true });
  await center.getByRole('button', { name: /^自己挑选/ }).click();
  await center.getByLabel('搜索全部任务', { exact: true }).fill('点金');
  const gold = center.locator('[data-plan-task="gold.enabled"]').getByRole('switch');
  assert.equal(await gold.getAttribute('aria-checked'), 'false');
  await gold.click();
  assert.equal(await gold.getAttribute('aria-checked'), 'true');
  const preview = center.getByRole('button', { name: /^预览变更/ });
  await preview.focus(); await short.keyboard.press('Enter');
  const review = short.getByRole('dialog', { name: '计划变更预览', exact: true });
  await review.waitFor();
  await assertFits(review);
  await assertContrast(review.locator('.plan-dialog-heading p').filter({ hasText: fixture.label }), '计划预览角色和草稿基准', { lightSurface: true });
  await assertContrast(review.locator('.plan-notice'), '计划预览保存影响提示', { lightSurface: true });
  const risk = review.locator('.plan-review-risk');
  await assertContrast(risk.getByText(/点金/), '计划预览动态点金费用提示', { lightSurface: true });
  await tabTo(review, risk.locator('summary'));
  const details = review.locator('summary').filter({ hasText: '全部字段变化' });
  await tabTo(review, details);
  await short.keyboard.press('Space');
  await review.getByText('gold.enabled', { exact: true }).waitFor();
  assert(await review.locator('.plan-dialog-body').evaluate(node => node.scrollTop > 0), 'Tab 应能滚动到溢出预览区下方');
  const savePlan = review.getByRole('button', { name: '仅保存计划', exact: true });
  await tabTo(review, savePlan); // Focus only, do not save.
  await assertContrast(savePlan, '计划预览保存按钮');
  await short.keyboard.press('Escape');
  await review.waitFor({ state: 'hidden' });
  assert(await preview.evaluate(node => node === document.activeElement), 'Esc 后回到原预览按钮');
  assert.deepEqual(shortWrites, [], '编辑、预览和退出不能发送 POST');
  assert.deepEqual(fs.readFileSync(settingsFile()), before);
  console.log('通过：旧 cw-theme=dark 与系统深色输入，打开及刷新均浅色且无主题入口；320×480 Chromium 模拟短屏计划预览 Tab 滚动、保存焦点与 Esc 返回（不含真实设备/IME/真人验证）');

  // Let offline saves exhaust their existing finite network retries first. The
  // new backend must subsequently be detected by polling alone, without a write.
  await close();
  await budget.fill('1234'); await budget.blur();
  await page.waitForFunction(() => configEditor.saveRetries >= 3 && configEditor.saveTimer === null
    && !configEditor.savePromise && !configEditor.saving, null, { timeout: 20000 });
  assert.equal(await page.evaluate(() => configIsDirty()), true);
  assert.equal(await page.evaluate(() => configEditor.draft.resources.diamondDailyLimit), 1234);
  assert.equal(await page.evaluate(() => window.cwConsoleVersion.isStale()), false);
  assert.deepEqual(fs.readFileSync(settingsFile()), before);
  const offlineWrites = writes.length;
  assert(offlineWrites > 0, '实际经过离线保存失败');

  await open();
  assert.equal(base, originalBase, '重启复用原端口且保留旧tab');
  await page.waitForFunction(() => window.cwConsoleVersion.isStale(), null, { timeout: 8000 });
  await warning.waitFor({ state: 'visible' });
  assert(await warning.evaluate(dialog => dialog.matches(':modal')), '过期提示应打开为模态弹窗');
  await warning.getByRole('heading', { name: '需要刷新控制台' }).waitFor();
  assert.match(await warning.textContent(), /草稿/);
  assert.equal(await warning.getByRole('button', { name: '断开当前账号' }).isVisible(), false);
  assert.match(await page.locator('#config-state').textContent(), /页面已过期.*草稿已保留/);
  assert.equal(await page.evaluate(() => window.cwConsoleVersion.version), oldVersion, '旧页身份不能随响应静默升级');
  assert.equal(await budget.inputValue(), '1234');
  assert.equal(await page.evaluate(() => configIsDirty()), true);
  assert.equal(await page.evaluate(() => configEditor.draft.resources.diamondDailyLimit), 1234);
  await page.keyboard.press('Escape');
  await warning.waitFor({ state: 'hidden' });
  await reopen.waitFor({ state: 'visible' });
  await page.evaluate(() => call('/api/loop'));
  assert.equal(await warning.isVisible(), false, '关闭后重复轮询不应再抢占页面');
  assert.equal(await budget.inputValue(), '1234');
  assert.equal(await page.evaluate(() => window.cwConsoleVersion.isStale()), true);
  await reopen.click();
  await warning.getByRole('button', { name: '返回页面' }).click();
  await warning.waitFor({ state: 'hidden' });
  assert(await reopen.evaluate(button => button === document.activeElement), '手动打开后关闭应回到触发按钮');
  const [leavePrompt] = await Promise.all([
    page.waitForEvent('dialog', { timeout: 5000 }),
    page.evaluate(() => { setTimeout(() => location.reload(), 0); }),
  ]);
  assert.equal(leavePrompt.type(), 'beforeunload', '返回页面后手动刷新应提醒保留草稿');
  await leavePrompt.dismiss();
  assert.equal(await budget.inputValue(), '1234', '取消手动刷新后可以继续查看旧草稿');
  await reopen.click();
  await page.waitForTimeout(1600);
  assert.equal(writes.length, offlineWrites, '轮询发现版本变化后不能自动重发旧草稿');
  assert.deepEqual(fs.readFileSync(settingsFile()), before);
  console.log('通过：同端口后台重启由轮询识别，旧草稿保留，自动保存停止');

  const expectedConfig = structuredClone(savedBaseline.settings);
  expectedConfig.resources.diamondDailyLimit = 1234;
  await assertDownload(warning, 'advanced-draft.json', expectedConfig);
  assert.equal(writes.length, offlineWrites, '下载草稿不发送保存请求');
  const shortWarning = short.locator('#console-version-warning');
  await shortWarning.waitFor({ state: 'visible' });
  assert.equal(await short.evaluate(() => window.cwConsoleVersion.version), oldVersion);
  assert.equal(await short.evaluate(() => window.cwConsoleVersion.isStale()), true);
  await assertFits(shortWarning);
  await assertContrast(shortWarning.locator('#console-version-description'), '旧页面版本弹窗正文', { lightSurface: true });
  const expectedPlan = structuredClone(savedBaseline.settings);
  expectedPlan.gold.enabled = true;
  await assertDownload(shortWarning, 'plan-draft.json', expectedPlan);
  const shortActions = shortWarning.locator('summary');
  await tabTo(shortWarning, shortActions);
  await short.keyboard.press('Enter');
  await assertFits(shortWarning);
  await tabTo(shortWarning, shortWarning.getByRole('button', { name: '停止当前账号挂机', exact: true }));
  await short.keyboard.press('Escape');
  await shortWarning.waitFor({ state: 'hidden' });
  assert.deepEqual(shortWrites, [], '计划草稿下载与查看短屏停止入口不能产生 POST');
  assert.deepEqual(fs.readFileSync(settingsFile()), before);
  console.log('通过：320×480 旧版本弹窗可用 Tab 到达停止入口；高级配置和自动化计划下载均仅含完整游戏配置，无账号/角色/登录标记');

  // Bypass the frontend helper deliberately to verify the HTTP fence as well.
  const blocked = await page.evaluate(async ({ id, oldVersion }) => {
    const payload = { settings: configEditor.draft, revision: configEditor.data.revision, baseRevision: configEditor.data.baseRevision };
    const results = [];
    for (const version of [oldVersion, null]) {
      const response = await fetch('/api/settings?account=' + id, { method: 'POST',
        headers: { 'content-type': 'application/json', ...(version === null ? {} : { 'X-CW-Console-Version': version }) }, body: JSON.stringify(payload) });
      results.push({ status: response.status, data: await response.json(), version: response.headers.get('X-CW-Console-Version') });
    }
    return results;
  }, { id, oldVersion });
  for (const result of blocked) {
    assert.equal(result.status, 409); assert.equal(result.data.code, 'CLIENT_VERSION_MISMATCH');
    assert.notEqual(result.version, oldVersion);
  }
  assert.deepEqual(fs.readFileSync(settingsFile()), before);
  const accountActions = warning.locator('summary', { hasText: '当前账号操作' });
  await accountActions.click();
  // Model a running loop only in memory, without ever starting a task or a game client.
  const loop = app.sessions.get(id).loop, controller = new AbortController();
  Object.assign(loop, { running: true, controller });
  controller.signal.addEventListener('abort', () => { loop.running = false; }, { once: true });
  const stopResponse = page.waitForResponse(response => response.request().method() === 'POST'
    && new URL(response.url()).pathname === '/api/loop/stop');
  await warning.getByRole('button', { name: '停止当前账号挂机', exact: true }).click();
  const stopped = await stopResponse;
  assert.equal(stopped.status(), 200);
  assert.equal(new URL(stopped.url()).searchParams.get('account'), id);
  assert.equal(stopped.request().headers()['x-cw-console-version'], oldVersion);
  assert.equal(controller.signal.aborted, true, '旧页的停止应中止隔离账号的运行控制器');
  assert.equal(loop.running, false);
  assert.equal(loadAutomationSettings(id).revision, initialRevision);
  console.log('通过：草稿可下载，旧版本/缺版本真实浏览器请求均409，停止接口仍200');

  fs.mkdirSync(path.resolve('output/playwright'), { recursive: true });
  await accountActions.click();
  await warning.screenshot({ path: path.resolve('output/playwright/console-version-stale.png') });
  await page.setViewportSize({ width: 360, height: 640 });
  await accountActions.click();
  const fits = await warning.evaluate(dialog => {
    const box = dialog.getBoundingClientRect();
    return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight
      && dialog.scrollWidth <= dialog.clientWidth + 1;
  });
  assert(fits, '手机宽度下展开账号操作后弹窗应在视口内且无需横向滚动');
  await accountActions.click();
  await warning.screenshot({ path: path.resolve('output/playwright/console-version-stale-mobile.png') });
  await warning.getByRole('button', { name: '返回页面' }).click();
  await warning.waitFor({ state: 'hidden' });
  const entryBox = await reopen.boundingBox();
  assert(entryBox && entryBox.x >= 0 && entryBox.x + entryBox.width <= 360, '手机页头可见过期提示入口');
  await reopen.click();
  await page.setViewportSize({ width: 1280, height: 900 });
  const refreshPrompts = [];
  const recordPrompt = async dialog => { refreshPrompts.push(dialog.type()); await dialog.accept(); };
  page.on('dialog', recordPrompt);
  await Promise.all([page.waitForNavigation(), warning.getByRole('button', { name: '刷新页面', exact: true }).click()]);
  page.off('dialog', recordPrompt);
  assert.deepEqual(refreshPrompts, [], '在过期弹窗点击刷新应直接加载新版');
  await assertLegacyLight(page);
  await openSettings();
  const newVersion = await page.evaluate(() => window.cwConsoleVersion.version);
  assert.notEqual(newVersion, oldVersion); assert.equal(newVersion, blocked[0].version);
  assert.equal(await page.evaluate(() => window.cwConsoleVersion.isStale()), false);
  assert.equal(await warning.isVisible(), false);
  assert.equal(await reopen.isVisible(), false);
  assert.equal(await budget.inputValue(), String(settings.resources.diamondDailyLimit), '刷新加载已保存配置，旧草稿留在下载文件');
  const savedResponse = page.waitForResponse(response => response.request().method() === 'POST'
    && new URL(response.url()).pathname === '/api/settings' && response.status() === 200);
  await budget.fill('2345'); await budget.blur(); await savedResponse;
  await page.locator('#config-state').filter({ hasText: '配置已同步' }).waitFor();
  assert.equal(writes.at(-1).version, newVersion);
  const saved = loadAutomationSettings(id); assert.equal(saved.settings.resources.diamondDailyLimit, 2345);
  assert.equal(saved.revision, initialRevision + 1);
  assert.equal(connections, 0); assert.deepEqual(errors, []); assert.deepEqual(unexpectedRequests, []);
  console.log('通过：手动刷新提示保留草稿，弹窗内一键刷新后携带新版本正常保存，全程零游戏连接');
  await mobile.close();
  await context.close();
} finally {
  await browser?.close(); await close();
  for (const key of environment) if (previousEnvironment[key] === undefined) delete process.env[key]; else process.env[key] = previousEnvironment[key];
  assert.equal(path.dirname(path.resolve(directory)), temporaryRoot);
  assert(path.basename(directory).startsWith('cw-console-version-browser-'));
  fs.rmSync(directory, { recursive: true, force: true });
}
