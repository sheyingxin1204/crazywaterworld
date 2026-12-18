// Read-only one-level equipment estimates. No plan or spending is authorized.
import { recommendTeamEquipment } from './team-equipment-advice.mjs';
const natural = value => Number.isSafeInteger(value) && value >= 0;
const integerText = value => typeof value === 'string' && /^(?:0|[1-9]\d{0,18})$/.test(value) && BigInt(value) <= (1n << 63n) - 1n;
const starValue = value => natural(value) ? value : typeof value === 'string' && /^(?:0|[1-9]\d*)$/.test(value) && natural(Number(value)) ? Number(value) : null;
const slots = ['武器', '防具', '饰品'];
const waiting = message => ({ state: 'waiting', message, suggestions: [], shortages: [], warnings: [] });
const uniqueIndex = (rows, keyFor) => {
  const result = new Map();
  for (const row of rows) {
    const key = keyFor(row);
    if (key === null) continue;
    result.set(key, result.has(key) ? null : row);
  }
  return result;
};

export function recommendEquipmentEnhancements(profile, config, candidate, materialBasis, now = Date.now()) {
  const gear = recommendTeamEquipment(profile, candidate, now), groups = profile?.snapshot?.groups, inventory = groups?.inventory;
  if (gear.state !== 'ready') return waiting('英雄装备归属或槽位尚未完整确认，暂不估算强化。');
  if (inventory?.status !== 'fresh' || !natural(inventory.expiresAt) || inventory.expiresAt <= now || !natural(inventory.readAt) ||
      !Array.isArray(inventory.data?.items) || inventory.data.items.length > 10000)
    return waiting('更新库存资料后，可估算装备强化消耗。');
  const basisKnown = materialBasis && typeof materialBasis.allBlocked === 'boolean' && Array.isArray(materialBasis.blockedIds) &&
    materialBasis.blockedIds.every(id => typeof id === 'string' && id) && new Set(materialBasis.blockedIds).size === materialBasis.blockedIds.length;
  if (!basisKnown) return waiting('本次会话的待确认材料状态未知，暂不估算强化。');
  if (materialBasis.allBlocked || materialBasis.blockedIds.includes('精铁')) return waiting('精铁存在待确认消费，请先核对后再估算。');
  const matches = inventory.data.items.filter(item => item?.itemId === '精铁');
  if (matches.length !== 1 || !integerText(matches[0].quantity)) return waiting('精铁库存未能确认，请更新库存后再估算。');
  const definitions = config?.tables?.EquipCfg?.data, caps = config?.tables?.EquipAttrCfg?.data, costs = config?.tables?.EquipUpDecomposeCfg?.data;
  if (!Array.isArray(definitions) || !Array.isArray(caps) || !Array.isArray(costs) || [definitions, caps, costs].some(rows => rows.length > 10000))
    return waiting('装备强化规则不完整，暂不能估算。');
  const definitionIndex = uniqueIndex(definitions, row => typeof row?.id === 'string' && row.id ? row.id : null);
  const capIndex = uniqueIndex(caps, row => typeof row?.id === 'string' && row.id && starValue(row.star) !== null
    ? JSON.stringify([row.id, starValue(row.star)]) : null);
  const costIndex = uniqueIndex(costs, row => natural(row?.level) ? row.level : null);
  const roster = new Map(groups.heroes.data.heroes.map(hero => [hero.heroId, hero]));
  const items = new Map(groups.equipment.data.items.map(item => [item.uid, item]));
  let remaining = BigInt(matches[0].quantity), unknownRules = 0, equipped = 0, atCap = 0;
  const suggestions = [], shortages = [];
  for (const member of candidate.heroes) {
    const hero = roster.get(member.heroId);
    const worn = hero.equipmentUids.map(id => items.get(id)).sort((a, b) => slots.indexOf(a.type) - slots.indexOf(b.type) || a.uid.localeCompare(b.uid));
    for (const item of worn) {
      equipped++;
      if (!natural(item.level) || !natural(item.star) || item.level >= Number.MAX_SAFE_INTEGER) { unknownRules++; continue; }
      const definition = definitionIndex.get(item.equipId), cap = capIndex.get(JSON.stringify([item.equipId, item.star]));
      if (!definition || definition.type !== item.type || !cap || !natural(cap.maxLv) || item.level > cap.maxLv) { unknownRules++; continue; }
      if (item.level === cap.maxLv) { atCap++; continue; }
      const next = item.level + 1, upgrade = costIndex.get(next);
      if (!upgrade || !natural(upgrade.upgradeCost)) { unknownRules++; continue; }
      const cost = upgrade.upgradeCost, step = { heroId: hero.heroId, heroName: hero.name || hero.heroId,
        uid: item.uid, name: item.name || item.equipId, slot: item.type, from: item.level, to: next, cost, available: remaining.toString() };
      if (remaining < BigInt(cost)) shortages.push({ ...step, missing: (BigInt(cost) - remaining).toString() });
      else { suggestions.push(step); remaining -= BigInt(cost); }
    }
  }
  const warnings = unknownRules ? ['部分装备的等级或强化规则不完整，已跳过。'] : [];
  const state = suggestions.length ? 'ready' : shortages.length ? 'waiting_materials' : 'waiting';
  const message = suggestions.length ? '按队伍和装备位置顺序估算，每件先提升一级，共用精铁库存。'
    : shortages.length ? '部分装备强化的精铁不足，补充后可重新查看。'
      : !equipped ? '队伍暂无已确认穿戴装备，可先查看空位参考。'
        : !unknownRules && atCap === equipped ? '已确认穿戴的装备均达到已知强化上限。' : '装备强化条件尚未完整确认。';
  return { state, message, suggestions, shortages, warnings, inventory: matches[0].quantity, inventoryReadAt: inventory.readAt,
    expiresAt: Math.min(gear.expiresAt, inventory.expiresAt),
    note: '已排除本次会话已知的待确认精铁消费；按读取时库存及已知规则估算，与其他培养分别计算，其他用途的保留量和占用未计入。实际费用、归属和效果需核对；不会自动强化，也不纳入等级培养方案。' };
}
