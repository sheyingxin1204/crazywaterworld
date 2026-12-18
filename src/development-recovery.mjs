// Read-only account-scoped status for an interrupted development transaction.
// This is not evidence that an action was sent, rejected, or completed.
import { createHash } from 'node:crypto';
import { createDevelopmentBudget, developmentBudgetFile } from './development-budget.mjs';
import { createDevelopmentExecutionLeases, isManagedExecutionLease } from './development-execution-lease.mjs';
import { withFileLock } from './json-store.mjs';

const stopToken = (record, budget, revision = budget.revision) => createHash('sha256').update(JSON.stringify([
  'stop-development-v1', record.basis.accountId, record.basis.transactionId, record.digest, budget.digest, revision,
])).digest('hex');
const cancellationToken = (record, revision = record.revision) => createHash('sha256').update(JSON.stringify([
  'cancel-unapplied-v1', record.basis.accountId, record.basis.transactionId, record.digest, revision,
])).digest('hex');
const canDiscard = status => ['prepared', 'not_written', 'expired'].includes(status);
const canRestore = status => ['needs_recovery', 'applied', 'restore_not_written', 'restore_needs_recovery'].includes(status);
const restorableBudget = record => !record || ['draft', 'voided', 'stopped', 'completed'].includes(record.state);
const derivedRestoreId = (record, salt = 0) => {
  const hash = createHash('sha256').update(JSON.stringify(['restore-id-v1', record.basis.accountId, record.basis.transactionId, record.digest, salt])).digest('hex');
  return hash.slice(0, 8) + '-' + hash.slice(8, 12) + '-4' + hash.slice(13, 16) + '-' + (8 + (parseInt(hash[16], 16) & 3)).toString(16) + hash.slice(17, 20) + '-' + hash.slice(20, 32);
};
const restoreIdentifier = record => record.restoreId ?? (derivedRestoreId(record) === record.basis.transactionId ? derivedRestoreId(record, 1) : derivedRestoreId(record));
const restorationToken = (record, restoreId, budget) => createHash('sha256').update(JSON.stringify([
  'restore-configuration-v1', record.basis.accountId, record.basis.transactionId, record.digest, restoreId,
  budget ? [budget.digest, ['draft', 'voided'].includes(budget.state) ? 'unapproved' : budget.state] : null,
])).digest('hex');

