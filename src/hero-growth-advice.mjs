import { HERO_EXP_ITEM, planHeroes } from './heroes.mjs';

// Level-only simulation. It is not an authorization or an executable budget.
export function recommendHeroLevels(profile, config, candidate, basis = null) {
  const result = { state: 'waiting', message: '', steps: [], warnings: [] };
  const groups = profile?.snapshot?.groups, inventory = groups?.inventory;
  if (!candidate?.heroes?.length) { result.message = '先生成主线阵容，再查看培养建议。'; return result; }
  if (inventory?.status !== 'fresh' || !Array.isArray(inventory.data?.items)) {
    result.message = '请先更新库存，才能估算培养消耗。'; return result;
  }
  if (!basis || !Number.isSafeInteger(basis.reserve) || basis.reserve < 0 || typeof basis.pending !== 'boolean') {
    result.message = '经验保留量或待确认记录暂不可核对，请检查当前账号设置。'; return result;
  }
  if (basis.pending) { result.message = '有英雄经验消费尚待确认，请先核对后再估算。'; return result; }
  const playerLevel = profile?.identity?.level;
  const upgrades = config?.tables?.HeroUpgradeCfg?.data;
  if (!Number.isSafeInteger(playerLevel) || playerLevel < 1 || !Array.isArray(upgrades) || !upgrades.length || upgrades.length > 1000 ||
      upgrades.some(row => !Number.isSafeInteger(row.level) || row.level < 1 || !Number.isSafeInteger(row.reqPlayerLv) || row.reqPlayerLv < 0 || !Number.isSafeInteger(row.exp) || row.exp < 0) ||
      upgrades.some((row, index) => index > 0 && row.level <= upgrades[index - 1].level)) {
    result.message = '角色等级或英雄升级规则不完整，暂不能估算。'; return result;
  }
  const exp = inventory.data.items.find(item => item.itemId === HERO_EXP_ITEM);
  if (!exp || typeof exp.quantity !== 'string' || !/^\d+$/.test(exp.quantity) || BigInt(exp.quantity) > BigInt(Number.MAX_SAFE_INTEGER)) {
    result.message = '英雄经验库存未能确认，请更新库存后再估算。'; return result;
  }
  const roster = new Map((groups.heroes?.data?.heroes ?? []).map(hero => [hero.heroId, hero]));
  const chosen = candidate.heroes.map(hero => roster.get(hero.heroId)).filter(hero => hero && Number.isSafeInteger(hero.level) && hero.level > 0);
  if (chosen.length !== candidate.heroes.length) result.warnings.push('部分队员的等级未知，未纳入估算。');
  if (!chosen.length) { result.message = '队员等级尚未确认，请更新英雄资料。'; return result; }
  const settings = { heroes: { enabled: true, level: true, star: false, skill: false, universal: false, heroIds: chosen.map(hero => hero.heroId), keepExp: basis.reserve } };
  const plan = planHeroes({ config, heroes: chosen, itemNum: id => id === HERO_EXP_ITEM ? Number(exp.quantity) : 0, playerLevel, settings });
  result.steps = plan.steps.filter(step => step.kind === 'level').map(step => ({ heroId: step.heroId,
    name: roster.get(step.heroId)?.name || step.heroId, from: step.from, to: step.to, exp: step.exp }));
  result.inventory = exp.quantity;
  result.reserve = basis.reserve;
  result.settingsRevision = basis.revision;
  result.total = result.steps.reduce((sum, step) => sum + step.exp, 0);
  result.warnings.push('本估算按队员顺序共享经验库存，并计入读取时的配置保留量；当前会话未发现待确认经验消费，实际执行前仍需重新核对。');
  result.warnings.push('角色等级为会话上次同步值，实际执行前需重新核对。');
  result.state = result.steps.length ? 'ready' : 'waiting_materials';
  result.message = result.steps.length ? '按当前经验库存和读取时的配置保留量估算，可按以下顺序提升等级。' : '当前经验或等级条件下没有可确认的升级步骤。';
  return result;
}
