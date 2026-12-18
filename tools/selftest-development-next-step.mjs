import assert from 'node:assert/strict';
import { nextDevelopmentStep } from '../src/development-next-step.mjs';
const candidate = { heroes: [{ heroId: 'a' }, { heroId: 'b' }],
  growth: { state: 'ready', priority: { reason: '甲是等级最低的队员。' }, steps: [{ heroId: 'a', name: '甲', from: 3, to: 5, exp: 8 }] },
  skills: { state: 'ready', suggestions: [{ heroId: 'b', name: '乙', skillName: '航行', from: 1, to: 2, itemName: '技能书', cost: 3 }], shortages: [], warnings: [] },
  stars: { options: [{ heroId: 'a', name: '甲', from: 1, to: 2, itemName: '甲碎片', cost: 2, status: 'covered', unlocks: ['海浪'] }] },
};
const before = JSON.stringify(candidate), first = nextDevelopmentStep(candidate);
assert.equal(first.kind, 'level'); assert.match(first.title, /甲：3 → 5 级.*8 英雄经验/); assert.match(first.reason, /不代表实战最优/);
const otherPending = structuredClone(candidate); otherPending.stars.pendingMaterials = true;
assert.match(nextDevelopmentStep(otherPending).reason, /其他材料仍有待确认消费/);
assert.equal(JSON.stringify(candidate), before, '生成摘要不能更改候选');
const solo = structuredClone(candidate); solo.heroes = [{ heroId: 'a' }];
assert.match(nextDevelopmentStep(solo).reason, /当前库存和角色等级上限/);
const skillCase = structuredClone(candidate); skillCase.growth = { state: 'waiting', blocker: 'pending_material', message: '有英雄经验消费尚待确认' };
const skill = nextDevelopmentStep(skillCase); assert.equal(skill.kind, 'skill'); assert.match(skill.title, /乙「航行」.*技能书 3/);
assert.match(skill.reason, /材料消费待核对/);
const skillAfterShortage = structuredClone(candidate); skillAfterShortage.growth = { state: 'waiting_materials', shortage: { heroId: 'a', name: '甲', nextLevel: 4, needed: 2 } };
assert.match(nextDevelopmentStep(skillAfterShortage).reason, /还差 2 英雄经验/);
const starCase = structuredClone(skillCase); starCase.skills = { state: 'waiting', suggestions: [], shortages: [], warnings: [] };
const star = nextDevelopmentStep(starCase); assert.equal(star.kind, 'star'); assert.match(star.title, /甲碎片 2/); assert.match(star.reason, /星级门槛/);
assert.match(star.reason, /材料消费待核对/);
const waiting = structuredClone(starCase); waiting.stars.options[0].status = 'unknown';
assert.equal(nextDevelopmentStep(waiting).kind, 'pending', '没有可核对步骤时先提示待确认');
const starPending = structuredClone(waiting); starPending.growth = { state: 'waiting' }; starPending.stars.pendingMaterials = true;
assert.equal(nextDevelopmentStep(starPending).kind, 'pending');
const exp = structuredClone(waiting); exp.growth = { state: 'waiting_materials', shortage: { heroId: 'a', name: '甲', nextLevel: 4, needed: 2 }, budgetLimited: true };
assert.equal(nextDevelopmentStep(exp).kind, 'experience'); assert.match(nextDevelopmentStep(exp).reason, /上限/);
const material = structuredClone(exp); material.growth = { state: 'waiting' }; material.skills.shortages = [{ heroId: 'b', name: '乙', skillName: '航行', itemName: '技能书', missing: '3' }];
assert.equal(nextDevelopmentStep(material).kind, 'material'); assert.match(nextDevelopmentStep(material).title, /账面还差.*3/);
const locked = structuredClone(material); locked.skills.shortages = []; locked.stars.options[0].status = 'shortage'; locked.stars.options[0].missing = '1';
assert.equal(nextDevelopmentStep(locked).kind, 'star'); assert.match(nextDevelopmentStep(locked).title, /账面还差.*1/);
const noUnlock = structuredClone(locked); noUnlock.stars.options[0].unlocks = []; assert.equal(nextDevelopmentStep(noUnlock).kind, 'unknown');
const wrongHero = structuredClone(candidate); wrongHero.growth.steps[0].heroId = 'other';
assert.equal(nextDevelopmentStep(wrongHero).kind, 'skill', '不在候选队伍中的英雄不能成为下一步');
const malformed = structuredClone(candidate); malformed.growth.steps[0].exp = -1; malformed.skills.suggestions[0].cost = -1;
assert.equal(nextDevelopmentStep(malformed).kind, 'star', '无效成本不能当成可用建议');
assert.equal(nextDevelopmentStep({ heroes: [{ heroId: 'a' }, { heroId: 'a' }] }).state, 'waiting');
console.log('下一步参考通过：顺序、成本、材料缺口、待确认和无效数据');