export function readDevelopmentRecovery({ accountId, roleKey = null, application, budgetFactory = (id, plan) => createDevelopmentBudget(id, plan) }) {
  const result = (state, message, role = 'unknown', pending = null, cancel = null, restore = null, stop = null) => ({ schemaVersion: 1, accountId, state, role, message, pending, cancel, restore, stop });
  try {
    if (!application || typeof application.activeId !== 'function' || typeof application.inspect !== 'function' ||
        typeof application.legacyStatus !== 'function' || typeof budgetFactory !== 'function') throw new Error('invalid recovery context');
    const appId = application.activeId(accountId);
    const inspected = appId ? application.inspect(accountId, appId) : null;
    const active = budgetFactory(accountId, 'recovery-view').active();
    const linked = appId ? budgetFactory(accountId, appId).find() : null;
    if (application.activeId(accountId) !== appId || active && appId && active.basis.planId !== appId ||
        inspected && linked && inspected.record.basis.preview.roleKey !== linked.basis.roleKey)
      return result('unavailable', '方案记录正在变化或彼此不一致，请稍后重新查看。');
    const budget = active ?? linked;
    const recordedRole = inspected?.record?.basis?.preview?.roleKey ?? budget?.basis?.roleKey ?? null;
    const role = !roleKey || !recordedRole ? 'unknown' : roleKey === recordedRole ? 'current' : 'other';
    if (role === 'other') return result('other_role', '此账号有其他角色的未结束方案，请切回对应角色后核对。', role);
    const stop = inspected && linked && active?.basis.planId === appId && ['authorized', 'paused'].includes(linked.state)
      ? { transactionId: appId, token: stopToken(inspected.record, linked) } : null;
    if (budget?.pending) {
      const step = budget.basis.steps[budget.pending.index];
      const team = inspected?.record?.basis?.preview?.team?.heroes;
      const matches = Array.isArray(team) ? team.filter(hero => hero?.heroId === step.heroId) : [];
      const name = matches.length === 1 && typeof matches[0].name === 'string' && matches[0].name.trim() && matches[0].name.length <= 200
        ? matches[0].name : step.heroId;
      const configurationUncertain = inspected && ['configuration_changed', 'needs_recovery', 'restore_needs_recovery', 'restore_not_written'].includes(inspected.status);
      return result('pending', !inspected
        ? '培养结果尚未确认，方案应用记录不完整；请先核对游戏和配置状态。'
        : configurationUncertain
          ? '上次培养结果尚未确认，且配置状态需要核对；本方案不会自动重复发送。'
          : '上次培养结果尚未确认，请先核对游戏状态；本方案不会自动重复发送。', role,
        { hero: name, from: step.from, to: step.to, experience: step.exp }, null, null, stop);
    }
    if (inspected && canRestore(inspected.status)) {
      const blocked = budgetFactory(accountId, 'recovery-view').legacyStatus(recordedRole).blocked;
      if (!active && restorableBudget(linked) && !blocked) {
        const restoreId = restoreIdentifier(inspected.record);
        return result('review', '可以确认后恢复方案应用前的本地配置。', role, null, null,
          { transactionId: appId, restoreId, token: restorationToken(inspected.record, restoreId, linked), voidDraft: linked?.state === 'draft' });
      }
    }
    if (inspected && ['configuration_changed', 'needs_recovery', 'restore_needs_recovery', 'restore_not_written'].includes(inspected.status))
      return result('review', '方案应用或恢复尚需核对，当前不会自动继续。', role, null, null, null, stop);
    if (inspected && canDiscard(inspected.status)) {
      const blocked = budgetFactory(accountId, 'recovery-view').legacyStatus(recordedRole).blocked;
      if (!active && !linked && !blocked) return result('review', '方案尚未应用；你可以确认后丢弃，不会修改设置或游戏。', role, null,
        { transactionId: appId, token: cancellationToken(inspected.record) });
      return result('review', '方案准备或应用尚未完成，请先核对配置状态。', role);
    }
    if (inspected || budget)
      return result('review', '存在未结束的方案或预算记录，请先核对状态，不能据此认定托管正在运行。', role, null, null, null, stop);
    if (application.legacyStatus(accountId, roleKey).blocked)
      return result('review', '当前账号或角色可能有关联的未结束方案，请检查对应账号。', role);
    return result('none', '当前没有发现未结束的发展方案。');
  } catch {
    // Corrupt, missing or changing records are never treated as a clean state.
    return result('unavailable', '方案状态暂时无法核对，请稍后重试。');
  }
}

