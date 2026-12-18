import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = fs.realpathSync(os.tmpdir()), dir = fs.mkdtempSync(path.join(root, 'cw-plan-recovery-'));
process.env.CW_DATA_DIR = dir;
process.env.CW_RESOURCE_AUTO_UPDATE = '0';
const { defaultSettings, saveAutomationSettings, loadAutomationSettings, settingsFile } = await import('../src/automation-settings.mjs');
const { saveStore, loadStore, setActive } = await import('../src/accounts.mjs');
const { recommendAccountLineups } = await import('../src/lineup-advice.mjs');
const { buildDevelopmentPlanPreview } = await import('../src/development-plan-preview.mjs');
const { createDevelopmentApplication } = await import('../src/development-application.mjs');
const { createDevelopmentBudget } = await import('../src/development-budget.mjs');
const { createBudgetForAppliedDevelopment } = await import('../src/development-budget-link.mjs');
const { readDevelopmentRecovery } = await import('../src/development-recovery.mjs');
const { createConsole } = await import('../src/server.mjs');
const { GameClient } = await import('../src/client.mjs');
const { createDeclaredProtocol } = await import('./fixtures/declared-protocol.mjs');
const journalFile = path.join(dir, 'development-applications.json'), transactionId = '11111111-1111-4111-8111-111111111111';
const group = data => ({ status: 'fresh', expiresAt: Date.now() + 120000, data });
const config = { tables: {
  HeroCfg: { data: [{ id: 'h', name: '测试英雄', quality: 'BLUE' }] },
  HeroUpgradeCfg: { data: [{ level: 1, reqPlayerLv: 1, exp: 0 }, { level: 2, reqPlayerLv: 1, exp: 2 }] },
  FormationTypePositionCfg: { data: [{ id: 1, position: [1, 1] }] }, FormationHeroNumCfg: { data: [{ mainlineStage: 0, heroNum: 1 }] },
  HeroStrategyFormationCfg: { data: [{ formId: 1, formInfo: '主线', heros: [['h']], heroPos: [['前']], heroStance: [['1,1']] }] },
} };
const profile = { account: { id: 'a' }, connected: true, paused: false, reason: null, identity: { roleKey: '1@2', level: 10 },
  generation: { session: 3 }, config: { generation: 1, version: 'cfg-1' }, snapshot: { id: 'snapshot', revision: 4,
    identity: { roleKey: '1@2', level: 10 }, sessionGeneration: 3, configGeneration: 1, configVersion: 'cfg-1', groups: {
      heroes: group({ heroes: [{ heroId: 'h', name: '测试英雄', level: 1, power: '10' }] }),
      lineup: group({ capacity: 1, unlockedPresetIds: [1], formation: { presetId: 1, petUid: '0', heroPositions: [] } }),
      inventory: group({ items: [{ itemId: '英雄经验', quantity: '6' }] }), base: group({ buildings: [] }), museum: { status: 'locked', data: null },
    } } };
