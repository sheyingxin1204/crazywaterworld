import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const temporary = fs.realpathSync(os.tmpdir()), directory = fs.mkdtempSync(path.join(temporary, 'cw-wechat-browser-'));
process.env.CW_DATA_DIR = directory;
process.env.CW_CONFIG_PACK = path.join(directory, 'config.json');
process.env.CW_CA_DIR = path.join(directory, 'certificates');
process.env.CW_RESOURCE_AUTO_UPDATE = '0';
fs.writeFileSync(process.env.CW_CONFIG_PACK, '[]');
const { createConsole } = await import('../src/server.mjs');
const { findHeadlessBrowser } = await import('../src/platform/browser.mjs');
const { GameClient } = await import('../src/client.mjs');
let connections = 0, starts = 0, cancels = 0, state = { phase: 'cancelled', id: null }, qrImage = '';
GameClient.prototype.connect = async () => { connections++; throw Error('界面验收不得连接游戏'); };
const controller = {
  start() { starts++; state = { id: 'fixture-' + starts, phase: 'waiting', qrImage, expiresAt: Date.now() + 300000, error: null }; return Promise.resolve({ ...state }); },
  status(id) { if (id && id !== state.id) throw Error('会话已变化'); return { ...state }; },
  async cancel(id) { this.status(id); cancels++; state = { ...state, phase: 'cancelled', qrImage: null }; },
  takeCredential() { throw Error('界面验收不产生游戏凭据'); },
  async close() { state = { phase: 'cancelled', id: null }; },
};
const app = createConsole({ port: 0, protocol: {}, wechatLoginController: controller });
const output = path.resolve('output/playwright'); fs.mkdirSync(output, { recursive: true });
let browser;
try {
  const url = await app.listen(), executablePath = findHeadlessBrowser();
  if (!executablePath) throw Error('浏览器验收需要已有 Chrome/Edge，不自动下载');
  browser = await chromium.launch({ executablePath, headless: true });
  for (const width of [1440, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: width > 600 ? 720 : 844 }, isMobile: width < 600, hasTouch: width < 600 });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const captureWrites = [];
    page.on('request', request => { if (request.method() === 'POST' && new URL(request.url()).pathname.startsWith('/api/capture/')) captureWrites.push(request.url()); });
    await page.route('**/api/accounts/wechat-login/status**', route => route.fulfill({ json: { ...state } }));
    await page.route('**/api/accounts/wechat-login/save**', route => route.fulfill({ status: 500, json: { error: '模拟保存失败，请核对后重试。' } }));
    await page.goto(url);
    qrImage = await page.evaluate(() => {
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 260;
      const context = canvas.getContext('2d'); context.fillStyle = 'white'; context.fillRect(0, 0, 260, 260); context.fillStyle = 'black';
      for (let y = 0; y < 21; y++) for (let x = 0; x < 21; x++) if ((x * 5 + y * 7) % 3) context.fillRect(25 + x * 10, 25 + y * 10, 10, 10);
      context.fillStyle = 'white'; context.fillRect(60, 108, 140, 38); context.fillStyle = 'black'; context.font = '18px sans-serif'; context.fillText('LOCAL TEST', 72, 133);
      return canvas.toDataURL('image/png');
    });
    await page.locator('#tabs [data-tab="account"]').click();
    await page.locator('#account-add').click();
    assert(await page.locator('[data-login-channel="wechat"]').isVisible());
    assert(await page.locator('[data-login-channel="douyin"]').isVisible());
    assert.equal(await page.locator('#account-add-channels .account-platform').count(), 4);
    assert.equal(await page.locator('.account-platform-wechat [data-login-channel]').count(), 2);
    assert.match(await page.locator('.account-platform-wechat').innerText(), /手机扫码无需安装证书/);
    await page.screenshot({ animations: 'disabled', path: path.join(output, 'account-channels-' + width + '.png') });
    const before = starts;
    await page.locator('[data-login-channel="wechat-qr"]').click();
    assert.equal(starts, before, '进入渠道不自动请求微信');
    assert(await page.locator('#account-add-capture').isHidden());
    await page.locator('#wechat-start').click();
    await page.waitForFunction(() => document.getElementById('wechat-qr').naturalWidth > 0);
    assert.equal(starts, before + 1);
    assert(await page.locator('#wechat-hint').innerText().then(text => text.includes('应用宝')));
    await page.screenshot({ animations: 'disabled', path: path.join(output, `wechat-native-${width}.png`), fullPage: true });
    const layout = await page.evaluate(() => ({ viewport: innerWidth, width: document.documentElement.scrollWidth,
      overflow: [...document.querySelectorAll('body *')].filter(el => el.getBoundingClientRect().right > innerWidth + 1).map(el => el.id || el.tagName).slice(0, 12) }));
    assert(layout.width <= layout.viewport, JSON.stringify(layout));
    const qrBounds = await page.locator('#wechat-qr').boundingBox();
    assert(qrBounds && qrBounds.x >= 0 && qrBounds.x + qrBounds.width <= width, '二维码完整显示在视口内');
    state = { ...state, phase: 'expired', error: null };
    await page.waitForFunction(() => document.getElementById('wechat-hint').textContent.includes('已过期'));
    assert(await page.locator('#wechat-save').isHidden());
    await page.locator('#wechat-start').click();
    await page.waitForFunction(() => document.getElementById('wechat-qr').naturalWidth > 0);
    state = { ...state, phase: 'error', error: '微信扫码已确认，但授权服务拒绝了首次回调请求（HTTP 403）。诊断码 WX_CALLBACK_FORBIDDEN。' };
    await page.waitForFunction(() => document.getElementById('wechat-hint').textContent.includes('HTTP 403'));
    assert.match(await page.locator('#account-add-step').innerText(), /登录验证/);
    assert(await page.locator('#wechat-qr').isHidden());
    await page.screenshot({ animations: 'disabled', path: path.join(output, 'wechat-forbidden-' + width + '.png') });
    await page.locator('#wechat-start').click();
    await page.waitForFunction(() => document.getElementById('wechat-qr').naturalWidth > 0);
    state = { ...state, phase: 'captured', error: null, choices: Array.from({ length: 40 }, (_, index) => ({
      id: 'role-' + index, accountId: 'local-fixture', nickname: '同名船长-LongCaptainName' + index,
      worldId: 1000 + index, worldName: '海岛' + (1000 + index) + '服', level: 33, power: 12345,
    })) };
    await page.locator('#wechat-roles input').first().waitFor({ state: 'visible' });
    assert.equal(await page.locator('#wechat-roles input').count(), 40);
    assert(await page.locator('#wechat-save').isDisabled());
    await page.locator('#wechat-roles input').last().check();
    assert.match(await page.locator('#wechat-result').innerText(), /海岛1039服/);
    await page.locator('#wechat-save').click();
    await page.waitForFunction(() => document.getElementById('wechat-hint').textContent.includes('模拟保存失败'));
    assert(await page.locator('#wechat-roles input').last().isChecked(), '保存失败后保留选择');
    await page.locator('#wechat-save').scrollIntoViewIfNeeded();
    await page.screenshot({ animations: 'disabled', path: path.join(output, 'wechat-roles-' + width + '.png') });
    const roleLayout = await page.evaluate(() => {
      const dialog = document.getElementById('account-add-dialog'), close = document.getElementById('account-add-close').getBoundingClientRect(), back = document.getElementById('account-add-back').getBoundingClientRect();
      const roles = document.querySelector('#wechat-roles .phone-roles');
      return { fits: dialog.scrollWidth <= dialog.clientWidth && document.documentElement.scrollWidth <= innerWidth,
        scrolls: roles.scrollHeight > roles.clientHeight, controlsVisible: close.y >= 0 && close.bottom <= innerHeight && back.y >= 0 && back.bottom <= innerHeight };
    });
    assert.deepEqual(roleLayout, { fits: true, scrolls: true, controlsVisible: true });
    assert.deepEqual(captureWrites, [], '扫码验收未触发证书或代理采集');
    const old = cancels;
    await page.locator('#account-add-back').click();
    await page.locator('[data-login-channel="wechat"]').waitFor({ state: 'visible' });
    assert.equal(cancels, old + 1);
    assert(await page.locator('[data-login-channel="wechat"]').isVisible());
    await page.locator('[data-login-channel="alipay"]').click();
    assert(await page.locator('#account-add-alipay').isVisible());
    await page.locator('#account-add-back').click();
    await page.locator('[data-login-channel="phone"]').click();
    assert(await page.locator('#phone-password-panel').isVisible());
    await page.locator('#account-add-close').click();
    assert.deepEqual(errors, []); await context.close();
    console.log(`通过：${width}px 平台分组、完整二维码、过期与 403、长角色列表、保存失败保留及取消切换`);
  }
  assert.equal(connections, 0);
  console.log('微信扫码浏览器验收通过（模拟二维码，零微信/游戏连接）');
} finally {
  await browser?.close(); app.server.closeAllConnections(); await app.close();
  assert.equal(path.dirname(directory), temporary); fs.rmSync(directory, { recursive: true, force: true });
}
