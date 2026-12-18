import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';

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
const { readDevelopmentRecovery, cancelUnappliedDevelopment, restoreDevelopmentConfiguration } = await import('../src/development-recovery.mjs');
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
  const aRestoreBeforeBudget = readDevelopmentRecovery({ accountId: 'a', roleKey: '1@2', application }).restore;
  assert(aRestoreBeforeBudget, '无预算时可以预览恢复配置');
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
  assert.throws(() => restoreDevelopmentConfiguration({ accountId: 'a', roleKey: '1@2', ...aRestoreBeforeBudget, application }), /变化|待确认/, '出现待确认预算后旧恢复确认必须失效');
  assert.equal(budget.summary().awaitingConfirmation, true);
  const pending = readDevelopmentRecovery({ accountId: 'a', roleKey: '1@2', application });
  assert.equal(pending.state, 'pending'); assert.equal(pending.role, 'current');
  assert.equal(pending.cancel, null, '存在待确认结果时不能提供丢弃入口');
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
  // Prepare a second account's transaction; no game connection or configuration application.
  const bProfile = structuredClone(profile); bProfile.account.id = 'b'; bProfile.identity.roleKey = '9@2'; bProfile.snapshot.identity.roleKey = '9@2';
  const bSettings = loadAutomationSettings('b'), bGrowth = { reserve: bSettings.settings.heroes.keepExp, revision: bSettings.revision, pending: false };
  const bAdvice = recommendAccountLineups(bProfile, config, bGrowth, 3, bSettings);
  const bExpected = { snapshotId: bProfile.snapshot.id, snapshotRevision: bProfile.snapshot.revision, settingsRevision: bSettings.revision,
    settingsToken: bAdvice.candidates[0].development.settingsToken, candidateId: bAdvice.candidates[0].candidateId };
  const bContext = { profile: bProfile, config, settingsEntry: bSettings, growthBasis: bGrowth, advice: bAdvice };
  const bPreview = buildDevelopmentPlanPreview({ ...bContext, expected: bExpected, maxExp: 3 });
  const bTransaction = '22222222-2222-4222-8222-222222222222';
  application.prepare({ accountId: 'b', transactionId: bTransaction, context: bContext, expected: bExpected, fingerprint: bPreview.fingerprint, maxExp: 3, consent: true });
  const postDiscard = async (body, account = 'b', headers = {}) => {
    const response = await fetch(base + '/api/development-plans/discard-unapplied?account=' + account, { method: 'POST',
      headers: { 'content-type': 'application/json', 'x-cw-console-version': version, ...headers }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  let bView = await read('?account=b'); assert.equal(bView.body.state, 'review'); assert(bView.body.cancel, '未应用且无预算时可确认丢弃');
  assert.equal(parseDevelopmentRecovery(bView.body, 'b').cancel.transactionId, bTransaction);
  assert.throws(() => parseDevelopmentRecovery({ ...bView.body, cancel: { ...bView.body.cancel, token: 'bad' } }, 'b'), /无效/);
  assert.throws(() => parseDevelopmentRecovery({ ...bView.body, state: 'pending', pending: { hero: 'h', from: 1, to: 2, experience: 2 } }, 'b'), /无效/, '待确认结果不能携带丢弃操作');
  const choice = { ...bView.body.cancel, confirm: true }, bBeforeSettings = fs.readFileSync(settingsFile());
  assert.equal((await postDiscard({ ...choice, confirm: false })).status, 400);
  assert.equal((await postDiscard({ ...choice, extra: true })).status, 400);
  assert.equal((await postDiscard({ ...choice, token: '0'.repeat(64) })).status, 409);
  assert.equal((await postDiscard(choice, 'a')).status, 409, '不能跨账号丢弃');
  assert.equal((await postDiscard(choice, 'b', { 'x-cw-console-version': 'old-version', origin: base })).status, 409);
  const bSession = consoleApp.sessions.get('b'), previousB = { client: bSession.client, player: bSession.player };
  bSession.client = { connected: true, stop() { this.connected = false; } }; bSession.player = { playerId: 1, worldId: 2 };
  assert.equal((await postDiscard(choice)).status, 409, '当前角色不一致不能丢弃');
  bSession.client = previousB.client; bSession.player = previousB.player;
  const { createDevelopmentExecutionLeases } = await import('../src/development-execution-lease.mjs');
  const legacy = createDevelopmentExecutionLeases().acquire({ accountId: 'b', roleKey: '9@2', mode: 'legacy' });
  assert.equal((await postDiscard(choice)).status, 409, '其他操作在途时不能丢弃'); legacy.release();
  const beforeAbort = application.inspect('b', bTransaction).record;
  assert.throws(() => application.abort('b', bTransaction, { consent: true, expectedRevision: beforeAbort.revision + 1, expectedDigest: beforeAbort.digest }), /变化/);
  assert.throws(() => application.abort('b', bTransaction, { consent: true, expectedRevision: beforeAbort.revision, expectedDigest: '0'.repeat(64) }), /变化/);
  assert.throws(() => application.abort('b', bTransaction, { consent: true, expectedRevision: beforeAbort.revision, expectedDigest: beforeAbort.digest, assertCurrent: async () => { throw Error('异步校验不能放行'); } }), /保护/);
  let checks = 0;
  assert.throws(() => application.abort('b', bTransaction, { consent: true, expectedRevision: beforeAbort.revision, expectedDigest: beforeAbort.digest, assertCurrent: () => ++checks === 1 }), /保护/);
  assert.equal(application.inspect('b', bTransaction).record.state, 'prepared', '保护失效不能更改事务');
  // A separate process activates a same-role budget while holding its lock.
  // Discard must wait for that commit and then refuse instead of racing it.
  const workerFile = path.join(dir, 'budget-race-worker.mjs'), marker = path.join(dir, 'budget-race-ready');
  const storeModule = pathToFileURL(path.resolve('src/json-store.mjs')).href;
  const budgetModule = pathToFileURL(path.resolve('src/development-budget.mjs')).href;
  fs.writeFileSync(workerFile, [
    'import fs from "node:fs";',
    'import { withFileLock } from ' + JSON.stringify(storeModule) + ';',
    'import { createDevelopmentBudget, developmentBudgetFile } from ' + JSON.stringify(budgetModule) + ';',
    'const budget = createDevelopmentBudget("race-alias", "race");',
    'const basis = { roleKey:"9@2", snapshotId:"fixture", snapshotRevision:1, settingsRevision:1, configVersion:"cfg", ruleVersion:"rule", expiresAt:Date.now()+60000, minReserve:0, maxExp:2, steps:[{heroId:"h",from:1,to:2,exp:2}] };',
    'withFileLock(developmentBudgetFile("race-alias", "race"), () => {',
    'fs.writeFileSync(process.argv[2], "ready"); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 800);',
    'const draft = budget.create(basis); budget.authorize({ digest:draft.digest, roleKey:basis.roleKey, snapshotId:basis.snapshotId, snapshotRevision:basis.snapshotRevision, settingsRevision:basis.settingsRevision, configVersion:basis.configVersion, ruleVersion:basis.ruleVersion, consent:true });',
    '});',
  ].join('\n'));
  const worker = spawn(process.execPath, [workerFile, marker], { cwd: process.cwd(), env: { ...process.env }, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let workerError = ''; worker.stderr.on('data', chunk => { workerError += chunk; });
  const workerExit = new Promise((resolve, reject) => { worker.once('error', reject); worker.once('exit', resolve); });
  try {
    const deadline = Date.now() + 5000;
    while (!fs.existsSync(marker)) { assert(Date.now() < deadline, '预算竞争进程未启动'); await new Promise(resolve => setTimeout(resolve, 10)); }
    assert.equal((await postDiscard(choice)).status, 409, '并发出现的同角色预算不能被绕过');
    assert.equal(await workerExit, 0, workerError);
    assert.equal(application.inspect('b', bTransaction).record.state, 'prepared');
    createDevelopmentBudget('race-alias', 'race').stop({ consent: true });
  } finally { if (worker.exitCode === null) worker.kill(); }
  const aliasBudget = createDevelopmentBudget('alias', 'conflict');
  const aliasBasis = { roleKey: '9@2', snapshotId: 'fixture', snapshotRevision: 1, settingsRevision: 1, configVersion: 'cfg', ruleVersion: 'rule',
    expiresAt: Date.now() + 60000, minReserve: 0, maxExp: 2, steps: [{ heroId: 'h', from: 1, to: 2, exp: 2 }] };
  const aliasDraft = aliasBudget.create(aliasBasis);
  aliasBudget.authorize({ digest: aliasDraft.digest, roleKey: aliasBasis.roleKey, snapshotId: aliasBasis.snapshotId,
    snapshotRevision: aliasBasis.snapshotRevision, settingsRevision: aliasBasis.settingsRevision, configVersion: aliasBasis.configVersion, ruleVersion: aliasBasis.ruleVersion, consent: true });
  bView = await read('?account=b'); assert.equal(bView.body.cancel, null, '同角色关联预算存在时不提供丢弃');
  assert.equal((await postDiscard(choice)).status, 409, '同角色关联预算存在时不能丢弃');
  aliasBudget.stop({ consent: true });
  const budgetFile = path.join(dir, 'development-plans', 'ledger-v3.json'), bBeforeBudget = fs.readFileSync(budgetFile);
  const cancelled = await postDiscard(choice); assert.equal(cancelled.status, 200); assert.equal(cancelled.body.alreadyCancelled, false);
  const retried = await postDiscard(choice); assert.equal(retried.status, 200); assert.equal(retried.body.alreadyCancelled, true, '响应丢失后重复请求应幂等');
  const reopened = createDevelopmentApplication({ journalFile, settingsFile: settingsFile() });
  assert.equal(cancelUnappliedDevelopment({ accountId: 'b', transactionId: choice.transactionId, token: choice.token, application: reopened }).alreadyCancelled, true, '重启后相同确认仍可识别');
  assert.equal(application.inspect('b', bTransaction).record.state, 'aborted');
  assert(bBeforeSettings.equals(fs.readFileSync(settingsFile())), '丢弃不能修改配置');
  assert(bBeforeBudget.equals(fs.readFileSync(budgetFile)), '丢弃不能修改预算'); assert.deepEqual(wire, []);
  const interruptedId = '33333333-3333-4333-8333-333333333333';
  application.prepare({ accountId: 'b', transactionId: interruptedId, context: bContext, expected: bExpected, fingerprint: bPreview.fingerprint, maxExp: 3, consent: true });
  const oldChoice = { ...(await read('?account=b')).body.cancel, confirm: true };
  let applyChecks = 0;
  assert.throws(() => application.apply('b', interruptedId, { assertCurrent: () => ++applyChecks === 1 }), /保护/);
  assert.equal(application.inspect('b', interruptedId).status, 'not_written');
  assert.equal((await postDiscard(oldChoice)).status, 409, '状态变化后的旧确认不能继续使用');
  const interruptedChoice = { ...(await read('?account=b')).body.cancel, confirm: true };
  assert.equal((await postDiscard(interruptedChoice)).status, 200, '确认尚未写入时可丢弃中断事务');
  assert(bBeforeSettings.equals(fs.readFileSync(settingsFile())));
  const appliedId = '66666666-6666-4666-8666-666666666666';
  application.prepare({ accountId: 'b', transactionId: appliedId, context: bContext, expected: bExpected, fingerprint: bPreview.fingerprint, maxExp: 3, consent: true });
  const staleChoice = { ...(await read('?account=b')).body.cancel, confirm: true };
  application.apply('b', appliedId, { assertCurrent: () => true });
  assert.equal((await postDiscard(staleChoice)).status, 409, '配置已写入后旧确认不能丢弃');
  assert.equal(application.inspect('b', appliedId).record.state, 'applied');
  assert.equal((await read('?account=b')).body.cancel, null);
  const postRestore = async (body, account = 'b', headers = {}) => {
    const response = await fetch(base + '/api/development-plans/restore-configuration?account=' + account, { method: 'POST',
      headers: { 'content-type': 'application/json', 'x-cw-console-version': version, ...headers }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  let restoreView = await read('?account=b'); assert(restoreView.body.restore, '配置已应用且预算安全时可确认恢复');
  assert.equal(parseDevelopmentRecovery(restoreView.body, 'b').restore.voidDraft, false);
  assert.throws(() => parseDevelopmentRecovery({ ...restoreView.body, restore: { ...restoreView.body.restore, restoreId: restoreView.body.restore.transactionId } }, 'b'), /无效/);
  assert.throws(() => parseDevelopmentRecovery({ ...restoreView.body, restore: { ...restoreView.body.restore, voidDraft: 'yes' } }, 'b'), /无效/);
  assert.throws(() => parseDevelopmentRecovery({ ...restoreView.body, cancel: { transactionId: restoreView.body.restore.transactionId, token: restoreView.body.restore.token } }, 'b'), /无效/, '不能同时提供丢弃和恢复');
  let restoreChoice = { ...restoreView.body.restore }; delete restoreChoice.voidDraft; restoreChoice.confirm = true;
  assert.equal((await postRestore({ ...restoreChoice, confirm: false })).status, 400);
  assert.equal((await postRestore({ ...restoreChoice, token: '0'.repeat(64) })).status, 409);
  assert.equal((await postRestore(restoreChoice, 'a')).status, 409, '不能跨账号恢复');
  assert.equal((await postRestore(restoreChoice, 'b', { 'x-cw-console-version': 'old-version', origin: base })).status, 409);
  const appliedBytes = fs.readFileSync(settingsFile()), manual = loadAutomationSettings('b'); manual.settings.heroes.keepExp++;
  saveAutomationSettings('b', manual.settings, { revision: manual.revision });
  assert.equal((await read('?account=b')).body.restore, null, '用户修改配置后不能提供覆盖恢复');
  assert.equal((await postRestore(restoreChoice)).status, 409, '旧确认不能覆盖用户修改');
  assert.equal(loadAutomationSettings('b').settings.heroes.keepExp, manual.settings.heroes.keepExp);
  fs.writeFileSync(settingsFile(), appliedBytes);
  const bSessionForRestore = consoleApp.sessions.get('b'), previousRestoreSession = { client: bSessionForRestore.client, player: bSessionForRestore.player };
  bSessionForRestore.client = { connected: true, stop() { this.connected = false; } }; bSessionForRestore.player = { playerId: 1, worldId: 2 };
  assert.equal((await postRestore(restoreChoice)).status, 409, '角色不一致不能恢复');
  bSessionForRestore.client = previousRestoreSession.client; bSessionForRestore.player = previousRestoreSession.player;
  const oldLease = createDevelopmentExecutionLeases().acquire({ accountId: 'b', roleKey: '9@2', mode: 'legacy' });
  assert.equal((await postRestore(restoreChoice)).status, 409, '旧操作在途不能恢复'); oldLease.release();
  assert.equal((await read('?account=a')).body.restore, null, '待确认预算不得提供恢复入口');
  const appliedSettingsSnapshot = loadAutomationSettings('b');
  const draftLink = createBudgetForAppliedDevelopment({ application, accountId: 'b', transactionId: appliedId, assertCurrent: () => true });
  const bBudget = createDevelopmentBudget('b', appliedId);
  const staleRestoreChoice = restoreChoice;
  restoreView = await read('?account=b'); assert.equal(restoreView.body.restore.voidDraft, true, '须告知草稿会作废');
  assert.equal((await postRestore(staleRestoreChoice)).status, 409, '确认后新增草稿必须重新确认');
  restoreChoice = { ...restoreView.body.restore }; delete restoreChoice.voidDraft; restoreChoice.confirm = true;
  // Race a different process authorizing the same role while restore waits on the shared budget lock.
  const restoreMarker = path.join(dir, 'restore-budget-race-ready'), restoreWorkerFile = path.join(dir, 'restore-budget-race.mjs');
  fs.writeFileSync(restoreWorkerFile, fs.readFileSync(workerFile, 'utf8').replaceAll('"race"', '"restore-race"'));
  const restoreWorker = spawn(process.execPath, [restoreWorkerFile, restoreMarker], { cwd: process.cwd(), env: { ...process.env }, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let restoreWorkerError = ''; restoreWorker.stderr.on('data', chunk => { restoreWorkerError += chunk; });
  const restoreWorkerExit = new Promise((resolve, reject) => { restoreWorker.once('error', reject); restoreWorker.once('exit', resolve); });
  try {
    const deadline = Date.now() + 5000;
    while (!fs.existsSync(restoreMarker)) { assert(Date.now() < deadline, '恢复预算竞争进程未启动'); await new Promise(resolve => setTimeout(resolve, 10)); }
    assert.equal((await postRestore(restoreChoice)).status, 409, '并发授权的同角色预算必须阻止恢复');
    assert.equal(await restoreWorkerExit, 0, restoreWorkerError);
    assert.equal(bBudget.read().state, 'draft', '被阻止的恢复不能作废草稿');
    assert.deepEqual(loadAutomationSettings('b'), appliedSettingsSnapshot, '并发预算阻止恢复时不能修改配置');
    createDevelopmentBudget('race-alias', 'restore-race').stop({ consent: true });
  } finally { if (restoreWorker.exitCode === null) restoreWorker.kill(); }
  const beforeWriteFailure = { activeId: (...args) => application.activeId(...args), inspect: (...args) => application.inspect(...args),
    restore: () => { throw Error('模拟写入前失败'); } };
  assert.throws(() => restoreDevelopmentConfiguration({ accountId: 'b', transactionId: appliedId, restoreId: restoreChoice.restoreId, token: restoreChoice.token, application: beforeWriteFailure }), /写入前失败/);
  assert.equal(bBudget.read().state, 'voided'); assert.equal(application.inspect('b', appliedId).status, 'applied');
  const afterVoidFailure = await read('?account=b'); assert.equal(afterVoidFailure.body.restore.token, restoreChoice.token, '草稿作废后仍可安全重试恢复');
  const crashRestore = createDevelopmentApplication({ journalFile, settingsFile: settingsFile(), afterWrite: phase => { if (phase === 'restore') throw Error('模拟恢复中断'); } });
  assert.throws(() => restoreDevelopmentConfiguration({ accountId: 'b', transactionId: appliedId, restoreId: restoreChoice.restoreId, token: restoreChoice.token, application: crashRestore }), /中断/);
  assert.equal(bBudget.read().state, 'voided', '恢复前先持久作废未授权草稿');
  assert.equal(application.inspect('b', appliedId).status, 'restore_needs_recovery');
  const restoredSettings = loadAutomationSettings('b'); assert.deepEqual(restoredSettings.settings, bSettings.settings);
  const statusAfterCrash = await read('?account=b'); assert.equal(statusAfterCrash.body.restore.token, restoreChoice.token, '中断后恢复标识必须稳定');
  const recoveredRestore = await postRestore(restoreChoice); assert.equal(recoveredRestore.status, 200); assert.equal(recoveredRestore.body.alreadyRestored, false);
  assert.equal(application.inspect('b', appliedId).record.state, 'restored');
  assert.equal(application.legacyStatus('b', '9@2').blocked, false, '恢复完成后原有功能不应继续被旧方案阻断');
  assert.equal(readDevelopmentRecovery({ accountId: 'b', roleKey: '9@2', application }).state, 'none');
  assert.equal(loadAutomationSettings('b').revision, restoredSettings.revision, '回执恢复不得重复写配置');
  const repeatedRestore = await postRestore(restoreChoice); assert.equal(repeatedRestore.status, 200); assert.equal(repeatedRestore.body.alreadyRestored, true);
  assert.throws(() => bBudget.authorize({ digest: draftLink.draft.digest, roleKey: draftLink.draft.basis.roleKey, snapshotId: draftLink.draft.basis.snapshotId,
    snapshotRevision: draftLink.draft.basis.snapshotRevision, settingsRevision: draftLink.draft.basis.settingsRevision, configVersion: draftLink.draft.basis.configVersion, ruleVersion: draftLink.draft.basis.ruleVersion, consent: true }), /结束|暂停/, '作废草稿不能再授权');
  assert.equal(budget.summary().awaitingConfirmation, true, '恢复其他角色不得清除待确认预算');
  const edited = loadAutomationSettings('b'); edited.settings.heroes.keepExp++;
  saveAutomationSettings('b', edited.settings, { revision: edited.revision });
  assert.equal((await postRestore(restoreChoice)).status, 409, '恢复后手动修改不可被旧请求覆盖或误报');
  assert.equal(loadAutomationSettings('b').settings.heroes.keepExp, edited.settings.heroes.keepExp);
  if (process.argv.includes('--browser')) {
    const store = loadStore(); store.accounts.push({ id: 'd', label: '丢弃测试账号', url: 'wss://fixture.invalid', login: {}, automation: { enabled: false, autoStart: false } });
    setActive(store, 'd'); saveStore(store); saveAutomationSettings('d', initial, { revision: 0 });
    const { chromium } = await import('playwright-core');
    const executablePath = [process.env.CW_BROWSER_TEST_EXECUTABLE, chromium.executablePath(), 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(file => file && fs.existsSync(file));
    const browser = await chromium.launch({ executablePath, headless: true });
    try {
      for (const width of [320, 1440]) {
        const dProfile = structuredClone(profile); dProfile.account.id = 'd'; dProfile.identity.roleKey = '8@2'; dProfile.snapshot.identity.roleKey = '8@2';
        const dSettings = loadAutomationSettings('d'), dGrowth = { reserve: dSettings.settings.heroes.keepExp, revision: dSettings.revision, pending: false };
        const dAdvice = recommendAccountLineups(dProfile, config, dGrowth, 3, dSettings);
        const dExpected = { snapshotId: dProfile.snapshot.id, snapshotRevision: dProfile.snapshot.revision, settingsRevision: dSettings.revision,
          settingsToken: dAdvice.candidates[0].development.settingsToken, candidateId: dAdvice.candidates[0].candidateId };
        const dContext = { profile: dProfile, config, settingsEntry: dSettings, growthBasis: dGrowth, advice: dAdvice };
        const dPreview = buildDevelopmentPlanPreview({ ...dContext, expected: dExpected, maxExp: 3 });
        const dId = width === 320 ? '44444444-4444-4444-8444-444444444444' : '55555555-5555-4555-8555-555555555555';
        application.prepare({ accountId: 'd', transactionId: dId, context: dContext, expected: dExpected, fingerprint: dPreview.fingerprint, maxExp: 3, consent: true });
        const beforeSettings = fs.readFileSync(settingsFile()), beforeBudget = fs.readFileSync(budgetFile);
        const browserContext = await browser.newContext({ viewport: { width, height: 900 } });
        try {
          const tab = await browserContext.newPage(), posts = [], errors = []; tab.setDefaultTimeout(12000);
          tab.on('pageerror', error => errors.push(error.message));
          tab.on('request', request => { if (request.method() === 'POST') posts.push(new URL(request.url()).pathname); });
          let drop = true;
          await tab.route('**/*', async route => {
            const request = route.request(), url = new URL(request.url());
            if (url.origin !== new URL(base).origin) return route.abort();
            if (url.pathname === '/api/overview') return route.fulfill({ json: { base: { ok: true, connected: false, player: null, resources: [], world: [] }, quests: { ok: true, list: [] } } });
            if (url.pathname === '/api/dailies') return route.fulfill({ json: { tasks: [] } });
            if (url.pathname === '/api/development-plans/discard-unapplied' && drop) {
              drop = false; await route.fetch(); return route.abort(); // The server committed, but the browser lost the response.
            }
            return route.continue();
          });
          await tab.goto(base);
          if (width === 1440) { await tab.locator('.harbor-more').click(); await tab.locator('#home-menu .menu-account-profile').click(); }
          const card = tab.getByRole('heading', { name: '发展方案状态需核对' }).locator('xpath=ancestor::div[@data-slot="card"][1]');
          await card.getByText(/方案尚未应用/).waitFor();
          await card.getByRole('button', { name: '丢弃未应用方案' }).click();
          await card.getByText('确认丢弃这份尚未应用的方案？不会修改设置或游戏。').waitFor(); assert.equal(posts.length, 0, '首次点击只展开确认');
          assert.equal(await card.getByRole('button', { name: '确认丢弃' }).evaluate(node => getComputedStyle(node).color), 'rgb(255, 255, 255)', '确认按钮文字需要清晰可见');
          const output = path.resolve('output/development-recovery'); fs.mkdirSync(output, { recursive: true });
          await card.screenshot({ path: path.join(output, 'discard-confirm-' + width + '.png'), animations: 'disabled' });
          await card.getByRole('button', { name: '返回' }).click(); assert.equal(posts.length, 0, '返回不能提交');
          await card.getByRole('button', { name: '丢弃未应用方案' }).click();
          await card.getByRole('button', { name: '确认丢弃' }).click();
          await card.getByText('未能确认丢弃结果，请重新查看状态或重试。').waitFor();
          assert.equal(application.inspect('d', dId).record.state, 'aborted');
          await card.getByRole('button', { name: '确认丢弃' }).click();
          await card.getByText(/当前账号或角色可能有关联的未结束方案/).waitFor();
          assert.equal(await card.getByRole('button', { name: '丢弃未应用方案' }).count(), 0);
          assert.deepEqual(posts, ['/api/development-plans/discard-unapplied', '/api/development-plans/discard-unapplied']);
          assert(beforeSettings.equals(fs.readFileSync(settingsFile())), '丢弃不能更改设置');
          assert(beforeBudget.equals(fs.readFileSync(budgetFile)), '丢弃不能更改预算'); assert.deepEqual(wire, []); assert.deepEqual(errors, []);
          console.log('丢弃未应用方案浏览器 ' + width + 'px：双重确认与丢失响应后幂等重试通过');
        } finally { await browserContext.close(); }
      }
    } finally { await browser.close(); }
  }
  if (process.argv.includes('--browser')) {
    const store = loadStore(); store.accounts.push({ id: 'e', label: '恢复测试账号', url: 'wss://fixture.invalid', login: {}, automation: { enabled: false, autoStart: false } });
    setActive(store, 'e'); saveStore(store); saveAutomationSettings('e', initial, { revision: 0 });
    const { chromium } = await import('playwright-core');
    const executablePath = [process.env.CW_BROWSER_TEST_EXECUTABLE, chromium.executablePath(), 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(file => file && fs.existsSync(file));
    const browser = await chromium.launch({ executablePath, headless: true });
    try {
      for (const width of [320, 1440]) {
        const eProfile = structuredClone(profile); eProfile.account.id = 'e'; eProfile.identity.roleKey = '7@2'; eProfile.snapshot.identity.roleKey = '7@2';
        const eSettings = loadAutomationSettings('e'), eGrowth = { reserve: eSettings.settings.heroes.keepExp, revision: eSettings.revision, pending: false };
        const eAdvice = recommendAccountLineups(eProfile, config, eGrowth, 3, eSettings);
        const eExpected = { snapshotId: eProfile.snapshot.id, snapshotRevision: eProfile.snapshot.revision, settingsRevision: eSettings.revision,
          settingsToken: eAdvice.candidates[0].development.settingsToken, candidateId: eAdvice.candidates[0].candidateId };
        const eContext = { profile: eProfile, config, settingsEntry: eSettings, growthBasis: eGrowth, advice: eAdvice };
        const ePreview = buildDevelopmentPlanPreview({ ...eContext, expected: eExpected, maxExp: 3 });
        const eId = width === 320 ? '77777777-7777-4777-8777-777777777777' : '88888888-8888-4888-8888-888888888888';
        application.prepare({ accountId: 'e', transactionId: eId, context: eContext, expected: eExpected, fingerprint: ePreview.fingerprint, maxExp: 3, consent: true });
        if (width === 320) {
          const interruptedApply = createDevelopmentApplication({ journalFile, settingsFile: settingsFile(), afterWrite: () => { throw Error('模拟写后中断'); } });
          assert.throws(() => interruptedApply.apply('e', eId, { assertCurrent: () => true }), /中断/);
          assert.equal(application.inspect('e', eId).status, 'needs_recovery');
        } else {
          application.apply('e', eId, { assertCurrent: () => true });
          createBudgetForAppliedDevelopment({ application, accountId: 'e', transactionId: eId, assertCurrent: () => true });
        }
        const eBudget = createDevelopmentBudget('e', eId), browserContext = await browser.newContext({ viewport: { width, height: 900 } });
        try {
          const tab = await browserContext.newPage(), posts = [], errors = []; tab.setDefaultTimeout(12000);
          tab.on('pageerror', error => errors.push(error.message));
          tab.on('request', request => { if (request.method() === 'POST') posts.push(new URL(request.url()).pathname); });
          let drop = true;
          await tab.route('**/*', async route => {
            const request = route.request(), url = new URL(request.url());
            if (url.origin !== new URL(base).origin) return route.abort();
            if (url.pathname === '/api/overview') return route.fulfill({ json: { base: { ok: true, connected: false, player: null, resources: [], world: [] }, quests: { ok: true, list: [] } } });
            if (url.pathname === '/api/dailies') return route.fulfill({ json: { tasks: [] } });
            if (url.pathname === '/api/development-plans/restore-configuration' && drop) {
              drop = false; await route.fetch(); return route.abort();
            }
            return route.continue();
          });
          await tab.goto(base);
          if (width === 1440) { await tab.locator('.harbor-more').click(); await tab.locator('#home-menu .menu-account-profile').click(); }
          const card = tab.getByRole('heading', { name: '发展方案状态需核对' }).locator('xpath=ancestor::div[@data-slot="card"][1]');
          await card.getByText(/可以确认后恢复方案应用前的本地配置/).waitFor();
          await card.getByText('当前角色未确认；恢复只作用于本账号的本地配置。').waitFor();
          await card.getByRole('button', { name: '恢复原配置' }).click();
          await card.getByText('确认恢复方案应用前的本地配置？已发生的游戏操作不会撤销。').waitFor();
          if (width === 1440) await card.getByText('尚未授权的预算草稿将作废，需要时请重新生成。').waitFor();
          else assert.equal(await card.getByText('尚未授权的预算草稿将作废，需要时请重新生成。').count(), 0);
          assert.equal(await card.getByRole('button', { name: '确认恢复' }).evaluate(node => getComputedStyle(node).color), 'rgb(255, 255, 255)');
          assert.equal(posts.length, 0, '首次点击只能展开确认');
          const output = path.resolve('output/development-recovery'); fs.mkdirSync(output, { recursive: true });
          await card.screenshot({ path: path.join(output, 'restore-confirm-' + width + '.png'), animations: 'disabled' });
          await card.getByRole('button', { name: '返回' }).click(); assert.equal(posts.length, 0);
          await card.getByRole('button', { name: '恢复原配置' }).click();
          await card.getByRole('button', { name: '确认恢复' }).click();
          await card.getByText('未能确认恢复结果，请重新查看状态或重试。').waitFor();
          assert.equal(application.inspect('e', eId).record.state, 'restored');
          if (width === 1440) assert.equal(eBudget.read().state, 'voided');
          else assert.equal(eBudget.find(), null, '写后中断恢复不能凭空创建预算');
          await card.getByRole('button', { name: '确认恢复' }).click();
          await tab.getByText('原配置已恢复；游戏内已发生的操作不会撤销。').waitFor();
          assert.deepEqual(posts, ['/api/development-plans/restore-configuration', '/api/development-plans/restore-configuration']);
          assert.deepEqual(loadAutomationSettings('e').settings, eSettings.settings); assert.equal(budget.summary().awaitingConfirmation, true);
          assert.deepEqual(wire, []); assert.deepEqual(errors, []);
          console.log('恢复原配置浏览器 ' + width + 'px：明确确认、草稿作废和丢失响应重试通过');
        } finally { await browserContext.close(); }
      }
    } finally { await browser.close(); }
  }
  // Exercise explicit stop with isolated roles and no game transport.
  async function setupStop(id, playerId, tx, pendingStep = false) {
    const store = loadStore(); store.accounts.push({ id, label: '停止测试账号', url: 'wss://fixture.invalid', login: {}, automation: { enabled: false, autoStart: false } });
    setActive(store, id); saveStore(store); saveAutomationSettings(id, initial, { revision: 0 });
    const p = structuredClone(profile); p.account.id = id; p.identity.roleKey = playerId + '@2'; p.snapshot.identity.roleKey = playerId + '@2';
    const settings = loadAutomationSettings(id), growth = { reserve: settings.settings.heroes.keepExp, revision: settings.revision, pending: false };
    const advice = recommendAccountLineups(p, config, growth, 3, settings);
    const expected = { snapshotId: p.snapshot.id, snapshotRevision: p.snapshot.revision, settingsRevision: settings.revision,
      settingsToken: advice.candidates[0].development.settingsToken, candidateId: advice.candidates[0].candidateId };
    const context = { profile: p, config, settingsEntry: settings, growthBasis: growth, advice };
    const preview = buildDevelopmentPlanPreview({ ...context, expected, maxExp: 3 });
    application.prepare({ accountId: id, transactionId: tx, context, expected, fingerprint: preview.fingerprint, maxExp: 3, consent: true });
    application.apply(id, tx, { assertCurrent: () => true });
    const linked = createBudgetForAppliedDevelopment({ application, accountId: id, transactionId: tx, assertCurrent: () => true });
    const b = createDevelopmentBudget(id, tx), basis = linked.draft.basis;
    b.authorize({ digest: linked.draft.digest, roleKey: basis.roleKey, snapshotId: basis.snapshotId, snapshotRevision: basis.snapshotRevision,
      settingsRevision: basis.settingsRevision, configVersion: basis.configVersion, ruleVersion: basis.ruleVersion, consent: true });
    if (pendingStep) b.reserve({ id: 'pending-' + id, roleKey: basis.roleKey, settingsRevision: basis.settingsRevision,
      configVersion: basis.configVersion, ruleVersion: basis.ruleVersion, heroId: basis.steps[0].heroId, level: basis.steps[0].from, exp: basis.steps[0].exp });
    return { budget: b, role: basis.roleKey, settings };
  }
  const postStop = async (body, account = 'f') => {
    const response = await fetch(base + '/api/development-plans/stop?account=' + account, { method: 'POST',
      headers: { 'content-type': 'application/json', 'x-cw-console-version': version }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const f = await setupStop('f', 22, '19191919-1919-4919-8919-191919191919');
  const fView = (await read('?account=f')).body; assert.equal(fView.state, 'review'); assert(fView.stop);
  assert.equal(parseDevelopmentRecovery(fView, 'f').stop.transactionId, fView.stop.transactionId);
  assert.throws(() => parseDevelopmentRecovery({ ...fView, stop: { ...fView.stop, token: 'bad' } }, 'f'), /无效/);
  const fOld = { ...fView.stop, confirm: true }, fBytes = fs.readFileSync(settingsFile());
  assert.equal((await postStop({ ...fOld, confirm: false })).status, 400);
  assert.equal((await postStop({ ...fOld, extra: true })).status, 400);
  assert.equal((await postStop({ ...fOld, token: '0'.repeat(64) })).status, 409);
  assert.equal((await postStop(fOld, 'a')).status, 409, '不能跨账号停止');
  await fetch(base + '/api/settings?account=f', { headers: { 'x-cw-console-version': version } });
  const fSession = consoleApp.sessions.get('f'), priorF = { client: fSession.client, player: fSession.player };
  fSession.client = { connected: true, stop() { this.connected = false; } }; fSession.player = { playerId: 99, worldId: 2 };
  assert.equal((await postStop(fOld)).status, 409, '当前角色不一致时不能停止');
  fSession.client = priorF.client; fSession.player = priorF.player;
  f.budget.pause(); assert.equal((await postStop(fOld)).status, 409, '状态变化后旧确认不能停止');
  const fChoice = { ...(await read('?account=f')).body.stop, confirm: true };
  const stopLease = createDevelopmentExecutionLeases().acquire({ accountId: 'f', roleKey: f.role, mode: 'managed' });
  try { assert.equal((await postStop(fChoice)).status, 200, '停止必须能中断进行中的受管理租约'); } finally { stopLease.release(); }
  const fRetry = await postStop(fChoice); assert.equal(fRetry.status, 200); assert.equal(fRetry.body.alreadyStopped, true);
  assert.equal(fRetry.body.awaitingConfirmation, false); assert.equal(f.budget.read().state, 'stopped');
  assert(fBytes.equals(fs.readFileSync(settingsFile())), '停止不能修改配置');
  assert((await read('?account=f')).body.restore, '停止后可明确恢复原配置');
  const g = await setupStop('g', 23, '20202020-2020-4020-8020-202020202020', true);
  const gView = (await read('?account=g')).body; assert.equal(gView.state, 'pending'); assert(gView.stop);
  const gChoice = { ...gView.stop, confirm: true }, gResult = await postStop(gChoice, 'g');
  assert.equal(gResult.status, 200); assert.equal(gResult.body.awaitingConfirmation, true);
  assert.equal(g.budget.read().state, 'stopping'); assert.equal(g.budget.summary().awaitingConfirmation, true);
  assert.equal((await postStop(gChoice, 'g')).body.alreadyStopped, true);
  const gAfter = (await read('?account=g')).body; assert.equal(gAfter.state, 'pending'); assert.equal(gAfter.stop, null);
  assert.equal(gAfter.restore, null, '停止不能消除待确认并开放恢复'); assert.deepEqual(wire, []);
  if (process.argv.includes('--browser')) {
    const { chromium } = await import('playwright-core');
    const executablePath = [process.env.CW_BROWSER_TEST_EXECUTABLE, chromium.executablePath(), 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(file => file && fs.existsSync(file));
    const browser = await chromium.launch({ executablePath, headless: true });
    try {
      for (const [width, id, playerId, tx, pendingStep] of [[320, 'h', 24, '21212121-2121-4121-8121-212121212121', true], [1440, 'i', 25, '22222222-2222-4222-8222-222222222223', false]]) {
        const fixture = await setupStop(id, playerId, tx, pendingStep), beforeSettings = fs.readFileSync(settingsFile());
        const browserContext = await browser.newContext({ viewport: { width, height: 900 } });
        try {
          const tab = await browserContext.newPage(), posts = [], errors = []; tab.setDefaultTimeout(12000);
          tab.on('pageerror', error => errors.push(error.message));
          tab.on('request', request => { if (request.method() === 'POST') posts.push(new URL(request.url()).pathname); });
          let drop = true;
          await tab.route('**/*', async route => {
            const request = route.request(), url = new URL(request.url());
            if (url.origin !== new URL(base).origin) return route.abort();
            if (url.pathname === '/api/overview') return route.fulfill({ json: { base: { ok: true, connected: false, player: null, resources: [], world: [] }, quests: { ok: true, list: [] } } });
            if (url.pathname === '/api/dailies') return route.fulfill({ json: { tasks: [] } });
            if (url.pathname === '/api/development-plans/stop' && drop) { drop = false; await route.fetch(); return route.abort(); }
            return route.continue();
          });
          await tab.goto(base);
          if (width === 1440) { await tab.locator('.harbor-more').click(); await tab.locator('#home-menu .menu-account-profile').click(); }
          const card = tab.getByRole('heading', { name: '发展方案状态需核对' }).locator('xpath=ancestor::div[@data-slot="card"][1]');
          await card.getByRole('button', { name: '停止后续步骤' }).click();
          await card.getByText('确认停止后续培养步骤？已发送的操作仍需核对，原配置不会自动恢复。').waitFor();
          assert.equal(posts.length, 0, '展开确认不能停止');
          const output = path.resolve('output/development-recovery'); fs.mkdirSync(output, { recursive: true });
          await card.screenshot({ path: path.join(output, 'stop-confirm-' + width + '.png'), animations: 'disabled' });
          await card.getByRole('button', { name: '返回' }).click(); assert.equal(posts.length, 0);
          await card.getByRole('button', { name: '停止后续步骤' }).click(); await card.getByRole('button', { name: '确认停止' }).click();
          await card.getByText('未能确认停止结果，请重新查看状态或重试。').waitFor();
          await card.getByRole('button', { name: '确认停止' }).click();
          await card.getByText(pendingStep ? '已停止后续步骤；已发送的结果仍需核对。' : '已停止后续步骤，可按提示恢复原配置。').waitFor();
          assert.deepEqual(posts, ['/api/development-plans/stop', '/api/development-plans/stop']);
          assert.equal(fixture.budget.read().state, pendingStep ? 'stopping' : 'stopped');
          assert(beforeSettings.equals(fs.readFileSync(settingsFile()))); assert.deepEqual(errors, []); assert.deepEqual(wire, []);
          console.log('停止方案浏览器 ' + width + 'px：明确确认和丢失响应重试通过');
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
