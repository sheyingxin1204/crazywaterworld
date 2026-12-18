import assert from 'node:assert/strict';
import { recommendHeroSkills as recommendWithBasis } from '../src/hero-skill-advice.mjs';
const recommendHeroSkills = (profile, config, candidate, now) => recommendWithBasis(profile, config, candidate, now, { allBlocked: false, blockedIds: [] });
const now = Date.now(), group = data => ({ status: 'fresh', expiresAt: now + 60000, data });
const profile = { snapshot: { groups: {
  heroes: group({ heroes: [{ heroId: 'a', name: '甲', star: 1, skillLevels: [1, 1] }, { heroId: 'b', name: '乙', star: 2, skillLevels: [1, 1] }] }),
  inventory: group({ items: [{ itemId: 'book', quantity: '5' }] }),
} } };
const config = { tables: {
  HeroCfg: { data: [{ id: 'a', quality: 'BLUE', skillNames: ['浪潮', '守护'] }, { id: 'b', quality: 'BLUE', skillNames: ['海风', '瞭望'] }] },
  HeroStarCfg: { data: [{ star: 1, maxSkillLevel: [2] }, { star: 2, maxSkillLevel: [3, 2] }] },
  HeroSkillUpCfg: { data: [{ quality: 'BLUE', level: 2, costArr: [['book', 3], ['book', 2]] }] },
  ItemCfg: { data: [{ id: 'book', show_name: '蓝技能书' }] },
} };
const candidate = { heroes: [{ heroId: 'a' }, { heroId: 'b' }] };
const before = JSON.stringify({ profile, config, candidate });
const view = recommendHeroSkills(profile, config, candidate, now);
assert.equal(view.state, 'ready');
assert.deepEqual(view.suggestions.map(step => [step.heroId, step.slot, step.skillName, step.cost]), [['a', 1, '浪潮', 3], ['b', 2, '瞭望', 2]]);
assert.deepEqual(view.shortages.map(step => [step.heroId, step.slot, step.missing]), [['b', 1, '1']]);
assert.deepEqual(view.locked.map(step => [step.heroId, step.skillName, step.currentStar, step.neededStar]), [['a', '守护', 1, 2]]);
assert.equal(view.suggestions[1].available, '2', '技能共享库存，不能重复使用同一批材料');
assert.match(view.limitation, /分别估算/); assert.match(view.limitation, /待确认材料/);
assert.equal(JSON.stringify({ profile, config, candidate }), before, '估算不得修改资料或配置');
const stale = structuredClone(profile); stale.snapshot.groups.inventory.expiresAt = now;
assert.equal(recommendHeroSkills(stale, config, candidate, now).state, 'waiting');
const unknown = structuredClone(profile); unknown.snapshot.groups.inventory.data.items = [];
assert.equal(recommendHeroSkills(unknown, config, candidate, now).suggestions.length, 0);
assert(recommendHeroSkills(unknown, config, candidate, now).warnings.some(text => text.includes('库存未知')));
const zero = structuredClone(profile); zero.snapshot.groups.inventory.data.items[0].quantity = '0';
assert.equal(recommendHeroSkills(zero, config, candidate, now).state, 'waiting_materials');
const duplicate = structuredClone(profile); duplicate.snapshot.groups.inventory.data.items.push({ itemId: 'book', quantity: '9' });
assert.equal(recommendHeroSkills(duplicate, config, candidate, now).suggestions.length, 0);
const huge = structuredClone(profile); huge.snapshot.groups.inventory.data.items[0].quantity = '9007199254740993123';
assert.equal(recommendHeroSkills(huge, config, candidate, now).suggestions[0].available, '9007199254740993123');
const locked = structuredClone(profile); locked.snapshot.groups.heroes.data.heroes[0].star = 0;
assert(!recommendHeroSkills(locked, config, candidate, now).suggestions.some(step => step.heroId === 'a'));
const onlyLocked = recommendHeroSkills(locked, config, { heroes: [{ heroId: 'a' }] }, now);
assert.equal(onlyLocked.state, 'waiting_star'); assert.equal(onlyLocked.locked[0].neededStar, 1);
const missing = structuredClone(profile); missing.snapshot.groups.heroes.data.heroes[0].skillLevels = null;
assert(recommendHeroSkills(missing, config, candidate, now).warnings.some(text => text.includes('未知')));
const invalidRule = structuredClone(config); invalidRule.tables.HeroSkillUpCfg.data.push(structuredClone(invalidRule.tables.HeroSkillUpCfg.data[0]));
assert.match(recommendHeroSkills(profile, invalidRule, candidate, now).message, /配置不完整/);
const nullHero = structuredClone(config); nullHero.tables.HeroCfg.data.push(null);
assert.match(recommendHeroSkills(profile, nullHero, candidate, now).message, /配置不完整/);
const noCost = structuredClone(config); noCost.tables.HeroSkillUpCfg.data[0].costArr[0] = ['book', -1];
assert(!recommendHeroSkills(profile, noCost, candidate, now).suggestions.some(step => step.slot === 1));
assert.equal(recommendHeroSkills(profile, config, { heroes: [{ heroId: 'a' }, { heroId: 'a' }] }, now).state, 'waiting');
const noBasis = recommendWithBasis(profile, config, candidate, now);
assert.equal(noBasis.suggestions.length, 0); assert(noBasis.warnings.some(text => text.includes('状态未知')));
assert.match(noBasis.limitation, /待确认材料状态未知/); assert.doesNotMatch(noBasis.limitation, /已排除/);
const allBlocked = recommendWithBasis(profile, config, candidate, now, { allBlocked: true, blockedIds: [] });
assert.equal(allBlocked.suggestions.length, 0); assert.equal(allBlocked.shortages.length, 0);
const mixedConfig = structuredClone(config); mixedConfig.tables.HeroCfg.data[1].quality = 'RED';
mixedConfig.tables.HeroSkillUpCfg.data.push({ quality: 'RED', level: 2, costArr: [['scroll', 1], ['scroll', 1]] });
const mixedProfile = structuredClone(profile); mixedProfile.snapshot.groups.inventory.data.items.push({ itemId: 'scroll', quantity: '2' });
const partial = recommendWithBasis(mixedProfile, mixedConfig, candidate, now, { allBlocked: false, blockedIds: ['book'] });
assert(partial.suggestions.every(step => step.heroId === 'b' && step.itemId === 'scroll'));
assert(partial.warnings.some(text => text.includes('待确认消费'))); assert.equal(partial.pendingMaterials, true);
console.log('技能材料建议通过：星级、逐项成本、共享库存、大整数、未知和过期');
