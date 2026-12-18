// Internal transaction coordinator, not connected to a UI or scheduler.
// The caller must supply server-owned, freshly recomputed account context and
// hold an exclusive account gate that prevents the old loop and manual actions.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { atomicJson, readJson, withFileLock } from './json-store.mjs';
import { accountKey } from './usage-ledger.mjs';
import { validateSettings, readDevelopmentSettingsReceipt, writeDevelopmentSettings } from './automation-settings.mjs';
import { buildDevelopmentPlanPreview } from './development-plan-preview.mjs';
import { buildDevelopmentConfiguration } from './development-configuration.mjs';
import { stableSettingsDigest } from './development-settings-digest.mjs';
import { determineHeroGrowthPriority } from './hero-growth-priority.mjs';
import { createDevelopmentBudget } from './development-budget.mjs';

const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const natural = value => Number.isSafeInteger(value) && value >= 0;
const txid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
const role = value => typeof value === 'string' && /^[1-9]\d{0,18}@[1-9]\d{0,18}$/.test(value) && value.split('@').every(part => BigInt(part) <= (1n << 63n) - 1n);
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const previewHash = value => { const { schemaVersion, state, message, fingerprint, ...semantic } = value; return hash(semantic); };
const clone = value => structuredClone(value);
const issuedApplications = new WeakMap();
const normalizedPath = value => {
  const resolved = path.resolve(value);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
};
export function isDevelopmentApplication(value, { journalFile, settingsFile } = {}) {
  try {
    const issued = issuedApplications.get(value);
    return !!issued && typeof journalFile === 'string' && typeof settingsFile === 'string' &&
      issued.journalFile === normalizedPath(journalFile) && issued.settingsFile === normalizedPath(settingsFile) &&
      ['activeId', 'inspect', 'prepare', 'apply'].every(key => value[key] === issued.methods[key]);
  } catch { return false; }
}

