// Internal adapter for one authorized level step. It is not wired to the UI or
// scheduler. The caller must hold the account's normal execution queue and
// provide the live session, settings, and existing usage ledger. A readback is
// provisional; only the exclusive wrapper may commit after final verification.
import { randomUUID } from 'node:crypto';
import { createActionGuard, exactAutomationId } from './automation-policy.mjs';
import { guardRuntimeActions, validateRuntimeSettings } from './settings-runtime.mjs';
import { HERO_EXP_ITEM, runHeroPlan } from './heroes.mjs';
import { normalize } from './worlds.mjs';
import { isManagedExecutionLease } from './development-execution-lease.mjs';

export async function runDevelopmentLevelStep({ budget, client, protocol, config, player, getContext, getSettings, usageLedger, executionLease, operationId = null, allowMutate = false }) {
  if (allowMutate !== true || !budget || !client || typeof client.request !== 'function' || typeof client.sendWatch !== 'function' ||
      typeof getContext !== 'function' || typeof getSettings !== 'function' || !usageLedger ||
      ['reserve', 'confirm', 'cancel'].some(key => typeof usageLedger[key] !== 'function')) throw new Error('缺少明确授权或执行保护');
  const original = budget.read(), basis = original.basis;
  if (!isManagedExecutionLease(executionLease, basis?.accountId, basis?.roleKey)) throw new Error('缺少有效的账号角色执行租约');
  if (original.state !== 'authorized' || original.pending || !basis?.steps?.[original.cursor]) {
    return { status: original.pending ? 'pending' : original.state, message: '方案当前不能执行下一步。' };
  }
  if (operationId !== null && (typeof operationId !== 'string' || !/^[A-Za-z0-9:_-]{1,120}$/.test(operationId))) throw new Error('操作标识不合法');
  const expected = basis.steps[original.cursor], opId = operationId ?? randomUUID();
  let granted = false, readback = null, deferSettlement = false;
  const initial = getContext();
  if (!Number.isSafeInteger(initial?.generation) || initial.generation < 0 ||
      typeof initial.queueLease !== 'string' || !initial.queueLease || initial.queueLease.length > 128) throw new Error('无法确认连接代次或账号执行队列');
  const generation = initial.generation, queueLease = initial.queueLease;
  if (typeof client.isExclusiveOperation !== 'function' || client.isExclusiveOperation(queueLease) !== true)
    throw new Error('缺少有效的连接独占保护');
  const role = () => {
    const id = exactAutomationId(player?.playerId ?? player?.id), world = exactAutomationId(player?.worldId);
    return id && world ? id + '@' + world : null;
  };
  const ruleValid = () => {
    const rows = config?.tables?.HeroUpgradeCfg?.data;
    const matches = Array.isArray(rows) ? rows.filter(row => row.level === expected.to) : [];
    return matches.length === 1 && matches[0].exp === expected.exp && Number.isSafeInteger(matches[0].reqPlayerLv) && matches[0].reqPlayerLv >= 0 &&
      Number.isSafeInteger(player?.level) && matches[0].reqPlayerLv <= player.level;
  };
  const live = pending => {
    try {
      const context = getContext(), settings = getSettings(), pref = settings?.heroes;
      if (!isManagedExecutionLease(executionLease, basis.accountId, basis.roleKey) || !context || context.accountId !== basis.accountId || context.roleKey !== basis.roleKey || role() !== basis.roleKey ||
          context.client !== client || context.player !== player || context.generation !== generation || context.queueLease !== queueLease ||
          client.isExclusiveOperation(queueLease) !== true ||
          context.settingsRevision !== basis.settingsRevision || context.configVersion !== basis.configVersion || context.ruleVersion !== basis.ruleVersion ||
          context.running !== true || context.paused !== false || client.connected !== true ||
          settings?.loop?.heroes !== true || pref?.enabled !== true || pref.level !== true ||
          !Array.isArray(pref.heroIds) || !pref.heroIds.includes(expected.heroId) ||
          !Number.isSafeInteger(pref.keepExp) || pref.keepExp < basis.minReserve ||
          !Number.isSafeInteger(pref.targetLevel) || pref.targetLevel < 0 || pref.targetLevel && expected.to > pref.targetLevel || !ruleValid()) return false;
      const latest = budget.read();
      return latest.digest === original.digest && latest.state === 'authorized' && latest.cursor === original.cursor &&
        (pending ? latest.pending?.id === opId : latest.pending === null);
    } catch { return false; }
  };
  const assertLive = pending => { if (!live(pending)) throw new Error('方案、连接或设置已变化，停止执行'); };
  const guard = guardRuntimeActions(createActionGuard(client, getSettings, usageLedger, { player, enabled: () => !deferSettlement && live(granted) }), () => {
    assertLive(granted);
    validateRuntimeSettings(getSettings(), config);
  });
  const quiet = () => Array.isArray(client.pending) && client.pending.length === 0 && Array.isArray(client.watchers) && client.watchers.length === 0;
  const heroLevel = async pending => {
    assertLive(pending);
    if (!quiet() || !Number.isSafeInteger(client.sendOrder) || client.sendOrder < 0 || client.sendOrder >= Number.MAX_SAFE_INTEGER) throw new Error('存在其他在途请求，无法安全读取');
    const order = client.sendOrder;
    const reply = normalize(await client.request('AllHeroRequest', {}, 'AllHeroResponse'));
    assertLive(pending);
    if (!quiet() || client.sendOrder !== order + 1) throw new Error('读取期间发生其他请求，请重新检查');
    if (!Array.isArray(reply?.heroes) || reply.heroes.length > 10000 ||
        reply.heroes.some(hero => !hero || typeof hero.heroId !== 'string' || !hero.heroId) ||
        new Set(reply.heroes.map(hero => hero.heroId)).size !== reply.heroes.length) throw new Error('英雄资料不完整，停止执行');
    const hero = reply.heroes.find(row => row.heroId === expected.heroId);
    if (!Number.isSafeInteger(hero?.level) || hero.level < 1) throw new Error('无法确认目标英雄等级');
    return hero.level;
  };
  assertLive(false);
  if (!protocol?.HeroLevelUpRequest) throw new Error('英雄升级协议不可用');
  if (await heroLevel(false) !== expected.from) throw new Error('英雄等级已变化，请重新生成方案');
  let observedOrder = null;
  const step = { kind: 'level', heroId: expected.heroId, from: expected.from, to: expected.to,
    count: 1, exp: expected.exp, levelCosts: [expected.exp], costs: [{ id: HERO_EXP_ITEM, num: expected.exp }] };
  const beforeAction = async action => {
    let ticket, prepared = false;
    try {
      assertLive(false);
      ticket = await guard.before(action); prepared = true;
      if (await heroLevel(false) !== expected.from) throw new Error('英雄等级已变化，请重新生成方案');
      assertLive(false);
      if (!Number.isSafeInteger(client.sendOrder) || client.sendOrder < 0 || client.sendOrder >= Number.MAX_SAFE_INTEGER || !quiet()) throw new Error('存在其他在途请求或发送顺序不可用');
      observedOrder = client.sendOrder;
      const decision = budget.reserve({ id: opId, roleKey: basis.roleKey, settingsRevision: basis.settingsRevision,
        configVersion: basis.configVersion, ruleVersion: basis.ruleVersion, heroId: expected.heroId, level: expected.from, exp: expected.exp });
      if (!decision.sendAllowed) throw new Error('方案已有待确认操作或状态已变化');
      granted = true;
      return ticket;
    } catch (error) {
      if (prepared) await guard.cancel(action, ticket, { notSent: true, error });
      if (granted) budget.cancelUnsent({ id: opId, notSent: true });
      throw error;
    }
  };
  const beforeSend = () => {
    assertLive(true);
    if (client.sendOrder !== observedOrder || !quiet()) throw new Error('核对后发生其他请求，请重新检查');
  };
  const afterAction = async (action, ticket, outcome) => {
    if (!live(true)) {
      await guard.cancel(action, ticket, { notSent: false, error: new Error('发送后会话已变化') });
      return;
    }
    // Keep the shared material reservation until the exclusive transport has
    // been verified. A later guarded inventory read can reconcile it.
    deferSettlement = true;
    try { await guard.after(action, ticket, outcome); }
    finally { deferSettlement = false; }
    if (outcome?.ok !== true || !live(true)) return;
    try {
      if (await heroLevel(true) === expected.to && live(true)) readback = { id: opId, roleKey: basis.roleKey,
        heroId: expected.heroId, from: expected.from, to: expected.to };
    } catch { /* Keep the pending reservation when readback or persistence fails. */ }
  };
  const cancelAction = async (action, ticket, info) => {
    // The generic guard treats a prompt as a definite rejection, but this
    // protocol does not identify which request produced it. Keep the shared
    // material reservation unless this request is proven not to have sent.
    const guarded = info?.notSent !== true && info?.error?.prompt
      ? { ...info, error: new Error(info.error.message) } : info;
    await guard.cancel(action, ticket, guarded);
    if (info?.notSent === true && granted) budget.cancelUnsent({ id: opId, notSent: true });
  };
  const results = await runHeroPlan(client, protocol, { steps: [step] }, { allowMutate: true, config, player, getSettings,
    enabled: () => live(granted), beforeAction, beforeWatchSend: beforeSend, afterAction, cancelAction });
  const final = budget.read();
  if (final.pending?.id === opId) return readback
    ? { status: 'readback', message: '已读取到目标等级，仍需核对连接回执。', evidence: readback }
    : { status: 'pending', message: '操作结果待确认，已保留预算。' };
  if (final.cursor !== original.cursor || final.pending) return { status: 'pending', message: '预算状态已变化，请先核对。' };
  const reason = typeof results[0]?.error === 'string' ? results[0].error.slice(0, 200) : '';
  return { status: 'not_sent', message: reason ? '本次未发送：' + reason : '本次没有发送升级请求。' };
}

