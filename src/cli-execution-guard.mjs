// Coordinate CLI game connections and writes with registered managed work.
// This does not validate unnumbered game replies or older/unregistered tools.
import fs from 'node:fs';
import path from 'node:path';
import { createDevelopmentApplication } from './development-application.mjs';
import { createDevelopmentExecutionLeases } from './development-execution-lease.mjs';
import { exactAutomationId } from './automation-policy.mjs';
import { settingsFile } from './automation-settings.mjs';

export async function withCliExecutionLease({ accountId, expectedRoleId = null, keepWildcard = false }, work) {
  if (typeof work !== 'function' || typeof keepWildcard !== 'boolean') throw new Error('命令执行保护无效');
  const settings = settingsFile(), journalFile = path.join(path.dirname(settings), 'development-applications.json');
  const application = createDevelopmentApplication({ journalFile, settingsFile: settings });
  const leases = createDevelopmentExecutionLeases();
  let active = true, roleKey = null, cache = null;
  const budgetFile = path.join(path.dirname(settings), 'development-plans', 'ledger-v3.json');
  const stamp = file => {
    try { const stat = fs.statSync(file, { bigint: true }); return [stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':'); }
    catch (error) { if (error.code === 'ENOENT') return 'missing'; throw error; }
  };
  const checkStatus = role => {
    const signature = () => JSON.stringify([role, stamp(settings), stamp(journalFile), stamp(journalFile + '.initialized'),
      stamp(budgetFile), stamp(budgetFile + '.initialized'), stamp(path.dirname(budgetFile))]);
    const before = signature();
    const status = cache?.signature === before ? cache.status : application.legacyStatus(accountId, role);
    if (signature() !== before) throw new Error('方案或配置正在变化，请稍后重试');
    cache = { signature: before, status };
    if (status.blocked) throw new Error(status.reason);
  };
  checkStatus(null);
  let lease = leases.acquire({ accountId, roleKey: null, mode: 'legacy' });
  const clients = new Set(), sockets = new Set();
  const assertCurrent = () => {
    if (!active || !lease.isCurrent()) throw new Error('命令执行租约已变化，操作已停止');
    checkStatus(roleKey);
  };
  const guard = Object.freeze({
    assertCurrent,
    trackClient(client) {
      if (!active || !client || typeof client.stop !== 'function' || typeof client.connected !== 'boolean') throw new Error('无法保护命令连接');
      if (clients.has(client)) return;
      const stop = client.stop;
      client.stop = function(...args) {
        if (this.socket) sockets.add(this.socket);
        return stop.apply(this, args);
      };
      if (typeof client.discardSocket === 'function') {
        const discard = client.discardSocket;
        client.discardSocket = function(...args) {
          if (this.socket) sockets.add(this.socket);
          return discard.apply(this, args);
        };
      }
      clients.add(client);
    },
    bindPlayer(player) {
      assertCurrent();
      const id = exactAutomationId(player?.playerId ?? player?.id), world = exactAutomationId(player?.worldId);
      if (expectedRoleId !== null && (!id || id !== exactAutomationId(expectedRoleId))) throw new Error('登录返回的角色与保存记录不一致');
      if (keepWildcard) return;
      if (!id || !world) { if (roleKey !== null) throw new Error('命令执行期间角色身份无法确认'); return; }
      const resolved = id + '@' + world;
      if (roleKey !== null) { if (roleKey !== resolved) throw new Error('命令执行期间角色已变化'); return; }
      // Both legacy leases coexist. Acquire the specific role before releasing
      // the wildcard, so another process cannot enter between the two.
      const specific = leases.acquire({ accountId, roleKey: resolved, mode: 'legacy' });
      try { checkStatus(resolved); lease.release(); }
      catch (error) { specific.release(); throw error; }
      lease = specific; roleKey = resolved;
      assertCurrent();
    },
  });
  try { assertCurrent(); return await work(guard); }
  finally {
    active = false;
    let unclosed = false;
    for (const client of clients) {
      try {
        if (!client.stopping) {
          const result = client.stop();
          if (result && typeof result.then === 'function') { Promise.resolve(result).catch(() => {}); unclosed = true; }
        }
      } catch { unclosed = true; }
      try {
        if (client.connected !== false || ('socket' in client && client.socket !== null) ||
            ('loginAbort' in client && client.loginAbort != null)) unclosed = true;
      } catch { unclosed = true; }
    }
    for (const socket of sockets) {
      if (socket.readyState === 3) continue;
      if (typeof socket.addEventListener !== 'function' || typeof socket.removeEventListener !== 'function') { unclosed = true; continue; }
      const closed = await new Promise(resolve => {
        let timer;
        const finish = () => { clearTimeout(timer); socket.removeEventListener('close', finish); resolve(socket.readyState === 3); };
        socket.addEventListener('close', finish, { once: true });
        timer = setTimeout(finish, 2000);
        if (socket.readyState === 3) finish();
      });
      if (!closed) unclosed = true;
    }
    if (unclosed) throw new Error('命令连接未能确认关闭，执行租约保留以等待核对');
    lease.release();
  }
}

export async function connectWithCliGuard(client, login, guard = null) {
  if (!guard) return client.connect(login);
  guard.trackClient(client);
  const send = client.send;
  let player = null;
  client.send = function(name, ...args) {
    guard.assertCurrent();
    if (player) guard.bindPlayer(player);
    return send.call(this, name, ...args);
  };
  try {
    guard.assertCurrent();
    const response = await client.connect(login);
    player = response.playerInfo;
    guard.bindPlayer(player);
    return response;
  } catch (error) { client.stop(); throw error; }
}

// These modes establish game connections; a connection can displace the same
// role even when the command itself only reads. Unknown actions and --help keep
// their original validation behavior without requiring a saved account.
export function cliConnectsToGame(mode, args, actions) {
  if (!Array.isArray(args) || args.includes('--help') && mode === 'stages') return false;
  if (mode === 'act') return typeof args[0] === 'string' && Object.hasOwn(actions ?? {}, args[0]);
  return ['connect', 'probe', 'state', 'worlds', 'loot', 'heroes', 'stages', 'dailies', 'loop', 'field', 'world', 'tasks'].includes(mode);
}
