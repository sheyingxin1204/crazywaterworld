// Internal bridge only: an applied settings transaction can produce a durable
// budget draft. This does not authorize, schedule or send a game operation.
// The caller must hold the account gate and keep old automation/manual actions
// stopped throughout application, linking, authorization and managed execution.
import { createHash } from 'node:crypto';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { createDevelopmentBudget } from './development-budget.mjs';

export function createBudgetForAppliedDevelopment({ application, accountId, transactionId, budgetFile, assertCurrent, now = Date.now, allowExisting = false }) {
  if (!application || typeof application.inspect !== 'function' || typeof assertCurrent !== 'function' || typeof now !== 'function' || typeof allowExisting !== 'boolean' ||
      budgetFile !== undefined && (typeof budgetFile !== 'string' || !path.isAbsolute(budgetFile)))
    throw new Error('缺少方案事务或账号执行保护');
  const time = () => { const value = now(); if (!Number.isSafeInteger(value) || value < 0) throw new Error('系统时间不可用'); return value; };
  const inspected = application.inspect(accountId, transactionId), record = inspected?.record, preview = record?.basis?.preview;
  if (inspected?.status !== 'applied' || record?.state !== 'applied' || record.basis.accountId !== accountId ||
      record.basis.transactionId !== transactionId || preview?.accountId !== accountId ||
      !Number.isSafeInteger(preview.settingsRevision) || preview.settingsRevision < 1 || preview.settingsRevision >= Number.MAX_SAFE_INTEGER ||
      !Number.isSafeInteger(preview.expiresAt) || time() >= preview.expiresAt ||
      typeof preview.recommendationRuleVersion !== 'string' || !preview.recommendationRuleVersion ||
      typeof preview.growthRuleVersion !== 'string' || !preview.growthRuleVersion ||
      typeof preview.configDigest !== 'string' || !/^[a-f0-9]{64}$/.test(preview.configDigest))
    throw new Error('方案配置未完整应用、资料过期或规则不可确认');
  const ruleVersion = createHash('sha256').update(JSON.stringify([preview.recommendationRuleVersion, preview.growthRuleVersion, preview.configDigest, preview.fingerprint, record.digest])).digest('hex');
  const scope = Object.freeze({ accountId, transactionId, roleKey: preview.roleKey, sessionGeneration: preview.sessionGeneration,
    configGeneration: preview.configGeneration, configVersion: record.basis.configVersion, configDigest: preview.configDigest,
    recommendationRuleVersion: preview.recommendationRuleVersion, growthRuleVersion: preview.growthRuleVersion,
    settingsRevision: preview.settingsRevision + 1, fingerprint: preview.fingerprint, expiresAt: preview.expiresAt, ruleVersion });
  const check = () => {
    if (time() >= preview.expiresAt) throw new Error('账号、方案或配置已变化，不能准备预算');
    let allowed = false;
    try {
      const value = assertCurrent(scope);
      if (value && typeof value.then === 'function') Promise.resolve(value).catch(() => {});
      else allowed = value === true;
    } catch { /* A missing or failed synchronous guard must not proceed. */ }
    if (time() >= preview.expiresAt || !allowed) throw new Error('账号、方案或配置已变化，不能准备预算');
    const again = application.inspect(accountId, transactionId);
    if (again.status !== 'applied' || again.record.digest !== record.digest) throw new Error('方案配置已变化，不能准备预算');
  };
  const basis = { roleKey: preview.roleKey, snapshotId: preview.snapshotId, snapshotRevision: preview.snapshotRevision,
    settingsRevision: scope.settingsRevision, configVersion: scope.configVersion, ruleVersion, expiresAt: preview.expiresAt,
    minReserve: preview.budget?.reserve, maxExp: preview.budget?.maxExp, steps: preview.steps };
  const budget = createDevelopmentBudget(accountId, transactionId, { ...(budgetFile ? { file: budgetFile } : {}), now });
  check();
  let draft;
  try { draft = budget.create(basis); }
  catch (error) {
    if (error.message !== '方案记录已存在，不能覆盖') throw error;
    draft = budget.read();
  }
  const expected = { accountId, planId: transactionId, ...basis };
  if (!(draft.state === 'draft' || allowExisting && ['authorized', 'paused', 'stopping', 'stopped', 'completed', 'voided'].includes(draft.state)) || !isDeepStrictEqual(draft.basis, expected))
    throw new Error('已有预算与应用方案不一致或已进入执行状态');
  check();
  return { scope, draft };
}