// The caller must supply independently verified, server-owned transport evidence.
// This wrapper is intentionally not connected to an HTTP route or scheduler.
export async function runDevelopmentLevelStepExclusive({ budget, client, player, getContext, getSettings, executionLease,
  priorTrafficVerified, postTrafficVerified, allowMutate = false, ...rest }) {
  if (allowMutate !== true || !budget || !client || typeof client.withExclusiveOperation !== 'function' ||
      typeof getContext !== 'function' || typeof getSettings !== 'function' ||
      typeof priorTrafficVerified !== 'function' || typeof postTrafficVerified !== 'function') throw new Error('缺少明确授权或回执核对');
  const original = budget.read(), basis = original.basis, initial = getContext();
  if (!isManagedExecutionLease(executionLease, basis?.accountId, basis?.roleKey)) throw new Error('缺少有效的账号角色执行租约');
  if (original.pending || original.state !== 'authorized') return { status: original.pending ? 'pending' : original.state, message: '方案当前不能执行下一步。' };
  if (!Number.isSafeInteger(initial?.generation) || initial.generation < 0) throw new Error('无法确认连接代次');
  const generation = initial.generation;
  const current = () => {
    try {
      const context = getContext(), latest = budget.read(), settings = getSettings(), pref = settings?.heroes;
      const id = exactAutomationId(player?.playerId ?? player?.id), world = exactAutomationId(player?.worldId);
      const step = basis.steps[original.cursor], rows = rest.config?.tables?.HeroUpgradeCfg?.data;
      const rules = Array.isArray(rows) ? rows.filter(row => row.level === step?.to) : [];
      return settings?.loop?.heroes === true && pref?.enabled === true && pref.level === true &&
        Array.isArray(pref.heroIds) && pref.heroIds.includes(step?.heroId) && Number.isSafeInteger(pref.keepExp) && pref.keepExp >= basis.minReserve &&
        Number.isSafeInteger(pref.targetLevel) && pref.targetLevel >= 0 && (!pref.targetLevel || step.to <= pref.targetLevel) &&
        rules.length === 1 && rules[0].exp === step.exp && Number.isSafeInteger(rules[0].reqPlayerLv) && rules[0].reqPlayerLv >= 0 &&
        Number.isSafeInteger(player?.level) && rules[0].reqPlayerLv <= player.level &&
        isManagedExecutionLease(executionLease, basis.accountId, basis.roleKey) && context?.accountId === basis.accountId &&
        context.roleKey === basis.roleKey && id && world && id + '@' + world === basis.roleKey && context.client === client && context.player === player &&
        context.generation === generation && context.settingsRevision === basis.settingsRevision && context.configVersion === basis.configVersion &&
        context.ruleVersion === basis.ruleVersion && context.running === true && context.paused === false && client.connected === true &&
        latest.digest === original.digest && latest.state === 'authorized' && latest.cursor === original.cursor;
    } catch { return false; }
  };
  if (!current()) throw new Error('账号连接或方案状态已变化');
  const observed = await client.withExclusiveOperation(async transportLease => {
    const scopedContext = () => ({ ...getContext(), queueLease: transportLease.id,
      running: current() && transportLease.isCurrent() });
    return runDevelopmentLevelStep({ ...rest, budget, client, player, getContext: scopedContext, getSettings, executionLease, allowMutate: true });
  }, { whileCurrent: current, priorTrafficVerified, postTrafficVerified, mayResumeQueued: () => false });
  if (observed.status !== 'readback') return observed;
  try {
    if (!current()) return { status: 'pending', message: '回执核对后账号或方案已变化，保留待确认预算。' };
    const final = budget.confirm({ ...observed.evidence, assertCurrent: current });
    return { status: 'confirmed', message: '已核对连接回执与升级结果；材料占用将在后续库存核对后释放。', spent: final.spent };
  } catch {
    return { status: 'pending', message: '未能完成结果确认，保留待确认预算。' };
  }
}
