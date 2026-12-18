// Read-only account-scoped status for an interrupted development transaction.
// This is not evidence that an action was sent, rejected, or completed.
import { createHash } from 'node:crypto';
import { createDevelopmentBudget, developmentBudgetFile } from './development-budget.mjs';
import { createDevelopmentExecutionLeases, isManagedExecutionLease } from './development-execution-lease.mjs';
import { withFileLock } from './json-store.mjs';

const cancellationToken = (record, revision = record.revision) => createHash('sha256').update(JSON.stringify([
  'cancel-unapplied-v1', record.basis.accountId, record.basis.transactionId, record.digest, revision,
])).digest('hex');
const canDiscard = status => ['prepared', 'not_written', 'expired'].includes(status);

export function readDevelopmentRecovery({ accountId, roleKey = null, application, budgetFactory = (id, plan) => createDevelopmentBudget(id, plan) }) {
  const result = (state, message, role = 'unknown', pending = null, cancel = null) => ({ schemaVersion: 1, accountId, state, role, message, pending, cancel });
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
        { hero: name, from: step.from, to: step.to, experience: step.exp });
    }
    if (inspected && ['configuration_changed', 'needs_recovery', 'restore_needs_recovery', 'restore_not_written'].includes(inspected.status))
      return result('review', '方案应用或恢复尚需核对，当前不会自动继续。', role);
    if (inspected && canDiscard(inspected.status)) {
      const blocked = budgetFactory(accountId, 'recovery-view').legacyStatus(recordedRole).blocked;
      if (!active && !linked && !blocked) return result('review', '方案尚未应用；你可以确认后丢弃，不会修改设置或游戏。', role, null,
        { transactionId: appId, token: cancellationToken(inspected.record) });
      return result('review', '方案准备或应用尚未完成，请先核对配置状态。', role);
    }
    if (inspected || budget)
      return result('review', '存在未结束的方案或预算记录，请先核对状态，不能据此认定托管正在运行。', role);
    if (application.legacyStatus(accountId, roleKey).blocked)
      return result('review', '当前账号或角色可能有关联的未结束方案，请检查对应账号。', role);
    return result('none', '当前没有发现未结束的发展方案。');
  } catch {
    // Corrupt, missing or changing records are never treated as a clean state.
    return result('unavailable', '方案状态暂时无法核对，请稍后重试。');
  }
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