function validRecord(record, account, id) {
  if (!plain(record) || record.version !== 1 || !plain(record.basis) || record.basis.accountId !== account || record.basis.transactionId !== id ||
      !txid(id) || typeof record.basis.configVersion !== 'string' || !record.basis.configVersion || record.basis.configVersion.length > 200 ||
      !['prepared', 'applying', 'applied', 'restoring', 'restored', 'aborted'].includes(record.state) || !natural(record.revision) || !natural(record.preparedAt) ||
      !(record.startedAt === null || natural(record.startedAt)) || !(record.appliedAt === null || natural(record.appliedAt)) ||
      !(record.restoreStartedAt === null || natural(record.restoreStartedAt)) || !(record.restoredAt === null || natural(record.restoredAt)) ||
      !(record.restoreId === null || txid(record.restoreId)) || !plain(record.basis.preview) || !plain(record.basis.before) || !plain(record.basis.after) ||
      record.digest !== hash(record.basis)) throw new Error('方案应用记录损坏');
  const { preview, before, after } = record.basis;
  const hasGrowthOrder = preview.growthRuleVersion !== undefined || preview.growthOrder !== undefined;
  if (hasGrowthOrder) {
    const members = preview.team?.heroes;
    const expected = Array.isArray(members) ? determineHeroGrowthPriority({ heroes: members }, members, new Set(members.map(hero => hero?.heroId))) : null;
    if (!expected || preview.growthRuleVersion !== expected.ruleVersion || !Array.isArray(preview.growthOrder) ||
        JSON.stringify(preview.growthOrder) !== JSON.stringify(expected.heroIds)) throw new Error('方案培养顺序不一致');
  }
  if (preview.schemaVersion !== 1 || preview.state !== 'review_only' || preview.accountId !== account || !role(preview.roleKey) ||
      !plain(preview.configuration) || preview.configuration.state !== 'mapped' || preview.configuration.digestFormat !== 'stable-v1' || preview.fingerprint !== previewHash(preview) ||
      !Number.isSafeInteger(preview.settingsRevision) || preview.settingsRevision < 0 || preview.settingsRevision >= Number.MAX_SAFE_INTEGER - 1 ||
      !natural(preview.sessionGeneration) || !natural(preview.configGeneration) ||
      typeof preview.configDigest !== 'string' || !/^[a-f0-9]{64}$/.test(preview.configDigest) ||
      typeof preview.recommendationRuleVersion !== 'string' || !preview.recommendationRuleVersion || preview.recommendationRuleVersion.length > 80 ||
      typeof preview.settingsToken !== 'string' || !/^[a-f0-9]{64}$/.test(preview.settingsToken) ||
      !natural(preview.expiresAt) || record.preparedAt >= preview.expiresAt ||
      stableSettingsDigest(before) !== preview.settingsDigest || stableSettingsDigest(after) !== preview.configuration.settingsDigest ||
      (['applied', 'restoring', 'restored'].includes(record.state)) !== (record.appliedAt !== null) ||
      (['restoring', 'restored'].includes(record.state)
        ? record.restoreStartedAt === null || record.restoreId === null
        : record.restoreStartedAt !== null || record.restoreId !== null) ||
      (record.state === 'restored') !== (record.restoredAt !== null) || record.restoreId === id ||
      record.state === 'prepared' && (record.startedAt !== null || record.revision !== 0) ||
      record.state === 'applying' && (record.startedAt === null || record.revision !== 1) ||
      record.state === 'applied' && (record.startedAt === null || record.revision !== 2) ||
      record.state === 'restoring' && (record.startedAt === null || record.revision !== 3) ||
      record.state === 'restored' && (record.startedAt === null || record.revision !== 4) ||
      record.state === 'aborted' && record.revision !== (record.startedAt === null ? 1 : 2) ||
      record.startedAt !== null && (record.startedAt < record.preparedAt || record.startedAt >= preview.expiresAt) ||
      record.appliedAt !== null && record.appliedAt < record.startedAt ||
      record.restoreStartedAt !== null && record.restoreStartedAt < record.appliedAt ||
      record.restoredAt !== null && record.restoredAt < record.restoreStartedAt ||
      !isDeepStrictEqual(validateSettings(before), before) || !isDeepStrictEqual(validateSettings(after), after))
    throw new Error('方案应用记录不一致');
  return record;
}

