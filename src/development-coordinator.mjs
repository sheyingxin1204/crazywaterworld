// Internal integration only. Transport proof callbacks must be supplied by a
// trusted server-side verifier; no HTTP route or scheduler calls this yet.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import path from 'node:path';
import { isDevelopmentApplication } from './development-application.mjs';
import { GameClient } from './client.mjs';
import { settingsFile, loadAutomationSettings, readDevelopmentSettingsReceipt, createUsageLedger } from './automation-settings.mjs';
import { developmentSettingsToken } from './development-preview.mjs';
import { exactAutomationId } from './automation-policy.mjs';
import { stableSettingsDigest } from './development-settings-digest.mjs';
import { buildDevelopmentPlanPreview } from './development-plan-preview.mjs';
import { createBudgetForAppliedDevelopment } from './development-budget-link.mjs';
import { createDevelopmentBudget, developmentBudgetFile } from './development-budget.mjs';
import { createDevelopmentExecutionLeases, isManagedExecutionLease } from './development-execution-lease.mjs';
import { runDevelopmentLevelStep } from './development-runner.mjs';
import { withFileLock } from './json-store.mjs';

const configTables = ['HeroCfg', 'HeroUpgradeCfg', 'FormationTypePositionCfg', 'FormationHeroNumCfg', 'FormationTypeUnlockCfg', 'HeroStrategyFormationCfg'];
const digestConfig = config => createHash('sha256').update(JSON.stringify(configTables.map(name => [name, config?.tables?.[name]?.data ?? null]))).digest('hex');
const natural = value => Number.isSafeInteger(value) && value >= 0;
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
export const matchesDevelopmentBudget = (record, budget) => {
  const preview = record.basis.preview;
  const ruleVersion = createHash('sha256').update(JSON.stringify([preview.recommendationRuleVersion, preview.growthRuleVersion,
    preview.configDigest, preview.fingerprint, record.digest])).digest('hex');
  return isDeepStrictEqual(budget.basis, { accountId: record.basis.accountId, planId: record.basis.transactionId, roleKey: preview.roleKey,
    snapshotId: preview.snapshotId, snapshotRevision: preview.snapshotRevision, settingsRevision: preview.settingsRevision + 1,
    configVersion: record.basis.configVersion, ruleVersion, expiresAt: preview.expiresAt, minReserve: preview.budget.reserve,
    maxExp: preview.budget.maxExp, steps: preview.steps });
};

