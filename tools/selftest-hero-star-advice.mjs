import assert from 'node:assert/strict';
import { recommendHeroSkills } from '../src/hero-skill-advice.mjs';
import { recommendHeroStars } from '../src/hero-star-advice.mjs';
const now = Date.now(), group = data => ({ status: 'fresh', expiresAt: now + 60000, data });
const profile = { snapshot: { groups: {
  heroes: group({ heroes: [{ heroId: 'a', name: '甲', star: 1, skillLevels: [1] }, { heroId: 'b', name: '乙', star: 2, skillLevels: [1] }] }),
  inventory: group({ items: [{ itemId: 'book', quantity: '5' }, { itemId: 'a碎片', quantity: '2' }, { itemId: 'b碎片', quantity: '4' }] }),
} } };
const config = { tables: {
  HeroCfg: { data: [{ id: 'a', quality: 'BLUE', skillNames: ['浪潮'] }, { id: 'b', quality: 'BLUE', skillNames: ['海风'] }] },
  HeroStarCfg: { data: [{ star: 1, consumeBlue: 1, maxSkillLevel: [1] }, { star: 2, consumeBlue: 2, maxSkillLevel: [2] }, { star: 3, consumeBlue: 3, maxSkillLevel: [2] }] },
  HeroSkillUpCfg: { data: [{ quality: 'BLUE', level: 2, costArr: [['book', 1]] }] },
  ItemCfg: { data: [{ id: 'a碎片', show_name: '甲专属碎片' }] },
} };
const candidate = { heroes: [{ heroId: 'b' }, { heroId: 'a' }] }, basis = { allBlocked: false, blockedIds: [] };
const skills = recommendHeroSkills(profile, config, candidate, now, basis);
const before = JSON.stringify({ profile, config, candidate, skills, basis });
const view = recommendHeroStars(profile, config, candidate, skills, basis, now);
assert.equal(view.state, 'ready'); assert.deepEqual(view.options.map(row => row.heroId), ['a', 'b'], '先展示能满足技能门槛的队员');
assert.deepEqual(view.options[0].unlocks, ['浪潮']); assert.equal(view.options[0].status, 'covered');
assert.equal(view.options[0].itemName, '甲专属碎片'); assert.equal(view.options[0].cost, 2);
assert.equal(view.options[1].status, 'covered'); assert.deepEqual(view.options[1].unlocks, []);
assert.match(view.limitation, /不使用万能碎片/); assert.equal(JSON.stringify({ profile, config, candidate, skills, basis }), before);
const eventProfile = structuredClone(profile);
eventProfile.snapshot.groups.activities = group({ heroStarStatus: 'fresh', heroStar: { claimedStage: 1, expiresAt: now + 30000,
  heroes: [{ id: 'a', owned: true, star: 1 }, { id: 'b', owned: true, star: 2 }], next: { stage: 2, stars: [2, 2] } } });
