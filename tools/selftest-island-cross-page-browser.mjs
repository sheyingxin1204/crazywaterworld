// T02：同一浏览器页跨报告、库存、托管计划，实际交付三个甲角色的迟到 GET。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const widths = [1440, 1280, 768, 360, 320];
const timeout = 12_000;
const giftKey = 'dailies.claimGift';
const chestKey = 'dailies.claimDailyChest';
const betaReportKey = 'dailies.claimTasks';
const plank = 'WOOD_PLANK';
const activePath = '/api/accounts/active';
const cases = { plan: '/api/settings', stock: '/api/world', report: '/api/loop' };
const temp = fs.realpathSync(os.tmpdir());
const directory = fs.mkdtempSync(path.join(temp, 'cw-island-t02-'));

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function within(promise, message) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeout);
  })]).finally(() => clearTimeout(timer));
}

// 按浏览器的同一个 Request 对象等完整响应，不用 route.fulfill 返回或取消当成已到达。
async function deliver(page, gate, verifyBody) {
  assert(gate.request, `${gate.name} 未拦到甲的请求`);
  const received = page.waitForResponse(response => response.request() === gate.request, { timeout });
  gate.release.resolve(true);
  const [response, routeError] = await Promise.all([received, gate.sent.promise]);
  assert.ifError(routeError);
  assert.equal(response.status(), 200);
  assert.equal(await response.headerValue('x-cw-t02-late'), gate.name);
  assert.ifError(await response.finished());
  verifyBody(await response.json());
  // 让读取链和 React/DOM 提交完成后再比较界面，不只比较收到响应头那一刻。
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
}

