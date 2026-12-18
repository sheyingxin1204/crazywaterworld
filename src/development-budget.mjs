// Durable account- and role-scoped experience budgets. This module does not connect to the game,
// save automation settings, or start execution. Callers must verify live evidence.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { atomicJson, readJson, withFileLock } from './json-store.mjs';
import { accountKey, dataDirectory } from './usage-ledger.mjs';

const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const natural = value => Number.isSafeInteger(value) && value >= 0;
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 200;
const operationId = value => typeof value === 'string' && /^[A-Za-z0-9:_-]{1,120}$/.test(value);
const roleId = value => typeof value === 'string' && /^[1-9]\d{0,18}@[1-9]\d{0,18}$/.test(value)
  && value.split('@').every(part => BigInt(part) <= (1n << 63n) - 1n);
const clone = value => structuredClone(value);
const digest = basis => createHash('sha256').update(JSON.stringify(basis)).digest('hex');

export function developmentBudgetFile(accountId, planId) {
  accountKey(accountId);
  if (!operationId(planId)) throw new Error('方案标识不合法');
  return path.join(dataDirectory(), 'development-plans', 'ledger-v3.json');
}

function checkBasis(basis) {
  if (!plain(basis) || !text(basis.accountId) || !operationId(basis.planId) || !roleId(basis.roleKey) ||
      !text(basis.snapshotId) || !text(basis.configVersion) || !text(basis.ruleVersion) || !natural(basis.snapshotRevision) || !Number.isSafeInteger(basis.settingsRevision) || basis.settingsRevision < 1 ||
      !natural(basis.expiresAt) || !natural(basis.minReserve) || !natural(basis.maxExp) || !Array.isArray(basis.steps) || !basis.steps.length || basis.steps.length > 1000) {
    throw new Error('方案身份、版本或预算不完整');
  }
  accountKey(basis.accountId);
  let total = 0;
  const nextByHero = new Map();
  for (const step of basis.steps) {
    if (!plain(step) || Object.keys(step).some(key => !['heroId', 'from', 'to', 'exp'].includes(key)) || !text(step.heroId) || !Number.isSafeInteger(step.from) || step.from < 1 ||
        !Number.isSafeInteger(step.to) || step.to !== step.from + 1 || !natural(step.exp) ||
        nextByHero.has(step.heroId) && nextByHero.get(step.heroId) !== step.from) throw new Error('培养步骤不完整或等级顺序无效');
    nextByHero.set(step.heroId, step.to);
    total += step.exp;
    if (!Number.isSafeInteger(total) || total > basis.maxExp) throw new Error('培养步骤消耗超过方案经验上限');
  }
}

function checkRecord(record, accountId, planId) {
  if (plain(record) && record.version === 1) throw new Error('旧版方案记录需要迁移和核对保留量');
  if (!plain(record) || record.version !== 2 || !plain(record.basis) || record.basis.accountId !== accountId || record.basis.planId !== planId) throw new Error('方案记录损坏或不属于当前账号');
  checkBasis(record.basis);
  if (record.digest !== digest(record.basis) || !['draft', 'voided', 'authorized', 'paused', 'stopping', 'stopped', 'completed'].includes(record.state) ||
      !natural(record.revision) || !natural(record.cursor) || record.cursor > record.basis.steps.length || !natural(record.spent) ||
      !Array.isArray(record.history) || record.history.length > 10000 ||
      (['draft', 'voided'].includes(record.state) ? record.authorizedAt !== null : !natural(record.authorizedAt) || record.authorizedAt >= record.basis.expiresAt)) throw new Error('方案记录损坏，已停止执行');
  let spent = 0;
  for (const step of record.basis.steps.slice(0, record.cursor)) spent += step.exp;
  if (!Number.isSafeInteger(spent) || spent !== record.spent || spent > record.basis.maxExp ||
      (record.state === 'completed') !== (record.cursor === record.basis.steps.length) ||
      ['draft', 'voided'].includes(record.state) && (record.cursor !== 0 || record.pending !== null || record.history.length)) throw new Error('方案进度与预算不一致');
  let confirmed = 0;
  const ids = new Set();
  for (const item of record.history) {
    if (!plain(item) || !operationId(item.id) || ids.has(item.id) || !natural(item.index) || item.index >= record.basis.steps.length ||
        !['confirmed', 'not_sent', 'rejected'].includes(item.result) || !natural(item.at)) throw new Error('方案操作记录损坏');
    ids.add(item.id);
    if (item.index !== confirmed) throw new Error('方案执行顺序不一致');
    if (item.result === 'confirmed') confirmed++;
  }
  if (confirmed !== record.cursor) throw new Error('方案确认记录与进度不一致');
  if (record.pending !== null && (!plain(record.pending) || !operationId(record.pending.id) || ids.has(record.pending.id) ||
      !['authorized', 'paused', 'stopping'].includes(record.state) || record.pending.index !== record.cursor || !natural(record.pending.at))) throw new Error('方案待确认记录损坏');
  if (record.state === 'stopping' && record.pending === null) throw new Error('停止中的方案缺少待确认操作');
  return record;
}

