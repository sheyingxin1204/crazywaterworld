import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createDevelopmentExecutionLeases } from '../src/development-execution-lease.mjs';

const root = fs.realpathSync(os.tmpdir()), dir = fs.mkdtempSync(path.join(root, 'cw-execution-lease-'));
const file = path.join(dir, 'leases.json'), worker = path.resolve('tools/fixtures/development-lease-worker.mjs');
const children = new Set();
async function bounded(promise) {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('租约竞争测试超时')), 10000); })]); }
  finally { clearTimeout(timer); }
}
async function start(account, role, mode) {
  const child = spawn(process.execPath, [worker, file, account, role ?? '-', mode, 'hold'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  children.add(child); child.once('exit', () => children.delete(child));
  let timer;
  try {
    const [data] = await Promise.race([once(child.stdout, 'data'), once(child, 'error').then(([error]) => { throw error; }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('租约子进程未启动')), 10000); })]);
    assert.match(String(data), /acquired/); return child;
  } finally { clearTimeout(timer); }
}
function probe(account, role, mode) {
  return spawnSync(process.execPath, [worker, file, account, role ?? '-', mode, 'probe'], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
}
try {
  const store = createDevelopmentExecutionLeases({ file });
  assert.throws(() => createDevelopmentExecutionLeases({ file: 'relative.json' }), /绝对路径/);
  assert.throws(() => store.acquire({ accountId: 'a', mode: 'managed' }), /身份/);
  assert.equal(fs.existsSync(file), false);
  const first = store.acquire({ accountId: 'a', roleKey: '1@2', mode: 'legacy' });
  assert.equal(first.isCurrent(), true);
  const shared = store.acquire({ accountId: 'alias', roleKey: '1@2', mode: 'legacy' });
  assert.throws(() => store.acquire({ accountId: 'alias', roleKey: '1@2', mode: 'managed' }), /互斥/);
  const different = store.acquire({ accountId: 'c', roleKey: '9@2', mode: 'managed' });
  assert.throws(() => store.acquire({ accountId: 'c', roleKey: '8@2', mode: 'legacy' }), /互斥/, '同一账号不能绕过');
  different.release(); first.release(); first.release(); shared.release(); assert.equal(first.isCurrent(), false);
  const unknown = store.acquire({ accountId: 'unknown', mode: 'legacy' });
  assert.throws(() => store.acquire({ accountId: 'other', roleKey: '9@2', mode: 'managed' }), /互斥/, '未知角色不能假定不冲突');
  unknown.release();
  const held = await start('a', '1@2', 'legacy');
  assert.throws(() => store.acquire({ accountId: 'alias', roleKey: '1@2', mode: 'managed' }), /互斥/, '其他进程的旧操作必须阻止新方案');
  const independent = store.acquire({ accountId: 'other', roleKey: '9@2', mode: 'managed' }); independent.release();
  held.stdin.write('release'); await once(held, 'exit');
  const managed = store.acquire({ accountId: 'a', roleKey: '1@2', mode: 'managed' });
  const rejected = probe('alias', '1@2', 'legacy'); assert.equal(rejected.status, 2); assert.match(rejected.stderr, /互斥/);
  const allowed = probe('other', '9@2', 'legacy'); assert.equal(allowed.status, 0, allowed.stderr);
  managed.release();
  const race = () => {
    const child = spawn(process.execPath, [worker, file, 'race-account', '7@8', 'managed', 'race'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    children.add(child); child.once('exit', () => children.delete(child)); return child;
  };
  const left = race(), right = race();
  const outcome = child => Promise.race([once(child.stdout, 'data').then(() => 'acquired'), once(child, 'exit').then(([code]) => 'exit:' + code)]);
  const leftResult = outcome(left), rightResult = outcome(right);
  left.stdin.write('go'); right.stdin.write('go');
  const results = await bounded(Promise.all([leftResult, rightResult]));
  assert.deepEqual([...results].sort(), ['acquired', 'exit:2'], '跨进程同时争用时只能有一个成功');
  const winner = results[0] === 'acquired' ? left : right;
  winner.stdin.write('release'); await once(winner, 'exit');
  const crashed = await start('a', '1@2', 'legacy'); crashed.kill(); await once(crashed, 'exit');
  const afterCrash = store.acquire({ accountId: 'alias', roleKey: '1@2', mode: 'managed' }); afterCrash.release();
  const alteredFile = path.join(dir, 'altered.json'), alteredStore = createDevelopmentExecutionLeases({ file: alteredFile });
  const alteredLease = alteredStore.acquire({ accountId: 'a', roleKey: '1@2', mode: 'managed' });
  const alteredRecord = JSON.parse(fs.readFileSync(alteredFile, 'utf8')); alteredRecord.leases[0].createdAt++;
  fs.writeFileSync(alteredFile, JSON.stringify(alteredRecord));
  assert.equal(alteredLease.isCurrent(), false); assert.throws(() => alteredLease.release(), /变化/);
  const symbolic = path.join(dir, 'symbolic.json');
  try { fs.symlinkSync(file, symbolic, 'file'); }
  catch (error) { if (!['EPERM', 'EACCES', 'ENOSYS'].includes(error.code)) throw error; }
  if (fs.existsSync(symbolic)) {
    assert.throws(() => createDevelopmentExecutionLeases({ file: symbolic }).acquire({ accountId: 'a', roleKey: '1@2', mode: 'managed' }), /符号链接/);
    fs.unlinkSync(symbolic);
  }
  const lostBoth = path.join(dir, 'lost-both.json'), lostStore = createDevelopmentExecutionLeases({ file: lostBoth });
  const lostLease = lostStore.acquire({ accountId: 'a', roleKey: '1@2', mode: 'legacy' });
  fs.unlinkSync(lostBoth); fs.unlinkSync(lostBoth + '.initialized');
  assert.throws(() => lostLease.isCurrent(), /缺失/);
  assert.throws(() => createDevelopmentExecutionLeases({ file: lostBoth }).acquire({ accountId: 'a', roleKey: '1@2', mode: 'managed' }), /缺失/, '同进程内双文件丢失不得静默重建');
  const damaged = path.join(dir, 'damaged.json'), badStore = createDevelopmentExecutionLeases({ file: damaged });
  const heldBad = badStore.acquire({ accountId: 'a', roleKey: '1@2', mode: 'legacy' });
  fs.unlinkSync(damaged); assert.throws(() => heldBad.isCurrent(), /缺失/);
  assert.throws(() => badStore.acquire({ accountId: 'a', roleKey: '1@2', mode: 'managed' }), /缺失/);
  console.log('跨进程执行租约通过：账号与角色互斥、未知身份、独立角色、崩溃和损坏阻断');
} finally {
  const remaining = [...children];
  const exits = remaining.map(child => child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : once(child, 'exit'));
  for (const child of remaining) child.kill();
  await bounded(Promise.allSettled(exits));
  assert.equal(path.dirname(dir), root); assert(path.basename(dir).startsWith('cw-execution-lease-'));
  fs.rmSync(dir, { recursive: true, force: true });
}