// Stop must be able to interrupt an active managed lease. The budget's own
// lock serializes this transition with reservation and confirmation. Pending
// results remain reserved and are never inferred from a stop request.
export function stopDevelopmentPlan({ accountId, roleKey = null, transactionId, token, application,
  budgetFactory = (id, plan) => createDevelopmentBudget(id, plan) }) {
  const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
  if (!uuid(transactionId) || typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw new Error('方案状态无效，请重新查看');
  const inspected = application.inspect(accountId, transactionId), record = inspected.record;
  const budget = budgetFactory(accountId, transactionId), current = budget.read();
  if (record.basis.accountId !== accountId || record.basis.transactionId !== transactionId ||
      current.basis.accountId !== accountId || current.basis.planId !== transactionId ||
      current.basis.roleKey !== record.basis.preview.roleKey || roleKey !== null && roleKey !== current.basis.roleKey)
    throw new Error('账号或角色已变化，请重新查看');
  if (['stopping', 'stopped'].includes(current.state) && current.revision > 0 && stopToken(record, current, current.revision - 1) === token)
    return { stopped: true, alreadyStopped: true, awaitingConfirmation: current.pending !== null };
  if (application.activeId(accountId) !== transactionId || !['authorized', 'paused'].includes(current.state) || stopToken(record, current) !== token)
    throw new Error('方案状态已变化，请重新查看');
  const stopped = budget.stop({ consent: true, expectedRevision: current.revision, expectedDigest: current.digest });
  return { stopped: true, alreadyStopped: false, awaitingConfirmation: stopped.pending !== null };
}

// Only discard a provably unwritten transaction. No settings or game writes.
export function cancelUnappliedDevelopment({ accountId, roleKey = null, transactionId, token, application,
  budgetFactory = (id, plan) => createDevelopmentBudget(id, plan), leases = createDevelopmentExecutionLeases() }) {
  if (typeof transactionId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(transactionId) ||
      typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw new Error('方案状态无效，请重新查看');
  const initial = application.inspect(accountId, transactionId), record = initial.record;
  if (record.state === 'aborted') {
    if (record.revision < 1 || cancellationToken(record, record.revision - 1) !== token) throw new Error('方案状态已变化，请重新查看');
    return { cancelled: true, alreadyCancelled: true };
  }
  if (!canDiscard(initial.status) || application.activeId(accountId) !== transactionId || cancellationToken(record) !== token)
    throw new Error('方案状态已变化，请重新查看');
  const targetRole = record.basis.preview.roleKey;
  if (roleKey !== null && roleKey !== targetRole) throw new Error('当前角色与方案不一致，请先切回对应角色');
  const lease = leases.acquire({ accountId, roleKey: targetRole, mode: 'managed' });
  try {
    return withFileLock(developmentBudgetFile(accountId, transactionId), () => {
      const current = application.inspect(accountId, transactionId);
      if (!canDiscard(current.status) || application.activeId(accountId) !== transactionId || cancellationToken(current.record) !== token ||
          current.record.revision !== record.revision || current.record.digest !== record.digest) throw new Error('方案状态已变化，请重新查看');
      const budget = budgetFactory(accountId, transactionId);
      if (budget.find() || budget.active() || budget.legacyStatus(targetRole).blocked) throw new Error('存在关联预算或待确认操作，不能丢弃');
      application.abort(accountId, transactionId, { consent: true, expectedRevision: record.revision, expectedDigest: record.digest,
        assertCurrent: () => isManagedExecutionLease(lease, accountId, targetRole) });
      return { cancelled: true, alreadyCancelled: false };
    });
  } finally { lease.release(); }
}

// Restore only the exact prior settings; never send a game action. An unapproved
// budget draft is durably voided before the settings are restored.
export function restoreDevelopmentConfiguration({ accountId, roleKey = null, transactionId, restoreId, token, application,
  budgetFactory = (id, plan) => createDevelopmentBudget(id, plan), leases = createDevelopmentExecutionLeases() }) {
  const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
  if (!uuid(transactionId) || !uuid(restoreId) || typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw new Error('方案状态无效，请重新查看');
  const initial = application.inspect(accountId, transactionId), record = initial.record;
  const initialBudget = budgetFactory(accountId, transactionId).find();
  if (restoreIdentifier(record) !== restoreId || restorationToken(record, restoreId, initialBudget) !== token) throw new Error('方案状态已变化，请重新查看');
  if (record.state === 'restored') {
    if (initial.status !== 'restored') throw new Error('恢复后的配置已变化，请重新查看');
    return { restored: true, alreadyRestored: true };
  }
  if (!canRestore(initial.status) || application.activeId(accountId) !== transactionId) throw new Error('方案状态已变化，请重新查看');
  const targetRole = record.basis.preview.roleKey;
  if (roleKey !== null && roleKey !== targetRole) throw new Error('当前角色与方案不一致，请先切回对应角色');
  const lease = leases.acquire({ accountId, roleKey: targetRole, mode: 'managed' });
  try {
    return withFileLock(developmentBudgetFile(accountId, transactionId), () => {
      let current = application.inspect(accountId, transactionId);
      const budget = budgetFactory(accountId, transactionId), linked = budget.find();
      if (current.record.state === 'restored' && current.status === 'restored' && restoreIdentifier(current.record) === restoreId && restorationToken(current.record, restoreId, linked) === token)
        return { restored: true, alreadyRestored: true };
      if (!canRestore(current.status) || application.activeId(accountId) !== transactionId || current.record.digest !== record.digest ||
          restoreIdentifier(current.record) !== restoreId || restorationToken(current.record, restoreId, linked) !== token) throw new Error('方案状态已变化，请重新查看');
      if (!restorableBudget(linked) || budget.active() || budget.legacyStatus(targetRole).blocked) throw new Error('存在运行或待确认预算，不能恢复配置');
      if (!isManagedExecutionLease(lease, accountId, targetRole)) throw new Error('账号执行保护已变化');
      if (current.status === 'needs_recovery') {
        // The settings were atomically written but the application journal did
        // not finish. Finalize that receipt under the same lease before restore.
        application.apply(accountId, transactionId, { assertCurrent: () => isManagedExecutionLease(lease, accountId, targetRole) });
        current = application.inspect(accountId, transactionId);
        if (current.status !== 'applied' || current.record.digest !== record.digest || restorationToken(current.record, restoreId, linked) !== token)
          throw new Error('方案状态已变化，请重新查看');
      }
      if (linked?.state === 'draft') budget.voidDraft({ digest: linked.digest, consent: true });
      application.restore(accountId, transactionId, { consent: true, restoreId,
        assertCurrent: () => isManagedExecutionLease(lease, accountId, targetRole) });
      return { restored: true, alreadyRestored: false };
    });
  } finally { lease.release(); }
}