try {
  process.env.CW_DATA_DIR = directory;
  process.env.CW_CONFIG_PACK = path.join(directory, 'config.json');
  process.env.CW_RESOURCE_DIR = path.join(directory, 'resources');
  process.env.CW_PROTO_BUNDLE = path.join(directory, 'no-game-protocol');
  process.env.CW_RESOURCE_AUTO_UPDATE = '0';
  fs.writeFileSync(process.env.CW_CONFIG_PACK, '[]');
  const { saveStore, loadStore, describeAccount } = await import('../src/accounts.mjs');
  const { defaultSettings, saveAutomationSettings, loadAutomationSettings } = await import('../src/automation-settings.mjs');
  const { GameClient } = await import('../src/client.mjs');
  const { createConsole } = await import('../src/server.mjs');
  let connections = 0;
  GameClient.prototype.connect = async () => { connections++; throw new Error('T02 禁止连接真实游戏'); };
  const executablePath = [process.env.CW_BROWSER_TEST_EXECUTABLE, chromium.executablePath(),
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(file => file && fs.existsSync(file));
  assert(executablePath, '未找到隔离验收浏览器，可设置 CW_BROWSER_TEST_EXECUTABLE');
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    for (const width of widths) {
      await scenario(width, true);
      await scenario(width, false);
    }
  } finally {
    await browser.close();
  }

  async function scenario(width, paused) {
    const scene = `${width}px/${paused ? '乙已暂停托管' : '乙已连接但停挂机'}`;
    const accounts = [true, false].map(alpha => ({
      id: `t02-${width}-${paused ? 'paused' : 'idle'}-${alpha ? 'a' : 'b'}`,
      label: alpha ? '剧本甲船长' : '剧本乙船长', url: 'wss://fixture.invalid', login: {},
      automation: { enabled: false, autoStart: false, paused: !alpha && paused, settingsConfigured: true },
      lastSeen: { nickname: '同名验收角色', worldId: alpha ? 1001 : 2002,
        worldName: alpha ? '海岛1001服' : '海岛2002服', level: 33 },
    }));
    const [a, b] = accounts;
    saveStore({ activeId: a.id, accounts });
    for (const account of accounts) {
      const settings = defaultSettings();
      settings.loop.dailies = settings.dailies.enabled = true;
      settings.dailies.claimGift = settings.dailies.claimWeeklyChest = account === a;
      settings.dailies.claimTasks = account === b;
      saveAutomationSettings(account.id, settings, { revision: 0 });
    }
    const app = createConsole({ host: '127.0.0.1', port: 0, protocol: {}, resourceUpdates: false });
    const gates = new Map(), writes = [], serverWrites = [], errors = [], external = [];
    let context, stage = '启动本机隔离服务';
    app.server.on('request', req => {
      if (!['GET', 'HEAD'].includes(req.method)) serverWrites.push(`${req.method} ${req.url.split('?')[0]}`);
    });
    try {
      const base = await app.listen(), origin = new URL(base).origin;
      const scoped = (endpoint, id) => `${base}${endpoint}?account=${encodeURIComponent(id)}`;
      async function localRead(endpoint, id) {
        const response = await fetch(scoped(endpoint, id));
        assert.equal(response.status, 200, `${endpoint} fixture`);
        return response.json();
      }
      const [loopA, loopB, planA, planB] = await Promise.all([
        localRead(cases.report, a.id), localRead(cases.report, b.id),
        localRead(cases.plan, a.id), localRead(cases.plan, b.id),
      ]);
      const storeBefore = loadStore(), savedBefore = accounts.map(account => loadAutomationSettings(account.id));
      // 用真实 DTO 构造先前保存快照和后台已知的新版本；不在场景内真的写设置。
      const nextPlanA = structuredClone(planA);
      nextPlanA.revision++;
      nextPlanA.settings.dailies.claimDailyChest = true;
      assert.equal(planA.settings.dailies.claimDailyChest, false);
      assert.equal(planB.settings.dailies.claimDailyChest, false);
      const now = Math.floor(Date.now() / 1000);
      const alphaNotes = { initial: '甲原报告已核对', late: '甲迟到报告标记', fresh: '甲独立更新报告标记' };
      const betaNote = '乙独立报告：仍在等待';
      function status(account) {
        return { connected: account === a || !paused, paused: account === b && paused,
          looping: account === a, state: 'IDLE' };
      }
      function reportData(account, variant = 'initial') {
        const alpha = account === a, dto = alpha ? loopA : loopB;
        const observations = alpha ? { [giftKey]: alphaNotes[variant], 'dailies.claimWeeklyChest': '甲另一条成功记录' }
          : { [betaReportKey]: betaNote };
        for (const key of Object.keys(observations)) assert(dto.controls.some(control => control.key === key), key);
        return { ...dto, running: alpha, completed: alpha ? (variant === 'late' ? 91 : variant === 'fresh' ? 3 : 2) : 0,
          settingsRevision: alpha ? nextPlanA.revision : dto.settingsRevision,
          controls: dto.controls.map(control => Object.hasOwn(observations, control.key) ? {
            ...control, enabled: true, blockedBy: [], configurationNote: undefined,
            observation: { state: alpha ? 'ok' : 'waiting', text: observations[control.key], checkedAt: now },
          } : control) };
      }
      function stockData(name, num) {
        return { serverNow: now, factories: [], farms: [], buildings: [], orders: [], recipes: [],
          stock: [{ id: plank, name, num, cap: 1000, category: '加工品', sources: ['验收工厂'] }],
          notes: [], plan: [], text: '', accelerators: 0, resFields: { fields: [], rows: [], totals: [] } };
      }
      let alphaFresh = false, betaWorldReads = 0;
      function arm(name, body) {
        const gate = { name, body, entered: deferred(), release: deferred(), sent: deferred(), request: null };
        assert(!gates.has(cases[name]), `${name} 重复挂起`);
        gates.set(cases[name], gate);
        return gate;
      }
      const entered = gate => within(gate.entered.promise, `${gate.name} 未收到甲的 GET`);
      context = await browser.newContext({ viewport: { width, height: 720 }, isMobile: width < 600,
        hasTouch: width < 600, serviceWorkers: 'block' });
      const page = await context.newPage();
      page.setDefaultTimeout(timeout);
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/*', async route => {
        const request = route.request(), url = new URL(request.url()), method = request.method();
        if (url.origin !== origin) { external.push(url.origin); return route.abort('blockedbyclient'); }
        const endpoint = url.pathname, id = url.searchParams.get('account');
        if (!['GET', 'HEAD'].includes(method)) {
          const body = request.postDataJSON();
          writes.push({ method, endpoint, id, body });
          // 真正操作账号选择器只允许持久化本机测试账号的 activeId。其它写请求一律拦截。
          if (method === 'POST' && endpoint === activePath && body?.confirm === true && body.id === id
              && accounts.some(account => account.id === id)) return route.continue();
          return route.abort('blockedbyclient');
        }
        const gate = method === 'GET' && id === a.id ? gates.get(endpoint) : null;
        if (gate && !gate.request) {
          gate.request = request;
          gate.entered.resolve();
          if (!await gate.release.promise) return route.abort('aborted').catch(() => {}); // 仅失败清理
          try {
            await route.fulfill({ json: gate.body, headers: { 'x-cw-t02-late': gate.name } });
            gate.sent.resolve(null);
          } catch (error) { gate.sent.resolve(error); }
          return;
        }
        if (endpoint === '/api/accounts') return route.fulfill({ json: { activeId: loadStore().activeId,
          accounts: accounts.map(account => ({ ...describeAccount(account), status: status(account) })) } });
        const account = accounts.find(row => row.id === id);
        if (account && endpoint === '/api/overview') return route.fulfill({ json: {
          account: describeAccount(account), player: account.lastSeen, status: status(account), resources: [],
        } });
        if (account && endpoint === '/api/dailies') return route.fulfill({ json: { tasks: [] } });
        if (account && endpoint === cases.report) return route.fulfill({ json: reportData(account, alphaFresh ? 'fresh' : 'initial') });
        if (account && endpoint === cases.stock) {
          if (account === b) betaWorldReads++;
          return route.fulfill({ json: account === b ? stockData('乙账号木板', 900)
            : alphaFresh ? stockData('甲独立刷新木板', 23) : stockData('甲账号木板', 7) });
        }
        if (account === a && endpoint === cases.plan) return route.fulfill({ json: alphaFresh ? nextPlanA : planA });
        return route.continue();
      });

      const report = page.getByRole('region', { name: '托管报告', exact: true });
      const row = key => report.locator(`[data-report-key="${key}"]`);
      const activeFilter = report.locator('.report-filters [aria-pressed=true]');
      const go = tab => page.locator(`#tabs [data-tab=${tab}]`).click();
      const inventory = page.locator('#tab-inventory'), stockItem = inventory.locator(`[data-inventory-open="${plank}"]`);
      const amount = inventory.locator(`[data-inventory-id="${plank}"] .inventory-amount`);
      const detail = page.locator('#inventory-detail-dialog');
      const inventoryTitle = page.locator('#inventory-detail-title');
      const stockStatus = page.locator('#inventory-status');
      async function openInventory() {
        await page.locator('.harbor-more').click();
        await page.locator('#home-menu .menu-inventory').click();
        await inventory.waitFor({ state: 'visible' });
      }
      const plan = page.locator('#automation-root');
      const identity = plan.locator('.plan-identity');
      const taskSwitch = key => plan.locator(`[data-plan-task="${key}"]`).getByRole('switch');
      const gift = taskSwitch(giftKey), chest = taskSwitch(chestKey);
      const read = plan.getByRole('button', { name: '核对保存结果', exact: true });
      const picker = page.locator('#account-picker-trigger');
      const bearing = page.locator('#account-picker-status');
      const header = () => page.evaluate(() => {
        const find = id => document.getElementById(id);
        return { account: find('account').value, identity: find('account-picker-title').textContent,
          status: find('account-picker-status').textContent, controls: ['loop-toggle', 'account-pause', 'connect'].map(id => {
            const button = find(id);
            return { text: button.textContent, title: button.title, owner: button.dataset.controlOwner,
              action: button.dataset.controlAction, disabled: button.disabled, hidden: button.hidden };
          }) };
      });
      async function switchTo(account) {
        await picker.click();
        const response = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === activePath
          && r.request().postDataJSON()?.id === account.id);
        await page.locator('#account-picker-list').getByRole('option', { name: new RegExp(account.label) }).click();
        const reply = await response;
        assert.equal(reply.status(), 200);
        assert.deepEqual(await reply.json(), { ok: true, activeId: account.id });
      }
      async function planState() {
        return { identity: await identity.innerText(), gift: await gift.isChecked(), dailyChest: await chest.isChecked(),
          giftDisabled: await gift.isDisabled(), dailyChestDisabled: await chest.isDisabled(),
          previewDisabled: await plan.getByRole('button', { name: /^预览变更/ }).isDisabled(),
          notices: await plan.locator('.plan-notice').allTextContents() };
      }

      stage = '建立甲运行、报告筛选、库存和计划基线';
      await page.goto(base);
      await bearing.filter({ hasText: /^挂机中$/ }).waitFor({ state: 'attached' });
      assert.match((await header()).identity, /剧本甲船长/);
      assert.equal((await header()).controls[0].text, '暂停挂机');
      await report.getByRole('button', { name: /^最近成功 / }).click();
      await row(giftKey).filter({ hasText: alphaNotes.initial }).click();
      const alphaFilter = await activeFilter.innerText();
      assert.equal(await row(giftKey).getAttribute('aria-pressed'), 'true');
      await openInventory();
      await stockItem.filter({ hasText: '甲账号木板' }).waitFor();
      assert.equal(await amount.innerText(), '7 / 1,000');
      const oldStock = arm('stock', stockData('甲迟到木板', 71));
      await page.locator('#inventory-refresh').click();
      await entered(oldStock);
      await go('automation');
      await identity.filter({ hasText: new RegExp(`剧本甲船长.*海岛1001服.*已保存版本 ${planA.revision}.*正在挂机`) }).waitFor();
      assert.equal(await gift.isChecked(), true);
      assert.equal(await chest.isChecked(), false);

      stage = '挂起甲三个读取，再通过选择器一次切到乙';
      // 自动 effect 的 settings GET 在切号会中止；用真实「核对保存结果」读路径，保留可成功迟到的 GET。
      const oldPlan = arm('plan', nextPlanA);
      await read.click();
      await entered(oldPlan);
      const oldReport = arm('report', reportData(a, 'late'));
      const alphaRefresh = page.evaluate(() => refreshLoop()).catch(error => error);
      await entered(oldReport);
      await switchTo(b);
      const betaBearing = paused ? '已暂停' : '已连接 · 未挂机';
      await bearing.filter({ hasText: new RegExp(`^${betaBearing}$`) }).waitFor({ state: 'attached' });
      await identity.filter({ hasText: new RegExp(`剧本乙船长.*海岛2002服.*已保存版本 ${planB.revision}.*未挂机`) }).waitFor();
      const betaHeader = await header(), betaPlan = await planState();
      assert.equal(betaHeader.account, b.id);
      assert.match(betaHeader.identity, /剧本乙船长/);
      assert.deepEqual(betaHeader.controls.slice(0, 2).map(({ text, owner, action, disabled }) => [text, owner, action, disabled]), [
        ['开始挂机', b.id, 'start', paused],
        [paused ? '恢复托管' : '断开连接', b.id, paused ? 'resume' : 'disconnect', false],
      ]);
      assert.equal(betaPlan.gift, false);
      assert.equal(betaPlan.dailyChest, false);
      assert.equal(betaPlan.giftDisabled, false);
      assert.equal(betaPlan.dailyChestDisabled, false);

      stage = '乙计划已显示，交付甲 settings';
      await deliver(page, oldPlan, data => {
        assert.equal(data.revision, nextPlanA.revision);
        assert.equal(data.settings.dailies.claimGift, true);
        assert.equal(data.settings.dailies.claimDailyChest, true);
      });
      assert.deepEqual(await planState(), betaPlan, '甲迟到计划不得更改乙身份、版本或开关');
      assert.deepEqual(await header(), betaHeader);

      stage = '乙库存已显示，交付甲 world';
      await openInventory();
      const inventoryState = async () => ({ text: await inventory.innerText(), open: await detail.isVisible(),
        detail: await detail.isVisible() ? await detail.innerText() : null });
      if (paused) {
        await stockStatus.filter({ hasText: '账号已暂停' }).waitFor();
        assert.equal(await stockItem.count(), 0);
        assert.equal(await detail.isVisible(), false);
      } else {
        await stockItem.filter({ hasText: '乙账号木板' }).click();
        await detail.waitFor({ state: 'visible' });
        assert.equal(await inventoryTitle.innerText(), '乙账号木板');
        assert.equal(await amount.innerText(), '900 / 1,000');
        assert.equal(await detail.locator('.inventory-detail-facts dd').first().innerText(), '900');
        assert.match(await page.locator('#inventory-detail-scope').innerText(), /剧本乙船长.*海岛2002服/);
      }
      const betaInventory = await inventoryState();
      await deliver(page, oldStock, data => assert.deepEqual(data.stock.map(({ name, num }) => [name, num]), [['甲迟到木板', 71]]));
      assert.deepEqual(await inventoryState(), betaInventory, '甲迟到库存不得更改乙列表或详情');
      assert.deepEqual(await header(), betaHeader);
      if (paused) assert.equal(betaWorldReads, 0, '已暂停托管不会发乙的库存请求');
      else {
        assert(betaWorldReads > 0, '乙必须实际读取自己的库存');
        await page.locator('#inventory-detail-close').click();
      }

      stage = '乙报告已显示，交付甲 loop；再查乙计划';
      await go('overview');
      await row(betaReportKey).filter({ hasText: betaNote }).waitFor();
      await report.getByRole('button', { name: /^等待中 / }).click();
      await row(betaReportKey).click();
      const betaReport = await report.innerText();
      assert.match(betaReport, paused ? /未连接，以下为上次同步的记录/ : /挂机已停止，以下为最近记录/);
      await deliver(page, oldReport, data => {
        assert.equal(data.running, true);
        assert.equal(data.completed, 91);
        assert.equal(data.controls.find(control => control.key === giftKey).observation.text, alphaNotes.late);
      });
      assert.equal(await alphaRefresh, undefined, '甲 refreshLoop 也须处理完该响应');
      assert.equal(await report.innerText(), betaReport, '甲迟到报告不得更改乙记录、筛选或详情');
      assert.equal(await row(betaReportKey).getAttribute('aria-pressed'), 'true');
      assert.deepEqual(await header(), betaHeader);
      await go('automation');
      await identity.filter({ hasText: /剧本乙船长.*海岛2002服/ }).waitFor();
      assert.deepEqual(await planState(), betaPlan, '共用 loop 读取不得更改乙计划');
      assert.deepEqual(await header(), betaHeader);

      stage = '切回甲，验证独立新读并核验零游戏和设置写入';
      await go('overview');
      alphaFresh = true;
      await switchTo(a);
      await row(giftKey).filter({ hasText: alphaNotes.fresh }).waitFor();
      assert.equal(await activeFilter.innerText(), alphaFilter);
      assert.equal(await row(giftKey).getAttribute('aria-pressed'), 'true');
      assert.equal((await header()).controls[0].text, '暂停挂机');
      await openInventory();
      await stockItem.filter({ hasText: '甲独立刷新木板' }).waitFor();
      assert.equal(await amount.innerText(), '23 / 1,000');
      await go('automation');
      await identity.filter({ hasText: new RegExp(`剧本甲船长.*海岛1001服.*已保存版本 ${nextPlanA.revision}.*正在挂机`) }).waitFor();
      assert.equal(await gift.isChecked(), true);
      assert.equal(await chest.isChecked(), true);
      assert.deepEqual(writes, [b, a].map(account => ({ method: 'POST', endpoint: activePath, id: account.id,
        body: { confirm: true, id: account.id } })));
      assert.deepEqual(serverWrites, [`POST ${activePath}`, `POST ${activePath}`]);
      assert.deepEqual(loadStore(), storeBefore, '切回甲后临时账号资料及偏好不变');
      assert.deepEqual(accounts.map(account => loadAutomationSettings(account.id)), savedBefore);
      assert.deepEqual(errors, []);
      assert.deepEqual(external, []);
      assert.equal(connections, 0);
      console.log(`通过：${scene}；同页单次甲→乙，甲 settings/world/loop 均 HTTP 200 完整迟到；` +
        `${paused ? '乙库存空白且未请求' : '乙库存及详情保持 900'}，乙身份/按钮/报告/计划不变；` +
        '回甲报告筛选和选择保留，库存 23、计划新版独立显示；仅两次本地选择写入，零游戏连接/游戏或设置写入。');
    } catch (error) {
      throw new Error(`${scene}：${stage}`, { cause: error });
    } finally {
      for (const gate of gates.values()) gate.release.resolve(false);
      try { await context?.close(); } finally {
        app.server.closeAllConnections();
        await app.close();
      }
    }
  }
} finally {
  assert.equal(path.dirname(directory), temp);
  fs.rmSync(directory, { recursive: true, force: true });
}
