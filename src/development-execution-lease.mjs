// Cross-process coordination for registered legacy and managed operations.
// This lease is not proof of a game result and cannot detect older binaries or
// other data directories. A caller must also enforce journal/budget safeguards.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { atomicJson, readJson, withFileLock } from './json-store.mjs';
import { accountKey, dataDirectory } from './usage-ledger.mjs';

const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const natural = value => Number.isSafeInteger(value) && value >= 0;
const token = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
const role = value => typeof value === 'string' && /^[1-9]\d{0,18}@[1-9]\d{0,18}$/.test(value) &&
  value.split('@').every(part => BigInt(part) <= (1n << 63n) - 1n);
const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code !== 'ESRCH'; } };
const conflicts = (left, right) => left.accountId === right.accountId || left.roleKey === null || right.roleKey === null || left.roleKey === right.roleKey;
const issued = new WeakMap();
const initialized = new Set();
export const developmentExecutionLeaseFile = () => path.join(dataDirectory(), 'development-execution-leases.json');
const identity = file => {
  const resolved = path.resolve(file), value = path.join(fs.realpathSync(path.dirname(resolved)), path.basename(resolved));
  return process.platform === 'win32' ? value.toLowerCase() : value;
};

export function isManagedExecutionLease(lease, accountId, roleKey) {
  try { return !!lease && issued.get(lease) === identity(developmentExecutionLeaseFile()) && lease.mode === 'managed' && lease.accountId === accountId &&
    lease.roleKey === roleKey && lease.isCurrent() === true; } catch { return false; }
}

export function createDevelopmentExecutionLeases({ file = developmentExecutionLeaseFile() } = {}) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) throw new Error('必须指定绝对路径的执行租约存储');
  const anchor = file + '.initialized';
  const checkPaths = () => {
    for (const target of [file, anchor]) {
      try { if (fs.lstatSync(target).isSymbolicLink()) throw new Error('执行租约存储不能是符号链接'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  };
  const load = initialize => {
    checkPaths();
    const marker = readJson(anchor, null), exists = fs.existsSync(file);
    if (!exists) {
      if (marker !== null || fs.existsSync(anchor) || initialized.has(identity(file))) throw new Error('执行租约记录缺失，已停止操作');
      if (!initialize) return { version: 1, leases: [] };
      return { version: 1, leases: [] };
    }
    if (!plain(marker) || marker.version !== 1 || marker.kind !== 'development-execution-leases') throw new Error('执行租约初始化记录缺失或损坏');
    if (fs.statSync(file).size > 1024 * 1024) throw new Error('执行租约记录过大');
    const store = readJson(file, null);
    if (!plain(store) || store.version !== 1 || !Array.isArray(store.leases) || store.leases.length > 1000) throw new Error('执行租约记录损坏');
    const ids = new Set();
    for (const entry of store.leases) {
      if (!plain(entry) || !token(entry.id) || ids.has(entry.id) || !['legacy', 'managed'].includes(entry.mode) ||
          !Number.isSafeInteger(entry.pid) || entry.pid < 1 || !natural(entry.createdAt) ||
          !(entry.roleKey === null && entry.mode === 'legacy' || role(entry.roleKey))) throw new Error('执行租约记录损坏');
      accountKey(entry.accountId); ids.add(entry.id);
    }
    for (const [index, entry] of store.leases.entries()) {
      if (entry.mode === 'managed' && store.leases.some((other, i) => i !== index && conflicts(entry, other)))
        throw new Error('执行租约存在互斥冲突');
    }
    initialized.add(identity(file));
    return store;
  };
  const persist = store => {
    checkPaths();
    if (!fs.existsSync(file)) {
      if (fs.existsSync(anchor)) throw new Error('执行租约记录缺失，已停止操作');
      atomicJson(anchor, { version: 1, kind: 'development-execution-leases' });
    }
    atomicJson(file, store);
    initialized.add(identity(file));
  };
  return {
    acquire({ accountId, roleKey = null, mode }) {
      accountKey(accountId);
      if (!['legacy', 'managed'].includes(mode) || !(mode === 'legacy' && roleKey === null || role(roleKey))) throw new Error('执行租约身份不完整');
      const entry = { id: randomUUID(), pid: process.pid, accountId, roleKey, mode, createdAt: Date.now() };
      if (!natural(entry.createdAt)) throw new Error('系统时间不可用');
      withFileLock(file, () => {
        const store = load(true);
        store.leases = store.leases.filter(row => alive(row.pid));
        if (store.leases.some(row => conflicts(entry, row) && (entry.mode === 'managed' || row.mode === 'managed')))
          throw new Error('账号或角色已有互斥操作，请等待结束后重试');
        if (store.leases.length >= 1000) throw new Error('执行租约数量已达上限');
        store.leases.push(entry); persist(store);
      });
      let released = false;
      const check = () => {
        if (released) return false;
        const store = load(false), found = store.leases.find(row => row.id === entry.id);
        return !!found && found.pid === entry.pid && found.accountId === entry.accountId && found.roleKey === entry.roleKey && found.mode === entry.mode && found.createdAt === entry.createdAt;
      };
      const lease = Object.freeze({ id: entry.id, accountId, roleKey, mode, isCurrent: check,
        release() {
          if (released) return;
          withFileLock(file, () => {
            const store = load(false), found = store.leases.find(row => row.id === entry.id);
            if (!found || found.pid !== entry.pid || found.accountId !== accountId || found.roleKey !== roleKey || found.mode !== mode || found.createdAt !== entry.createdAt)
              throw new Error('执行租约已变化，不能确认释放');
            store.leases = store.leases.filter(row => row.id !== entry.id); persist(store);
          });
          released = true;
        } });
      issued.set(lease, identity(file));
      return lease;
    },
  };
}