export function createDevelopmentApplication({ journalFile, settingsFile, budgetFile = path.join(path.dirname(settingsFile ?? '.'), 'development-plans', 'ledger-v3.json'), now = Date.now, afterWrite = () => {}, maxBytes = 16 * 1024 * 1024 } = {}) {
  if (typeof journalFile !== 'string' || typeof settingsFile !== 'string' || typeof budgetFile !== 'string' || !path.isAbsolute(journalFile) || !path.isAbsolute(settingsFile) || !path.isAbsolute(budgetFile) ||
      typeof now !== 'function' || typeof afterWrite !== 'function' || !Number.isSafeInteger(maxBytes) || maxBytes < 1024 || maxBytes > 16 * 1024 * 1024)
    throw new Error('必须明确指定独立的方案和设置存储');
  const anchor = journalFile + '.initialized';
  const identity = file => {
    const resolved = path.resolve(file), parent = fs.realpathSync(path.dirname(resolved));
    const value = path.join(parent, path.basename(resolved));
    try { if (fs.lstatSync(value).isSymbolicLink()) throw new Error('方案和设置存储不能是符号链接'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    return process.platform === 'win32' ? value.toLowerCase() : value;
  };
  if (identity(journalFile) === identity(settingsFile) || identity(anchor) === identity(settingsFile))
    throw new Error('必须明确指定独立的方案和设置存储');
  const time = () => { const value = now(); if (!natural(value)) throw new Error('系统时间不可用'); return value; };
  const load = (initialize = false) => {
    const marker = readJson(anchor, null), exists = fs.existsSync(journalFile);
    if (!exists) {
      if (marker !== null || fs.existsSync(anchor)) throw new Error('方案应用记录缺失，已停止操作');
      if (!initialize) throw new Error('方案应用记录不存在');
      return { version: 1, accounts: {} };
    }
    if (!plain(marker) || marker.version !== 1 || marker.kind !== 'development-application') throw new Error('方案应用初始化记录损坏');
    if (fs.statSync(journalFile).size > maxBytes) throw new Error('方案应用记录过大');
    const store = readJson(journalFile, null);
    if (!plain(store) || store.version !== 1 || !plain(store.accounts)) throw new Error('方案应用记录损坏');
    const activeRoles = new Set(), transactionIds = new Set(), restoreIds = new Set();
    for (const [account, data] of Object.entries(store.accounts)) {
      accountKey(account);
      if (!plain(data) || !plain(data.transactions) || !(data.activeId === null || txid(data.activeId)) || Object.keys(data.transactions).length > 100)
        throw new Error('账号方案应用记录损坏');
      let active = null;
      for (const [id, record] of Object.entries(data.transactions)) {
        validRecord(record, account, id);
        if (transactionIds.has(id) || restoreIds.has(id) || record.restoreId !== null &&
            (transactionIds.has(record.restoreId) || restoreIds.has(record.restoreId))) throw new Error('方案事务标识重复');
        transactionIds.add(id); if (record.restoreId !== null) restoreIds.add(record.restoreId);
        if (['prepared', 'applying', 'applied', 'restoring'].includes(record.state)) {
          if (active !== null || activeRoles.has(record.basis.preview.roleKey)) throw new Error('账号或角色存在多个未结束的方案');
          active = id; activeRoles.add(record.basis.preview.roleKey);
        }
      }
      if (active !== data.activeId) throw new Error('方案应用状态不一致');
    }
    return store;
  };
  const persist = (store, { reserve = false } = {}) => {
    // Reserve enough space for every active record to progress through apply
    // and restoration without running out after the settings write.
    const active = Object.values(store.accounts).filter(account => account.activeId !== null).length;
    const size = Buffer.byteLength(JSON.stringify(store, null, 2), 'utf8');
    if (size + (reserve ? active * 1024 : 0) > maxBytes) throw new Error('方案应用记录过大');
    if (!fs.existsSync(journalFile)) {
      if (fs.existsSync(anchor)) throw new Error('方案应用记录缺失，已停止操作');
      // The marker precedes the first committed journal; an interrupted first
      // write must not silently recreate a different transaction history.
      atomicJson(anchor, { version: 1, kind: 'development-application' });
    }
    atomicJson(journalFile, store);
  };
  const find = (store, account, id) => {
    accountKey(account);
    if (!txid(id)) throw new Error('方案事务标识不合法');
    const data = Object.hasOwn(store.accounts, account) ? store.accounts[account] : null;
    const record = data?.transactions?.[id];
    if (!record) throw new Error('方案应用记录不存在');
    return record;
  };
  // Revision zero has no persisted entry; its effective native settings are
  // verified by the caller's live account guard before any write.
  const baselineMatches = (current, revision, before) => current.revision === revision &&
    (revision === 0 ? !current.entryExists : isDeepStrictEqual(current.settings, before));
  const receiptMatches = (receipt, record) => receipt?.id === record.basis.transactionId &&
    receipt.beforeRevision === record.basis.preview.settingsRevision && receipt.afterRevision === receipt.beforeRevision + 1 &&
    receipt.beforeDigest === record.basis.preview.settingsDigest && receipt.targetDigest === record.basis.preview.configuration.settingsDigest;
  const restoreMatches = (receipt, record) => receipt?.id === record.restoreId && record.restoreId !== null &&
    receipt.beforeRevision === record.basis.preview.settingsRevision + 1 && receipt.afterRevision === receipt.beforeRevision + 1 &&
    receipt.beforeDigest === record.basis.preview.configuration.settingsDigest && receipt.targetDigest === record.basis.preview.settingsDigest;
  const application = {
    // Legacy execution cannot enforce the managed plan's budget. An unfinished
    // transaction blocks the same account and role; orphaned receipts fail
    // closed until their application journal has been reconciled.
    legacyStatus(accountId, roleKey = null) {
      accountKey(accountId);
      if (roleKey !== null && !role(roleKey)) throw new Error('角色身份无法确认');
      const budgetStatus = createDevelopmentBudget(accountId, 'legacy-check', { file: budgetFile }).legacyStatus(roleKey);
      if (budgetStatus.blocked) return budgetStatus;
      readDevelopmentSettingsReceipt(accountId, { file: settingsFile });
      const settings = readJson(settingsFile, { version: 1, accounts: {} });
      if (!plain(settings?.accounts)) throw new Error('配置记录损坏');
      const markers = [];
      for (const [id, entry] of Object.entries(settings.accounts)) {
        if (entry?.developmentReceipt === undefined) continue;
        const current = readDevelopmentSettingsReceipt(id, { file: settingsFile });
        if (current.developmentMarker) markers.push({ account: id, marker: current.developmentMarker });
      }
      if (!fs.existsSync(journalFile) && !fs.existsSync(anchor) && !markers.length) return { blocked: false };
      if (!fs.existsSync(journalFile) && !fs.existsSync(anchor))
        return { blocked: true, reason: '方案应用记录缺失，请先核对恢复。' };
      const store = load();
      const active = Object.entries(store.accounts).flatMap(([id, data]) => data.activeId ? [{ account: id, record: data.transactions[data.activeId] }] : []);
      if (active.some(item => item.account === accountId || roleKey === null || item.record.basis.preview.roleKey === roleKey))
        return { blocked: true, reason: '当前账号或角色存在未结束的发展方案，请先核对方案。' };
      for (const { account, marker } of markers) {
        const transactions = store.accounts[account]?.transactions;
        const record = transactions && Object.values(transactions).find(item => item.restoreId === marker.id || item.basis.transactionId === marker.id);
        const applied = record && ['applying', 'applied', 'restoring'].includes(record.state) && receiptMatches(marker, record);
        const restored = record && ['restoring', 'restored'].includes(record.state) && restoreMatches(marker, record);
        if (!applied && !restored) return { blocked: true, reason: '方案配置凭据尚未完成恢复，请先核对。' };
      }
      return { blocked: false };
    },
    prepare({ accountId, transactionId, context, expected, maxExp = null, fingerprint, consent }) {
      accountKey(accountId);
      if (consent !== true || !txid(transactionId)) throw new Error('需要明确确认及有效事务标识');
      const preview = buildDevelopmentPlanPreview({ ...context, expected, maxExp, now: time() });
      if (preview.state !== 'review_only' || preview.accountId !== accountId || preview.fingerprint !== fingerprint ||
          preview.configuration?.state !== 'mapped' || preview.settingsRevision < 0 || preview.settingsRevision >= Number.MAX_SAFE_INTEGER - 1 || typeof context.profile.snapshot.configVersion !== 'string' ||
          !context.profile.snapshot.configVersion) throw new Error('方案、账号或配置版本尚未确认');
      const candidate = context.advice.candidates.find(item => item.candidateId === expected.candidateId);
      const mapped = buildDevelopmentConfiguration({ profile: context.profile, candidate, settingsEntry: context.settingsEntry, config: context.config });
      if (mapped.state !== 'ready' || mapped.settingsDigest !== preview.configuration.settingsDigest) throw new Error('配置映射已变化');
      const basis = { accountId, transactionId, configVersion: context.profile.snapshot.configVersion, preview, before: clone(context.settingsEntry.settings), after: mapped.proposedSettings };
      const digest = hash(basis);
      return withFileLock(journalFile, () => {
        const store = load(true), preparedAt = time();
        if (preparedAt >= preview.expiresAt) throw new Error('方案资料已过期');
        const saved = readDevelopmentSettingsReceipt(accountId, { file: settingsFile });
        if (!baselineMatches(saved, preview.settingsRevision, basis.before))
          throw new Error('原配置已变化，请重新预览');
        const current = Object.hasOwn(store.accounts, accountId) ? store.accounts[accountId] : null;
        const existing = current?.transactions?.[transactionId];
        if (existing) {
          if (existing.digest !== digest) throw new Error('相同事务标识不能用于不同方案');
          return clone(existing);
        }
        if (saved.developmentMarker && !Object.values(current?.transactions ?? {}).some(item =>
          ['applying', 'applied', 'restoring'].includes(item.state) && receiptMatches(saved.developmentMarker, item) ||
          ['restoring', 'restored'].includes(item.state) && restoreMatches(saved.developmentMarker, item)))
          throw new Error('发现未关联的方案配置凭据，请先核对应用记录');
        if (current?.activeId) throw new Error('账号已有未结束的方案');
        for (const data of Object.values(store.accounts)) {
          if (Object.hasOwn(data.transactions, transactionId) || Object.values(data.transactions).some(item => item.restoreId === transactionId))
            throw new Error('事务标识已用于其他方案');
          if (data.activeId && data.transactions[data.activeId].basis.preview.roleKey === preview.roleKey) throw new Error('该角色已有未结束的方案');
        }
        if (!current) store.accounts[accountId] = { activeId: null, transactions: {} };
        const account = store.accounts[accountId];
        if (Object.keys(account.transactions).length >= 100) throw new Error('方案应用记录已达上限');
        const record = { version: 1, state: 'prepared', revision: 0, preparedAt, startedAt: null, appliedAt: null, restoreId: null, restoreStartedAt: null, restoredAt: null, basis, digest };
        validRecord(record, accountId, transactionId);
        account.transactions[transactionId] = record; account.activeId = transactionId; persist(store, { reserve: true }); return clone(record);
      });
    },
    activeId(accountId) {
      accountKey(accountId);
      if (!fs.existsSync(journalFile) && !fs.existsSync(anchor)) return null;
      const store = load(), data = Object.hasOwn(store.accounts, accountId) ? store.accounts[accountId] : null;
      return data?.activeId ?? null;
    },
    inspect(accountId, transactionId) {
      const record = find(load(), accountId, transactionId), current = readDevelopmentSettingsReceipt(accountId, { file: settingsFile });
      const matches = receiptMatches(current.developmentReceipt, record) && isDeepStrictEqual(current.settings, record.basis.after);
      const restored = restoreMatches(current.developmentReceipt, record) && isDeepStrictEqual(current.settings, record.basis.before);
      const changed = !baselineMatches(current, record.basis.preview.settingsRevision, record.basis.before);
      const inProgress = ['prepared', 'applying'].includes(record.state);
      return { record: clone(record), status: record.state === 'restoring' && restored ? 'restore_needs_recovery' :
        record.state === 'restoring' && matches ? 'restore_not_written' :
        record.state === 'restoring' && !matches && !restored || record.state === 'restored' && !restored ? 'configuration_changed' :
        inProgress && matches ? 'needs_recovery' :
        record.state === 'applied' && !matches || inProgress && !matches && changed ? 'configuration_changed' :
        inProgress && record.basis.preview.expiresAt <= time() ? 'expired' :
        record.state === 'applying' ? 'not_written' : record.state };
    },
    apply(accountId, transactionId, { assertCurrent } = {}) {
      if (typeof assertCurrent !== 'function') throw new Error('缺少账号独占执行保护');
      return withFileLock(journalFile, () => {
        const store = load(), record = find(store, accountId, transactionId), preview = record.basis.preview;
        if (!['prepared', 'applying', 'applied'].includes(record.state)) throw new Error('方案已结束，不能应用');
        const current = readDevelopmentSettingsReceipt(accountId, { file: settingsFile });
        const matches = receiptMatches(current.developmentReceipt, record) && isDeepStrictEqual(current.settings, record.basis.after);
        if (record.state === 'applied') {
          if (!matches) throw new Error('已应用配置发生变化，请先核对');
          return clone(record);
        }
        const guard = settingsRevision => {
          const allowed = assertCurrent({ accountId, roleKey: preview.roleKey,
            sessionGeneration: preview.sessionGeneration, configGeneration: preview.configGeneration, configVersion: record.basis.configVersion,
            configDigest: preview.configDigest, recommendationRuleVersion: preview.recommendationRuleVersion, growthRuleVersion: preview.growthRuleVersion ?? null, settingsToken: preview.settingsToken, expiresAt: preview.expiresAt,
            transactionId, settingsRevision, fingerprint: preview.fingerprint });
          if (allowed && typeof allowed.then === 'function') Promise.resolve(allowed).catch(() => {});
          return allowed === true;
        };
        if (!matches) {
          if (time() >= preview.expiresAt) throw new Error('方案资料已过期，请重新预览');
          if (!guard(preview.settingsRevision)) throw new Error('账号执行保护已变化，未保存配置');
          if (record.state === 'prepared') {
            record.state = 'applying'; record.startedAt = time(); record.revision++;
            validRecord(record, accountId, transactionId); persist(store);
          }
          writeDevelopmentSettings(accountId, record.basis.after, { file: settingsFile, before: record.basis.before,
            revision: preview.settingsRevision, transactionId, assertCurrent: () => time() < preview.expiresAt && guard(preview.settingsRevision) });
          afterWrite('apply'); // Test injection models process failure after the atomic settings write.
        }
        // Keep the settings lock until the journal records the verified result;
        // otherwise a manual save can land between readback and commit.
        return withFileLock(settingsFile, () => {
          const verified = readDevelopmentSettingsReceipt(accountId, { file: settingsFile });
          if (!receiptMatches(verified.developmentReceipt, record) || !isDeepStrictEqual(verified.settings, record.basis.after))
            throw new Error('配置写入后已变化，请先核对');
          if (!guard(preview.settingsRevision + 1)) throw new Error('账号执行保护已变化，应用状态待核对');
          record.state = 'applied'; record.appliedAt = time(); record.revision++;
          validRecord(record, accountId, transactionId); persist(store); return clone(record);
        });
      });
    },
    restore(accountId, transactionId, { consent, restoreId, assertCurrent } = {}) {
      if (consent !== true || !txid(restoreId) || restoreId === transactionId || typeof assertCurrent !== 'function')
        throw new Error('恢复原配置需要明确确认和账号执行保护');
      return withFileLock(journalFile, () => {
        const store = load(), record = find(store, accountId, transactionId), preview = record.basis.preview;
        if (!['applied', 'restoring', 'restored'].includes(record.state)) throw new Error('当前方案不能恢复原配置');
        if (record.restoreId !== null && record.restoreId !== restoreId) throw new Error('恢复事务已变化，请先核对');
        const current = readDevelopmentSettingsReceipt(accountId, { file: settingsFile });
        const restored = restoreMatches(current.developmentReceipt, record) && isDeepStrictEqual(current.settings, record.basis.before);
        if (record.state === 'restored') {
          if (!restored) throw new Error('恢复后的配置已变化，请先核对');
          return clone(record);
        }
        const guard = settingsRevision => {
          const allowed = assertCurrent({ accountId, roleKey: preview.roleKey, sessionGeneration: preview.sessionGeneration,
            configGeneration: preview.configGeneration, configVersion: record.basis.configVersion, configDigest: preview.configDigest,
            recommendationRuleVersion: preview.recommendationRuleVersion, growthRuleVersion: preview.growthRuleVersion ?? null, transactionId, restoreId, settingsRevision, fingerprint: preview.fingerprint });
          if (allowed && typeof allowed.then === 'function') Promise.resolve(allowed).catch(() => {});
          return allowed === true;
        };
        if (!guard(preview.settingsRevision + (restored ? 2 : 1))) throw new Error('账号执行保护已变化，未恢复配置');
        if (!restored) {
          const matches = receiptMatches(current.developmentReceipt, record) && isDeepStrictEqual(current.settings, record.basis.after);
          if (!matches) throw new Error('配置已变化，不能覆盖用户修改');
          if (record.state === 'applied') {
            for (const data of Object.values(store.accounts)) {
              if (Object.hasOwn(data.transactions, restoreId) || Object.values(data.transactions).some(item => item.restoreId === restoreId))
                throw new Error('恢复事务标识已被使用');
            }
            record.state = 'restoring'; record.restoreId = restoreId; record.restoreStartedAt = time(); record.revision++;
            validRecord(record, accountId, transactionId); persist(store);
          }
          writeDevelopmentSettings(accountId, record.basis.before, { file: settingsFile, before: record.basis.after,
            revision: preview.settingsRevision + 1, transactionId: restoreId, assertCurrent: () => guard(preview.settingsRevision + 1) });
          afterWrite('restore');
        }
        return withFileLock(settingsFile, () => {
          const verified = readDevelopmentSettingsReceipt(accountId, { file: settingsFile });
          if (!restoreMatches(verified.developmentReceipt, record) || !isDeepStrictEqual(verified.settings, record.basis.before))
            throw new Error('恢复后配置已变化，请先核对');
          if (!guard(preview.settingsRevision + 2)) throw new Error('账号执行保护已变化，恢复状态待核对');
          record.state = 'restored'; record.restoredAt = time(); record.revision++;
          store.accounts[accountId].activeId = null;
          validRecord(record, accountId, transactionId); persist(store); return clone(record);
        });
      });
    },
    abort(accountId, transactionId, { consent, expectedRevision, expectedDigest, assertCurrent } = {}) {
      if (consent !== true) throw new Error('取消方案需要明确确认');
      if ((expectedRevision !== undefined && !natural(expectedRevision)) ||
          (expectedDigest !== undefined && (typeof expectedDigest !== 'string' || !/^[a-f0-9]{64}$/.test(expectedDigest))) ||
          (assertCurrent !== undefined && typeof assertCurrent !== 'function')) throw new Error('取消方案的状态校验无效');
      return withFileLock(journalFile, () => {
        const store = load(), record = find(store, accountId, transactionId);
        if (record.state === 'aborted') {
          if (expectedRevision !== undefined && record.revision !== expectedRevision + 1 || expectedDigest !== undefined && record.digest !== expectedDigest)
            throw new Error('方案状态已变化，请重新查看');
          return clone(record);
        }
        if (expectedRevision !== undefined && record.revision !== expectedRevision || expectedDigest !== undefined && record.digest !== expectedDigest)
          throw new Error('方案状态已变化，请重新查看');
        const checkCurrent = () => {
          if (assertCurrent === undefined) return;
          const allowed = assertCurrent();
          if (allowed && typeof allowed.then === 'function') Promise.resolve(allowed).catch(() => {});
          if (allowed !== true) throw new Error('账号执行保护已变化，未取消方案');
        };
        checkCurrent();
        if (!['prepared', 'applying'].includes(record.state)) throw new Error('已应用的方案不能直接取消');
        const current = readDevelopmentSettingsReceipt(accountId, { file: settingsFile });
        if (receiptMatches(current.developmentReceipt, record)) throw new Error('配置可能已应用，请先恢复事务状态');
        if (record.state === 'applying' && !baselineMatches(current, record.basis.preview.settingsRevision, record.basis.before))
          throw new Error('配置已变化，无法确认方案是否应用，请先核对');
        checkCurrent();
        record.state = 'aborted'; record.revision++; store.accounts[accountId].activeId = null;
        validRecord(record, accountId, transactionId); persist(store); return clone(record);
      });
    },
  };
  issuedApplications.set(application, { journalFile: normalizedPath(journalFile), settingsFile: normalizedPath(settingsFile),
    methods: { activeId: application.activeId, inspect: application.inspect, prepare: application.prepare, apply: application.apply } });
  return application;
}