// All accounts and roles share one transaction. The anchor prevents a missing
// ledger from silently resetting pending reservations. Old hashed ledgers must
// be migrated under an explicit recovery procedure before this store is used.
export function createDevelopmentBudget(accountId, planId, { file = developmentBudgetFile(accountId, planId), now = Date.now } = {}) {
  accountKey(accountId);
  if (!operationId(planId) || ['__proto__', 'prototype', 'constructor'].includes(planId)) throw new Error('方案标识不合法');
  const time = () => { const value = now(); if (!natural(value)) throw new Error('系统时间不可用，已停止操作'); return value; };
  const anchorFile = file + '.initialized';
  const guardLegacy = () => {
    let names;
    try { names = fs.readdirSync(path.dirname(path.resolve(file))); }
    catch (error) { if (error.code === 'ENOENT') return; throw error; }
    const comparePath = value => process.platform === 'win32' ? value.toLowerCase() : value;
    const current = comparePath(path.resolve(file)), currentAnchor = comparePath(path.resolve(anchorFile));
    if (names.some(name => {
      const candidate = comparePath(path.resolve(path.dirname(file), name));
      return /^[0-9a-f]{64}\.json(?:\.initialized)?$/i.test(name) && candidate !== current && candidate !== currentAnchor;
    })) {
      throw new Error('发现旧版方案账本，请先完成迁移和待确认记录核对');
    }
  };
  const load = (initialize = false) => {
    guardLegacy();
    const marker = readJson(anchorFile, null);
    const exists = fs.existsSync(file);
    if (!exists) {
      if (marker !== null || fs.existsSync(anchorFile)) throw new Error('方案账本缺失，已停止执行');
      if (!initialize) throw new Error('方案记录不存在，已停止执行');
      // The anchor is committed first. A crash before the ledger is saved must
      // require recovery, rather than permitting a silent budget reset.
      atomicJson(anchorFile, { version: 2, kind: 'development-budget-v3' });
      return { version: 3, accounts: {} };
    }
    if (!plain(marker) || marker.version !== 2 || marker.kind !== 'development-budget-v3') throw new Error('方案账本初始化记录缺失或损坏');
    return validateStore(readJson(file, null));
  };
  const validateStore = store => {
    if (!plain(store) || store.version !== 3 || !plain(store.accounts)) throw new Error('方案账本损坏，已停止执行');
    const runningRoles = new Set();
    for (const [id, account] of Object.entries(store.accounts)) {
      accountKey(id);
      if (!plain(account) || !plain(account.plans) || !(account.activePlanId === null || operationId(account.activePlanId))) throw new Error('账号方案账本损坏');
      let active = null;
      for (const [plan, value] of Object.entries(account.plans)) {
        if (!operationId(plan) || ['__proto__', 'prototype', 'constructor'].includes(plan)) throw new Error('方案标识不合法');
        const record = checkRecord(value, id, plan);
        if (['authorized', 'paused', 'stopping'].includes(record.state)) {
          if (active !== null) throw new Error('账号存在多个运行方案，已停止执行');
          if (runningRoles.has(record.basis.roleKey)) throw new Error('同一角色存在多个运行方案，已停止执行');
          active = plan; runningRoles.add(record.basis.roleKey);
        }
      }
      if (account.activePlanId !== active) throw new Error('方案运行状态不一致，已停止执行');
    }
    return store;
  };
  const accountFor = store => Object.hasOwn(store.accounts, accountId) ? store.accounts[accountId] : null;
  const read = () => {
    const account = accountFor(load());
    if (!account || !Object.hasOwn(account.plans, planId)) throw new Error('方案记录不存在，已停止执行');
    return account.plans[planId];
  };
  const update = action => withFileLock(file, () => {
    const store = load(), account = accountFor(store);
    if (!account || !Object.hasOwn(account.plans, planId)) throw new Error('方案记录不存在，已停止执行');
    const record = account.plans[planId];
    const result = action(record, account, store);
    if (result.changed) { record.revision++; validateStore(store); atomicJson(file, store); }
    return clone(result.value ?? record);
  });
  return {
    legacyStatus(roleKey = null) {
      if (roleKey !== null && !roleId(roleKey)) throw new Error('角色身份无法确认');
      guardLegacy();
      if (!fs.existsSync(file) && !fs.existsSync(anchorFile)) return { blocked: false };
      const store = load();
      const active = Object.entries(store.accounts).flatMap(([id, account]) => account.activePlanId
        ? [{ accountId: id, record: account.plans[account.activePlanId] }] : []);
      if (active.some(item => item.accountId === accountId || roleKey === null || item.record.basis.roleKey === roleKey))
        return { blocked: true, reason: '当前账号或角色存在运行、暂停或待确认的发展预算，请先核对。' };
      return { blocked: false };
    },
    create({ roleKey, snapshotId, snapshotRevision, settingsRevision, configVersion, ruleVersion, expiresAt, minReserve, maxExp, steps }) {
      const basis = { accountId, planId, roleKey, snapshotId, snapshotRevision, settingsRevision, configVersion, ruleVersion, expiresAt, minReserve, maxExp, steps: clone(steps) };
      checkBasis(basis);
      if (expiresAt <= time()) throw new Error('资料已过期，请重新生成方案');
      return withFileLock(file, () => {
        const store = load(true);
        if (!Object.hasOwn(store.accounts, accountId)) store.accounts[accountId] = { activePlanId: null, plans: {} };
        const account = store.accounts[accountId];
        if (Object.hasOwn(account.plans, planId)) throw new Error('方案记录已存在，不能覆盖');
        if (Object.keys(account.plans).length >= 1000) throw new Error('方案记录数量已达上限');
        const record = { version: 2, basis, digest: digest(basis), state: 'draft', revision: 0, authorizedAt: null, cursor: 0, spent: 0, pending: null, history: [] };
        checkRecord(record, accountId, planId);
        account.plans[planId] = record; validateStore(store); atomicJson(file, store); return clone(record);
      });
    },
    find() {
      guardLegacy();
      if (!fs.existsSync(file) && !fs.existsSync(anchorFile)) return null;
      const account = accountFor(load());
      return account && Object.hasOwn(account.plans, planId) ? clone(account.plans[planId]) : null;
    },
    active() {
      guardLegacy();
      if (!fs.existsSync(file) && !fs.existsSync(anchorFile)) return null;
      const account = accountFor(load()), activeId = account?.activePlanId;
      return activeId ? clone(account.plans[activeId]) : null;
    },
    read() { return clone(read()); },
    summary() {
      const record = read();
      const pendingExp = record.pending ? record.basis.steps[record.pending.index].exp : 0;
      return { state: record.state, total: record.basis.maxExp, spent: record.spent, pendingExp,
        remaining: record.basis.maxExp - record.spent - pendingExp, completed: record.cursor,
        steps: record.basis.steps.length, awaitingConfirmation: record.pending !== null };
    },
    voidDraft({ digest: expectedDigest, consent }) {
      return update(record => {
        if (consent !== true || expectedDigest !== record.digest) throw new Error('预算草稿已变化，请重新核对');
        if (record.state === 'voided') return { changed: false };
        if (record.state !== 'draft') throw new Error('已授权或执行的预算不能作为草稿作废');
        record.state = 'voided'; return { changed: true };
      });
    },
    authorize({ digest: expectedDigest, roleKey, snapshotId, snapshotRevision, settingsRevision, configVersion, ruleVersion, consent }) {
      return update((record, account, store) => {
        const basis = record.basis, approvedAt = time();
        if (consent !== true || expectedDigest !== record.digest || roleKey !== basis.roleKey || snapshotId !== basis.snapshotId ||
            snapshotRevision !== basis.snapshotRevision || settingsRevision !== basis.settingsRevision || configVersion !== basis.configVersion ||
            ruleVersion !== basis.ruleVersion || approvedAt >= basis.expiresAt) throw new Error('方案身份、版本或有效期已变化，请重新预览');
        if (record.state === 'authorized') return { changed: false };
        if (record.state !== 'draft') throw new Error('方案已结束或暂停，不能重复确认');
        if (account.activePlanId !== null) throw new Error('已有方案运行或等待确认，请先处理原方案');
        for (const other of Object.values(store.accounts)) {
          if (other.activePlanId !== null && other.plans[other.activePlanId].basis.roleKey === basis.roleKey) throw new Error('同一角色已有方案运行或等待确认，请先处理原方案');
        }
        record.state = 'authorized'; record.authorizedAt = approvedAt; account.activePlanId = planId; return { changed: true };
      });
    },
    reserve({ id, roleKey, settingsRevision, configVersion, ruleVersion, heroId, level, exp }) {
      if (!operationId(id)) throw new Error('操作标识不合法');
      return update(record => {
        if (roleKey !== record.basis.roleKey || settingsRevision !== record.basis.settingsRevision || configVersion !== record.basis.configVersion ||
            ruleVersion !== record.basis.ruleVersion) throw new Error('角色、设置或规则版本已变化，停止执行');
        if (record.history.some(item => item.id === id)) return { changed: false, value: { sendAllowed: false, reason: 'already_recorded' } };
        if (record.pending) return { changed: false, value: { sendAllowed: false, reason: 'pending', pending: clone(record.pending) } };
        if (record.state !== 'authorized') return { changed: false, value: { sendAllowed: false, reason: record.state } };
        const step = record.basis.steps[record.cursor];
        if (!step || heroId !== step.heroId || level !== step.from || exp !== step.exp) throw new Error('英雄、等级或费用已变化，请重新核对');
        if (record.spent + step.exp > record.basis.maxExp) throw new Error('方案经验额度不足');
        record.pending = { id, index: record.cursor, at: time() };
        return { changed: true, value: { sendAllowed: true, step: clone(step), operationId: id } };
      });
    },
    confirm({ id, roleKey, heroId, from, to, assertCurrent }) {
      if (assertCurrent !== undefined && typeof assertCurrent !== 'function') throw new Error('缺少有效的确认保护');
      return update((record, account) => {
        const check = () => {
          if (assertCurrent === undefined) return;
          const allowed = assertCurrent();
          if (allowed && typeof allowed.then === 'function') Promise.resolve(allowed).catch(() => {});
          if (allowed !== true) throw new Error('账号执行保护已变化，保留待确认记录');
        };
        check();
        if (roleKey !== record.basis.roleKey) throw new Error('角色已变化，保留待确认记录');
        const previous = record.history.find(item => item.id === id && item.result === 'confirmed');
        if (previous) {
          const step = record.basis.steps[previous.index];
          if (heroId !== step.heroId || from !== step.from || to !== step.to) throw new Error('回读结果与已确认操作不一致');
          return { changed: false };
        }
        const pending = record.pending, step = record.basis.steps[record.cursor];
        if (!pending || pending.id !== id || !step || heroId !== step.heroId || from !== step.from || to !== step.to) throw new Error('回读结果不足以确认，保留待确认记录');
        check();
        record.history.push({ id, index: pending.index, result: 'confirmed', at: time() });
        record.pending = null; record.cursor++; record.spent += step.exp;
        if (record.cursor === record.basis.steps.length) { record.state = 'completed'; account.activePlanId = null; }
        else if (record.state === 'stopping') { record.state = 'stopped'; account.activePlanId = null; }
        return { changed: true };
      });
    },
    // Rejection must be verified against this request by the execution layer.
    reject({ id, roleKey, heroId, from, to, rejected }) {
      return update((record, account) => {
        if (rejected !== true || roleKey !== record.basis.roleKey) throw new Error('拒绝结果未确认，保留待确认记录');
        const previous = record.history.find(item => item.id === id && item.result === 'rejected');
        if (previous) {
          const step = record.basis.steps[previous.index];
          if (heroId !== step.heroId || from !== step.from || to !== step.to) throw new Error('拒绝结果与已记录操作不一致');
          return { changed: false };
        }
        const pending = record.pending, step = record.basis.steps[record.cursor];
        if (!pending || pending.id !== id || !step || heroId !== step.heroId || from !== step.from || to !== step.to) throw new Error('拒绝结果不足以确认，保留待确认记录');
        record.history.push({ id, index: pending.index, result: 'rejected', at: time() });
        record.pending = null;
        if (record.state === 'stopping') { record.state = 'stopped'; account.activePlanId = null; }
        return { changed: true };
      });
    },
    cancelUnsent({ id, notSent }) {
      return update((record, account) => {
        if (notSent !== true) throw new Error('无法证明未发送，保留待确认记录');
        if (record.history.some(item => item.id === id && item.result === 'not_sent')) return { changed: false };
        const pending = record.pending;
        if (!pending || pending.id !== id) throw new Error('待确认操作已变化');
        record.history.push({ id, index: pending.index, result: 'not_sent', at: time() });
        record.pending = null;
        if (record.state === 'stopping') { record.state = 'stopped'; account.activePlanId = null; }
        return { changed: true };
      });
    },
    pause() {
      return update(record => {
        if (record.state === 'paused') return { changed: false };
        if (record.state !== 'authorized') throw new Error('当前方案不能暂停');
        record.state = 'paused'; return { changed: true };
      });
    },
    // Callers must first recheck the live session, inventory and any external
    // pending operations. This internal method is not a user-facing endpoint.
    resume({ consent, roleKey, settingsRevision, configVersion, ruleVersion }) {
      return update(record => {
        if (consent !== true || roleKey !== record.basis.roleKey || settingsRevision !== record.basis.settingsRevision ||
            configVersion !== record.basis.configVersion || ruleVersion !== record.basis.ruleVersion) throw new Error('角色、设置或规则已变化，请重新核对');
        if (record.pending) throw new Error('操作结果待确认，不能恢复');
        if (record.state === 'authorized') return { changed: false };
        if (record.state !== 'paused') throw new Error('当前方案不能恢复');
        record.state = 'authorized'; return { changed: true };
      });
    },
    stop({ consent, expectedRevision, expectedDigest } = {}) {
      return update((record, account) => {
        if (consent !== true) throw new Error('停止方案需要明确确认');
        if (expectedRevision !== undefined && record.revision !== expectedRevision || expectedDigest !== undefined && record.digest !== expectedDigest)
          throw new Error('方案状态已变化，请重新查看');
        if (['stopping', 'stopped', 'completed'].includes(record.state)) return { changed: false };
        if (!['authorized', 'paused'].includes(record.state)) throw new Error('当前方案不能停止');
        if (record.pending) record.state = 'stopping';
        else { record.state = 'stopped'; account.activePlanId = null; }
        return { changed: true };
      });
    },
  };
}
