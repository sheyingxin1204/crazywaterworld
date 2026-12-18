import assert from 'node:assert/strict';
import { recommendEquipmentEnhancements } from '../src/team-equipment-enhancement-advice.mjs';

const now = 100000, group = data => ({ status: 'fresh', readAt: now - 100, expiresAt: now + 1000, data });
const heroes = [{ heroId: 'a', name: '船长', equipmentUids: ['9007199254741001'] }, { heroId: 'b', name: '水手', equipmentUids: ['9007199254741002'] }];
const equipment = [
  { uid: '9007199254741001', equipId: 'blade', name: '船长武器', type: '武器', qualityIndex: 2, star: 1, level: 2 },
  { uid: '9007199254741002', equipId: 'blade', name: '水手武器', type: '武器', qualityIndex: 2, star: 1, level: 2 },
];
const profile = { snapshot: { groups: { heroes: group({ count: 2, heroes }), equipment: group({ count: 2, items: equipment }),
  inventory: group({ items: [{ itemId: '精铁', quantity: '7' }] }) } } };
const config = { tables: { EquipCfg: { data: [{ id: 'blade', type: '武器' }] },
  EquipAttrCfg: { data: [{ id: 'blade', star: '1', maxLv: 3 }] }, EquipUpDecomposeCfg: { data: [{ level: 3, upgradeCost: 5 }] } } };
const candidate = { heroes: [{ heroId: 'a' }, { heroId: 'b' }] }, basis = { allBlocked: false, blockedIds: [] }, original = JSON.stringify({ profile, config, candidate, basis });
const advice = recommendEquipmentEnhancements(profile, config, candidate, basis, now);
assert.equal(advice.state, 'ready'); assert.equal(advice.suggestions.length, 1); assert.equal(advice.shortages.length, 1); assert.equal(advice.inventory, '7');
assert.deepEqual([advice.suggestions[0].heroName, advice.suggestions[0].from, advice.suggestions[0].to, advice.suggestions[0].cost], ['船长', 2, 3, 5]);
assert.equal(advice.suggestions[0].uid, '9007199254741001'); assert.equal(advice.shortages[0].missing, '3');
assert.equal(advice.shortages[0].available, '2', '多件装备共享库存，不能重复使用');
assert.match(advice.note, /不会自动强化/); assert.match(advice.note, /未计入/);
assert.equal(JSON.stringify({ profile, config, candidate, basis }), original, '估算不能修改资料');
const huge = structuredClone(profile); huge.snapshot.groups.inventory.data.items[0].quantity = '9007199254740997';
const precise = recommendEquipmentEnhancements(huge, config, candidate, basis, now);
assert.equal(precise.suggestions[0].available, '9007199254740997'); assert.equal(precise.suggestions[1].available, '9007199254740992');
const blocked = recommendEquipmentEnhancements(profile, config, candidate, { allBlocked: false, blockedIds: ['精铁'] }, now);
assert.equal(blocked.state, 'waiting'); assert.match(blocked.message, /待确认/); assert.deepEqual(blocked.suggestions, []);
assert.equal(recommendEquipmentEnhancements(profile, config, candidate, null, now).state, 'waiting');
assert.equal(recommendEquipmentEnhancements(profile, config, candidate, { allBlocked: true, blockedIds: [] }, now).suggestions.length, 0, '范围未知的待确认消费必须阻断');
const unknown = structuredClone(profile); unknown.snapshot.groups.heroes.data.heroes[1].equipmentUids = null;
assert.match(recommendEquipmentEnhancements(unknown, config, candidate, basis, now).message, /归属/);
const stale = structuredClone(profile); stale.snapshot.groups.inventory.expiresAt = now;
assert.match(recommendEquipmentEnhancements(stale, config, candidate, basis, now).message, /库存/);
const duplicate = structuredClone(profile); duplicate.snapshot.groups.inventory.data.items.push({ itemId: '精铁', quantity: '20' });
assert.match(recommendEquipmentEnhancements(duplicate, config, candidate, basis, now).message, /未能确认/);
const unknownStock = structuredClone(profile); unknownStock.snapshot.groups.inventory.data.items[0].quantity = null;
assert.equal(recommendEquipmentEnhancements(unknownStock, config, candidate, basis, now).state, 'waiting');
const ambiguous = structuredClone(config); ambiguous.tables.EquipUpDecomposeCfg.data.push({ level: 3, upgradeCost: 1 });
const uncertain = recommendEquipmentEnhancements(profile, ambiguous, candidate, basis, now);
assert.equal(uncertain.suggestions.length, 0); assert.match(uncertain.warnings[0], /规则/);
const wrongType = structuredClone(config); wrongType.tables.EquipCfg.data[0].type = '防具';
assert.equal(recommendEquipmentEnhancements(profile, wrongType, candidate, basis, now).suggestions.length, 0, '装备类型和当前规则不一致不能估算');
const ambiguousCap = structuredClone(config); ambiguousCap.tables.EquipAttrCfg.data.push({ id: 'blade', star: 1, maxLv: 4 });
assert.equal(recommendEquipmentEnhancements(profile, ambiguousCap, candidate, basis, now).suggestions.length, 0, '重复星级上限不能任选一条');
const overCap = structuredClone(profile); overCap.snapshot.groups.equipment.data.items.forEach(item => { item.level = 4; });
const over = recommendEquipmentEnhancements(overCap, config, candidate, basis, now);
assert.equal(over.suggestions.length, 0); assert.match(over.warnings[0], /规则/); assert.doesNotMatch(over.message, /均达到/);
const atCap = structuredClone(profile); atCap.snapshot.groups.equipment.data.items.forEach(item => { item.level = 3; });
assert.match(recommendEquipmentEnhancements(atCap, config, candidate, basis, now).message, /上限/);
const missingLevel = structuredClone(profile); missingLevel.snapshot.groups.equipment.data.items[0].level = null;
assert.equal(recommendEquipmentEnhancements(missingLevel, config, candidate, basis, now).suggestions.length, 1);
assert.match(recommendEquipmentEnhancements(missingLevel, config, candidate, basis, now).warnings[0], /不完整/);
console.log('装备强化估算通过：队伍顺序、共享库存、精度、待确认、过期及规则冲突');