export async function startConfirmedDevelopment({ application, accountId, transactionId, stepId, context, expected, maxExp = null, fingerprint,
  consent, client, player, getRuntime, priorTrafficVerified, postTrafficVerified, now = Date.now }) {
  if (consent !== true || !uuid(transactionId) || !uuid(stepId) || !application || ['activeId', 'inspect', 'prepare', 'apply'].some(key => typeof application[key] !== 'function') ||
      typeof now !== 'function') throw new Error('缺少明确确认或方案保护');
  const syncValue = value => {
    if (value && typeof value.then === 'function') { Promise.resolve(value).catch(() => {}); return null; }
    return value;
  };
  const readTime = () => syncValue(now());
  const readRuntime = () => syncValue(getRuntime());
  const settingsPath = settingsFile(), journalFile = path.join(path.dirname(settingsPath), 'development-applications.json');
  if (!isDevelopmentApplication(application, { journalFile, settingsFile: settingsPath })) throw new Error('方案存储不属于当前数据目录');
  const activeId = application.activeId(accountId);
  if (activeId !== null && activeId !== transactionId) throw new Error('账号已有未结束的方案');
  let preview;
  if (activeId === transactionId) {
    const existing = application.inspect(accountId, transactionId);
    if (!['prepared', 'not_written', 'needs_recovery', 'applied'].includes(existing.status)) throw new Error('方案状态需要先核对');
    preview = existing.record.basis.preview;
    if (preview.accountId !== accountId || preview.fingerprint !== fingerprint || preview.budget?.requestedMaxExp !== maxExp ||
        ['snapshotId', 'snapshotRevision', 'settingsRevision', 'settingsToken', 'candidateId'].some(key => preview[key] !== expected?.[key]))
      throw new Error('确认内容与已有方案不一致');
    if (existing.status === 'applied') {
      const storedBudget = createDevelopmentBudget(accountId, transactionId), saved = storedBudget.find();
      if (saved && !matchesDevelopmentBudget(existing.record, saved)) throw new Error('预算与方案不一致，请先核对');
      if (saved) {
        const previous = saved.history.find(item => item.id === stepId);
        if (previous) return { status: previous.result === 'confirmed' ? 'confirmed' : previous.result, alreadyProcessed: true,
          message: '该步骤已处理，不会重复发送。', budget: storedBudget.summary() };
        if (saved.pending || !['draft', 'authorized'].includes(saved.state))
          return { status: saved.pending ? 'pending' : saved.state, message: '方案当前不能继续执行。', budget: storedBudget.summary() };
      }
    }
  } else {
    preview = buildDevelopmentPlanPreview({ ...context, expected, maxExp, now: readTime() });
    if (preview.state !== 'review_only' || preview.accountId !== accountId || preview.fingerprint !== fingerprint || preview.configuration?.state !== 'mapped')
      throw new Error('方案或配置映射已变化，请重新预览');
  }
  if (!(client instanceof GameClient) || client.withExclusiveOperation !== GameClient.prototype.withExclusiveOperation ||
      client.isExclusiveOperation !== GameClient.prototype.isExclusiveOperation || typeof getRuntime !== 'function' ||
      !context?.protocol?.HeroLevelUpRequest || client.protocol !== context.protocol ||
      typeof priorTrafficVerified !== 'function' || typeof postTrafficVerified !== 'function') throw new Error('缺少账号保护或回执核对');
  if (!natural(readTime()) || readTime() >= preview.expiresAt || !context?.config || digestConfig(context.config) !== preview.configDigest ||
      context?.profile?.snapshot?.id !== preview.snapshotId || context.profile.snapshot.revision !== preview.snapshotRevision ||
      context.profile.snapshot.identity?.roleKey !== preview.roleKey) throw new Error('资料或规则已过期，请重新预览');
  const initial = readRuntime(), generation = preview.sessionGeneration, configGeneration = preview.configGeneration;
  const usageLedger = createUsageLedger(accountId);
  const role = () => { const id = exactAutomationId(player?.playerId ?? player?.id), world = exactAutomationId(player?.worldId); return id && world ? id + '@' + world : null; };
  let lease, stage = 'before', budget = null, budgetAuthorized = false, linked = null;
  const environmentCurrent = () => {
    try {
      const runtime = readRuntime();
      return runtime?.accountId === accountId && runtime.roleKey === preview.roleKey && role() === preview.roleKey && runtime.client === client && runtime.player === player &&
        runtime.generation === generation && runtime.configGeneration === configGeneration && runtime.configVersion === context.profile.snapshot.configVersion &&
        runtime.running === true && runtime.paused === false && client.connected === true && client.protocol === context.protocol && digestConfig(context.config) === preview.configDigest &&
        natural(readTime()) && readTime() < preview.expiresAt && isManagedExecutionLease(lease, accountId, preview.roleKey);
    } catch { return false; }
  };
  const settingsCurrent = revision => {
    try {
      const saved = readDevelopmentSettingsReceipt(accountId, { file: settingsPath });
      if (revision === 0 && preview.settingsRevision === 0) {
        // Server-owned runtime must recompute this from the live native flags;
        // the original request/context is not proof that they stayed unchanged.
        const live = readRuntime()?.settingsEntry;
        return !saved.entryExists && saved.revision === 0 && live?.revision === 0 && !live.recovery?.required &&
          developmentSettingsToken(live) === preview.settingsToken && stableSettingsDigest(live.settings) === preview.settingsDigest;
      }
      const desired = revision === preview.settingsRevision ? preview.settingsDigest : revision === preview.settingsRevision + 1 ? preview.configuration.settingsDigest : null;
      return desired !== null && saved.revision === revision && !saved.recovery?.required && stableSettingsDigest(saved.settings) === desired;
    } catch { return false; }
  };
  const guard = scope => environmentCurrent() && scope?.accountId === accountId && scope.roleKey === preview.roleKey &&
    scope.transactionId === transactionId && scope.fingerprint === fingerprint && scope.configDigest === preview.configDigest &&
    scope.configGeneration === configGeneration && scope.configVersion === context.profile.snapshot.configVersion && settingsCurrent(scope.settingsRevision);
  const current = () => environmentCurrent() && settingsCurrent(preview.settingsRevision + (stage === 'after' ? 1 : 0)) &&
    (!budgetAuthorized || (() => { try { return budget.read().state === 'authorized'; } catch { return false; } })());
  if (!initial || initial.accountId !== accountId || initial.client !== client || initial.player !== player) throw new Error('账号会话不可用');
  lease = createDevelopmentExecutionLeases().acquire({ accountId, roleKey: preview.roleKey, mode: 'managed' });
  try {
    if (activeId === transactionId) {
      const inspected = application.inspect(accountId, transactionId);
      stage = ['needs_recovery', 'applied'].includes(inspected.status) ? 'after' : 'before';
    }
    if (!current()) throw new Error('账号、连接或配置已变化');
    const observed = await client.withExclusiveOperation(async transportLease => {
      linked = withFileLock(developmentBudgetFile(accountId, transactionId), () => {
        if (!current()) throw new Error('账号、连接或配置已变化');
        const active = application.activeId(accountId), probe = createDevelopmentBudget(accountId, transactionId), ownBudget = probe.active();
        if (probe.legacyStatus(preview.roleKey).blocked && !(active === transactionId && ownBudget?.basis.planId === transactionId))
          throw new Error('已有运行或待确认预算');
        if (active === null) {
          application.prepare({ accountId, transactionId, context, expected, maxExp, fingerprint, consent: true });
        } else if (active !== transactionId) throw new Error('账号已有未结束的方案');
        const inspected = application.inspect(accountId, transactionId);
        if (!['prepared', 'not_written', 'needs_recovery', 'applied'].includes(inspected.status) || inspected.record.basis.preview.fingerprint !== fingerprint)
          throw new Error('方案状态已变化');
        stage = ['needs_recovery', 'applied'].includes(inspected.status) ? 'after' : 'before';
        if (!current()) throw new Error('账号、连接或配置已变化');
        application.apply(accountId, transactionId, { assertCurrent: guard });
        stage = 'after';
        if (!current()) throw new Error('账号、连接或配置已变化');
        const result = createBudgetForAppliedDevelopment({ application, accountId, transactionId, assertCurrent: guard, allowExisting: true, now: readTime });
        budget = createDevelopmentBudget(accountId, transactionId, { now: readTime });
        return withFileLock(settingsPath, () => {
          if (!guard(result.scope) || !current()) throw new Error('配置已变化，不能确认预算');
          const record = budget.read(), basis = record.basis;
          if (!isDeepStrictEqual(record.basis, result.draft.basis)) throw new Error('预算状态已变化');
          const previous = record.history.find(item => item.id === stepId);
          if (previous) return { ...result, terminal: { status: previous.result === 'confirmed' ? 'confirmed' : previous.result,
            alreadyProcessed: true, message: '该步骤已处理，不会重复发送。' } };
          if (record.pending || !['draft', 'authorized'].includes(record.state))
            return { ...result, terminal: { status: record.pending ? 'pending' : record.state, message: '方案当前不能继续执行。' } };
          budgetAuthorized = true;
          if (record.state === 'draft') budget.authorize({ digest: record.digest, roleKey: basis.roleKey, snapshotId: basis.snapshotId,
            snapshotRevision: basis.snapshotRevision, settingsRevision: basis.settingsRevision, configVersion: basis.configVersion, ruleVersion: basis.ruleVersion, consent: true });
          if (!guard(result.scope) || !current()) throw new Error('配置已变化，预算需核对');
          return result;
        });
      });
      if (linked.terminal) return linked.terminal;
      const saved = () => loadAutomationSettings(accountId, { file: settingsPath }).settings;
      const runContext = () => ({ ...readRuntime(), queueLease: transportLease.id, settingsRevision: linked.scope.settingsRevision,
        configVersion: linked.scope.configVersion, ruleVersion: linked.scope.ruleVersion, running: current() && transportLease.isCurrent() });
      return runDevelopmentLevelStep({ budget, client, player, protocol: context.protocol, config: context.config, getContext: runContext,
        getSettings: saved, usageLedger, executionLease: lease, operationId: stepId, allowMutate: true });
    }, { whileCurrent: current, priorTrafficVerified, postTrafficVerified, mayResumeQueued: () => false });
    if (observed.status !== 'readback') {
      if (observed.status === 'pending' && budgetAuthorized && budget?.read().state === 'authorized') budget.pause();
      return { ...observed, budget: budget?.summary() ?? null };
    }
    const holdPending = message => {
      try { if (budget.read().state === 'authorized') budget.pause(); } catch { /* Preserve the durable record for recovery. */ }
      return { status: 'pending', message, budget: budget.summary() };
    };
    try {
      if (!current()) return holdPending('回执核对后账号或配置已变化，保留待确认预算。');
      const final = budget.confirm({ ...observed.evidence, assertCurrent: current });
      return { status: 'confirmed', alreadyProcessed: false, message: '本次步骤已核对；材料仍需后续库存核对。', completed: final.cursor, budget: budget.summary() };
    } catch { return holdPending('未能完成结果确认，保留待确认预算。'); }
  } catch (error) {
    // A failed or interrupted start never silently continues in a later run.
    if (budgetAuthorized && budget) {
      try { if (budget.read().state === 'authorized') budget.pause(); } catch { /* Keep the durable state for explicit recovery. */ }
    }
    throw error;
  } finally { lease.release(); }
}
