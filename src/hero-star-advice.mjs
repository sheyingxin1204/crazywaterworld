// Read-only next-star estimates using only the hero's own fragments. Skill
// unlocks come from the separately checked skill estimate, not battle claims.
import { skillLevelMinStar } from './heroes.mjs';
const fresh = (group, now) => group?.status === 'fresh' && Number.isSafeInteger(group.expiresAt) && group.expiresAt > now;
const natural = value => Number.isSafeInteger(value) && value >= 0;
const fields = { BLUE: 'consumeBlue', PURPLE: 'consumePur', ORANGE: 'consumeOra', RED: 'consumeRed' };

export function recommendHeroStars(profile, config, candidate, skillAdvice, materialBasis, now = Date.now()) {
  const result = { state: 'waiting', message: '更新英雄和库存后可查看升星材料参考。', options: [], warnings: [] };
  const groups = profile?.snapshot?.groups, heroes = groups?.heroes?.data?.heroes, items = groups?.inventory?.data?.items;
  if (!fresh(groups?.heroes, now) || !fresh(groups?.inventory, now) || !Array.isArray(heroes) || !Array.isArray(items) ||
      !Array.isArray(candidate?.heroes) || !candidate.heroes.length) return result;
  const ids = candidate.heroes.map(hero => hero?.heroId), heroRows = config?.tables?.HeroCfg?.data, stars = config?.tables?.HeroStarCfg?.data;
  if (ids.some(id => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length ||
      heroes.some(hero => !hero || typeof hero.heroId !== 'string' || !hero.heroId) || new Set(heroes.map(hero => hero.heroId)).size !== heroes.length ||
      !Array.isArray(heroRows) || Array.from(heroRows).some(row => typeof row?.id !== 'string' || !row.id) ||
      new Set(heroRows.map(row => row.id)).size !== heroRows.length || !Array.isArray(stars) || !stars.length || stars.length > 1000 ||
      Array.from(stars).some((row, index) => !natural(row?.star) || index > 0 && row.star <= stars[index - 1].star)) {
    result.message = '队伍或升星配置不完整，请重新读取。'; return result;
  }
  const roster = new Map(heroes.map(hero => [hero.heroId, hero])), cfg = new Map(heroRows.map(row => [row.id, row]));
  const selected = ids.map(id => roster.get(id));
  if (selected.some(hero => !hero || !cfg.has(hero.heroId))) { result.message = '队员资料不完整，请重新读取。'; return result; }
  const basisKnown = materialBasis && typeof materialBasis.allBlocked === 'boolean' && Array.isArray(materialBasis.blockedIds) &&
    materialBasis.blockedIds.every(id => typeof id === 'string' && id) && new Set(materialBasis.blockedIds).size === materialBasis.blockedIds.length;
  const blockedIds = new Set(basisKnown ? materialBasis.blockedIds : []), counts = new Map(), duplicates = new Set();
  for (const item of items) {
    if (typeof item?.itemId !== 'string' || !item.itemId) continue;
    if (counts.has(item.itemId)) duplicates.add(item.itemId);
    counts.set(item.itemId, typeof item.quantity === 'string' && /^\d{1,40}$/.test(item.quantity) ? BigInt(item.quantity) : null);
  }
  for (const id of duplicates) counts.set(id, null);
  const itemRows = config?.tables?.ItemCfg?.data, names = new Map(Array.isArray(itemRows) ? itemRows.map(row => [row?.id, row?.show_name]) : []);
  const activityGroup = groups.activities, activity = activityGroup?.data?.heroStar;
  const eventHeroes = activity?.heroes, eventNext = activity?.next;
  // Only add an explanatory hint when both independent snapshots agree and
  // one next-star step reaches the event threshold; this never authorizes it.
  const eventUsable = fresh(activityGroup, now) && activityGroup.data?.heroStarStatus === 'fresh' &&
    natural(activity?.claimedStage) && Number.isSafeInteger(activity?.expiresAt) && activity.expiresAt > now &&
    natural(eventNext?.stage) && eventNext.stage > activity.claimedStage && Array.isArray(eventNext.stars) &&
    eventNext.stars.length === 2 && eventNext.stars.every(natural) && Array.isArray(eventHeroes) && eventHeroes.length === 2 &&
    eventHeroes.every(hero => typeof hero?.id === 'string' && hero.id && hero.owned === true && natural(hero.star) && roster.get(hero.id)?.star === hero.star) &&
    eventHeroes[0].id !== eventHeroes[1].id;
  const locks = Array.isArray(skillAdvice?.locked) ? skillAdvice.locked : [];
  const warn = message => { if (!result.warnings.includes(message)) result.warnings.push(message); };
  for (const [index, hero] of selected.entries()) {
    const heroCfg = cfg.get(hero.heroId), field = Object.hasOwn(fields, heroCfg?.quality) ? fields[heroCfg.quality] : null;
    if (!natural(hero.star) || !field) { warn('部分队员的星级或品质未知，未纳入升星参考。'); continue; }
    if (hero.star >= stars[stars.length - 1].star) continue;
    const target = hero.star + 1, row = stars.find(item => item.star === target), cost = row?.[field];
    if (!Number.isSafeInteger(cost) || cost <= 0) { warn('部分升星费用尚未确认，未纳入参考。'); continue; }
    const itemId = hero.heroId + '碎片', itemName = typeof names.get(itemId) === 'string' && names.get(itemId) ? names.get(itemId) : itemId;
    const unlocks = locks.filter(lock => lock?.heroId === hero.heroId && lock.currentStar === hero.star && lock.neededStar === target &&
      Number.isSafeInteger(lock.slot) && lock.slot > 0 && Array.isArray(hero.skillLevels) && hero.skillLevels[lock.slot - 1] === lock.from &&
      Number.isSafeInteger(lock.from) && lock.from > 0 && lock.to === lock.from + 1 &&
      skillLevelMinStar(config, lock.slot - 1, lock.to) === target)
      .map(lock => typeof heroCfg.skillNames?.[lock.slot - 1] === 'string' && heroCfg.skillNames[lock.slot - 1]
        ? heroCfg.skillNames[lock.slot - 1] : '技能 ' + lock.slot);
    const available = counts.get(itemId);
    let status = 'unknown', reason = '';
    if (!basisKnown) reason = '待确认材料状态未知。';
    else if (materialBasis.allBlocked || blockedIds.has(itemId)) { result.pendingMaterials = true; reason = '相关材料存在待确认消费。'; }
    else if (typeof available !== 'bigint') reason = '专属碎片库存未知或重复。';
    else status = available >= BigInt(cost) ? 'covered' : 'shortage';
    let sources = [];
    try {
      const found = config?.materialSources?.(itemId);
      if (Array.isArray(found)) sources = [...new Set(found.filter(value => typeof value === 'string' && value.trim()).map(value => value.trim()))].slice(0, 5);
    } catch { /* Missing source data stays unknown. */ }
    let activityHint = null;
    if (eventUsable) {
      const actor = eventHeroes.findIndex(item => item.id === hero.heroId), partner = actor === 0 ? 1 : 0;
      if (actor >= 0 && hero.star < eventNext.stars[actor] && target >= eventNext.stars[actor] && eventHeroes[partner].star >= eventNext.stars[partner]) {
        activityHint = { stage: eventNext.stage, expiresAt: Math.min(activityGroup.expiresAt, activity.expiresAt) };
      }
    }
    result.options.push({ heroId: hero.heroId, name: hero.name || hero.heroId, from: hero.star, to: target, itemId, itemName, cost, sources, activityHint,
      status, reason, available: status === 'unknown' ? null : available.toString(),
      missing: status === 'shortage' ? (BigInt(cost) - available).toString() : null, unlocks: [...new Set(unlocks)], index });
  }
  result.options.sort((a, b) => Number(b.unlocks.length > 0) - Number(a.unlocks.length > 0) ||
    Number(b.status === 'covered') - Number(a.status === 'covered') || a.index - b.index);
  result.options = result.options.map(({ index, ...option }) => option);
  result.state = result.options.length ? 'ready' : 'waiting';
  result.message = result.options.length ? '优先展示下一星可满足已知技能星级门槛的队员；同类优先账面碎片足够者，再按队伍顺序排列。' : '当前没有可核对的下一星级。';
  result.limitation = '只估算英雄专属碎片，不使用万能碎片；其他来源占用、保留量、技能材料和实战收益未评估，实际操作前须重新核对。';
  return result;
}
