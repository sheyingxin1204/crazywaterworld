import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const root = fs.realpathSync(os.tmpdir()), dir = fs.mkdtempSync(path.join(root, 'cw-cli-guard-'));
process.env.CW_DATA_DIR = dir;
const { withCliExecutionLease, cliConnectsToGame, connectWithCliGuard } = await import('../src/cli-execution-guard.mjs');
const { createDevelopmentExecutionLeases } = await import('../src/development-execution-lease.mjs');
const { createDevelopmentBudget } = await import('../src/development-budget.mjs');
const { saveStore } = await import('../src/accounts.mjs');
const leases = createDevelopmentExecutionLeases();
try {
  assert.equal(cliConnectsToGame('heroes', ['--dry'], {}), true, '只读连接也可能挤掉同角色');
  assert.equal(cliConnectsToGame('stages', ['--help'], {}), false);
  assert.equal(cliConnectsToGame('actions', [], {}), false);
  assert.equal(cliConnectsToGame('act', ['missing'], {}), false);
  assert.equal(cliConnectsToGame('act', ['known'], { known: {} }), true);
  let savedGuard, stopped = false;
  await withCliExecutionLease({ accountId: 'a', expectedRoleId: '1' }, async guard => {
    savedGuard = guard;
    guard.trackClient({ connected: true, stop() { this.connected = false; stopped = true; assert.throws(() => leases.acquire({ accountId: 'alias', roleKey: '1@2', mode: 'managed' }), /互斥/, '关闭连接前不能释放租约'); } });
    assert.throws(() => leases.acquire({ accountId: 'other', roleKey: '9@2', mode: 'managed' }), /互斥/, '登录前身份未知时不能假定不同');
    guard.bindPlayer({ playerId: 1, worldId: 2 }); guard.assertCurrent();
    const other = leases.acquire({ accountId: 'other', roleKey: '9@2', mode: 'managed' }); other.release();
    assert.throws(() => leases.acquire({ accountId: 'alias', roleKey: '1@2', mode: 'managed' }), /互斥/);
    assert.throws(() => guard.bindPlayer({ playerId: 1, worldId: 3 }), /角色已变化/);
    assert.throws(() => guard.bindPlayer({ playerId: 1 }), /身份无法确认/);
    const changingBudget = createDevelopmentBudget('a', 'mid-cli');
    const currentBasis = { roleKey: '1@2', snapshotId: 'fixture', snapshotRevision: 1, settingsRevision: 1,
      configVersion: 'fixture', ruleVersion: 'fixture', expiresAt: Date.now() + 60000, minReserve: 0, maxExp: 1,
      steps: [{ heroId: 'h', from: 1, to: 2, exp: 1 }] };
    const currentDraft = changingBudget.create(currentBasis);
    changingBudget.authorize({ digest: currentDraft.digest, ...currentBasis, consent: true });
    assert.throws(() => guard.assertCurrent(), /发展预算/, '持有租约期间新预算必须使状态缓存失效');
    changingBudget.stop({ consent: true }); guard.assertCurrent();
  });
  assert(stopped); assert.throws(() => savedGuard.assertCurrent(), /租约/);
  const after = leases.acquire({ accountId: 'alias', roleKey: '1@2', mode: 'managed' }); after.release();
  let sent = 0, fakeStopped = false;
  const fakePlayer = { playerId: 1, worldId: 2 }, fakeClient = {
    connected: false, async connect() { this.connected = true; return { playerInfo: fakePlayer }; },
    send() { sent++; return 1; }, stop() { this.stopping = true; this.connected = false; fakeStopped = true; },
  };
  await withCliExecutionLease({ accountId: 'a', expectedRoleId: '1' }, async guard => {
    await connectWithCliGuard(fakeClient, {}, guard); fakeClient.send('FixtureRequest', {}); assert.equal(sent, 1);
    fakePlayer.worldId = 3; assert.throws(() => fakeClient.send('WrongRole', {}), /角色已变化/); fakePlayer.worldId = 2;
    const registry = path.join(dir, 'development-execution-leases.json'), before = fs.readFileSync(registry);
    const changed = JSON.parse(before); changed.leases = []; fs.writeFileSync(registry, JSON.stringify(changed));
    assert.throws(() => fakeClient.send('LostLease', {}), /租约/); fs.writeFileSync(registry, before);
    assert.equal(sent, 1, '租约失效或角色变化不能发送');
  });
  assert(fakeStopped); assert.throws(() => fakeClient.send('LateSend', {}), /租约/); assert.equal(sent, 1);
  const failingClient = { connected: false, async connect() { this.connected = true; throw new Error('模拟连接失败'); },
    send() {}, stop() { this.stopping = true; this.connected = false; } };
  await assert.rejects(withCliExecutionLease({ accountId: 'a' }, guard => connectWithCliGuard(failingClient, {}, guard)), /模拟连接失败/);
  assert.equal(failingClient.connected, false, '连接失败时必须关闭连接');
  const afterFailure = leases.acquire({ accountId: 'alias', roleKey: '1@2', mode: 'managed' }); afterFailure.release();
  let mismatchStopped = false;
  await assert.rejects(withCliExecutionLease({ accountId: 'a', expectedRoleId: '1' }, async guard => {
    guard.trackClient({ connected: true, stop() { this.connected = false; mismatchStopped = true; } }); guard.bindPlayer({ playerId: 9, worldId: 2 });
  }), /角色与保存记录不一致/);
  assert(mismatchStopped);
  await withCliExecutionLease({ accountId: 'a', keepWildcard: true }, async guard => {
    guard.bindPlayer({ playerId: 1, worldId: 2 });
    assert.throws(() => leases.acquire({ accountId: 'other', roleKey: '9@2', mode: 'managed' }), /互斥/, '跨区查看期间保持未知角色保护');
  });
  const closingSocket = new EventTarget(); closingSocket.readyState = 1;
  const closingClient = { connected: true, socket: closingSocket, stop() { this.stopping = true; this.connected = false; this.socket = null; closingSocket.readyState = 2; } };
  const closing = withCliExecutionLease({ accountId: 'a' }, async guard => { guard.trackClient(closingClient); });
  await new Promise(resolve => setImmediate(resolve));
  assert.throws(() => leases.acquire({ accountId: 'other', roleKey: '9@2', mode: 'managed' }), /互斥/, '等待底层连接关闭期间不得释放租约');
  closingSocket.readyState = 3; closingSocket.dispatchEvent(new Event('close')); await closing;
  const discardedSocket = new EventTarget(); discardedSocket.readyState = 1;
  const discardedClient = { connected: false, socket: discardedSocket, discardSocket() { this.socket = null; discardedSocket.readyState = 2; },
    stop() { this.stopping = true; } };
  const discarding = withCliExecutionLease({ accountId: 'a' }, async guard => { guard.trackClient(discardedClient); discardedClient.discardSocket(); });
  await new Promise(resolve => setImmediate(resolve));
  assert.throws(() => leases.acquire({ accountId: 'other', roleKey: '9@2', mode: 'managed' }), /互斥/, '登录失败时丢弃的连接也需等待关闭');
  discardedSocket.readyState = 3; discardedSocket.dispatchEvent(new Event('close')); await discarding;
  const unsafeDir = path.join(dir, 'unclosed'); fs.mkdirSync(unsafeDir);
  process.env.CW_DATA_DIR = unsafeDir;
  try {
    await assert.rejects(withCliExecutionLease({ accountId: 'a' }, async guard => {
      guard.trackClient({ connected: false, socket: {}, stop() { throw new Error('关闭失败'); } });
    }), /未能确认关闭/);
    assert.throws(() => createDevelopmentExecutionLeases().acquire({ accountId: 'alias', roleKey: '1@2', mode: 'managed' }), /互斥/, '无法确认关闭时必须保留租约');
  } finally { process.env.CW_DATA_DIR = dir; }
  const timeoutDir = path.join(dir, 'close-timeout'); fs.mkdirSync(timeoutDir);
  process.env.CW_DATA_DIR = timeoutDir;
  try {
    const socket = new EventTarget(); socket.readyState = 1;
    await assert.rejects(withCliExecutionLease({ accountId: 'a' }, async guard => {
      guard.trackClient({ connected: true, socket, stop() { this.stopping = true; this.connected = false; this.socket = null; socket.readyState = 2; } });
    }), /未能确认关闭/);
    assert.throws(() => createDevelopmentExecutionLeases().acquire({ accountId: 'alias', roleKey: '1@2', mode: 'managed' }), /互斥/, '关闭事件超时必须保留租约');
  } finally { process.env.CW_DATA_DIR = dir; }
  const manager = leases.acquire({ accountId: 'alias', roleKey: '1@2', mode: 'managed' });
  let entered = false;
  await assert.rejects(withCliExecutionLease({ accountId: 'a' }, async () => { entered = true; }), /互斥/);
  assert.equal(entered, false);
  saveStore({ version: 1, activeId: 'a', accounts: [{ id: 'a', label: '隔离账号', url: 'wss://fixture.invalid', login: {}, automation: { enabled: false, autoStart: false } }] });
  for (const args of [['heroes', '--yes'], ['probe']]) {
    const result = spawnSync(process.execPath, [path.resolve('src/app.mjs'), ...args], { cwd: path.resolve('.'), encoding: 'utf8', windowsHide: true,
      timeout: 10000, env: { ...process.env, CW_DATA_DIR: dir, CW_RESOURCE_AUTO_UPDATE: '0' } });
    assert.equal(result.status, 1, result.stderr); assert.match(result.stderr, /互斥/);
    assert.doesNotMatch(result.stdout + result.stderr, /fixture\.invalid/, '互斥应发生在任何游戏连接前');
  }
  manager.release();
  const budget = createDevelopmentBudget('a', 'guard-test');
  const basis = { roleKey: '1@2', snapshotId: 'fixture', snapshotRevision: 1, settingsRevision: 1,
    configVersion: 'fixture', ruleVersion: 'fixture', expiresAt: Date.now() + 60000, minReserve: 0, maxExp: 1,
    steps: [{ heroId: 'h', from: 1, to: 2, exp: 1 }] };
  const draft = budget.create(basis); budget.authorize({ digest: draft.digest, ...basis, consent: true });
  await assert.rejects(withCliExecutionLease({ accountId: 'a' }, async () => {}), /发展预算/);
  budget.stop({ consent: true });
  console.log('命令行执行租约通过：登录前互斥、角色绑定、异常关闭与跨进程阻断');
} finally { assert.equal(path.dirname(dir), root); assert(path.basename(dir).startsWith('cw-cli-guard-')); fs.rmSync(dir, { recursive: true, force: true }); }
