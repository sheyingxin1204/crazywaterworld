import assert from 'node:assert/strict';
import { recommendHeroLevels } from '../src/hero-growth-advice.mjs';

const profile = { identity: { level: 3 }, snapshot: { groups: {
  heroes: { status: 'fresh', expiresAt: Date.now() + 60000, data: { heroes: [{ heroId: 'a', name: '甲', level: 1 }, { heroId: 'b', name: '乙', level: 1 }] } },
  inventory: { status: 'fresh', expiresAt: Date.now() + 60000, data: { items: [{ itemId: '英雄经验', quantity: '3' }] } },
} } };
const config = { tables: { HeroCfg: { data: [{ id: 'a' }, { id: 'b' }] }, HeroUpgradeCfg: { data: [
  { level: 1, reqPlayerLv: 1, exp: 0 }, { level: 2, reqPlayerLv: 1, exp: 2 }, { level: 3, reqPlayerLv: 1, exp: 2 },
] } } };
const candidate = { heroes: [{ heroId: 'a' }, { heroId: 'b' }] };
const basis = { reserve: 0, revision: 5, pending: false };
const before = JSON.stringify(profile);
const view = recommendHeroLevels(profile, config, candidate, basis);
assert.equal(view.state, 'ready');
assert.deepEqual(view.steps.map(step => [step.heroId, step.from, step.to, step.exp]), [['a', 1, 2, 2]]);
assert.equal(view.total, 2); assert.equal(view.inventory, '3');
assert.deepEqual(view.priority.heroIds, ['a', 'b']); assert.match(view.priority.reason, /并列.*队伍原顺序/);
assert.match(view.priority.limitation, /未评估技能/);
const uneven = structuredClone(profile); uneven.snapshot.groups.heroes.data.heroes[0].level = 2;
uneven.snapshot.groups.inventory.data.items[0].quantity = '6';
const balanced = recommendHeroLevels(uneven, config, candidate, basis);
assert.deepEqual(balanced.priority.heroIds, ['b', 'a']); assert.match(balanced.priority.reason, /乙.*等级最低/);
assert.deepEqual(balanced.steps.map(step => [step.heroId, step.from, step.to, step.exp]), [['b', 1, 3, 4], ['a', 2, 3, 2]]);
assert.equal(balanced.total, 6, '全部队员共用同一经验预算');
const limited = recommendHeroLevels(uneven, config, candidate, basis, 2);
assert.deepEqual(limited.steps.map(step => step.heroId), ['b']); assert.equal(limited.total, 2);
const incompleteRules = structuredClone(config); incompleteRules.tables.HeroUpgradeCfg.data = incompleteRules.tables.HeroUpgradeCfg.data.filter(row => row.level !== 2);
const skippedLower = structuredClone(profile); skippedLower.snapshot.groups.heroes.data.heroes[1].level = 2;
const skippedAdvice = recommendHeroLevels(skippedLower, incompleteRules, candidate, basis);
assert.deepEqual(skippedAdvice.priority.heroIds, ['a', 'b']);
assert.equal(skippedAdvice.steps[0].heroId, 'b');
assert.match(skippedAdvice.priority.reason, /先展示乙/);
assert.match(skippedAdvice.priority.reason, /核对升级条件和预算/);
const duplicateCandidate = { heroes: [{ heroId: 'a' }, { heroId: 'a' }] };
assert.match(recommendHeroLevels(profile, config, duplicateCandidate, basis).message, /重复/);
const duplicateStock = structuredClone(profile); duplicateStock.snapshot.groups.inventory.data.items.push({ itemId: '英雄经验', quantity: '9' });
assert.match(recommendHeroLevels(duplicateStock, config, candidate, basis).message, /库存未能确认/);
assert.deepEqual(view.shortage, { heroId: 'a', name: '甲', nextLevel: 3, needed: 1 });
assert(view.warnings.some(warning => warning.includes('读取时的配置保留量')));
const reserved = recommendHeroLevels(profile, config, candidate, { reserve: 2, revision: 6, pending: false });
assert.equal(reserved.total, 0); assert.equal(reserved.reserve, 2);
assert.deepEqual(reserved.shortage, { heroId: 'a', name: '甲', nextLevel: 2, needed: 1 });
const capped = recommendHeroLevels(profile, config, candidate, basis, 2);
assert.equal(capped.budget, 2); assert.equal(capped.total, 2); assert.equal(capped.budgetLimited, true);
assert.deepEqual(capped.steps.map(step => [step.heroId, step.to]), [['a', 2]]);
assert.deepEqual(capped.shortage, { heroId: 'a', name: '甲', nextLevel: 3, needed: 2 });
const zero = recommendHeroLevels(profile, config, candidate, basis, 0);
assert.equal(zero.total, 0); assert.equal(zero.budget, 0); assert.match(zero.message, /上限不足/);
const largeCap = recommendHeroLevels(profile, config, candidate, { ...basis, reserve: 2 }, 99);
assert.equal(largeCap.budget, 1); assert.equal(largeCap.budgetLimited, false); assert.equal(largeCap.total, 0);
for (const invalid of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '1']) {
  assert.match(recommendHeroLevels(profile, config, candidate, basis, invalid).message, /上限无效/);
}
assert.match(recommendHeroLevels(profile, config, candidate, { ...basis, pending: true }, 0).message, /尚待确认/);
const maxed = structuredClone(profile); maxed.snapshot.groups.heroes.data.heroes.forEach(hero => { hero.level = 3; });
assert.match(recommendHeroLevels(maxed, config, candidate, basis).message, /达到.*上限/);
assert.match(recommendHeroLevels(maxed, config, candidate, basis).priority.reason, /暂无等级培养优先项/);
const missingHero = structuredClone(config); missingHero.tables.HeroCfg.data = [];
assert.match(recommendHeroLevels(profile, missingHero, candidate, basis).message, /缺少.*配置/);
const unsortedLevel = structuredClone(config); unsortedLevel.tables.HeroUpgradeCfg.data[2].reqPlayerLv = 0;
assert.match(recommendHeroLevels(profile, unsortedLevel, candidate, basis).message, /规则不完整/);
assert.match(recommendHeroLevels(profile, config, candidate, { reserve: 0, pending: true }).message, /尚待确认/);
assert.equal(recommendHeroLevels(profile, config, candidate).state, 'waiting');
assert.equal(JSON.stringify(profile), before);
const stale = structuredClone(profile); stale.snapshot.groups.inventory.status = 'stale';
assert.equal(recommendHeroLevels(stale, config, candidate, basis).state, 'waiting');
const expiredInventory = structuredClone(profile); expiredInventory.snapshot.groups.inventory.expiresAt = Date.now() - 1;
assert.equal(recommendHeroLevels(expiredInventory, config, candidate, basis).state, 'waiting');
const expiredHeroes = structuredClone(profile); expiredHeroes.snapshot.groups.heroes.expiresAt = Date.now() - 1;
assert.equal(recommendHeroLevels(expiredHeroes, config, candidate, basis).state, 'waiting');
const unknown = structuredClone(profile); unknown.snapshot.groups.inventory.data.items = [];
assert.match(recommendHeroLevels(unknown, config, candidate, basis).message, /未能确认/);
const huge = structuredClone(profile); huge.snapshot.groups.inventory.data.items[0].quantity = '9007199254740993';
assert.equal(recommendHeroLevels(huge, config, candidate, basis).state, 'waiting');
const bad = structuredClone(config); bad.tables.HeroUpgradeCfg.data[1].exp = null;
assert.equal(recommendHeroLevels(profile, bad, candidate, basis).state, 'waiting');
const absentLevel = structuredClone(profile); absentLevel.snapshot.groups.heroes.data.heroes[1].level = null;
assert(recommendHeroLevels(absentLevel, config, candidate, basis).warnings.some(warning => warning.includes('等级未知')));
assert.equal(recommendHeroLevels(absentLevel, config, candidate, basis).priority, undefined, '等级不完整时不能伪造完整优先顺序');
console.log('英雄培养估算通过：共享经验、缺失/过期库存、未知等级和规则校验');
