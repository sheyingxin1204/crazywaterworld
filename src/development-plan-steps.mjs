import { determineHeroGrowthPriority } from './hero-growth-priority.mjs';

// Only call with a server-generated candidate, never with a client-supplied plan.
// This expands a checked level estimate into individually budgeted operations.
export function compileDevelopmentSteps({ profile, candidate, config, settingsRevision, now = Date.now() }) {
  const groups = profile?.snapshot?.groups, growth = candidate?.growth;
  if (!Number.isSafeInteger(now) || now < 0 || !Number.isSafeInteger(settingsRevision) || settingsRevision < 0 ||
      !['heroes', 'lineup', 'inventory'].every(key => groups?.[key]?.status === 'fresh' &&
        Number.isSafeInteger(groups[key].expiresAt) && groups[key].expiresAt > now)) throw new Error('角色资料已过期，请重新读取');
  if (!Number.isSafeInteger(profile?.identity?.level) || profile.identity.level < 1 ||
      !Array.isArray(candidate?.heroes) || !candidate.heroes.length || !Array.isArray(groups.heroes.data?.heroes) ||
      growth?.state !== 'ready' || !Array.isArray(growth.steps) || !growth.steps.length ||
      !Number.isSafeInteger(growth.total) || growth.total < 0 || !Number.isSafeInteger(growth.budget) || growth.budget < 0 ||
      !Number.isSafeInteger(growth.reserve) || growth.reserve < 0 || growth.settingsRevision !== settingsRevision) throw new Error('培养估算或设置版本尚未确认');
  const inventory = groups.inventory.data?.items;
  const experience = Array.isArray(inventory) ? inventory.filter(item => item.itemId === '英雄经验') : [];
  if (experience.length !== 1 || typeof experience[0].quantity !== 'string' || !/^\d{1,19}$/.test(experience[0].quantity) ||
      BigInt(experience[0].quantity) > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('英雄经验库存尚未确认');
  const available = Math.max(0, Number(experience[0].quantity) - growth.reserve);
  if (growth.budget > available || growth.total > growth.budget) throw new Error('培养估算超出库存或经验预算');
  const roster = groups.heroes.data.heroes;
  if (new Set(roster.map(hero => hero.heroId)).size !== roster.length ||
      new Set(candidate.heroes.map(hero => hero.heroId)).size !== candidate.heroes.length) throw new Error('英雄资料存在重复记录');
  const byId = new Map(roster.map(hero => [hero.heroId, hero]));
  const configured = new Set((config?.tables?.HeroCfg?.data ?? []).map(hero => hero.id));
  if (candidate.heroes.some(hero => typeof hero.heroId !== 'string' || !hero.heroId || !configured.has(hero.heroId) ||
      !Number.isSafeInteger(hero.level) || hero.level < 1 || byId.get(hero.heroId)?.level !== hero.level)) throw new Error('队伍英雄或等级尚未确认');
  const upgrades = config?.tables?.HeroUpgradeCfg?.data;
  if (!Array.isArray(upgrades) || !upgrades.length || upgrades.length > 1000 || upgrades.some((row, index) =>
      !Number.isSafeInteger(row.level) || row.level < 1 || !Number.isSafeInteger(row.reqPlayerLv) || row.reqPlayerLv < 0 ||
      !Number.isSafeInteger(row.exp) || row.exp < 0 || index > 0 &&
      (row.level <= upgrades[index - 1].level || row.reqPlayerLv < upgrades[index - 1].reqPlayerLv))) throw new Error('英雄升级规则不完整');
  const levels = new Map(upgrades.map(row => [row.level, row]));
  const priority = determineHeroGrowthPriority(candidate, roster, configured);
  if (!priority || growth.priority?.ruleVersion !== priority.ruleVersion ||
      !Array.isArray(growth.priority?.heroIds) || JSON.stringify(growth.priority.heroIds) !== JSON.stringify(priority.heroIds))
    throw new Error('培养优先顺序已变化，请重新估算');
  const order = new Map(priority.heroIds.map((heroId, index) => [heroId, index]));
  const candidateById = new Map(candidate.heroes.map(hero => [hero.heroId, hero]));
  const steps = [];
  let previous = -1, total = 0;
  for (const estimate of growth.steps) {
    const index = order.get(estimate.heroId), hero = candidateById.get(estimate.heroId);
    if (!Number.isSafeInteger(index) || index <= previous || !hero || estimate.from !== hero.level ||
        !Number.isSafeInteger(estimate.to) || estimate.to <= estimate.from || !Number.isSafeInteger(estimate.exp) || estimate.exp < 0 ||
        estimate.to - estimate.from > 1000) throw new Error('培养顺序或目标等级已变化');
    previous = index;
    let heroCost = 0;
    for (let level = estimate.from + 1; level <= estimate.to; level++) {
      const row = levels.get(level);
      if (!row || row.reqPlayerLv > profile.identity.level) throw new Error('培养等级的配置或角色门槛不满足');
      heroCost += row.exp; total += row.exp;
      if (!Number.isSafeInteger(heroCost) || !Number.isSafeInteger(total) || total > growth.budget || steps.length >= 1000) throw new Error('培养步骤超过经验预算或长度上限');
      steps.push({ heroId: hero.heroId, from: level - 1, to: level, exp: row.exp });
    }
    if (heroCost !== estimate.exp) throw new Error('培养费用已变化，请重新估算');
  }
  if (total !== growth.total) throw new Error('培养总费用已变化，请重新估算');
  return steps;
}