let consoleApp;
try {
  saveStore({ version: 1, activeId: 'a', accounts: ['a', 'b'].map(id => ({ id, label: id === 'a' ? '甲测试账号' : '乙测试账号', url: 'wss://fixture.invalid', login: {}, automation: { enabled: false, autoStart: false } })) });
  const initial = defaultSettings(); initial.heroes.keepExp = 1;
  saveAutomationSettings('a', initial, { revision: 0 }); saveAutomationSettings('b', initial, { revision: 0 });
  const application = createDevelopmentApplication({ journalFile, settingsFile: settingsFile() });
  assert.equal(application.activeId('a'), null);
  assert.equal(readDevelopmentRecovery({ accountId: 'a', application }).state, 'none');
  assert.equal(fs.existsSync(journalFile), false, '只读查询不能创建应用记录');
  const emptyBudget = createDevelopmentBudget('a', transactionId);
  assert.equal(emptyBudget.find(), null); assert.equal(emptyBudget.active(), null);
  assert.equal(fs.existsSync(path.join(dir, 'development-plans')), false, '只读预算查询不能创建目录');
  const settingsEntry = loadAutomationSettings('a'), growthBasis = { reserve: 1, revision: settingsEntry.revision, pending: false };
  const advice = recommendAccountLineups(profile, config, growthBasis, 3, settingsEntry);
  const expected = { snapshotId: profile.snapshot.id, snapshotRevision: profile.snapshot.revision, settingsRevision: settingsEntry.revision,
    settingsToken: advice.candidates[0].development.settingsToken, candidateId: advice.candidates[0].candidateId };
  const context = { profile, config, settingsEntry, growthBasis, advice };
  const preview = buildDevelopmentPlanPreview({ ...context, expected, maxExp: 3 });
  application.prepare({ accountId: 'a', transactionId, context, expected, fingerprint: preview.fingerprint, maxExp: 3, consent: true });
  assert.equal(application.activeId('a'), transactionId);
  assert.equal(readDevelopmentRecovery({ accountId: 'a', roleKey: '1@2', application }).state, 'review');
  const crash = createDevelopmentApplication({ journalFile, settingsFile: settingsFile(), afterWrite: () => { throw Error('模拟中断'); } });
  assert.throws(() => crash.apply('a', transactionId, { assertCurrent: () => true }), /中断/);
  assert.equal(readDevelopmentRecovery({ accountId: 'a', roleKey: '1@2', application }).state, 'review');
  application.apply('a', transactionId, { assertCurrent: () => true });
  const linked = createBudgetForAppliedDevelopment({ application, accountId: 'a', transactionId, assertCurrent: () => true });
  const budget = createDevelopmentBudget('a', transactionId), basis = linked.draft.basis;
  budget.authorize({ digest: linked.draft.digest, roleKey: basis.roleKey, snapshotId: basis.snapshotId, snapshotRevision: basis.snapshotRevision,
    settingsRevision: basis.settingsRevision, configVersion: basis.configVersion, ruleVersion: basis.ruleVersion, consent: true });
  budget.reserve({ id: 'op-1', roleKey: basis.roleKey, settingsRevision: basis.settingsRevision, configVersion: basis.configVersion,
    ruleVersion: basis.ruleVersion, heroId: basis.steps[0].heroId, level: basis.steps[0].from, exp: basis.steps[0].exp });
  let calls = 0;
  const changingApplication = { activeId: id => ++calls === 1 ? application.activeId(id) : null,
    inspect: (...args) => application.inspect(...args), legacyStatus: (...args) => application.legacyStatus(...args) };
  assert.equal(readDevelopmentRecovery({ accountId: 'a', roleKey: '1@2', application: changingApplication }).state, 'unavailable', '读取期间事务变化不能当作稳定状态');
  const otherTransaction = '22222222-2222-4222-8222-222222222222';
  const mismatchedApplication = { activeId: () => otherTransaction,
    inspect: () => application.inspect('a', transactionId), legacyStatus: (...args) => application.legacyStatus(...args) };
  const mismatch = readDevelopmentRecovery({ accountId: 'a', roleKey: '1@2', application: mismatchedApplication });
  assert.equal(mismatch.state, 'unavailable'); assert.equal(mismatch.pending, null, '不同事务不能拼接成已知操作');
  const pending = readDevelopmentRecovery({ accountId: 'a', roleKey: '1@2', application });
  assert.equal(pending.state, 'pending'); assert.equal(pending.role, 'current');
  assert.deepEqual(pending.pending, { hero: '测试英雄', from: 1, to: 2, experience: 2 });
  const { build } = await import('esbuild'), contractFile = path.join(dir, 'recovery-contract.mjs');
  await build({ entryPoints: ['src/ui/client/contracts/development-recovery.ts'], bundle: true, platform: 'node', format: 'esm', outfile: contractFile, logLevel: 'silent' });
  const { parseDevelopmentRecovery } = await import(pathToFileURL(contractFile));
  assert.equal(parseDevelopmentRecovery(pending, 'a').state, 'pending');
  for (const invalid of [
    { ...pending, accountId: 'b' },
    { ...pending, role: 'other' },
    { ...pending, pending: { ...pending.pending, to: 5 } },
    { ...pending, pending: { ...pending.pending, experience: -1 } },
    { ...pending, state: 'none' },
  ]) assert.throws(() => parseDevelopmentRecovery(invalid, 'a'), /无效/, '不能接受跨账号或损坏状态');
  const other = readDevelopmentRecovery({ accountId: 'a', roleKey: '9@2', application });
  assert.equal(other.state, 'other_role'); assert.equal(other.pending, null);
  assert.equal(readDevelopmentRecovery({ accountId: 'a', application }).role, 'unknown');
  const originalSettings = fs.readFileSync(settingsFile());
  const changedSettings = loadAutomationSettings('a'); changedSettings.settings.heroes.keepExp++;
  saveAutomationSettings('a', changedSettings.settings, { revision: changedSettings.revision });
  const changed = readDevelopmentRecovery({ accountId: 'a', roleKey: '1@2', application });
  assert.equal(changed.state, 'pending'); assert.match(changed.message, /配置状态需要核对/, '结果和配置异常须同时说明');
  fs.writeFileSync(settingsFile(), originalSettings);
  const anchor = journalFile + '.initialized', heldJournal = journalFile + '.held', heldAnchor = anchor + '.held';
  fs.renameSync(journalFile, heldJournal); fs.renameSync(anchor, heldAnchor);
  try {
    const orphan = readDevelopmentRecovery({ accountId: 'a', roleKey: '1@2', application });
    assert.equal(orphan.state, 'pending'); assert.match(orphan.message, /记录不完整/, '账本仍在时不能忽略丢失的应用记录');
    assert.equal(orphan.pending.hero, 'h');
  } finally { fs.renameSync(heldJournal, journalFile); fs.renameSync(heldAnchor, anchor); }
  const budgetPath = path.join(dir, 'development-plans', 'ledger-v3.json'), heldBudget = budgetPath + '.held';
  fs.renameSync(budgetPath, heldBudget);
  try { assert.equal(readDevelopmentRecovery({ accountId: 'a', roleKey: '1@2', application }).state, 'unavailable', '账本单独丢失不能视作无方案'); }
  finally { fs.renameSync(heldBudget, budgetPath); }
  const wire = [];
  GameClient.prototype.connect = async () => { wire.push('connect'); throw Error('禁止连接'); };
  consoleApp = createConsole({ port: 0, protocol: createDeclaredProtocol(['FakeRequest', 'FakeResponse']), resourceUpdates: false });
  const base = await consoleApp.listen(), page = await fetch(base); const version = page.headers.get('x-cw-console-version'); await page.text();
  const read = async query => { const response = await fetch(base + '/api/development-plans/recovery' + query, { headers: { 'x-cw-console-version': version } }); return { status: response.status, body: await response.json() }; };
  assert.equal((await read('')).status, 400); assert.equal((await read('?account=a&account=b')).status, 400); assert.equal((await read('?account=a&role=9%402')).status, 400); assert.equal((await read('?account=missing')).status, 404);
  const before = [journalFile, settingsFile(), path.join(dir, 'development-plans', 'ledger-v3.json')].map(file => fs.readFileSync(file));
  const a = await read('?account=a'); assert.equal(a.body.state, 'pending'); assert.equal(a.body.role, 'unknown'); assert.equal(a.body.pending.hero, '测试英雄');
  const b = await read('?account=b'); assert.equal(b.body.state, 'review'); assert.equal(b.body.pending, null);
  assert(!JSON.stringify(b.body).includes('测试英雄'), '其他账号不能看到本账号英雄');
  for (const id of ['a', 'b']) {
    await fetch(base + '/api/settings?account=' + id, { headers: { 'x-cw-console-version': version } });
    const session = consoleApp.sessions.get(id); session.client = { connected: true, stop() { this.connected = false; } };
    session.player = { playerId: 1, worldId: 2 };
  }
  const current = await read('?account=a'); assert.equal(current.body.role, 'current'); assert.equal(current.body.state, 'pending');
  const alias = await read('?account=b'); assert.equal(alias.body.state, 'review'); assert.equal(alias.body.pending, null, '同角色其他账号仅显示通用提示');
  consoleApp.sessions.get('a').player = { playerId: 9, worldId: 2 };
  const wrongRole = await read('?account=a'); assert.equal(wrongRole.body.state, 'other_role'); assert.equal(wrongRole.body.pending, null);
  consoleApp.sessions.get('b').player = { playerId: 9, worldId: 2 };
  assert.equal((await read('?account=b')).body.state, 'none', '不同账号、不同角色不显示方案');
  const after = [journalFile, settingsFile(), path.join(dir, 'development-plans', 'ledger-v3.json')].map(file => fs.readFileSync(file));
  assert(before.every((value, index) => value.equals(after[index])), '查询不得写方案、配置或预算'); assert.deepEqual(wire, []);
  if (process.argv.includes('--browser')) {
    for (const session of consoleApp.sessions.values()) { session.client = null; session.player = null; }
    const { chromium } = await import('playwright-core');
    const executablePath = [process.env.CW_BROWSER_TEST_EXECUTABLE, chromium.executablePath(), 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(file => file && fs.existsSync(file));
    assert(executablePath, '缺少隔离浏览器');
    const browser = await chromium.launch({ executablePath, headless: true });
    try {
      for (const width of [320, 1440]) {
        const store = loadStore(); setActive(store, 'a'); saveStore(store);
        const browserContext = await browser.newContext({ viewport: { width, height: 900 } });
        try {
          const tab = await browserContext.newPage(), writes = [], errors = [];
          tab.setDefaultTimeout(12000);
          tab.on('pageerror', error => errors.push(error.message));
          tab.on('request', request => { if (request.method() === 'POST') writes.push(new URL(request.url()).pathname); });
          let hold = null, recoveryMode = '';
          await tab.route('**/*', async route => {
            const request = route.request(), url = new URL(request.url());
            if (url.origin !== new URL(base).origin) return route.abort();
            if (url.pathname === '/api/overview') return route.fulfill({ json: { base: { ok: true, connected: false, player: null, resources: [], world: [] }, quests: { ok: true, list: [] } } });
            if (url.pathname === '/api/dailies') return route.fulfill({ json: { tasks: [] } });
            if (url.pathname === '/api/development-plans/recovery' && recoveryMode === 'abort') return route.abort();
            if (url.pathname === '/api/development-plans/recovery' && recoveryMode === 'none') return route.fulfill({ json: { schemaVersion: 1, accountId: url.searchParams.get('account'), state: 'none', role: 'unknown', message: '当前没有发现未结束的发展方案。', pending: null } });
            if (url.pathname === '/api/development-plans/recovery' && url.searchParams.get('account') === 'a' && hold && !hold.used) {
              const response = await route.fetch(); hold.used = true; hold.entered(); await hold.wait;
              try { await route.fulfill({ response }); } catch { /* The account switch may abort the old response. */ }
              return;
            }
            return route.continue();
          });
          await tab.goto(base);
          await tab.getByRole('heading', { name: '发展方案状态需核对' }).waitFor();
          await tab.getByText(/测试英雄：1 → 2 级，涉及 2 英雄经验/).waitFor();
          const homeOutput = path.resolve('output/development-recovery'); fs.mkdirSync(homeOutput, { recursive: true });
          await tab.screenshot({ path: path.join(homeOutput, 'home-recovery-' + width + '.png'), animations: 'disabled' });
          await tab.locator('.harbor-more').click(); await tab.locator('#home-menu .menu-account-profile').click();
          const rootNode = tab.locator('#account-profile-root');
          const panel = rootNode.getByRole('heading', { name: '发展方案状态需核对' }).locator('xpath=ancestor::div[@data-slot="card"][1]');
          await rootNode.getByText(/上次培养结果尚未确认/).waitFor();
          await rootNode.getByText(/当前角色尚未确认/).waitFor();
          await rootNode.getByText(/测试英雄：1 → 2 级，涉及 2 英雄经验/).waitFor();
          await rootNode.getByText('请在游戏的英雄页面核对当前等级；本页不会自动判定或恢复方案。').waitFor();
          const output = path.resolve('output/development-recovery'); fs.mkdirSync(output, { recursive: true });
          await panel.screenshot({ path: path.join(output, 'recovery-' + width + '.png'), animations: 'disabled' });
          let slowEntered, releaseSlow; const slowSeen = new Promise(resolve => { slowEntered = resolve; });
          const slowWait = new Promise(resolve => { releaseSlow = resolve; }); hold = { used: false, entered: slowEntered, wait: slowWait };
          await rootNode.getByRole('button', { name: '重新查看状态' }).click();
          let slowTimer;
          try { await Promise.race([slowSeen, new Promise((_, reject) => { slowTimer = setTimeout(() => reject(Error('状态刷新未启动')), 10000); })]); }
          finally { clearTimeout(slowTimer); }
          await rootNode.getByText(/上次培养结果尚未确认/).waitFor();
          assert.equal(await rootNode.getByRole('button', { name: '正在查看…' }).isDisabled(), true, '加载期间保留待确认提示');
          releaseSlow(); await rootNode.getByRole('button', { name: '重新查看状态' }).waitFor(); hold = null;
          recoveryMode = 'abort'; await rootNode.getByRole('button', { name: '重新查看状态' }).click();
          await rootNode.getByText('方案状态暂时无法读取，请稍后重试。').waitFor();
          await rootNode.getByText(/以下为上次读取的记录/).waitFor();
          await rootNode.getByText(/测试英雄：1 → 2/).waitFor();
          recoveryMode = ''; await rootNode.getByRole('button', { name: '重新查看状态' }).click();
          await rootNode.getByText(/上次培养结果尚未确认/).waitFor();
          const journalBackup = fs.readFileSync(journalFile); fs.writeFileSync(journalFile, '{broken');
          await rootNode.getByRole('button', { name: '重新查看状态' }).click();
          await rootNode.getByText('方案状态暂时无法核对，请稍后重试。').waitFor();
          fs.writeFileSync(journalFile, journalBackup);
          await rootNode.getByRole('button', { name: '重新查看状态' }).click();
          await rootNode.getByText(/上次培养结果尚未确认/).waitFor();
          const switchTo = async id => {
            await tab.locator('#account-picker-trigger').click();
            const reply = tab.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/accounts/active' && response.request().postDataJSON()?.id === id);
            await tab.locator('#account-picker-list').getByRole('option', { name: new RegExp(id === 'a' ? '甲测试账号' : '乙测试账号') }).click();
            assert.equal((await reply).status(), 200);
          };
          await switchTo('b'); await rootNode.locator('[data-profile-account="b"]').waitFor();
          await rootNode.getByText(/当前账号或角色可能有关联的未结束方案/).waitFor();
          await rootNode.getByText('请在相关账号的高级配置和游戏内核对；本页不会修改配置。').waitFor();
          assert.equal(await rootNode.getByText(/测试英雄：1 → 2/).count(), 0, '其他账号不能看到英雄记录');
          let entered, release; const enteredPromise = new Promise(resolve => { entered = resolve; });
          const wait = new Promise(resolve => { release = resolve; }); hold = { used: false, entered, wait };
          await switchTo('a');
          let holdTimer;
          try { await Promise.race([enteredPromise, new Promise((_, reject) => { holdTimer = setTimeout(() => reject(Error('旧账号状态请求未发出')), 10000); })]); }
          finally { clearTimeout(holdTimer); }
          await switchTo('b'); release();
          await rootNode.locator('[data-profile-account="b"]').waitFor();
          await rootNode.getByText(/当前账号或角色可能有关联的未结束方案/).waitFor();
          assert.equal(await rootNode.getByText(/测试英雄：1 → 2/).count(), 0, '迟到响应不能跨账号显示');
          recoveryMode = 'none'; await rootNode.getByRole('button', { name: '重新查看状态' }).click();
          await rootNode.getByRole('heading', { name: '发展方案状态需核对' }).waitFor({ state: 'hidden' });
          assert(writes.every(item => item === '/api/accounts/active'), '页面查看不能修改配置或游戏');
          assert.deepEqual(errors, []); assert.deepEqual(wire, []);
          console.log('恢复状态浏览器 ' + width + 'px：异常提示、账号切换与迟到响应隔离通过');
        } finally { await browserContext.close(); }
      }
    } finally { await browser.close(); }
  }
  const backup = fs.readFileSync(journalFile); fs.writeFileSync(journalFile, '{broken');
  const corrupt = await read('?account=a'); assert.equal(corrupt.body.state, 'unavailable'); assert.equal(corrupt.body.pending, null);
  assert(!JSON.stringify(corrupt.body).includes('broken')); fs.writeFileSync(journalFile, backup);
  console.log('方案恢复状态通过：真实事务中断、待确认预算、账号隔离、损坏记录和无游戏连接');
} finally {
  if (consoleApp) { consoleApp.server.closeAllConnections(); await consoleApp.close(); }
  assert.equal(path.dirname(dir), root); fs.rmSync(dir, { recursive: true, force: true });
}