const eventView = recommendHeroStars(eventProfile, config, candidate, skills, basis, now);
assert.deepEqual(eventView.options[0].activityHint, { stage: 2, expiresAt: now + 30000 });
assert.equal(eventView.options[1].activityHint, null, '不满足该档条件的英雄不能附上活动收益');
assert.deepEqual(eventView.options.map(row => row.heroId), view.options.map(row => row.heroId), '活动提示不能改变既有优先顺序');
const otherFirst = recommendHeroStars(eventProfile, config, candidate, { locked: [] }, basis, now);
assert.deepEqual(otherFirst.options.map(row => row.heroId), ['b', 'a']);
assert.equal(otherFirst.options[1].activityHint.stage, 2, '活动英雄不在第一位时仍保留提示');
const eventMismatch = structuredClone(eventProfile); eventMismatch.snapshot.groups.activities.data.heroStar.heroes[1].star = 3;
assert(recommendHeroStars(eventMismatch, config, candidate, skills, basis, now).options.every(row => row.activityHint === null), '独立读取的星级矛盾时不能提示');
const missingPartner = structuredClone(eventProfile); missingPartner.snapshot.groups.activities.data.heroStar.heroes[1].owned = false;
assert(recommendHeroStars(missingPartner, config, candidate, skills, basis, now).options.every(row => row.activityHint === null));
const partnerShort = structuredClone(eventProfile); partnerShort.snapshot.groups.activities.data.heroStar.next.stars[1] = 3;
assert(recommendHeroStars(partnerShort, config, candidate, skills, basis, now).options.every(row => row.activityHint === null));
const expiredEvent = structuredClone(eventProfile); expiredEvent.snapshot.groups.activities.data.heroStar.expiresAt = now;
assert(recommendHeroStars(expiredEvent, config, candidate, skills, basis, now).options.every(row => row.activityHint === null));
const expiredGroup = structuredClone(eventProfile); expiredGroup.snapshot.groups.activities.expiresAt = now;
assert(recommendHeroStars(expiredGroup, config, candidate, skills, basis, now).options.every(row => row.activityHint === null));
const shortGroup = structuredClone(eventProfile); shortGroup.snapshot.groups.activities.expiresAt = now + 5000;
assert.equal(recommendHeroStars(shortGroup, config, candidate, skills, basis, now).options[0].activityHint.expiresAt, now + 5000);
const unknownStage = structuredClone(eventProfile); unknownStage.snapshot.groups.activities.data.heroStar.claimedStage = null;
assert(recommendHeroStars(unknownStage, config, candidate, skills, basis, now).options.every(row => row.activityHint === null));
const scarce = structuredClone(profile); scarce.snapshot.groups.inventory.data.items.find(item => item.itemId === 'a碎片').quantity = '0';
const shortage = recommendHeroStars(scarce, config, candidate, skills, basis, now);
assert.equal(shortage.options[0].status, 'shortage'); assert.equal(shortage.options[0].missing, '2');
const sourceConfig = { ...config, materialSources: id => id === 'a碎片' ? ['英雄招募', '英雄招募', '万能碎片兑换'] : [] };
assert.deepEqual(recommendHeroStars(scarce, sourceConfig, candidate, skills, basis, now).options[0].sources, ['英雄招募', '万能碎片兑换']);
const missing = structuredClone(profile); missing.snapshot.groups.inventory.data.items = missing.snapshot.groups.inventory.data.items.filter(item => item.itemId !== 'a碎片');
assert.equal(recommendHeroStars(missing, config, candidate, skills, basis, now).options[0].status, 'unknown', '缺失不能当作零');
const duplicate = structuredClone(profile); duplicate.snapshot.groups.inventory.data.items.push({ itemId: 'a碎片', quantity: '99' });
assert.equal(recommendHeroStars(duplicate, config, candidate, skills, basis, now).options[0].status, 'unknown');
const huge = structuredClone(profile); huge.snapshot.groups.inventory.data.items.find(item => item.itemId === 'a碎片').quantity = '9007199254740993123';
assert.equal(recommendHeroStars(huge, config, candidate, skills, basis, now).options[0].available, '9007199254740993123');
const pending = recommendHeroStars(profile, config, candidate, skills, { allBlocked: false, blockedIds: ['a碎片'] }, now);
assert.equal(pending.options[0].status, 'unknown'); assert.match(pending.options[0].reason, /待确认/); assert.equal(pending.options[1].status, 'covered'); assert.equal(pending.pendingMaterials, true);
assert(recommendHeroStars(profile, config, candidate, skills, null, now).options.every(row => row.status === 'unknown'));
const forged = structuredClone(skills); forged.locked[0].neededStar = 3;
assert(recommendHeroStars(profile, config, candidate, forged, basis, now).options.every(row => row.unlocks.length === 0), '不可信的技能门槛不能冒充解锁');
const stale = structuredClone(profile); stale.snapshot.groups.heroes.expiresAt = now;
assert.equal(recommendHeroStars(stale, config, candidate, skills, basis, now).state, 'waiting');
const broken = structuredClone(config); broken.tables.HeroStarCfg.data.push(null);
assert.equal(recommendHeroStars(profile, broken, candidate, skills, basis, now).state, 'waiting');
console.log('升星参考通过：专属碎片、技能门槛、库存未知、待确认及精确大整数');
