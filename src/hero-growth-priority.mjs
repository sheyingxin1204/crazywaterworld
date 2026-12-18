// A conservative ordering for an already selected mainline team. It does not
// claim that balancing levels is optimal in battle.
export const HERO_GROWTH_RULE_VERSION = 'lowest-level-v1';

export function determineHeroGrowthPriority(candidate, roster, configuredIds) {
  if (!Array.isArray(candidate?.heroes) || !candidate.heroes.length || !Array.isArray(roster) || !(configuredIds instanceof Set)) return null;
  const ids = candidate.heroes.map(hero => hero?.heroId);
  if (ids.some(id => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length) return null;
  const byId = new Map();
  for (const hero of roster) {
    if (!hero || typeof hero.heroId !== 'string' || !hero.heroId || byId.has(hero.heroId)) return null;
    byId.set(hero.heroId, hero);
  }
  const members = ids.map((id, index) => ({ id, index, hero: byId.get(id) }));
  if (members.some(({ id, hero }) => !configuredIds.has(id) || !Number.isSafeInteger(hero?.level) || hero.level < 1)) return null;
  members.sort((a, b) => a.hero.level - b.hero.level || a.index - b.index);
  const first = members[0], lowestTied = members.filter(item => item.hero.level === first.hero.level).length > 1;
  const name = typeof first.hero.name === 'string' && first.hero.name ? first.hero.name : first.id;
  return { ruleVersion: HERO_GROWTH_RULE_VERSION, heroIds: members.map(item => item.id),
    reason: members.length === 1 ? name + '是当前参考队伍的唯一队员。' : lowestTied ? '队伍中最低等级的队员并列，材料允许时按队伍原顺序先培养' + name + '。' : name + '是队伍中等级最低的队员，材料允许时先补充其等级。',
    limitation: '按此顺序逐人提升到当前上限或预算用尽，并非逐级均衡；未评估技能或实战收益。' };
}
