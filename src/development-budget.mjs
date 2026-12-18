// Durable plan-local experience budget. This module does not connect to the game,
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
  const name = createHash('sha256').update(accountId).update('\0').update(planId).digest('hex');
  return path.join(dataDirectory(), 'development-plans', name + '.json');
}

function checkBasis(basis) {
  if (!plain(basis) || !text(basis.accountId) || !operationId(basis.planId) || !roleId(basis.roleKey) ||
      !text(basis.snapshotId) || !text(basis.configVersion) || !text(basis.ruleVersion) || !natural(basis.snapshotRevision) || !Number.isSafeInteger(basis.settingsRevision) || basis.settingsRevision < 1 ||
      !natural(basis.expiresAt) || !natural(basis.maxExp) || !Array.isArray(basis.steps) || !basis.steps.length || basis.steps.length > 1000) {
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
  if (!plain(record) || record.version !== 1 || !plain(record.basis) || record.basis.accountId !== accountId || record.basis.planId !== planId) throw new Error('方案记录损坏或不属于当前账号');
  checkBasis(record.basis);
  if (record.digest !== digest(record.basis) || !['draft', 'authorized', 'completed'].includes(record.state) ||
      !natural(record.revision) || !natural(record.cursor) || record.cursor > record.basis.steps.length || !natural(record.spent) ||
      !Array.isArray(record.history) || record.history.length > 10000 ||
      (record.state === 'draft' ? record.authorizedAt !== null : !natural(record.authorizedAt) || record.authorizedAt >= record.basis.expiresAt)) throw new Error('方案记录损坏，已停止执行');
  let spent = 0;
  for (const step of record.basis.steps.slice(0, record.cursor)) spent += step.exp;
  if (!Number.isSafeInteger(spent) || spent !== record.spent || spent > record.basis.maxExp ||
      (record.state === 'completed') !== (record.cursor === record.basis.steps.length) ||
      record.state === 'draft' && (record.cursor !== 0 || record.pending !== null || record.history.length)) throw new Error('方案进度与预算不一致');
  let confirmed = 0;
  const ids = new Set();
  for (const item of record.history) {
    if (!plain(item) || !operationId(item.id) || ids.has(item.id) || !natural(item.index) || item.index >= record.basis.steps.length ||
        !['confirmed', 'not_sent'].includes(item.result) || !natural(item.at)) throw new Error('方案操作记录损坏');
    ids.add(item.id);
    if (item.index !== confirmed) throw new Error('方案执行顺序不一致');
    if (item.result === 'confirmed') confirmed++;
  }
  if (confirmed !== record.cursor) throw new Error('方案确认记录与进度不一致');
  if (record.pending !== null && (!plain(record.pending) || !operationId(record.pending.id) || ids.has(record.pending.id) ||
      record.state !== 'authorized' || record.pending.index !== record.cursor || !natural(record.pending.at))) throw new Error('方案待确认记录损坏');
  return record;
}

// The caller chooses a fresh plan id. Missing or corrupted existing files are
// never reconstructed by reads or execution; only explicit creation makes one.
export function createDevelopmentBudget(accountId, planId, { file = developmentBudgetFile(accountId, planId), now = Date.now } = {}) {
  accountKey(accountId);
  if (!operationId(planId)) throw new Error('方案标识不合法');
  const time = () => { const value = now(); if (!natural(value)) throw new Error('系统时间不可用，已停止操作'); return value; };
  const read = () => {
    const record = readJson(file, null);
    if (record === null) throw new Error('方案记录不存在，已停止执行');
    return checkRecord(record, accountId, planId);
  };
  const update = action => withFileLock(file, () => {
    const record = read();
    const result = action(record);
    if (result.changed) { record.revision++; checkRecord(record, accountId, planId); atomicJson(file, record); }
    return clone(result.value ?? record);
  });
  return {
    create({ roleKey, snapshotId, snapshotRevision, settingsRevision, configVersion, ruleVersion, expiresAt, maxExp, steps }) {
      const basis = { accountId, planId, roleKey, snapshotId, snapshotRevision, settingsRevision, configVersion, ruleVersion, expiresAt, maxExp, steps: clone(steps) };
      checkBasis(basis);
      if (expiresAt <= time()) throw new Error('资料已过期，请重新生成方案');
      return withFileLock(file, () => {
        if (fs.existsSync(file)) throw new Error('方案记录已存在，不能覆盖');
        const record = { version: 1, basis, digest: digest(basis), state: 'draft', revision: 0, authorizedAt: null, cursor: 0, spent: 0, pending: null, history: [] };
        checkRecord(record, accountId, planId); atomicJson(file, record); return clone(record);
      });
    },
    read() { return clone(read()); },
    summary() {
      const record = read();
      const pendingExp = record.pending ? record.basis.steps[record.pending.index].exp : 0;
      return { state: record.state, total: record.basis.maxExp, spent: record.spent, pendingExp,
        remaining: record.basis.maxExp - record.spent - pendingExp, completed: record.cursor,
        steps: record.basis.steps.length, awaitingConfirmation: record.pending !== null };
    },
    authorize({ digest: expectedDigest, roleKey, snapshotId, snapshotRevision, settingsRevision, configVersion, ruleVersion, consent }) {
      return update(record => {
        const basis = record.basis, approvedAt = time();
        if (consent !== true || expectedDigest !== record.digest || roleKey !== basis.roleKey || snapshotId !== basis.snapshotId ||
            snapshotRevision !== basis.snapshotRevision || settingsRevision !== basis.settingsRevision || configVersion !== basis.configVersion ||
            ruleVersion !== basis.ruleVersion || approvedAt >= basis.expiresAt) throw new Error('方案身份、版本或有效期已变化，请重新预览');
        if (record.state === 'authorized') return { changed: false };
        if (record.state !== 'draft') throw new Error('方案已完成，不能重复确认');
        record.state = 'authorized'; record.authorizedAt = approvedAt; return { changed: true };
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
    confirm({ id, roleKey, heroId, from, to }) {
      return update(record => {
        if (roleKey !== record.basis.roleKey) throw new Error('角色已变化，保留待确认记录');
        const previous = record.history.find(item => item.id === id && item.result === 'confirmed');
        if (previous) {
          const step = record.basis.steps[previous.index];
          if (heroId !== step.heroId || from !== step.from || to !== step.to) throw new Error('回读结果与已确认操作不一致');
          return { changed: false };
        }
        const pending = record.pending, step = record.basis.steps[record.cursor];
        if (!pending || pending.id !== id || !step || heroId !== step.heroId || from !== step.from || to !== step.to) throw new Error('回读结果不足以确认，保留待确认记录');
        record.history.push({ id, index: pending.index, result: 'confirmed', at: time() });
        record.pending = null; record.cursor++; record.spent += step.exp;
        if (record.cursor === record.basis.steps.length) record.state = 'completed';
        return { changed: true };
      });
    },
    cancelUnsent({ id, notSent }) {
      return update(record => {
        if (notSent !== true) throw new Error('无法证明未发送，保留待确认记录');
        if (record.history.some(item => item.id === id && item.result === 'not_sent')) return { changed: false };
        const pending = record.pending;
        if (!pending || pending.id !== id) throw new Error('待确认操作已变化');
        record.history.push({ id, index: pending.index, result: 'not_sent', at: time() });
        record.pending = null; return { changed: true };
      });
    },
  };
}
