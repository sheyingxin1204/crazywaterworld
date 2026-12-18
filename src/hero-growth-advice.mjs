import { HERO_EXP_ITEM, planHeroes } from './heroes.mjs';
import { determineHeroGrowthPriority } from './hero-growth-priority.mjs';

// Level-only simulation. It is not an authorization or an executable budget.
export function recommendHeroLevels(profile, config, candidate, basis = null, maxExp = null) {
  const result = { state: 'waiting', message: '', steps: [], warnings: [] };
  const groups = profile?.snapshot?.groups, inventory = groups?.inventory;
  if (!Array.isArray(candidate?.heroes) || !candidate.heroes.length) { result.message = '先生成主线阵容，再查看培养建议。'; return result; }
  const candidateIds = candidate.heroes.map(hero => hero?.heroId);
  if (candidateIds.some(id => typeof id !== 'string' || !id) || new Set(candidateIds).size !== candidateIds.length) {
    result.message = '队伍数据不完整或存在重复，请重新读取。'; return result;
  }
  if (groups?.heroes?.status !== 'fresh' || !Number.isSafeInteger(groups.heroes.expiresAt) || groups.heroes.expiresAt <= Date.now()) {
    result.message = '请先更新英雄资料，才能估算培养顺序。'; return result;
  }
  if (inventory?.status !== 'fresh' || !Number.isSafeInteger(inventory.expiresAt) || inventory.expiresAt <= Date.now() || !Array.isArray(inventory.data?.items)) {
    result.message = '请先更新库存，才能估算培养消耗。'; return result;
  }
  if (!basis || !Number.isSafeInteger(basis.reserve) || basis.reserve < 0 || typeof basis.pending !== 'boolean') {
    result.message = '经验保留量或待确认记录暂不可核对，请检查当前账号设置。'; return result;
  }
  if (basis.pending) { result.blocker = 'pending_material'; result.message = basis.pendingReason === 'unknown_scope'
    ? '有材料消费尚待确认，影响范围未完全核实，请先核对后再估算。'
    : '有英雄经验消费尚待确认，请先核对后再估算。'; return result; }
  if (maxExp !== null && (!Number.isSafeInteger(maxExp) || maxExp < 0)) {
    result.message = '经验使用上限无效，请输入非负整数。'; return result;
  }
  const playerLevel = profile?.identity?.level;
  const upgrades = config?.tables?.HeroUpgradeCfg?.data;
  if (!Number.isSafeInteger(playerLevel) || playerLevel < 1 || !Array.isArray(upgrades) || !upgrades.length || upgrades.length > 1000 ||
      upgrades.some(row => !Number.isSafeInteger(row?.level) || row.level < 1 || !Number.isSafeInteger(row.reqPlayerLv) || row.reqPlayerLv < 0 || !Number.isSafeInteger(row.exp) || row.exp < 0) ||
      upgrades.some((row, index) => index > 0 && (row.level <= upgrades[index - 1].level || row.reqPlayerLv < upgrades[index - 1].reqPlayerLv))) {
    result.message = '角色等级或英雄升级规则不完整，暂不能估算。'; return result;
  }
  const experienceItems = inventory.data.items.filter(item => item?.itemId === HERO_EXP_ITEM);
  const exp = experienceItems[0];
  if (experienceItems.length !== 1 || typeof exp?.quantity !== 'string' || !/^\d{1,19}$/.test(exp.quantity) || BigInt(exp.quantity) > BigInt(Number.MAX_SAFE_INTEGER)) {
    result.message = '英雄经验库存未能确认，请更新库存后再估算。'; return result;
  }
  const rosterRows = groups.heroes?.data?.heroes ?? [];
  if (!Array.isArray(rosterRows) || rosterRows.some(hero => !hero || typeof hero.heroId !== 'string') ||
      new Set(rosterRows.map(hero => hero.heroId)).size !== rosterRows.length) {
    result.message = '英雄资料不完整或存在重复，请重新读取。'; return result;
  }
  const roster = new Map(rosterRows.map(hero => [hero.heroId, hero]));
  const chosen = candidate.heroes.map(hero => roster.get(hero?.heroId)).filter(hero => hero && Number.isSafeInteger(hero.level) && hero.level > 0);
  if (chosen.length !== candidate.heroes.length) result.warnings.push('部分队员的等级未知，未纳入估算。');
  if (!chosen.length) { result.message = '队员等级尚未确认，请更新英雄资料。'; return result; }
  const knownHeroIds = new Set((config.tables.HeroCfg?.data ?? []).map(hero => hero?.id));
  const eligible = chosen.filter(hero => knownHeroIds.has(hero.heroId));
  if (eligible.length !== chosen.length) result.warnings.push('部分队员的英雄配置未找到，未纳入估算。');
  if (!eligible.length) { result.message = '缺少队员的英雄配置，暂不能估算。'; return result; }
  const priority = determineHeroGrowthPriority(candidate, rosterRows, knownHeroIds);
  if (priority) {
    const order = new Map(priority.heroIds.map((id, index) => [id, index]));
    eligible.sort((a, b) => order.get(a.heroId) - order.get(b.heroId));
    result.priority = priority;
  } else result.warnings.push('队员资料不完整，无法确认完整的培养优先顺序。');
  const stock = Number(exp.quantity);
  const available = Math.max(0, stock - basis.reserve);
  const budget = maxExp === null ? available : Math.min(maxExp, available);
  const settings = { heroes: { enabled: true, level: true, star: false, skill: false, universal: false, heroIds: eligible.map(hero => hero.heroId), keepExp: stock - budget } };
  const plan = planHeroes({ config, heroes: eligible, itemNum: id => id === HERO_EXP_ITEM ? Number(exp.quantity) : 0, playerLevel, settings });
  result.steps = plan.steps.filter(step => step.kind === 'level').map(step => ({ heroId: step.heroId,
    name: roster.get(step.heroId)?.name || step.heroId, from: step.from, to: step.to, exp: step.exp }));
  if (result.priority && result.steps.length && result.steps[0].heroId !== result.priority.heroIds[0]) {
    result.priority.reason = `等级更低的队员本次没有可估算的升级，先展示${result.steps[0].name}；请核对升级条件和预算。`;
  }
  result.inventory = exp.quantity;
  result.reserve = basis.reserve;
  result.maxExp = maxExp;
  result.available = available;
  result.budget = budget;
  result.budgetLimited = maxExp !== null && maxExp < available;
  result.settingsRevision = basis.revision;
  result.total = result.steps.reduce((sum, step) => sum + step.exp, 0);
  result.warnings.push('本估算按所示顺序共享经验库存，并计入读取时的配置保留量；当前会话未发现待确认经验消费，实际执行前仍需重新核对。');
  result.warnings.push('角色等级为会话上次同步值，实际执行前需重新核对。');
  const remaining = Math.max(0, budget - result.total);
  const nextHero = eligible.find(hero => (result.steps.find(step => step.heroId === hero.heroId)?.to ?? hero.level) < plan.maxLevel);
  if (!nextHero && !result.steps.length && result.priority)
    result.priority.reason = '已知队员均达到当前等级上限，暂无等级培养优先项。';
  if (nextHero) {
    const currentLevel = result.steps.find(step => step.heroId === nextHero.heroId)?.to ?? nextHero.level;
    const next = upgrades.find(row => row.level === currentLevel + 1);
    if (next && next.reqPlayerLv <= playerLevel && next.exp > remaining) {
      result.shortage = { heroId: nextHero.heroId, name: nextHero.name || nextHero.heroId,
        nextLevel: next.level, needed: next.exp - remaining };
    } else result.warnings.push('下一等级的配置尚未完整确认。');
  }
  result.state = result.steps.length ? 'ready' : result.shortage ? 'waiting_materials' : 'waiting';
  result.message = result.steps.length ? '按当前经验库存和读取时的配置保留量估算，可按以下顺序提升等级。'
    : result.shortage ? (result.budgetLimited ? '本次预览的经验上限不足以继续升级。' : '经验暂时不足，补充后可继续培养。')
      : !nextHero && eligible.length === candidate.heroes.length ? '推荐队员已达到当前角色等级对应的升级上限。'
        : '部分升级条件尚未确认，请更新资料后查看。';
  return result;
}
