// Pure association of separately observed snapshots. This never equips or spends.
const types = ['武器', '防具', '饰品'];
const natural = value => Number.isSafeInteger(value) && value >= 0;
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 160;
const uid = value => typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= (1n << 63n) - 1n;
const waiting = message => ({ state: 'waiting', message, suggestions: [], gaps: [] });

export function recommendTeamEquipment(profile, candidate, now = Date.now()) {
  const groups = profile?.snapshot?.groups, heroes = groups?.heroes, equipment = groups?.equipment;
  if (equipment?.status === 'locked') return { ...waiting('上次读取时英雄装备尚未开放，请核对当前等级。'), state: 'locked' };
  if (!natural(now) || heroes?.status !== 'fresh' || equipment?.status !== 'fresh' ||
      !natural(heroes.expiresAt) || !natural(equipment.expiresAt) || heroes.expiresAt <= now || equipment.expiresAt <= now ||
      !natural(heroes.readAt) || !natural(equipment.readAt)) return waiting('更新英雄和装备资料后，可查看队伍的装备空位。');
  const roster = heroes.data?.heroes, items = equipment.data?.items, team = candidate?.heroes;
  if (!Array.isArray(roster) || roster.length > 10000 || heroes.data.count !== roster.length ||
      !Array.isArray(items) || items.length > 10000 || equipment.data.count !== items.length ||
      !Array.isArray(team) || !team.length || team.length > 100 ||
      roster.some(hero => !text(hero?.heroId)) || new Set(roster.map(hero => hero.heroId)).size !== roster.length ||
      team.some(hero => !text(hero?.heroId)) || new Set(team.map(hero => hero.heroId)).size !== team.length ||
      items.some(item => !uid(item?.uid) || !text(item.equipId)) || new Set(items.map(item => item.uid)).size !== items.length)
    return waiting('英雄或装备资料不完整，请重新读取后核对。');
  const byHero = new Map(roster.map(hero => [hero.heroId, hero])), byUid = new Map(items.map(item => [item.uid, item]));
  if (team.some(hero => !byHero.has(hero.heroId))) return waiting('队员不在已读取的英雄名单中，请重新查看。');
  const owners = new Map(); let unknownOwners = false;
  for (const hero of roster) {
    if (hero.equipmentUids === null || hero.equipmentUids === undefined) { unknownOwners = true; continue; }
    if (!Array.isArray(hero.equipmentUids) || hero.equipmentUids.length > 100) return waiting('英雄穿戴资料不完整，请重新读取。');
    for (const id of hero.equipmentUids) {
      if (!uid(id) || owners.has(id) || !byUid.has(id)) return waiting('英雄穿戴与装备清单不一致，请重新读取后核对。');
      owners.set(id, hero.heroId);
    }
  }
  const gaps = []; let unknownSlots = false;
  for (const member of team) {
    const hero = byHero.get(member.heroId);
    if (!Array.isArray(hero.equipmentUids)) { unknownSlots = true; continue; }
    const worn = hero.equipmentUids.map(id => byUid.get(id)), known = worn.every(item => types.includes(item?.type));
    if (!known || new Set(worn.map(item => item.type)).size !== worn.length) { unknownSlots = true; continue; }
    for (const slot of types) if (!worn.some(item => item.type === slot))
      gaps.push({ heroId: hero.heroId, heroName: text(hero.name) ? hero.name : hero.heroId, slot });
  }
  const eligible = unknownOwners ? [] : items.filter(item => !owners.has(item.uid) && types.includes(item.type) &&
    natural(item.qualityIndex) && natural(item.star) && natural(item.level));
  eligible.sort((a, b) => b.qualityIndex - a.qualityIndex || b.star - a.star || b.level - a.level || a.uid.localeCompare(b.uid));
  const suggestions = [];
  for (const gap of gaps) {
    const index = eligible.findIndex(item => item.type === gap.slot);
    if (index < 0) continue;
    const [item] = eligible.splice(index, 1);
    suggestions.push({ ...gap, uid: item.uid, equipId: item.equipId, name: text(item.name) ? item.name : item.equipId,
      qualityIndex: item.qualityIndex, star: item.star, level: item.level });
  }
  const partial = unknownOwners || unknownSlots;
  const message = unknownOwners ? '部分英雄穿戴尚未确认，不能判断装备是否空闲。'
    : unknownSlots ? '部分队员的装备类型或槽位尚未确认，已跳过这些队员。'
    : gaps.length ? (suggestions.length ? '发现 ' + gaps.length + ' 个空位，其中 ' + suggestions.length + ' 项有可核对候选。'
      : '发现 ' + gaps.length + ' 个空位，已读取且可识别的装备中暂无候选。')
      : '已读取的队员装备槽位均有记录。';
  return { state: partial ? 'partial' : 'ready', message, gaps, suggestions,
    heroReadAt: heroes.readAt, equipmentReadAt: equipment.readAt, expiresAt: Math.min(heroes.expiresAt, equipment.expiresAt),
    note: '英雄和装备分开读取；请先核对归属、锁定和职业适配。候选按队伍顺序及已知品质、星级、等级排序，不代表实战最优，不会自动穿戴。' };
}
