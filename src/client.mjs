import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { EventEmitter } from 'node:events';
import { createCodec } from './codec.mjs';
import { inspectGameFrame } from './frame-header.mjs';
import { emitDiagnostic } from './trace-log.mjs';
import { rememberTournament } from './tournament-state.mjs';

export const MAX_SEQ = 2147483647;
const HALF_SEQ = (MAX_SEQ - 1) / 2;
const MEMBER_REQUESTS = new Set([
  'RadarInfoRequest', 'RadarGetAllRewardsRequest',
  'GuildInfoRequest', 'GotGuildWelfarePackRequest', 'GuildAidListRequest', 'GuildCityInfoRequest',
  'GuildTechInfoRequest', 'UpgradeGuildTechRequest', 'GuildOrderRequest', 'TradeGuildRadarRequest', 'TradeCityReportRequest',
  'GuildAidHelpRequest', 'GuildAidAskRequest', 'MyGuildAidRequest', 'GotMyGuildAidRequest', 'GotGuildTitleRewardRequest',
  'DeclareWarRequest', 'CancelDeclareWarRequest', 'SetAssembleCityRequest', 'CityRecruitDefenceRequest', 'MoveFleetsToCityRequest',
]);

export const TICK_INTERVAL_MS = 1000;
export const PING_TIMEOUT_MS = 10000;
export const MAX_MISSED_PINGS = 3;
export const LOGIN_TIMEOUT_MS = 15000;
export const ACK_DELAY_MS = 1000;
export const HEARTBEAT_DEADLINE_MS = PING_TIMEOUT_MS * MAX_MISSED_PINGS;

// 一次页面读取最多拦住普通请求这么久；各请求自身也有超时，这里只防读取卡死拖住挂机。
const READ_GATE_LIMIT_MS = 20000;
const readScope = new AsyncLocalStorage();
const exclusiveScope = new AsyncLocalStorage();
const verificationScope = new AsyncLocalStorage();
const trackedBusinessSend = Symbol('trackedBusinessSend');

function assertExclusiveSend(client, name, noSeq = false) {
  if (verificationScope.getStore())
    throw Object.assign(new Error('状态核对回调不能发送业务请求'), { notSent: true });
  const lease = client.exclusiveLease, origin = exclusiveScope.getStore();
  // Detached work must not keep a lease after it ends or cross into another client.
  if (origin && (!lease || origin !== lease || origin.client !== client))
    throw Object.assign(new Error('账号独占操作已结束或连接不匹配'), { notSent: true });
  if (!lease || (noSeq && !origin && ['PingRequest', 'Ack', 'Nack'].includes(name))) return;
  if (origin !== lease || !lease.current())
    throw Object.assign(new Error('账号独占操作进行中或执行保护已变化'), { notSent: true });
}
function runVerification(check) {
  return verificationScope.run(true, () => exclusiveScope.exit(() => readScope.exit(check)));
}
function synchronousTrue(check) {
  try {
    const result = check();
    if (result && typeof result.then === 'function') {
      Promise.resolve(result).catch(() => {});
      return false;
    }
    return result === true;
  } catch { return false; }
}
function trafficEvidenceMatches(evidence, client, epoch, instanceId) {
  try {
    if (evidence && typeof evidence.then === 'function') {
      // Predicates must be synchronous; consume a rejected async result so it
      // cannot become an unhandled rejection after we have failed closed.
      Promise.resolve(evidence).catch(() => {});
      return false;
    }
    return Boolean(evidence && evidence.verified === true && client.clientInstanceId === instanceId && client.connectionEpoch === epoch &&
      evidence.clientInstanceId === instanceId && evidence.connectionEpoch === epoch &&
      Number.isSafeInteger(client.sendOrder) && client.sendOrder >= 0 && evidence.sendOrder === client.sendOrder &&
      Number.isSafeInteger(client.businessSendSerial) && client.businessSendSerial >= 0 && evidence.businessSendSerial === client.businessSendSerial);
  } catch { return false; }
}
function closeExclusiveUncertain(client, reason) {
  const socket = client.socket;
  try { client.failConnection(reason, 'protocol'); } catch { /* finish closing below */ }
  finally {
    // An observer or an already-stopping flag must not leave a live socket.
    if (client.socket === socket && client.connected) {
      client.closeReason = 'protocol';
      try { client.releaseRequests(reason); } catch { /* best effort */ }
      try { client.discardSocket('exclusiveUncertain'); } catch { /* best effort */ }
      try { client.emit('close', { reason, cause: 'protocol' }); } catch { /* best effort */ }
      try { client.setState('CLOSED', reason); } catch { /* best effort */ }
    }
  }
}
function waitForReadGate(client, work) {
  const gate = client.readGate, lease = client.exclusiveLease;
  return gate.then(() => {
    if (lease && !lease.mayResumeQueued()) throw Object.assign(new Error('账号连接或状态已变化，等待中的请求未发送'), { notSent: true });
    return work();
  });
}

