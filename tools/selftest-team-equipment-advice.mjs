import assert from 'node:assert/strict';
import { recommendTeamEquipment } from '../src/team-equipment-advice.mjs';

const now = 100000, group = data => ({ status: 'fresh', readAt: now - 100, expiresAt: now + 1000, data });
const roster = [
  { heroId: 'a', name: '船长', equipmentUids: ['9007199254741001'] },
  { heroId: 'b', name: '水手', equipmentUids: [] },
];
const items = [
  { uid: '9007199254741001', equipId: 'worn', name: '旧武器', type: '武器', qualityIndex: 1, star: 1, level: 2 },
  { uid: '9007199254741002', equipId: 'armor', name: '防具', type: '防具', qualityIndex: 2, star: 1, level: 3 },
  { uid: '9007199254741003', equipId: 'ring', name: '饰品', type: '饰品', qualityIndex: 3, star: 1, level: 2 },
  { uid: '9007199254741004', equipId: 'weapon', name: '备用武器', type: '武器', qualityIndex: 2, star: 0, level: 1 },
  { uid: '9007199254741005', equipId: 'unknown', name: '类型未确认', type: null, qualityIndex: null, star: null, level: null },
];
const profile = { snapshot: { groups: { heroes: group({ count: roster.length, heroes: roster }), equipment: group({ count: items.length, items }) } } };
const candidate = { heroes: [{ heroId: 'a' }, { heroId: 'b' }] }, before = JSON.stringify(profile);
const ready = recommendTeamEquipment(profile, candidate, now);
assert.equal(ready.state, 'ready'); assert.equal(ready.gaps.length, 5); assert.equal(ready.suggestions.length, 3);
assert.deepEqual(ready.suggestions.map(row => [row.heroId, row.slot, row.uid]), [
  ['a', '防具', '9007199254741002'], ['a', '饰品', '9007199254741003'], ['b', '武器', '9007199254741004'],
]);
assert.equal(new Set(ready.suggestions.map(row => row.uid)).size, ready.suggestions.length, '同一件装备不能重复推荐');
assert.equal(ready.heroReadAt, now - 100); assert.equal(ready.expiresAt, now + 1000);
assert.match(ready.note, /分开读取/); assert.match(ready.note, /不会自动穿戴/);
assert.equal(JSON.stringify(profile), before, '分析不能修改快照');
const unknownOwner = structuredClone(profile); unknownOwner.snapshot.groups.heroes.data.heroes[1].equipmentUids = null;
const partial = recommendTeamEquipment(unknownOwner, candidate, now);
assert.equal(partial.state, 'partial'); assert.equal(partial.gaps.length, 2); assert.deepEqual(partial.suggestions, []);
assert.match(partial.message, /不能判断/);
const otherUnknown = structuredClone(profile); otherUnknown.snapshot.groups.heroes.data.heroes.push({ heroId: 'c', name: '另一位', equipmentUids: null });
otherUnknown.snapshot.groups.heroes.data.count++;
assert.deepEqual(recommendTeamEquipment(otherUnknown, candidate, now).suggestions, [], '任何英雄归属未知时不能断言装备空闲');
const duplicateOwner = structuredClone(profile); duplicateOwner.snapshot.groups.heroes.data.heroes[1].equipmentUids = ['9007199254741001'];
assert.match(recommendTeamEquipment(duplicateOwner, candidate, now).message, /不一致/);
const missingItem = structuredClone(profile); missingItem.snapshot.groups.equipment.data.items.shift(); missingItem.snapshot.groups.equipment.data.count--;
assert.match(recommendTeamEquipment(missingItem, candidate, now).message, /不一致/);
const badUid = structuredClone(profile); badUid.snapshot.groups.equipment.data.items[0].uid = '9007199254740993x';
assert.equal(recommendTeamEquipment(badUid, candidate, now).state, 'waiting');
const unknownType = structuredClone(profile); unknownType.snapshot.groups.equipment.data.items[0].type = null;
const typeAdvice = recommendTeamEquipment(unknownType, candidate, now); assert.equal(typeAdvice.state, 'partial');
assert(!typeAdvice.gaps.some(row => row.heroId === 'a'), '已穿装备类型不明不能猜测空位');
const old = structuredClone(profile); old.snapshot.groups.equipment.expiresAt = now;
assert.equal(recommendTeamEquipment(old, candidate, now).state, 'waiting');
const locked = structuredClone(profile); locked.snapshot.groups.equipment.status = 'locked';
assert.equal(recommendTeamEquipment(locked, candidate, now).state, 'locked');
assert.equal(recommendTeamEquipment(profile, { heroes: [{ heroId: 'not-owned' }] }, now).state, 'waiting');
console.log('队伍装备参考通过：空位、完整归属、未知、冲突、精确编号、分配和过期');
