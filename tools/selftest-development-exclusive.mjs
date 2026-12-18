import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { GameClient } from '../src/client.mjs';
import { defaultSettings, createUsageLedger } from '../src/automation-settings.mjs';
import { createDevelopmentBudget } from '../src/development-budget.mjs';
import { runDevelopmentLevelStep, runDevelopmentLevelStepExclusive } from '../src/development-runner.mjs';
import { createDevelopmentExecutionLeases } from '../src/development-execution-lease.mjs';
import { pendingOrderMaterialSpends, confirmOrderMaterialSpends, refreshOrderMaterialSpends } from '../src/order-reservations.mjs';

const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const verify = evidence => ({ ...evidence, verified: true });
async function until(test, message) { const deadline = Date.now() + 5000; while (!test()) { assert(Date.now() < deadline, message); await sleep(5); } }
function fixture(onSend = () => {}) {
  const client = new GameClient({ protocol: {} }), wire = [];
  client.codec = { encode: (name, seq, body) => ({ name, seq, body }) };
  client.rememberFrame = () => {};
  client.socket = { readyState: 1, send(frame) { wire.push(frame); onSend(client, frame); }, close() { this.readyState = 3; } };
  return { client, wire };
}
function respond(client, name, value = {}) {
  const index = client.pending.findIndex(item => item.name === name); assert(index >= 0, 'missing pending request ' + name);
  const [entry] = client.pending.splice(index, 1); clearTimeout(entry.timer); entry.resolve(value);
}
const root = fs.realpathSync(os.tmpdir()), dir = fs.mkdtempSync(path.join(root, 'cw-exclusive-'));
process.env.CW_DATA_DIR = dir;
try {
  {
    const { client, wire } = fixture(); let entered = false;
    await assert.rejects(client.withExclusiveOperation(async () => { entered = true; }, { whileCurrent: () => true }), /保护/);
    await assert.rejects(client.withExclusiveOperation(async () => { entered = true; }, { whileCurrent: () => true, priorTrafficVerified: () => false, postTrafficVerified: verify, mayResumeQueued: () => true }), /尚未核对/);
    await assert.rejects(client.withExclusiveOperation(async () => { entered = true; }, { whileCurrent: () => true, priorTrafficVerified: () => Promise.reject(new Error('异步前置核对失败')), postTrafficVerified: verify, mayResumeQueued: () => true }), /尚未核对/);
    assert.equal(entered, false); assert.equal(client.connected, true); assert.equal(wire.length, 0);
    await assert.rejects(client.withExclusiveOperation(async () => {}, { whileCurrent: () => Promise.reject(new Error('异步状态失败')), priorTrafficVerified: verify, postTrafficVerified: verify, mayResumeQueued: () => true }), /变化/);
    await assert.rejects(client.withExclusiveOperation(async () => { entered = true; }, {
      whileCurrent: () => true, priorTrafficVerified: value => { client.sendOrder++; return verify(value); }, postTrafficVerified: verify, mayResumeQueued: () => true,
    }), /尚未核对/);
    assert.equal(entered, false); assert.equal(wire.length, 0);
    await assert.rejects(client.withExclusiveOperation(async () => { entered = true; }, { whileCurrent: () => true, priorTrafficVerified: value => ({ ...value, verified: true, sendOrder: value.sendOrder + 1 }), postTrafficVerified: verify, mayResumeQueued: () => true }), /尚未核对/);
    let attempted;
    await client.withExclusiveOperation(async () => {}, { whileCurrent: () => true, priorTrafficVerified: evidence => {
      try { client.send('AttestationWrite', {}); } catch (error) { attempted = error; } return verify(evidence);
    }, postTrafficVerified: verify, mayResumeQueued: () => true });
    assert.equal(attempted?.notSent, true, '前置核对回调不能借独占保护发送业务请求');
    assert.equal(wire.length, 0);
  }
  {
    const { client } = fixture();
    const stale = { verified: true, clientInstanceId: client.clientInstanceId, connectionEpoch: client.connectionEpoch, sendOrder: client.sendOrder, businessSendSerial: client.businessSendSerial };
    client.send('PriorDirectRequest', {}); assert.equal(client.sendOrder, 0); assert.equal(client.businessSendSerial, 1);
    await assert.rejects(client.withExclusiveOperation(async () => {}, { whileCurrent: () => true,
      priorTrafficVerified: () => stale, postTrafficVerified: verify, mayResumeQueued: () => true }), /尚未核对/, '直接业务发送后旧证据不能复用');
    client.sendNoSeq('PingRequest', {}); assert.equal(client.businessSendSerial, 1, '协议心跳不改变业务序号');
    const prior = { ...stale, businessSendSerial: 1 };
    client.sendNoSeq('UnnumberedBusiness', {}); assert.equal(client.businessSendSerial, 2);
    await assert.rejects(client.withExclusiveOperation(async () => {}, { whileCurrent: () => true,
      priorTrafficVerified: () => prior, postTrafficVerified: verify, mayResumeQueued: () => true }), /尚未核对/, '无序号业务发送也会使旧证据失效');
    let capturedId;
    await client.withExclusiveOperation(async lease => { capturedId = lease.id; assert.equal(client.isExclusiveOperation(lease.id), true); },
      { whileCurrent: () => true, priorTrafficVerified: verify, postTrafficVerified: verify, mayResumeQueued: () => true });
    assert.equal(client.isExclusiveOperation(capturedId), false, '独占范围结束后标识不能复用');
    await client.withExclusiveOperation(async () => {
      assert.throws(() => client.send('UntrackedDirect', {}), error => error.notSent === true);
      assert.throws(() => client.sendNoSeq('UntrackedNoSeq', {}), error => error.notSent === true);
    }, { whileCurrent: () => true, priorTrafficVerified: verify, postTrafficVerified: verify, mayResumeQueued: () => true });
  }
  {
    const first = fixture().client, second = fixture().client;
    const evidence = { verified: true, clientInstanceId: first.clientInstanceId, connectionEpoch: first.connectionEpoch,
      sendOrder: first.sendOrder, businessSendSerial: first.businessSendSerial };
    await assert.rejects(second.withExclusiveOperation(async () => {}, { whileCurrent: () => true,
      priorTrafficVerified: () => evidence, postTrafficVerified: verify, mayResumeQueued: () => true }), /尚未核对/, '其他客户端的证据不能复用');
  }
  {
    const { client, wire } = fixture(), later = deferred(), finished = deferred();
    await assert.rejects(client.withExclusiveOperation(async () => {}, { whileCurrent: () => true, mayResumeQueued: () => true, postTrafficVerified: verify,
      priorTrafficVerified: async value => { await later.promise; try { client.send('EscapedCheck', {}); } catch (error) { finished.resolve(error); } return verify(value); },
    }), /尚未核对/);
    later.resolve(); assert.equal((await finished.promise).notSent, true);
    assert(!wire.some(frame => frame.name === 'EscapedCheck'), '异步核对回调在保护释放后也不能发送');
  }
  {
    const { client, wire } = fixture(), later = deferred(), finished = deferred();
    await assert.rejects(client.withExclusiveOperation(async () => {}, { whileCurrent: async () => {
      await later.promise; try { client.send('EscapedStatus', {}); } catch (error) { finished.resolve(error); } return true;
    }, priorTrafficVerified: verify, postTrafficVerified: verify, mayResumeQueued: () => true }), /变化/);
    later.resolve(); assert.equal((await finished.promise).notSent, true); assert(!wire.some(frame => frame.name === 'EscapedStatus'));
  }
  for (const phase of ['prior', 'post']) {
    const { client, wire } = fixture(), finished = deferred();
    const guardedEvidence = value => Object.defineProperty({ ...value }, 'verified', { enumerable: true, get() {
      queueMicrotask(() => { try { client.send('EscapedGetter', {}); } catch (error) { finished.resolve(error); } }); return true;
    } });
    await client.withExclusiveOperation(async () => { if (phase === 'post') await client.sendWatch('CheckedWrite', {}, { window: 1 }); },
      { whileCurrent: () => true, priorTrafficVerified: phase === 'prior' ? guardedEvidence : verify,
        postTrafficVerified: phase === 'post' ? guardedEvidence : verify, mayResumeQueued: () => true });
    assert.equal((await finished.promise).notSent, true); assert(!wire.some(frame => frame.name === 'EscapedGetter'), '核对结果的异步副作用不能发送');
  }
  {
    const { client, wire } = fixture(), started = deferred(), finish = deferred(); let valid = true, observedError, observerRead;
    client.on('sent', event => {
      if (event.name !== 'InsideRequest') return;
      try { client.send('ObserverWrite', {}); } catch (error) { observedError = error; }
      observerRead = client.request('ObserverReadRequest', {}, 'ObserverReadResponse');
    });
    const prior = client.request('BeforeRequest', {}, 'BeforeResponse');
    const operation = client.withExclusiveOperation(async lease => {
      assert.match(lease.id, /^[0-9a-f-]{36}$/); assert.equal(lease.isCurrent(), true);
      const inside = client.request('InsideRequest', {}, 'InsideResponse'); started.resolve();
      await inside; await finish.promise; return 'finished';
    }, { whileCurrent: () => valid, priorTrafficVerified: verify, postTrafficVerified: verify, mayResumeQueued: () => valid });
    await until(() => client.exclusiveLease !== null, 'exclusive lease did not enter drain');
    const outside = client.request('OutsideRequest', {}, 'OutsideResponse');
    const watched = client.sendWatch('OutsideWrite', {}, { window: 20, beforeSend: () => { assert(valid); } });
    let readerEntered = false;
    const reader = client.interleaveRead(async () => { readerEntered = true; });
    assert.throws(() => client.send('DirectWrite', {}), error => error.notSent === true);
    assert.throws(() => client.sendNoSeq('UnsafeRequest', {}), error => error.notSent === true);
    assert.equal(client.sendNoSeq('PingRequest', {}), true); assert.equal(client.sendNoSeq('Ack', {}), true);
    assert(!wire.some(frame => ['OutsideRequest', 'OutsideWrite', 'InsideRequest'].includes(frame.name)));
    respond(client, 'BeforeRequest'); await prior; await started.promise;
    assert.equal(observedError?.notSent, true, '事件观察者不能继承独占发送权限');
    assert(!wire.some(frame => frame.name === 'ObserverWrite' || frame.name === 'ObserverReadRequest'));
    assert.equal(readerEntered, false);
    respond(client, 'InsideRequest'); await sleep(10);
    assert(!wire.some(frame => frame.name === 'OutsideRequest')); finish.resolve();
    assert.equal(await operation, 'finished');
    await until(() => client.pending.some(item => item.name === 'OutsideRequest') && client.pending.some(item => item.name === 'ObserverReadRequest'), 'queued reads did not resume');
    respond(client, 'OutsideRequest'); respond(client, 'ObserverReadRequest'); await outside; await observerRead; await watched; await reader;
    assert.equal(client.readGate, null); assert.equal(client.exclusiveLease, null); assert.equal(readerEntered, true);
  }
  {
    const { client, wire } = fixture(); let valid = true, entered = false;
    const old = client.request('ExistingRequest', {}, 'ExistingResponse');
    const operation = client.withExclusiveOperation(async () => { entered = true; }, { whileCurrent: () => valid, priorTrafficVerified: verify, postTrafficVerified: verify, mayResumeQueued: () => valid }).then(() => null, error => error);
    await until(() => client.exclusiveLease !== null, 'exclusive drain did not begin');
    const queued = client.request('QueuedRequest', {}, 'QueuedResponse').then(() => null, error => error);
    valid = false; const failure = await operation, queuedFailure = await queued;
    assert.match(failure.message, /保护|在途/); assert.equal(queuedFailure.notSent, true);
    assert.equal(entered, false); assert.equal(client.connected, true, '独占未开始时取消不能断开已有请求');
    assert(!wire.some(frame => frame.name === 'QueuedRequest')); respond(client, 'ExistingRequest'); await old;
  }
  {
    const { client, wire } = fixture(), entered = deferred(), release = deferred(); let valid = true;
    const operation = client.withExclusiveOperation(async lease => {
      entered.resolve(); await release.promise;
      assert.equal(lease.isCurrent(), false);
      const error = await client.request('CancelledRequest', {}, 'CancelledResponse').then(() => null, cause => cause);
      assert.equal(error.notSent, true, '保护失效后独占内不能继续发送');
    }, { whileCurrent: () => valid, priorTrafficVerified: verify, postTrafficVerified: verify, mayResumeQueued: () => valid });
    await entered.promise;
    const queued = client.request('CancelledOutside', {}, 'CancelledOutsideResponse').then(() => null, error => error);
    valid = false; release.resolve(); await assert.rejects(operation, /结果需要核对/);
    assert.equal((await queued).notSent, true, '保护失效后等待中的外部请求不能发送');
    assert(!wire.some(frame => ['CancelledRequest', 'CancelledOutside'].includes(frame.name)));
    assert.equal(client.connected, true);
  }
  {
    const { client, wire } = fixture(), entered = deferred(), release = deferred(); let planCurrent = true;
    const operation = client.withExclusiveOperation(async () => { entered.resolve(); await release.promise; },
      { whileCurrent: () => planCurrent, priorTrafficVerified: verify, postTrafficVerified: verify, mayResumeQueued: () => true });
    await entered.promise;
    const unrelated = client.request('UnrelatedRead', {}, 'UnrelatedResponse');
    planCurrent = false; release.resolve(); await assert.rejects(operation, /结果需要核对/);
    await until(() => client.pending.some(item => item.name === 'UnrelatedRead'), 'unrelated read did not resume');
    assert(wire.some(frame => frame.name === 'UnrelatedRead'), '仅计划结束不能取消同账号仍有效的普通读取');
    respond(client, 'UnrelatedRead'); await unrelated;
  }
  {
    const { client } = fixture(), firstEntered = deferred(), firstRelease = deferred(), leaseEntered = deferred(), leaseRelease = deferred();
    let sessionValid = true, queuedReadRan = false;
    const first = client.interleaveRead(async () => { firstEntered.resolve(); await firstRelease.promise; }, { whileCurrent: () => true });
    await firstEntered.promise;
    const operation = client.withExclusiveOperation(async () => { leaseEntered.resolve(); await leaseRelease.promise; },
      { whileCurrent: () => sessionValid, priorTrafficVerified: verify, postTrafficVerified: verify, mayResumeQueued: () => sessionValid });
    const later = client.interleaveRead(async () => { queuedReadRan = true; }).then(() => null, error => error);
    firstRelease.resolve(); await first; await leaseEntered.promise;
    sessionValid = false; leaseRelease.resolve(); await assert.rejects(operation, /结果需要核对/);
    assert.equal((await later).notSent, true); assert.equal(queuedReadRan, false, '独占尚在排队时登记的后续读取也要核对账号状态');
  }
  {
    const { client } = fixture(), aEntered = deferred(), aRelease = deferred(), bEntered = deferred(), bRelease = deferred();
    let bValid = true, readRan = false;
    const a = client.withExclusiveOperation(async () => { aEntered.resolve(); await aRelease.promise; },
      { whileCurrent: () => true, priorTrafficVerified: verify, postTrafficVerified: verify, mayResumeQueued: () => true });
    await aEntered.promise;
    const b = client.withExclusiveOperation(async () => { bEntered.resolve(); await bRelease.promise; },
      { whileCurrent: () => bValid, priorTrafficVerified: verify, postTrafficVerified: verify, mayResumeQueued: () => bValid });
    const later = client.interleaveRead(async () => { readRan = true; }).then(() => null, error => error);
    aRelease.resolve(); await a; await bEntered.promise;
    bValid = false; bRelease.resolve(); await assert.rejects(b, /结果需要核对/);
    assert.equal((await later).notSent, true); assert.equal(readRan, false, '读取必须绑定排在它之前最近的独占操作');
  }
  {
    const { client, wire } = fixture();
    const partiallySent = await client.withExclusiveOperation(async () => {
      await client.sendWatch('FirstWrite', {}, { window: 1 });
      throw Object.assign(new Error('下一条未发送'), { notSent: true });
    }, { whileCurrent: () => true, priorTrafficVerified: verify, postTrafficVerified: verify, mayResumeQueued: () => true }).then(() => null, error => error);
    assert.match(partiallySent.message, /结果需要核对/); assert.notEqual(partiallySent.notSent, true,
      '已发送过业务请求后不能把整次操作当作未发送');
    assert(wire.some(frame => frame.name === 'FirstWrite'));
    const heartbeatOnly = await client.withExclusiveOperation(async () => {
      client.sendNoSeq('PingRequest', {});
      throw Object.assign(new Error('业务未发送'), { notSent: true });
    }, { whileCurrent: () => true, priorTrafficVerified: verify, postTrafficVerified: verify, mayResumeQueued: () => true }).then(() => null, error => error);
    assert.equal(heartbeatOnly.notSent, true, '只有心跳时不应误称业务已发送');
  }
  {
    const first = fixture(), second = fixture(), a = deferred(), b = deferred(), release = deferred();
    const run = (fixture, entered, name) => fixture.client.withExclusiveOperation(async () => {
      await fixture.client.sendWatch(name, {}, { window: 1 }); entered.resolve(); await release.promise;
    }, { whileCurrent: () => true, priorTrafficVerified: verify, postTrafficVerified: verify, mayResumeQueued: () => true });
    const one = run(first, a, 'FirstAccountRequest'), two = run(second, b, 'SecondAccountRequest');
    await Promise.all([a.promise, b.promise]);
    assert.equal(first.wire[0].name, 'FirstAccountRequest'); assert.equal(second.wire[0].name, 'SecondAccountRequest');
    release.resolve(); await Promise.all([one, two]);
  }
  {
    const { client, wire } = fixture(), entered = deferred(), release = deferred();
    const operation = client.withExclusiveOperation(async () => { entered.resolve(); await release.promise; },
      { whileCurrent: () => true, priorTrafficVerified: verify, postTrafficVerified: verify, mayResumeQueued: () => true });
    await entered.promise;
    const waiting = client.request('WrongInstance', {}, 'WrongInstanceResponse').then(() => null, error => error);
    assert.throws(() => { client.clientInstanceId = 'changed-instance'; }, TypeError);
    client.connectionEpoch++; release.resolve(); await assert.rejects(operation, /结果需要核对/);
    assert.equal((await waiting).notSent, true); assert(!wire.some(frame => frame.name === 'WrongInstance'));
  }
  for (const mode of ['missing', 'stale', 'throws', 'promise', 'rejected', 'stops']) {
    const { client, wire } = fixture(), started = deferred(), release = deferred();
    const operation = client.withExclusiveOperation(async () => {
      await client.sendWatch('NeedsPostProof', {}, { window: 1 }); started.resolve(); await release.promise;
    }, { whileCurrent: () => true, priorTrafficVerified: verify, mayResumeQueued: () => true,
      postTrafficVerified: value => mode === 'missing' ? null : mode === 'stale' ? { ...verify(value), businessSendSerial: value.businessSendSerial - 1 }
        : mode === 'promise' ? Promise.resolve(verify(value)) : mode === 'rejected' ? Promise.reject(new Error('异步核对失败'))
        : mode === 'stops' ? (client.stop(), verify(value)) : (() => { throw new Error('核对失败'); })() });
    await started.promise;
    const waiting = client.request('AfterUnverified', {}, 'AfterUnverifiedResponse').then(() => null, error => error);
    release.resolve();
    await assert.rejects(operation, /结果需要核对/);
    assert.equal((await waiting).notSent, true); assert.equal(client.connected, false);
    assert(!wire.some(frame => frame.name === 'AfterUnverified'), '结束核对失败时后续请求不能使用旧连接');
  }
  {
    const { client, wire } = fixture(); let attempted;
    await client.withExclusiveOperation(async () => { await client.sendWatch('TrackedRequest', {}, { window: 1 }); },
      { whileCurrent: () => true, priorTrafficVerified: verify, mayResumeQueued: () => true,
        postTrafficVerified: value => { try { client.send('PostCheckWrite', {}); } catch (error) { attempted = error; } return verify(value); } });
    assert.equal(attempted?.notSent, true); assert(!wire.some(frame => frame.name === 'PostCheckWrite'));
  }
  {
    const { client, wire } = fixture(), entered = deferred(), release = deferred();
    const operation = client.withExclusiveOperation(async () => { entered.resolve(); await release.promise; },
      { whileCurrent: () => true, priorTrafficVerified: verify, postTrafficVerified: verify,
        mayResumeQueued: () => Promise.reject(new Error('异步会话检查失败')) });
    await entered.promise;
    const waiting = client.request('UnsafeResume', {}, 'UnsafeResumeResponse').then(() => null, error => error);
    release.resolve(); await operation; assert.equal((await waiting).notSent, true);
    assert(!wire.some(frame => frame.name === 'UnsafeResume'));
  }
  {
    const { client } = fixture(); let elapsed = 0, entered = false;
    client.exclusiveNow = () => elapsed;
    const old = client.request('SlowBeforeLease', {}, 'SlowBeforeLeaseResponse');
    const operation = client.withExclusiveOperation(async () => { entered = true; },
      { whileCurrent: () => true, priorTrafficVerified: verify, postTrafficVerified: verify, mayResumeQueued: () => true });
    await until(() => client.exclusiveLease !== null, '等待在途请求的保护未建立');
    elapsed = 21000; await assert.rejects(operation, /在途/);
    assert.equal(entered, false); assert.equal(client.connected, true, '尚未开始操作时超时不能断开原有连接');
    respond(client, 'SlowBeforeLease'); await old;
  }
  {
    const { client } = fixture(); let clockCalls = 0;
    const old = client.request('BeforeBadClock', {}, 'BeforeBadClockResponse');
    client.exclusiveNow = () => ++clockCalls === 1 ? NaN : 0;
    await assert.rejects(client.withExclusiveOperation(async () => {}, { whileCurrent: () => true, priorTrafficVerified: verify,
      postTrafficVerified: verify, mayResumeQueued: () => true }), /在途/);
    assert.equal(client.connected, true, '未开始工作时坏时钟不能断开已有连接'); respond(client, 'BeforeBadClock'); await old;
  }
  {
    const { client } = fixture(); let pending, clockCalls = 0;
    const operation = client.withExclusiveOperation(async () => {
      pending = client.request('AfterBadClock', {}, 'AfterBadClockResponse', 60000).then(() => null, error => error);
      client.exclusiveNow = () => ++clockCalls === 1 ? NaN : 0;
    }, { whileCurrent: () => true, priorTrafficVerified: verify, postTrafficVerified: verify, mayResumeQueued: () => true });
    await assert.rejects(operation, /结果需要核对/); assert((await pending) instanceof Error); assert.equal(client.connected, false);
  }
  {
    const { client, wire } = fixture(), go = deferred(), holding = deferred(), entered = deferred(); let detached;
    await client.withExclusiveOperation(async () => {
      detached = (async () => { await go.promise; try { client.send('DetachedWrite', {}); return null; } catch (error) { return error; } })();
    }, { whileCurrent: () => true, priorTrafficVerified: verify, postTrafficVerified: verify, mayResumeQueued: () => true });
    const next = client.withExclusiveOperation(async () => { entered.resolve(); await holding.promise; }, { whileCurrent: () => true, priorTrafficVerified: verify, postTrafficVerified: verify, mayResumeQueued: () => true });
    await entered.promise; go.resolve(); assert.equal((await detached).notSent, true, '旧异步任务不能继承新独占权限');
    assert(!wire.some(frame => frame.name === 'DetachedWrite')); holding.resolve(); await next;
    const stale = deferred(); let late;
    await client.withExclusiveOperation(async () => { late = (async () => { await stale.promise; try { client.send('LateWrite', {}); return null; } catch (error) { return error; } })(); }, { whileCurrent: () => true, priorTrafficVerified: verify, postTrafficVerified: verify, mayResumeQueued: () => true });
    stale.resolve(); assert.equal((await late).notSent, true, '独占结束后的异步任务不能继续发送');
  }
  {
    const { client, wire } = fixture(), entered = deferred(); let unawaited, finished = false;
    const operation = client.withExclusiveOperation(async () => {
      unawaited = client.request('UnawaitedRequest', {}, 'UnawaitedResponse'); unawaited.catch(() => {}); entered.resolve();
    }, { whileCurrent: () => true, priorTrafficVerified: verify, postTrafficVerified: verify, mayResumeQueued: () => true }).then(() => { finished = true; });
    await entered.promise; await sleep(20);
    assert.equal(finished, false); assert(client.exclusiveLease, '有未完成请求时不能释放独占');
    assert.throws(() => client.send('OtherWrite', {}), error => error.notSent === true);
    respond(client, 'UnawaitedRequest'); await unawaited; await operation; assert.equal(finished, true);
    assert(!wire.some(frame => frame.name === 'OtherWrite'));
  }
  {
    const { client, wire } = fixture(), entered = deferred(); let pending;
    const operation = client.withExclusiveOperation(async () => {
      pending = client.request('DisconnectDuringDrain', {}, 'DisconnectResponse').then(() => null, error => error);
      entered.resolve(); return '不能误报成功';
    }, { whileCurrent: () => true, priorTrafficVerified: verify, postTrafficVerified: verify, mayResumeQueued: () => true });
    await entered.promise; await sleep(20);
    const waiting = client.request('AfterDisconnect', {}, 'AfterDisconnectResponse').then(() => null, error => error);
    client.stop();
    await assert.rejects(operation, /结果需要核对/); assert((await pending) instanceof Error);
    assert.equal((await waiting).notSent, true); assert(!wire.some(frame => frame.name === 'AfterDisconnect'));
  }
  {
    const { client } = fixture(), entered = deferred(); let valid = true, pending;
    const operation = client.withExclusiveOperation(async () => {
      pending = client.request('PauseDuringDrain', {}, 'PauseDuringDrainResponse'); pending.catch(() => {});
      entered.resolve(); return '不能误报成功';
    }, { whileCurrent: () => valid, priorTrafficVerified: verify, postTrafficVerified: verify, mayResumeQueued: () => true });
    await entered.promise; await sleep(20);
    const unrelated = client.request('AfterPlanPause', {}, 'AfterPlanPauseResponse');
    valid = false; respond(client, 'PauseDuringDrain'); await pending;
    await assert.rejects(operation, /结果需要核对/);
    assert.equal(client.connected, true, '已有结束核对且账号未暂停时不必断开连接');
    await until(() => client.pending.some(item => item.name === 'AfterPlanPause'), '普通读取未恢复');
    respond(client, 'AfterPlanPause'); await unrelated;
  }
  {
    let simulated = 0;
    {
      const { client, wire } = fixture(), entered = deferred(); let pending;
      client.exclusiveNow = () => simulated;
      client.on('warn', () => { throw new Error('模拟观察者异常'); });
      const operation = client.withExclusiveOperation(async () => {
        pending = client.request('StuckRequest', {}, 'StuckResponse', 60000).then(() => null, error => error);
        entered.resolve(); return '不能误报成功';
      }, { whileCurrent: () => true, priorTrafficVerified: verify, postTrafficVerified: verify, mayResumeQueued: () => true });
      await entered.promise;
      const waiting = client.request('AfterStuck', {}, 'AfterStuckResponse').then(() => null, error => error);
      let queuedReadRan = false;
      const queuedRead = client.interleaveRead(async () => { queuedReadRan = true; }).then(() => null, error => error);
      await sleep(20); simulated += 21000;
      await assert.rejects(operation, /结果需要核对/);
      assert.match((await pending).message, /未结束/); assert.equal((await waiting).notSent, true);
      assert.equal((await queuedRead).notSent, true); assert.equal(queuedReadRan, false, '断线后排队的读取工作不能执行');
      assert.equal(client.connected, false); assert.equal(client.readGate, null); assert.equal(client.exclusiveLease, null);
      assert(!wire.some(frame => frame.name === 'AfterStuck'), '超时断开后不能发送排队请求');
    }
  }
  {
    const { client } = fixture(), other = fixture().client, entered = deferred(), release = deferred();
    const operation = client.withExclusiveOperation(async () => {
      assert.throws(() => other.send('CrossAccountWrite', {}), error => error.notSent === true);
      await assert.rejects(client.withExclusiveOperation(async () => {}, { whileCurrent: () => true, priorTrafficVerified: verify, postTrafficVerified: verify, mayResumeQueued: () => true }), /不能嵌套/);
      assert.throws(() => client.interleaveRead(async () => {}), /不能嵌套/, '独占内嵌套读取必须立即拒绝而不是等待自身');
      entered.resolve(); await release.promise;
    }, { whileCurrent: () => true, priorTrafficVerified: verify, postTrafficVerified: verify, mayResumeQueued: () => true });
    await entered.promise; client.stop(); await assert.rejects(client.connect(), /不能替换连接/);
    release.resolve(); await assert.rejects(operation, /结果需要核对/); assert.equal(client.exclusiveLease, null);
  }
  {
    let state = { level: 1, stock: 10 }, observer;
    const { client, wire } = fixture((game, frame) => {
      if (frame.name === 'HeroLevelUpRequest') { state.level++; state.stock -= 2; return; }
      const data = frame.name === 'AllHeroRequest' ? { heroes: [{ heroId: 'hero-a', level: state.level }] }
        : frame.name === 'AllItemRequest' ? { items: [{ itemId: '英雄经验', num: state.stock }] }
        : frame.name === 'ObserverRequest' ? {} : null;
      if (!data) throw new Error('unexpected request ' + frame.name);
      queueMicrotask(() => respond(game, frame.name, data));
    });
    client.on('sent', event => { if (event.name === 'HeroLevelUpRequest') observer = client.request('ObserverRequest', {}, 'ObserverResponse').catch(error => error); });
    const settings = defaultSettings(); settings.loop.heroes = true;
    Object.assign(settings.heroes, { enabled: true, level: true, heroIds: ['hero-a'], keepExp: 1 });
    const player = { playerId: 100, worldId: 2, level: 30 }, roleKey = '100@2';
    const config = { tables: { HeroUpgradeCfg: { data: [{ level: 1, reqPlayerLv: 1, exp: 0 }, { level: 2, reqPlayerLv: 1, exp: 2 }] } } };
    const budget = createDevelopmentBudget('a', 'exclusive', { file: path.join(dir, 'budget.json') });
    const draft = budget.create({ roleKey, snapshotId: 'snapshot', snapshotRevision: 1, settingsRevision: 1, configVersion: 'cfg', ruleVersion: 'rule',
      expiresAt: Date.now() + 60000, minReserve: 1, maxExp: 2, steps: [{ heroId: 'hero-a', from: 1, to: 2, exp: 2 }] });
    budget.authorize({ digest: draft.digest, roleKey, snapshotId: 'snapshot', snapshotRevision: 1, settingsRevision: 1, configVersion: 'cfg', ruleVersion: 'rule', consent: true });
    const ledger = createUsageLedger('a', { file: path.join(dir, 'usage.json') });
    const executionLease = createDevelopmentExecutionLeases().acquire({ accountId: 'a', roleKey, mode: 'managed' });
    await assert.rejects(runDevelopmentLevelStep({ budget, client, executionLease, protocol: { HeroLevelUpRequest: {} }, config, player,
      getContext: () => ({ accountId: 'a', roleKey, client, player, generation: 1, queueLease: 'forged',
        settingsRevision: 1, configVersion: 'cfg', ruleVersion: 'rule', running: true, paused: false }),
      getSettings: () => settings, usageLedger: ledger, allowMutate: true }), /独占/, '伪造队列标识不能直接执行');
    assert.equal(wire.length, 0);
    const args = { budget, client, executionLease, protocol: { HeroLevelUpRequest: {} }, config, player,
      getContext: () => ({ accountId: 'a', roleKey, client, player, generation: 1,
        settingsRevision: 1, configVersion: 'cfg', ruleVersion: 'rule', running: true, paused: false }),
      getSettings: () => settings, usageLedger: ledger, allowMutate: true, priorTrafficVerified: verify,
      postTrafficVerified: evidence => { assert.equal(budget.summary().awaitingConfirmation, true, '最终核验前不能确认预算');
        assert.equal(pendingOrderMaterialSpends(player).length, 1, '最终核验前材料仍需占用'); return verify(evidence); } };
    await assert.rejects(runDevelopmentLevelStepExclusive({ ...args, postTrafficVerified: undefined }), /回执核对/);
    assert.equal(wire.length, 0, '缺少最终核对提供方时不能读取或发送');
    const result = await runDevelopmentLevelStepExclusive(args);
    assert.equal(result.status, 'confirmed'); assert.equal(budget.summary().completed, 1);
    assert.equal(pendingOrderMaterialSpends(player).length, 1, '核验后材料占用等待后续库存核对');
    await refreshOrderMaterialSpends(client, player);
    assert.equal(pendingOrderMaterialSpends(player).length, 0, '后续业务状态和库存核对可释放材料');
    assert.match((await observer).message, /等待中的请求未发送/, '独占期间排队的旧请求不能在结果确认前恢复');
    executionLease.release();
    const names = wire.map(frame => frame.name), actionIndex = names.indexOf('HeroLevelUpRequest');
    assert(actionIndex >= 0 && names.slice(actionIndex + 1).includes('AllHeroRequest') && !names.includes('ObserverRequest'),
      '回读期间的旧请求不能绕过独占门控');
  }
  {
    // Consecutive steps share a single managed lease; the next guarded read
    // reconciles the previous material reservation before another write.
    const state = { level: 1, stock: 10 }, accountId = 'multi';
    const { client, wire } = fixture((game, frame) => {
      if (frame.name === 'HeroLevelUpRequest') { state.level++; state.stock -= state.level === 2 ? 2 : 3; return; }
      const data = frame.name === 'AllHeroRequest' ? { heroes: [{ heroId: 'hero-a', level: state.level }] }
        : frame.name === 'AllItemRequest' ? { items: [{ itemId: '英雄经验', num: state.stock }] } : null;
      if (!data) throw new Error('unexpected request ' + frame.name);
      queueMicrotask(() => respond(game, frame.name, data));
    });
    const settings = defaultSettings(); settings.loop.heroes = true;
    Object.assign(settings.heroes, { enabled: true, level: true, heroIds: ['hero-a'], keepExp: 1 });
    const player = { playerId: 300, worldId: 2, level: 30 }, roleKey = '300@2';
    const config = { tables: { HeroUpgradeCfg: { data: [{ level: 1, reqPlayerLv: 1, exp: 0 }, { level: 2, reqPlayerLv: 1, exp: 2 }, { level: 3, reqPlayerLv: 1, exp: 3 }] } } };
    const budget = createDevelopmentBudget(accountId, 'exclusive', { file: path.join(dir, 'multi-budget.json') });
    const draft = budget.create({ roleKey, snapshotId: 'snapshot', snapshotRevision: 1, settingsRevision: 1, configVersion: 'cfg', ruleVersion: 'rule',
      expiresAt: Date.now() + 60000, minReserve: 1, maxExp: 5, steps: [{ heroId: 'hero-a', from: 1, to: 2, exp: 2 }, { heroId: 'hero-a', from: 2, to: 3, exp: 3 }] });
    budget.authorize({ digest: draft.digest, roleKey, snapshotId: 'snapshot', snapshotRevision: 1, settingsRevision: 1, configVersion: 'cfg', ruleVersion: 'rule', consent: true });
    const ledger = createUsageLedger(accountId, { file: path.join(dir, 'multi-usage.json') });
    const executionLease = createDevelopmentExecutionLeases().acquire({ accountId, roleKey, mode: 'managed' });
    const args = { budget, client, executionLease, protocol: { HeroLevelUpRequest: {} }, config, player,
      getContext: () => ({ accountId, roleKey, client, player, generation: 1, settingsRevision: 1, configVersion: 'cfg', ruleVersion: 'rule', running: true, paused: false }),
      getSettings: () => settings, usageLedger: ledger, allowMutate: true, priorTrafficVerified: verify, postTrafficVerified: verify };
    assert.equal((await runDevelopmentLevelStepExclusive(args)).status, 'confirmed');
    assert.equal(budget.summary().completed, 1); assert.equal(pendingOrderMaterialSpends(player).length, 1);
    assert.throws(() => createDevelopmentExecutionLeases().acquire({ accountId: 'alias-multi', roleKey, mode: 'legacy' }), /互斥/);
    assert.equal((await runDevelopmentLevelStepExclusive(args)).status, 'confirmed');
    assert.equal(budget.summary().state, 'completed'); assert.equal(budget.summary().spent, 5);
    assert.equal(wire.filter(frame => frame.name === 'HeroLevelUpRequest').length, 2);
    assert.equal(pendingOrderMaterialSpends(player).length, 1, '最后一笔材料等待后续核对');
    await refreshOrderMaterialSpends(client, player); assert.equal(pendingOrderMaterialSpends(player).length, 0);
    executionLease.release();
  }
  {
    // A readback alone cannot commit the budget if the exclusive connection's
    // final traffic evidence is unavailable.
    const state = { level: 1, stock: 10 };
    const { client, wire } = fixture((game, frame) => {
      if (frame.name === 'HeroLevelUpRequest') { state.level++; state.stock -= 2; return; }
      const data = frame.name === 'AllHeroRequest' ? { heroes: [{ heroId: 'hero-a', level: state.level }] }
        : frame.name === 'AllItemRequest' ? { items: [{ itemId: '英雄经验', num: state.stock }] } : null;
      if (!data) throw new Error('unexpected request ' + frame.name);
      queueMicrotask(() => respond(game, frame.name, data));
    });
    const settings = defaultSettings(); settings.loop.heroes = true;
    Object.assign(settings.heroes, { enabled: true, level: true, heroIds: ['hero-a'], keepExp: 1 });
    const player = { playerId: 102, worldId: 2, level: 30 }, roleKey = '102@2';
    const config = { tables: { HeroUpgradeCfg: { data: [{ level: 1, reqPlayerLv: 1, exp: 0 }, { level: 2, reqPlayerLv: 1, exp: 2 }] } } };
    const budget = createDevelopmentBudget('unverified', 'exclusive', { file: path.join(dir, 'unverified-budget.json') });
    const draft = budget.create({ roleKey, snapshotId: 'snapshot', snapshotRevision: 1, settingsRevision: 1, configVersion: 'cfg', ruleVersion: 'rule',
      expiresAt: Date.now() + 60000, minReserve: 1, maxExp: 2, steps: [{ heroId: 'hero-a', from: 1, to: 2, exp: 2 }] });
    budget.authorize({ digest: draft.digest, roleKey, snapshotId: 'snapshot', snapshotRevision: 1, settingsRevision: 1, configVersion: 'cfg', ruleVersion: 'rule', consent: true });
    const ledger = createUsageLedger('unverified', { file: path.join(dir, 'unverified-usage.json') });
    const executionLease = createDevelopmentExecutionLeases().acquire({ accountId: 'unverified', roleKey, mode: 'managed' });
    await assert.rejects(runDevelopmentLevelStepExclusive({ budget, client, executionLease, protocol: { HeroLevelUpRequest: {} }, config, player,
      getContext: () => ({ accountId: 'unverified', roleKey, client, player, generation: 1,
        settingsRevision: 1, configVersion: 'cfg', ruleVersion: 'rule', running: true, paused: false }),
      getSettings: () => settings, usageLedger: ledger, allowMutate: true,
      priorTrafficVerified: verify, postTrafficVerified: () => null }), /结果需要核对/);
    assert.equal(wire.filter(frame => frame.name === 'HeroLevelUpRequest').length, 1);
    assert.equal(budget.summary().awaitingConfirmation, true, '最终回执未验证时不能提前完成预算');
    assert.equal(budget.summary().spent, 0);
    assert.equal(pendingOrderMaterialSpends(player).length, 1, '最终回执未验证时不能提前释放共享材料');
    const reopened = createDevelopmentBudget('unverified', 'exclusive', { file: path.join(dir, 'unverified-budget.json') });
    assert.equal(reopened.summary().awaitingConfirmation, true, '重启后仍须核对');
    const retry = await runDevelopmentLevelStepExclusive({ budget: reopened, client, executionLease, protocol: { HeroLevelUpRequest: {} }, config, player,
      getContext: () => ({ accountId: 'unverified', roleKey, client, player, generation: 1,
        settingsRevision: 1, configVersion: 'cfg', ruleVersion: 'rule', running: true, paused: false }),
      getSettings: () => settings, usageLedger: ledger, allowMutate: true, priorTrafficVerified: verify, postTrafficVerified: verify });
    assert.equal(retry.status, 'pending'); assert.equal(wire.filter(frame => frame.name === 'HeroLevelUpRequest').length, 1, '待确认时不能重复发送');
    executionLease.release();
  }
  for (const [index, mode] of ['wrong-evidence', 'settings-change', 'rule-change', 'generation-change', 'late-settings'].entries()) {
    const state = { level: 1, stock: 10, generation: 1 }, accountId = 'final-' + index;
    const { client, wire } = fixture((game, frame) => {
      if (frame.name === 'HeroLevelUpRequest') { state.level++; state.stock -= 2; return; }
      const data = frame.name === 'AllHeroRequest' ? { heroes: [{ heroId: 'hero-a', level: state.level }] }
        : frame.name === 'AllItemRequest' ? { items: [{ itemId: '英雄经验', num: state.stock }] } : null;
      if (!data) throw new Error('unexpected request ' + frame.name);
      queueMicrotask(() => respond(game, frame.name, data));
    });
    const settings = defaultSettings(); settings.loop.heroes = true;
    Object.assign(settings.heroes, { enabled: true, level: true, heroIds: ['hero-a'], keepExp: 1 });
    const player = { playerId: 200 + index, worldId: 2, level: 30 }, roleKey = player.playerId + '@2';
    const config = { tables: { HeroUpgradeCfg: { data: [{ level: 1, reqPlayerLv: 1, exp: 0 }, { level: 2, reqPlayerLv: 1, exp: 2 }] } } };
    const budget = createDevelopmentBudget(accountId, 'exclusive', { file: path.join(dir, accountId + '-budget.json') });
    const draft = budget.create({ roleKey, snapshotId: 'snapshot', snapshotRevision: 1, settingsRevision: 1, configVersion: 'cfg', ruleVersion: 'rule',
      expiresAt: Date.now() + 60000, minReserve: 1, maxExp: 2, steps: [{ heroId: 'hero-a', from: 1, to: 2, exp: 2 }] });
    budget.authorize({ digest: draft.digest, roleKey, snapshotId: 'snapshot', snapshotRevision: 1, settingsRevision: 1, configVersion: 'cfg', ruleVersion: 'rule', consent: true });
    const ledger = createUsageLedger(accountId, { file: path.join(dir, accountId + '-usage.json') });
    const executionLease = createDevelopmentExecutionLeases().acquire({ accountId, roleKey, mode: 'managed' });
    let checked = false;
    const outcome = await runDevelopmentLevelStepExclusive({ budget, client, executionLease, protocol: { HeroLevelUpRequest: {} }, config, player,
      getContext: () => ({ accountId, roleKey, client, player, generation: state.generation, settingsRevision: 1, configVersion: 'cfg', ruleVersion: 'rule', running: true, paused: false }),
      getSettings: () => settings, usageLedger: ledger, allowMutate: true, priorTrafficVerified: verify,
      postTrafficVerified: evidence => {
        checked = true; assert.equal(budget.summary().awaitingConfirmation, true);
        if (mode === 'wrong-evidence') return { ...verify(evidence), sendOrder: evidence.sendOrder + 1 };
        if (mode === 'settings-change') settings.heroes.level = false;
        if (mode === 'rule-change') config.tables.HeroUpgradeCfg.data[1].exp++;
        if (mode === 'generation-change') state.generation++;
        if (mode === 'late-settings') queueMicrotask(() => { settings.heroes.level = false; });
        return verify(evidence);
      },
    }).then(value => value, error => ({ error }));
    assert(checked, mode + ' 必须到达最终核对');
    assert(outcome.status === 'pending' || outcome.error, mode + ' 变化后不能确认');
    assert.equal(budget.summary().awaitingConfirmation, true, mode + ' 必须保留待确认预算');
    assert.equal(pendingOrderMaterialSpends(player).length, 1, mode + ' 必须保留相关材料');
    assert.equal(budget.summary().spent, 0); assert.equal(wire.filter(frame => frame.name === 'HeroLevelUpRequest').length, 1);
    executionLease.release();
  }
  {
    // Exercise the real prompt attribution path, not a hand-constructed error.
    const { client, wire } = fixture((game, frame) => {
      if (frame.name === 'HeroLevelUpRequest') { queueMicrotask(() => game.attributePrompt({ prompt: 7, args: [] })); return; }
      const data = frame.name === 'AllHeroRequest' ? { heroes: [{ heroId: 'hero-a', level: 1 }] }
        : frame.name === 'AllItemRequest' ? { items: [{ itemId: '英雄经验', num: 10 }] } : null;
      if (!data) throw new Error('unexpected request ' + frame.name);
      queueMicrotask(() => respond(game, frame.name, data));
    });
    const settings = defaultSettings(); settings.loop.heroes = true;
    Object.assign(settings.heroes, { enabled: true, level: true, heroIds: ['hero-a'], keepExp: 1 });
    const player = { playerId: 101, worldId: 2, level: 30 }, roleKey = '101@2';
    const config = { tables: { HeroUpgradeCfg: { data: [{ level: 1, reqPlayerLv: 1, exp: 0 }, { level: 2, reqPlayerLv: 1, exp: 2 }] } } };
    const budget = createDevelopmentBudget('prompt', 'exclusive', { file: path.join(dir, 'prompt-budget.json') });
    const draft = budget.create({ roleKey, snapshotId: 'snapshot', snapshotRevision: 1, settingsRevision: 1, configVersion: 'cfg', ruleVersion: 'rule',
      expiresAt: Date.now() + 60000, minReserve: 1, maxExp: 2, steps: [{ heroId: 'hero-a', from: 1, to: 2, exp: 2 }] });
    budget.authorize({ digest: draft.digest, roleKey, snapshotId: 'snapshot', snapshotRevision: 1, settingsRevision: 1, configVersion: 'cfg', ruleVersion: 'rule', consent: true });
    const ledger = createUsageLedger('prompt', { file: path.join(dir, 'prompt-usage.json') });
    const executionLease = createDevelopmentExecutionLeases().acquire({ accountId: 'prompt', roleKey, mode: 'managed' });
    let leaseId = '';
    await assert.rejects(client.withExclusiveOperation(async lease => {
      leaseId = lease.id;
      const result = await runDevelopmentLevelStep({ budget, client, executionLease, protocol: { HeroLevelUpRequest: {} }, config, player,
        getContext: () => ({ accountId: 'prompt', roleKey, client, player, generation: 1, queueLease: leaseId,
          settingsRevision: 1, configVersion: 'cfg', ruleVersion: 'rule', running: lease.isCurrent(), paused: false }),
        getSettings: () => settings, usageLedger: ledger, allowMutate: true });
      assert.equal(result.status, 'pending');
    }, { whileCurrent: () => true, priorTrafficVerified: verify, postTrafficVerified: () => null, mayResumeQueued: () => true }), /结果需要核对/);
    assert.equal(client.connected, false, '结果未核对必须关闭连接');
    assert.equal(wire.filter(frame => frame.name === 'HeroLevelUpRequest').length, 1);
    assert.equal(budget.summary().awaitingConfirmation, true);
    assert.equal(pendingOrderMaterialSpends(player).length, 1);
    assert.throws(() => confirmOrderMaterialSpends(player, new Map([['英雄经验', 10]]), ['英雄经验']), /尚未确认/);
    executionLease.release();
  }
  console.log('账号连接独占通过：旧请求排空、观察者隔离、取消、迟到任务与受保护英雄单步');
} finally { assert.equal(path.dirname(dir), root); fs.rmSync(dir, { recursive: true, force: true }); }