export const DEFAULT_GATEWAY = 'wss://dhyaoj-gate.khlgamen.com/ws';

export function nextSeqNo(seq) {
  return seq === MAX_SEQ ? 1 : seq + 1;
}

// protobufjs decodes int64 into { low, high, unsigned } when no Long library is
// installed, so values echoed back by the server need converting before compare.
export function toNumber(value) {
  if (typeof value === 'number') return value;
  if (value && typeof value === 'object' && typeof value.low === 'number') {
    return value.high * 4294967296 + (value.low >>> 0);
  }
  return Number(value);
}

export function isSeqNoInRange(seq, right) {
  if (!(right > 0 && right <= MAX_SEQ)) throw new RangeError(`Invalid seqNoRight=${right}`);
  const left = right - HALF_SEQ;
  if (left > 0) return seq >= left && seq <= right;
  return (seq >= 1 && seq <= right) || (seq >= MAX_SEQ + left && seq <= MAX_SEQ);
}

export class GameClient extends EventEmitter {
  constructor({ url = DEFAULT_GATEWAY, protocol, login = null } = {}) {
    super();
    // 各玩法在同一连接上注册独立推送观察器（均按连接单例）；保留有限上限以发现重复注册。
    this.setMaxListeners(32);
    this.on('message', ({ name, body }) => rememberTournament(this, name, body));
    this.url = url;
    this.login = login;
    // Keep helpers and the wire codec on the same immutable protocol snapshot.
    this.protocol = protocol;
    // v71 lacks this unsolicited v74 update. Reward claims read their state
    // from DailyTaskInfoResponse, so they don't need to consume its payload.
    this.codec = createCodec(protocol, { optionalPush: 'SCTierTaskUpdate' });
    this.promptNames = protocol.Prompt ?? {};
    this.warnedAboutSkippedPush = false;
    this.state = 'IDLE';
    this.socket = null;
    this.sendSeqNo = Math.floor(1000 * Math.random()) + 1;
    this.recvSeqNo = null;
    this.nextAckSeqNo = null;
    this.ackTimer = null;
    this.gapTimer = null;
    this.tickTimer = null;
    this.lastPingTimestamp = 0;
    this.pingAttempts = new Map();
    this.heartbeatNow = () => performance.now();
    this.exclusiveNow = () => performance.now();
    this.lastResponseAt = 0;
    this.latencyMs = 0;
    this.serverClockOffsetMs = 0;
    this.pending = [];
    this.watchers = [];
    this.sendOrder = 0;
    this.businessSendSerial = 0;
    this.stopping = false;
    this.closeReason = null;
    this.loginAbort = null;
    this.connectionEpoch = 0;
    Object.defineProperty(this, 'clientInstanceId', { value: randomUUID(), enumerable: false });
    this.readGate = null;
    this.readTail = null;
    this.exclusiveLease = null;
    this.queuedExclusive = null;
    this.recentFrames = [];
  }

  // Observers are not part of an exclusive operation, even when an event was
  // emitted synchronously from its send path.
  emit(name, ...args) {
    if (this.exclusiveLease && exclusiveScope.getStore() === this.exclusiveLease)
      return exclusiveScope.exit(() => readScope.exit(() => super.emit(name, ...args)));
    return super.emit(name, ...args);
  }

  get connected() {
    return this.socket !== null && this.socket.readyState === 1;
  }

  setState(state, detail) {
    this.state = state;
    this.emit('state', { state, detail });
  }

