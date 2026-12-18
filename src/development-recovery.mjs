// Read-only account-scoped status for an interrupted development transaction.
// This is not evidence that an action was sent, rejected, or completed.
import { createDevelopmentBudget } from './development-budget.mjs';

export function readDevelopmentRecovery({ accountId, roleKey = null, application, budgetFactory = (id, plan) => createDevelopmentBudget(id, plan) }) {
  const result = (state, message, role = 'unknown', pending = null) => ({ schemaVersion: 1, accountId, state, role, message, pending });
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
    if (inspected && ['prepared', 'not_written', 'expired'].includes(inspected.status))
      return result('review', '方案准备或应用尚未完成，请先核对配置状态。', role);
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
