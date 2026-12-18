// Read-only, one-level estimates for an already selected team. Costs share a
// simulated stock pool; no skill action or spending permission is granted.
import { skillLevelMinStar } from './heroes.mjs';

const fresh = (group, now) => group?.status === 'fresh' && Number.isSafeInteger(group.expiresAt) && group.expiresAt > now;
const natural = value => Number.isSafeInteger(value) && value >= 0;

export function recommendHeroSkills(profile, config, candidate, now = Date.now(), materialBasis = null) {
  const result = { state: 'waiting', message: '更新英雄和库存资料后，可查看技能培养参考。', suggestions: [], shortages: [], locked: [], warnings: [] };
  const groups = profile?.snapshot?.groups, heroes = groups?.heroes?.data?.heroes, items = groups?.inventory?.data?.items;
  if (!fresh(groups?.heroes, now) || !fresh(groups?.inventory, now) || !Array.isArray(heroes) || !Array.isArray(items) ||
      !Array.isArray(candidate?.heroes) || !candidate.heroes.length) return result;
  const ids = candidate.heroes.map(hero => hero?.heroId);
  if (ids.some(id => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length ||
      heroes.some(hero => !hero || typeof hero.heroId !== 'string' || !hero.heroId) || new Set(heroes.map(hero => hero.heroId)).size !== heroes.length) {
    result.message = '队伍或英雄资料不完整，请重新读取。'; return result;
  }
  const heroRows = config?.tables?.HeroCfg?.data, stars = config?.tables?.HeroStarCfg?.data, skills = config?.tables?.HeroSkillUpCfg?.data;
  if (!Array.isArray(heroRows) || !Array.isArray(stars) || !stars.length || stars.length > 1000 || !Array.isArray(skills) ||
      Array.from(heroRows).some(row => typeof row?.id !== 'string' || !row.id) ||
      new Set(heroRows.map(row => row.id)).size !== heroRows.length ||
      Array.from(stars).some((row, index) => !natural(row?.star) || !Array.isArray(row.maxSkillLevel) ||
        index > 0 && row.star <= stars[index - 1].star) ||
      Array.from(skills).some(row => typeof row?.quality !== 'string' || !natural(row.level)) ||
      new Set(skills.map(row => row.quality + ':' + row.level)).size !== skills.length) {
    result.message = '技能升级配置不完整，暂不能估算。'; return result;
  }
  const roster = new Map(heroes.map(hero => [hero.heroId, hero]));
  const configured = new Map(heroRows.map(row => [row.id, row]));
  const selected = ids.map(id => roster.get(id));
  if (selected.some(hero => !hero || !configured.has(hero.heroId))) { result.message = '队员资料不完整，请重新读取。'; return result; }
  const counts = new Map(), duplicateItems = new Set();
  for (const item of items) {
    if (typeof item?.itemId !== 'string' || !item.itemId) continue;
    if (counts.has(item.itemId)) duplicateItems.add(item.itemId);
    const valid = typeof item.quantity === 'string' && /^\d{1,40}$/.test(item.quantity);
    counts.set(item.itemId, valid ? BigInt(item.quantity) : null);
  }
  for (const id of duplicateItems) counts.set(id, null);
  const itemRows = config?.tables?.ItemCfg?.data, names = new Map(Array.isArray(itemRows) ? itemRows.map(item => [item?.id, item?.show_name]) : []);
  const remaining = new Map(counts), warn = message => { if (!result.warnings.includes(message)) result.warnings.push(message); };
  const basisKnown = materialBasis && typeof materialBasis.allBlocked === 'boolean' && Array.isArray(materialBasis.blockedIds) &&
    materialBasis.blockedIds.every(id => typeof id === 'string' && id) && new Set(materialBasis.blockedIds).size === materialBasis.blockedIds.length;
  const blockedIds = new Set(basisKnown ? materialBasis.blockedIds : []);
  const maxSlots = Math.min(32, Math.max(0, ...selected.map(hero => Array.isArray(hero.skillLevels) ? hero.skillLevels.length : 0)));
  for (const hero of selected) if (!natural(hero.star) || !Array.isArray(hero.skillLevels) || hero.skillLevels.length > 32 ||
      hero.skillLevels.some(level => !natural(level)) || typeof configured.get(hero.heroId)?.quality !== 'string')
    warn('部分队员的星级、品质或技能等级未知，未纳入技能估算。');
  for (let slot = 0; slot < maxSlots; slot++) for (const hero of selected) {
    const cfg = configured.get(hero.heroId), levels = hero.skillLevels;
    if (!natural(hero.star) || !Array.isArray(levels) || levels.length > 32 || levels.some(level => !natural(level)) || typeof cfg?.quality !== 'string') continue;
    const from = levels[slot];
    if (from === undefined || from === 0) continue;
    // Shorter arrays in HeroStarCfg mean this slot has no unlocked level at that star.
    const caps = stars.map(row => slot >= row.maxSkillLevel.length ? 0 : row.maxSkillLevel[slot]);
    if (caps.some(cap => !natural(cap)) || caps.some((cap, index) => index && cap < caps[index - 1])) {
      warn('部分技能上限规则不完整，未纳入估算。'); continue;
    }
    const cap = caps[caps.length - 1];
    if (from >= cap) continue;
    const to = from + 1, neededStar = skillLevelMinStar(config, slot, to);
    const skillName = typeof cfg.skillNames?.[slot] === 'string' && cfg.skillNames[slot] ? cfg.skillNames[slot] : '技能 ' + (slot + 1);
    if (!natural(neededStar)) { warn('部分技能开放条件尚未确认。'); continue; }
    if (hero.star < neededStar) {
      result.locked.push({ heroId: hero.heroId, name: hero.name || hero.heroId, skillName, slot: slot + 1, from, to, currentStar: hero.star, neededStar });
      continue;
    }
    const row = skills.find(item => item.quality === cfg.quality && item.level === to), cost = row?.costArr?.[slot];
    if (!Array.isArray(cost) || cost.length !== 2 || typeof cost[0] !== 'string' || !cost[0] || !natural(cost[1]) || cost[1] < 1) {
      warn('部分技能材料规则不完整，未纳入估算。'); continue;
    }
    const [itemId, amount] = cost, have = remaining.get(itemId);
    if (!basisKnown) { warn('本次会话的待确认材料状态未知，暂不估算可用材料。'); continue; }
    if (materialBasis.allBlocked || blockedIds.has(itemId)) { result.pendingMaterials = true; warn('相关材料存在待确认消费，核对后再估算。'); continue; }
    if (typeof have !== 'bigint') { warn('部分技能材料库存未知或重复，请更新库存后核对。'); continue; }
    const itemName = typeof names.get(itemId) === 'string' && names.get(itemId) ? names.get(itemId) : itemId;
    const step = { heroId: hero.heroId, name: hero.name || hero.heroId, skillName, slot: slot + 1, from, to,
      itemId, itemName, cost: amount, available: have.toString() };
    if (have < BigInt(amount)) result.shortages.push({ ...step, missing: (BigInt(amount) - have).toString() });
    else { result.suggestions.push(step); remaining.set(itemId, have - BigInt(amount)); }
  }
  result.state = result.suggestions.length ? 'ready' : result.shortages.length ? 'waiting_materials' : result.locked.length ? 'waiting_star' : 'waiting';
  result.message = result.suggestions.length ? '以下技能按槽位、队伍顺序估算下一等级，材料共用同一库存。'
    : result.shortages.length ? '部分已知技能材料不足，补足后可重新查看。'
      : result.locked.length ? '部分已知技能需要达到相应星级后才能升级。' : '当前未找到条件和材料均可核对的技能提升。';
  result.limitation = '仅依据已知等级和配置，不代表实战最优；与等级培养分别估算。' + (basisKnown
    ? '生成建议时已排除本次会话已知待确认材料，但状态可能变化；'
    : '本次会话的待确认材料状态未知；') + '保留量和其他来源的占用未计入，实际使用前须重新核对。';
  return result;
}