  async connect(loginBody = this.login, { timeout = LOGIN_TIMEOUT_MS } = {}) {
    if (this.exclusiveLease) throw new Error('账号操作尚未结束，不能替换连接');
    if (this.connected || this.loginAbort) throw new Error('already connected or connecting');
    this.releaseRequests('旧连接已替换');
    this.discardSocket('replaced');
    this.stopping = false;
    this.closeReason = null;
    this.recentFrames = [];
    const epoch = ++this.connectionEpoch;
    this.setState('CONNECTING', this.url);

    const socket = new WebSocket(this.url);
    socket.binaryType = 'arraybuffer';
    this.socket = socket;

    const frame = this.codec.encode('LoginRequest', this.bumpSeqNo(), loginBody || {});

    const body = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error('login timeout'));
      }, timeout);
      const cleanup = () => {
        clearTimeout(timer);
        if (this.loginAbort === abort) this.loginAbort = null;
        socket.onopen = null;
        socket.onerror = null;
        socket.onclose = null;
        socket.onmessage = null;
      };
      const abort = () => { cleanup(); reject(new Error('client stopped')); };
      this.loginAbort = abort;
      socket.onopen = () => {
        try {
          this.emit('frame', { dir: 'out', name: 'LoginRequest', seq: this.sendSeqNo, bytes: frame });
          socket.send(frame);
          this.rememberFrame('out', frame);
        } catch (error) { cleanup(); reject(error); }
      };
      socket.onerror = () => {
        cleanup();
        reject(new Error('socket error during login'));
      };
      socket.onclose = (event) => {
        cleanup();
        reject(new Error(`socket closed during login: ${event.code} ${event.reason || ''}`));
      };
      socket.onmessage = (event) => {
        this.rememberFrame('in', event.data);
        let decoded;
        try {
          decoded = this.codec.decode(event.data);
        } catch (error) {
          this.diagnoseDecodeError(event.data, error, 'login');
          cleanup();
          error.recoverable = false;
          reject(error);
          return;
        }
        cleanup();
        if (decoded.name !== 'LoginResponse') {
          reject(Object.assign(new Error(`unexpected auth reply: ${decoded.name}`), { recoverable: false }));
          return;
        }
        resolve(decoded.body);
      };
    }).catch((error) => {
      const cause = this.stopping || epoch !== this.connectionEpoch ? 'stopped' : error.recoverable === false ? 'protocol' : 'network';
      error.recoverable = cause === 'network';
      // 旧登录的 Promise 可能在 stop 后、下一次 connect 已开始时才拒绝。
      if (epoch === this.connectionEpoch) {
        if (this.socket === socket) this.discardSocket('loginFailed');
        this.closeReason = cause;
        if (!this.stopping) this.setState('FAILED', error.message);
      }
      throw error;
    });

    if (this.stopping || this.socket !== socket) throw Object.assign(new Error('client stopped'), { recoverable: false });

    if (body.result !== 0) {
      this.discardSocket('loginRejected');
      this.closeReason = 'login-rejected';
      this.setState('REJECTED', `result=${body.result} ${body.errorMessage || ''}`);
      const error = new Error(`login rejected: result=${body.result} ${body.errorMessage || ''}`);
      error.loginResponse = body;
      error.recoverable = false;
      throw error;
    }

    this.sendSeqNo = body.initSeqNo ?? 0;
    this.recvSeqNo = null;
    this.nextAckSeqNo = null;

    socket.onmessage = (event) => { if (this.socket === socket) this.onMessage(event.data); };
    socket.onclose = (event) => { if (this.socket === socket) this.onClose(event); };
    socket.onerror = () => { if (this.socket === socket) this.failConnection('游戏连接网络异常', 'network'); };

    this.setState('READY', `player=${body.playerInfo?.nickname ?? ''} initSeqNo=${body.initSeqNo}`);
    if (this.stopping || this.socket !== socket) throw Object.assign(new Error('client stopped'), { recoverable: false });
    this.lastPingTimestamp = 0;
    try { this.sendPing(Date.now()); }
    catch (error) { this.failConnection('发送心跳失败：' + error.message, 'network'); throw error; }
    this.tickTimer = setInterval(() => { if (this.socket === socket) this.tick(); }, TICK_INTERVAL_MS);
    this.emit('login', body);
    return body;
  }

  bumpSeqNo() {
    this.sendSeqNo = nextSeqNo(this.sendSeqNo);
    return this.sendSeqNo;
  }

  send(name, body, tracking) {
    assertExclusiveSend(this, name);
    if (this.exclusiveLease && exclusiveScope.getStore() === this.exclusiveLease && tracking !== trackedBusinessSend)
      throw Object.assign(new Error('独占操作必须使用受跟踪的业务请求'), { notSent: true });
    if (!this.connected) throw new Error('not connected');
    const seq = this.bumpSeqNo();
    const frame = this.codec.encode(name, seq, body || {});
    this.emit('frame', { dir: 'out', name, seq, bytes: frame, body });
    if (this.exclusiveLease && exclusiveScope.getStore() === this.exclusiveLease) this.exclusiveLease.businessAttempts++;
    if (Number.isSafeInteger(this.businessSendSerial)) this.businessSendSerial = this.businessSendSerial < Number.MAX_SAFE_INTEGER ? this.businessSendSerial + 1 : null;
    this.socket.send(frame);
    this.rememberFrame('out', frame);
    try { this.emit('sent', { dir: 'out', name, seq }); } catch { /* 诊断观察者不能改变已发送请求的结果。 */ }
    return seq;
  }

  sendNoSeq(name, body) {
    assertExclusiveSend(this, name, true);
    if (this.exclusiveLease && exclusiveScope.getStore() === this.exclusiveLease && !['PingRequest', 'Ack', 'Nack'].includes(name))
      throw Object.assign(new Error('独占操作不能发送无跟踪的业务请求'), { notSent: true });
    if (!this.connected) return false;
    const frame = this.codec.encode(name, 0, body || {});
    this.emit('frame', { dir: 'out', name, seq: 0, bytes: frame, body });
    if (!['PingRequest', 'Ack', 'Nack'].includes(name) && Number.isSafeInteger(this.businessSendSerial))
      this.businessSendSerial = this.businessSendSerial < Number.MAX_SAFE_INTEGER ? this.businessSendSerial + 1 : null;
    this.socket.send(frame);
    this.rememberFrame('out', frame);
    try { this.emit('sent', { dir: 'out', name, seq: 0 }); } catch { /* 诊断观察者不能中断连接。 */ }
    return true;
  }

  // 页面只读请求插在队列任务的两次请求之间：先拦住新的普通请求，等在途请求都有结果再发送。
  // PromptResponse 没有请求编号，必须保持同一时刻只有一方在途，拒绝才不会记到别的请求头上。
  // 只能用于不改变游戏状态的读取。
  interleaveRead(work, { whileCurrent } = {}) {
    if (this.exclusiveLease && exclusiveScope.getStore() === this.exclusiveLease)
      throw new Error('独占操作内不能嵌套插队读取');
    const priorExclusive = this.queuedExclusive ?? this.exclusiveLease;
    const run = async () => {
      if (priorExclusive && !priorExclusive.mayResumeQueued())
        throw Object.assign(new Error('账号连接或状态已变化，等待中的读取未执行'), { notSent: true });
      if (whileCurrent && !whileCurrent()) return;
      let open;
      this.readGate = new Promise((resolve) => { open = resolve; });
      const deadline = Date.now() + READ_GATE_LIMIT_MS;
      const release = () => { clearTimeout(limit); this.readGate = null; open(); };
      // Background discovery has bounded request timeouts and drains its whole
      // batch. Never release its gate while a reply could reach another caller.
      const limit = whileCurrent ? null : setTimeout(release, READ_GATE_LIMIT_MS);
      try {
        while (this.connected && Date.now() < deadline && (this.pending.length || this.watchers.length)) {
          if (whileCurrent && !whileCurrent()) return;
          await sleep(5);
        }
        if (whileCurrent && (!whileCurrent() || !this.connected || this.pending.length || this.watchers.length)) return;
        return await readScope.run(this, work);
      } finally {
        release();
      }
    };
    const job = (this.readTail ?? Promise.resolve()).then(run, run);
    this.readTail = job;
    const clear = () => { if (this.readTail === job) this.readTail = null; };
    job.then(clear, clear);
    return job;
  }

  // An exclusive step shares the existing read queue but also blocks direct
  // business sends. Heartbeat and protocol ACK/NACK remain available. All four
  // checks are trusted and synchronous: whileCurrent protects the plan,
  // mayResumeQueued protects the account/session after release, and
  // priorTrafficVerified must return evidence bound to this client instance,
  // connection, send order and all business-send attempts. The evidence must
  // independently establish that earlier unnumbered replies cannot be
  // misattributed. postTrafficVerified must also verify this step before the
  // connection is released; no production caller supplies that evidence yet.
  async withExclusiveOperation(work, { whileCurrent, priorTrafficVerified, postTrafficVerified, mayResumeQueued } = {}) {
    if (typeof work !== 'function' || typeof whileCurrent !== 'function' || typeof priorTrafficVerified !== 'function' || typeof postTrafficVerified !== 'function' || typeof mayResumeQueued !== 'function' ||
        readScope.getStore() === this || exclusiveScope.getStore() || verificationScope.getStore())
      throw new Error('独占操作需要有效的账号保护，且不能嵌套');
    const socket = this.socket, epoch = this.connectionEpoch, instanceId = this.clientInstanceId;
    const monotonicNow = () => {
      try { const value = this.exclusiveNow(); return Number.isFinite(value) && value >= 0 ? value : Infinity; }
      catch { return Infinity; }
    };
    const current = () => {
      try { return this.connected && this.socket === socket && this.connectionEpoch === epoch && this.clientInstanceId === instanceId && !this.stopping &&
        runVerification(() => synchronousTrue(whileCurrent)); }
      catch { return false; }
    };
    if (!current()) throw new Error('账号连接或执行保护已变化');
    const resume = () => {
      try { return this.connected && this.socket === socket && this.connectionEpoch === epoch && this.clientInstanceId === instanceId && !this.stopping &&
        runVerification(() => synchronousTrue(mayResumeQueued)); }
      catch { return false; }
    };
    const lease = { id: randomUUID(), client: this, current, mayResumeQueued: resume, businessAttempts: 0 };
    const run = async () => {
      if (!current()) throw new Error('账号连接或执行保护已变化');
      if (this.exclusiveLease || this.readGate) throw new Error('连接保护状态异常');
      this.exclusiveLease = lease;
      let open;
      const gate = new Promise(resolve => { open = resolve; });
      this.readGate = gate;
      let started = false;
      try {
        const startedAt = monotonicNow(), deadline = Number.isFinite(startedAt) ? startedAt + READ_GATE_LIMIT_MS : -Infinity;
        while (current() && monotonicNow() < deadline && (this.pending.length || this.watchers.length)) await sleep(5);
        if (!current() || this.pending.length || this.watchers.length) throw new Error('账号连接或在途请求尚未安全结束');
        let evidence = null;
        try { evidence = runVerification(() => priorTrafficVerified({ clientInstanceId: instanceId, connectionEpoch: epoch, sendOrder: this.sendOrder, businessSendSerial: this.businessSendSerial })); }
        catch { /* Unknown earlier traffic is not safe evidence. */ }
        if (!runVerification(() => trafficEvidenceMatches(evidence, this, epoch, instanceId)) || !current()) throw new Error('此前请求或无编号提示尚未核对，不能进入独占操作');
        started = true;
        const result = await exclusiveScope.run(lease, () => readScope.run(this, () => work({
          id: lease.id, isCurrent: () => this.exclusiveLease === lease && current(),
        })));
        if (!current()) throw new Error('账号连接或执行保护已变化，操作结果需要核对');
        return result;
      } catch (error) {
        if (started && lease.businessAttempts > 0 && error?.notSent === true)
          throw new Error('独占操作已尝试发送请求，结果需要核对', { cause: error });
        throw error;
      } finally {
        // Never release while an unawaited operation or an unverified result
        // can still be confused with a later request on this connection.
        let uncertain = '', mustClose = false;
        try {
          if (started) {
            const startedAt = monotonicNow(), deadline = Number.isFinite(startedAt) ? startedAt + READ_GATE_LIMIT_MS : -Infinity;
            while (this.connected && this.socket === socket && monotonicNow() < deadline && (this.pending.length || this.watchers.length)) await sleep(5);
            if (lease.businessAttempts > 0 && (!this.connected || this.socket !== socket || this.connectionEpoch !== epoch || this.clientInstanceId !== instanceId)) {
              uncertain = '独占操作期间连接已变化'; mustClose = true;
            } else if (this.connected && this.socket === socket && (this.pending.length || this.watchers.length)) {
              uncertain = '独占操作的在途请求未结束'; mustClose = true;
            } else if (this.connected && this.socket === socket && lease.businessAttempts > 0) {
              let evidence = null;
              try { evidence = runVerification(() => postTrafficVerified({ clientInstanceId: instanceId, connectionEpoch: epoch,
                sendOrder: this.sendOrder, businessSendSerial: this.businessSendSerial })); }
              catch { /* Missing evidence must not release this connection. */ }
              if (!runVerification(() => trafficEvidenceMatches(evidence, this, epoch, instanceId)) || !this.connected || this.socket !== socket || this.stopping) {
                uncertain = '独占操作后的无编号回复尚未核对'; mustClose = true;
              } else if (!current()) uncertain = '独占操作期间执行保护已变化';
            }
            if (mustClose && this.connected && this.socket === socket)
              closeExclusiveUncertain(this, uncertain + '，已断开以防结果归错');
          }
        } finally {
          if (this.exclusiveLease === lease) this.exclusiveLease = null;
          if (this.readGate === gate) this.readGate = null;
          open();
        }
        if (uncertain) throw new Error(uncertain + '，结果需要核对');
      }
    };
    this.queuedExclusive = lease;
    const job = (this.readTail ?? Promise.resolve()).then(run, run);
    this.readTail = job;
    const clear = () => {
      if (this.readTail === job) this.readTail = null;
      if (this.queuedExclusive === lease) this.queuedExclusive = null;
    };
    job.then(clear, clear);
    return job;
  }

  isExclusiveOperation(id) {
    const lease = this.exclusiveLease;
    try { return Boolean(lease && lease.id === id && lease.client === this && exclusiveScope.getStore() === lease && lease.current()); }
    catch { return false; }
  }

  heldByRead() {
    if (this.readGate == null) return false;
    if (readScope.getStore() !== this) return true;
    return this.exclusiveLease != null && exclusiveScope.getStore() !== this.exclusiveLease;
  }

  request(name, body, responseName = `${name.slice(0, -7)}Response`, timeout = 15000) {
    if (this.heldByRead()) return waitForReadGate(this, () => this.request(name, body, responseName, timeout));
    return new Promise((resolve, reject) => {
      const entry = { name, responseName, resolve, reject, timer: null, order: this.sendOrder };
      entry.timer = setTimeout(() => {
        this.pending = this.pending.filter((item) => item !== entry);
        reject(new Error(`timeout waiting for ${[responseName].flat().join(' or ')} (sent ${name})`));
      }, timeout);
      this.pending.push(entry);
      this.sendOrder += 1;
      try {
        this.send(name, body, trackedBusinessSend);
      } catch (error) {
        clearTimeout(entry.timer);
        this.pending = this.pending.filter((item) => item !== entry);
        reject(error);
      }
    });
  }

  // 有一部分请求服务端没有配套的 *Response，成功时静默，失败时只推一条 PromptResponse。
  // 这类请求用 sendWatch：发送后守着 prompt 一小段时间，守到了就是被拒，没守到就当作成功。
  sendWatch(name, body, { window = 350, beforeSend } = {}) {
    if (this.heldByRead()) return waitForReadGate(this, () => this.sendWatch(name, body, { window, beforeSend }));
    // 插入的页面读取可能晚于操作复核；在真正发送前再检查暂停和确认时效。
    if (beforeSend) {
      try { beforeSend(); }
      catch (error) { throw Object.assign(new Error(error.message, { cause: error }), { notSent: true }); }
    }
    const order = this.sendOrder;
    this.sendOrder += 1;
    const seq = this.send(name, body, trackedBusinessSend);
    return new Promise((resolve, reject) => {
      const watcher = { name, order, resolve, reject, timer: null };
      watcher.timer = setTimeout(() => {
        this.watchers = this.watchers.filter((item) => item !== watcher);
        resolve({ sent: seq, name });
      }, window);
      this.watchers.push(watcher);
    });
  }

  // PromptResponse has no request ID. NO_GUILD can only belong to an
  // operation requiring membership. A late guild prompt need not match any
  // current send. Other prompts keep their ordinary send-order attribution.
  attributePrompt(body) {
    const promptName = this.promptNames[body?.prompt];
    const reason = (body?.args ?? []).join(' ') || `prompt=${body?.prompt}${promptName ? ' ' + promptName : ''}${promptName === 'NO_GUILD' ? '（未加入联盟）' : ''}`;
    const error = new Error(`server prompt: ${reason}`);
    error.prompt = body;
    const firstEligible = entries => promptName === 'NO_GUILD'
      ? entries.find(entry => MEMBER_REQUESTS.has(entry.name)) : entries[0];
    const pendingEntry = firstEligible(this.pending);
    const firstWatch = firstEligible(this.watchers);
    const watcher = firstWatch && (!pendingEntry || firstWatch.order < pendingEntry.order) ? firstWatch : null;
    if (watcher) {
      this.watchers = this.watchers.filter((item) => item !== watcher);
      clearTimeout(watcher.timer);
      error.request = watcher.name;
      watcher.reject(error);
      return;
    }
    if (pendingEntry) {
      this.pending.splice(this.pending.indexOf(pendingEntry), 1);
      clearTimeout(pendingEntry.timer);
      error.request = pendingEntry.name;
      pendingEntry.reject(error);
    }
  }

  sendPing(timestamp) {
    // 重试保留旧 nonce，迟到的有效应答仍能确认连接；连续失败最多保留三项。
    while (this.pingAttempts.has(timestamp)) timestamp++;
    this.lastPingTimestamp = timestamp;
    this.pingAttempts.set(timestamp, this.heartbeatNow());
    if (!this.sendNoSeq('PingRequest', { clientTimestamp: timestamp })) {
      this.pingAttempts.delete(timestamp);
      this.lastPingTimestamp = 0;
    }
  }

  tryHandlePong(body) {
    if (!this.lastPingTimestamp) return false;
    // The server echoes our timestamp back as an int64, which decodes to the
    // long-form { low, high } object when no Long library is installed.
    const echoed = toNumber(body?.clientTimestamp);
    const sentAt = this.pingAttempts.get(echoed);
    if (sentAt === undefined) return false;
    const now = Date.now();
    this.lastPingTimestamp = 0;
    const sample = 0.4 * (this.heartbeatNow() - sentAt) + 0.6 * this.latencyMs;
    this.pingAttempts.clear();
    this.latencyMs = Math.round(Math.max(sample, 0));
    this.serverClockOffsetMs = Math.round(toNumber(body.serverTimestamp) - now + sample / 2);
    this.emit('pong', { latencyMs: this.latencyMs, offsetMs: this.serverClockOffsetMs });
    return true;
  }

  // Only envelope metadata stays in memory; request bodies and login credentials
  // must never be copied into the recent-message context.
  rememberFrame(direction, data) {
    try {
      const header = inspectGameFrame(data);
      if (['PingRequest', 'PingResponse', 'Ack', 'Nack'].includes(header?.name)) return;
      this.recentFrames.push({ direction, name: header?.name ?? null, seq: header?.seq ?? null,
        bytes: data?.byteLength ?? 0 });
      if (this.recentFrames.length > 20) this.recentFrames.shift();
    } catch { /* Diagnostics must not change transport behavior. */ }
  }

  diagnoseDecodeError(data, error, phase) {
    try {
      const bytes = data instanceof Uint8Array ? data : data instanceof ArrayBuffer ? new Uint8Array(data) : null;
      emitDiagnostic(this, 'protocol-decode-error', {
        phase, error: error.message, frameBytes: bytes?.byteLength ?? 0,
        header: inspectGameFrame(data),
        ...(phase === 'login' || !bytes ? {} : { frame: Uint8Array.from(bytes) }),
        pending: this.pending.map(({ name, responseName }) => ({ name,
          responseName: Array.isArray(responseName) ? [...responseName] : responseName })),
        watchers: this.watchers.map(({ name }) => ({ name })),
        sendSeqNo: this.sendSeqNo, recvSeqNo: this.recvSeqNo,
        recentFrames: this.recentFrames.map(frame => ({ ...frame })),
      });
    } catch { /* Capturing an error must not prevent disconnect or rejection. */ }
  }

  onMessage(data) {
    this.rememberFrame('in', data);
    let decoded;
    try {
      decoded = this.codec.decode(data);
    } catch (error) {
      this.diagnoseDecodeError(data, error, 'message');
      this.failConnection(`服务器消息解码失败：${error.message}`, 'protocol');
      return;
    }
    this.lastResponseAt = Date.now();
    const { seq, name, body } = decoded;
    if (name === 'PingResponse') { this.tryHandlePong(body); return; }

    // The server can report a terminal failure precisely because a sequence is
    // missing. Handle it before rejecting out-of-order business responses.
    if (name === 'ResendFailed' || name === 'SCChannelExpired') {
      this.emit('fatal', { reason: name, seqNo: body.seqNo, detail: body.reason });
      this.failConnection(name === 'ResendFailed' ? '服务器无法重传缺失消息，请重新连接' : '游戏会话已失效，请重新连接', name === 'ResendFailed' ? 'sequence-gap' : 'kicked');
      return;
    }
    if (!this.handleSeqNo(seq, name)) return;
    if (decoded.skipped) {
      if (!this.warnedAboutSkippedPush) {
        this.warnedAboutSkippedPush = true;
        this.emit('warn', `当前协议缺少 ${name}，已跳过该推送内容并继续等待业务响应`);
      }
      return;
    }
    this.emit('message', { seq, name, body });
    // 业务拦截：服务端拒绝一个请求时不回 *Response，而是推一条 PromptResponse。
    // 不处理的话每次被拒都要干等满超时。
    if (name === 'PromptResponse') {
      this.emit('prompt', body);
      this.attributePrompt(body);
      return;
    }
    // 部分领奖请求的回包可能是 GotRewardResponse 或 OkResponse，调用方会传回包名数组。
    const index = this.pending.findIndex((item) =>
      Array.isArray(item.responseName) ? item.responseName.includes(name) : item.responseName === name);
    if (index >= 0) {
      const [entry] = this.pending.splice(index, 1);
      clearTimeout(entry.timer);
      entry.resolve(body);
    }
  }

  handleSeqNo(seq, name) {
    if (seq > 0 && seq <= MAX_SEQ) {
      if (this.recvSeqNo === null) {
        this.recvSeqNo = seq;
      } else if (seq !== nextSeqNo(this.recvSeqNo)) {
        if (isSeqNoInRange(seq, this.recvSeqNo)) {
          this.ack(this.recvSeqNo);
          this.emit('drop', { reason: 'duplicate', name, seq, recvSeqNo: this.recvSeqNo });
        } else {
          if (!this.gapTimer) {
            this.emit('drop', { reason: 'gap', name, seq, recvSeqNo: this.recvSeqNo });
            this.sendNack(this.recvSeqNo);
            let retries = 0;
            this.gapTimer = setInterval(() => {
              if (++retries < 3) this.sendNack(this.recvSeqNo);
              else this.failConnection(`缺少服务器消息序号 ${nextSeqNo(this.recvSeqNo)}，重传未恢复，请重新连接`, 'sequence-gap');
            }, 1000);
          }
        }
        return false;
      } else {
        clearInterval(this.gapTimer);
        this.gapTimer = null;
        this.recvSeqNo = seq;
        this.ack(seq);
      }
    }
    return true;
  }

  ack(seq) {
    if (this.nextAckSeqNo === null) {
      this.nextAckSeqNo = seq;
    } else if (!isSeqNoInRange(seq, this.nextAckSeqNo)) {
      this.nextAckSeqNo = seq;
    }
    if (this.ackTimer === null) {
      this.ackTimer = setTimeout(() => {
        this.ackTimer = null;
        if (this.nextAckSeqNo !== null) {
          this.sendNoSeq('Ack', { seqNo: this.nextAckSeqNo });
          this.nextAckSeqNo = null;
        }
      }, ACK_DELAY_MS);
    }
  }

  sendNack(seqNo) {
    this.sendNoSeq('Nack', { seqNo });
  }

  tick() {
    if (!this.stopping && this.connected) {
      try {
        if (this.lastPingTimestamp > 0) {
          if (this.heartbeatNow() - this.pingAttempts.get(this.lastPingTimestamp) >= PING_TIMEOUT_MS) {
            if (this.pingAttempts.size >= MAX_MISSED_PINGS) this.failConnection('连续心跳无应答，连接已断开', 'heartbeat-timeout');
            else {
              this.emit('warn', '心跳应答延迟，正在重新探测（' + this.pingAttempts.size + '/' + MAX_MISSED_PINGS + '）');
              this.sendPing(Date.now());
            }
          }
        } else {
          this.sendPing(Date.now());
        }
      } catch (error) { this.failConnection('发送心跳失败：' + error.message, 'network'); }
    }
    this.emit('tick', this.snapshot());
  }

  snapshot() {
    return {
      state: this.state,
      url: this.url,
      connected: this.connected,
      latencyMs: this.latencyMs,
      offsetMs: this.serverClockOffsetMs,
      sendSeqNo: this.sendSeqNo,
      recvSeqNo: this.recvSeqNo,
      lastResponseAt: this.lastResponseAt,
    };
  }

  discardSocket(reason) {
    if (!this.socket) return;
    const socket = this.socket;
    this.socket = null;
    socket.onmessage = null;
    socket.onclose = null;
    socket.onerror = null;
    socket.onopen = null;
    try {
      socket.close(4001, reason);
    } catch {
      /* already closing */
    }
  }

  onClose(event) {
    this.closeReason ??= 'network';
    this.releaseRequests(`游戏连接已断开（${event?.code ?? ''}）`);
    this.socket = null;
    this.emit('close', { code: event?.code, reason: event?.reason, cause: this.closeReason });
    if (!this.stopping) this.setState('CLOSED', `code=${event?.code ?? ''}`);
  }

  releaseRequests(reason) {
    this.tournament = undefined;
    clearInterval(this.gapTimer);
    this.gapTimer = null;
    if (this.tickTimer !== null) clearInterval(this.tickTimer);
    if (this.ackTimer !== null) clearTimeout(this.ackTimer);
    this.tickTimer = null;
    this.ackTimer = null;
    this.lastPingTimestamp = 0;
    this.pingAttempts.clear();
    this.nextAckSeqNo = null;
    for (const entry of this.pending.splice(0)) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
    }
    for (const watcher of this.watchers.splice(0)) {
      clearTimeout(watcher.timer);
      watcher.reject(new Error(reason));
    }
  }

  failConnection(reason, cause = 'network') {
    if (this.stopping || (!this.socket && this.closeReason)) return;
    this.closeReason = cause;
    this.emit('warn', reason);
    this.releaseRequests(reason);
    this.discardSocket('connectionLost');
    this.emit('close', { reason, cause });
    this.setState('CLOSED', reason);
  }

  stop() {
    this.stopping = true;
    this.closeReason = 'stopped';
    this.loginAbort?.();
    this.releaseRequests('client stopped');
    this.discardSocket('stop');
    this.setState('STOPPED');
  }
}
