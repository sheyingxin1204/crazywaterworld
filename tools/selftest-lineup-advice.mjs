import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDevelopmentBudget } from '../src/development-budget.mjs';
import { lineupCandidateId, recommendAccountLineups } from '../src/lineup-advice.mjs';
import { compileDevelopmentSteps } from '../src/development-plan-steps.mjs';

const slots = [[1, 1], [4, 4], [2, 2]];
const config = { tables: {
  HeroCfg: { data: [{ id: 'a', name: '船长', career: '坦克' }, { id: 'b', name: '火炮手', career: '射手' }, { id: 'c', name: '医师', career: '法师' }] },
  FormationTypePositionCfg: { data: slots.map(position => ({ id: 1, position })) },
  HeroStrategyFormationCfg: { data: [{ formId: 1, formInfo: '常规推关', heros: [['a'], ['b'], ['c']], heroPos: [['前'], ['后'], ['后']], heroStance: [['1,1'], ['4,4'], ['2,2']] }] },
} };
const group = data => ({ status: 'fresh', expiresAt: Date.now() + 60000, data });
const profile = { account: { id: 'a' }, snapshot: { id: 'snapshot', revision: 1, identity: { roleKey: '1@2' }, groups: {
  heroes: group({ heroes: [{ heroId: 'a', name: '船长', career: '坦克', level: 10, power: '9007199254740999' }, { heroId: 'b', name: '火炮手', career: '射手', level: 9, power: '5' }, { heroId: 'c', name: '医师', career: '法师', level: 8, power: '6' }] }),
  lineup: group({ capacity: 3, unlockedPresetIds: [1] }), base: group({ buildings: [] }), museum: { status: 'locked', data: null },
} } };
const before = JSON.stringify(profile);
const matched = recommendAccountLineups(profile, config);
assert.equal(matched.state, 'ready');
assert.equal(matched.roleKey, '1@2');
const changedIdentity = structuredClone(profile); changedIdentity.identity = { roleKey: '9@2' };
assert.equal(recommendAccountLineups(changedIdentity, config).state, 'waiting', '会话角色与快照不同时不得沿用旧队伍');
assert.equal(matched.candidates[0].label, '常规推关');
assert.match(matched.candidates[0].candidateId, /^[a-f0-9]{64}$/);
const badFormation = structuredClone(matched.candidates[0]); badFormation.formation.heroPositions[1].pos = structuredClone(badFormation.formation.heroPositions[0].pos);
assert.equal(lineupCandidateId(badFormation), null, '重复站位不可生成候选标识');
const badHero = structuredClone(matched.candidates[0]); badHero.formation.heroPositions[1].heroId = badHero.formation.heroPositions[0].heroId;
assert.equal(lineupCandidateId(badHero), null, '重复英雄不可生成候选标识');
assert.equal(matched.candidates[0].power, '9007199254741010');
const lockedGuide = structuredClone(config);
lockedGuide.tables.FormationTypePositionCfg.data.push(...slots.map(position => ({ id: 2, position })));
lockedGuide.tables.HeroStrategyFormationCfg.data[0].formId = 2;
const unlockedFallback = recommendAccountLineups(profile, lockedGuide);
assert.equal(unlockedFallback.candidates[0].formation.presetId, 1);
assert.equal(unlockedFallback.candidates[0].presetName, '基础阵型', '未解锁阵型回退后应展示实际使用的阵型');
assert.equal(JSON.stringify(profile), before, '预览不修改资料');
assert(matched.warnings.some(warning => warning.includes('其他玩法')));
const compared = structuredClone(profile);
compared.snapshot.groups.lineup.data.formation = { presetId: 1, petUid: '0', heroPositions: [
  { heroId: 'a', pos: { x: 1, y: 1 } }, { heroId: 'b', pos: { x: 2, y: 2 } }, { heroId: 'old', pos: { x: 3, y: 3 } },
] };
const comparison = recommendAccountLineups(compared, config).candidates[0].comparison;
assert.deepEqual(comparison, { state: 'available', added: [{ heroId: 'c', name: '医师' }],
  removed: [{ heroId: 'old', name: 'old' }], moved: [{ heroId: 'b', name: '火炮手' }], formationChanged: false });
const same = structuredClone(compared);
same.snapshot.groups.lineup.data.formation.heroPositions = structuredClone(matched.candidates[0].formation.heroPositions);
assert.deepEqual(recommendAccountLineups(same, config).candidates[0].comparison,
  { state: 'available', added: [], removed: [], moved: [], formationChanged: false });
same.snapshot.groups.lineup.data.formation.presetId = 2;
assert.equal(recommendAccountLineups(same, config).candidates[0].comparison.formationChanged, true);
const incomplete = structuredClone(compared); incomplete.snapshot.groups.lineup.data.formation.heroPositions[0].pos = null;
assert.equal(recommendAccountLineups(incomplete, config).candidates[0].comparison.state, 'unknown');
assert.equal(matched.candidates[0].comparison.state, 'unknown', '无当前阵容不能推断变更');
const oldOccupancy = structuredClone(profile);
oldOccupancy.snapshot.groups.base.data.buildings.push({ buildingId: '1远征船', level: 1, formation: { heroes: [{ heroId: 'a' }] } });
oldOccupancy.snapshot.groups.base.expiresAt = Date.now() - 1;
const expiredOccupancyAdvice = recommendAccountLineups(oldOccupancy, config);
assert(expiredOccupancyAdvice.warnings.some(warning => warning.includes('舰队编队')));
assert.equal(expiredOccupancyAdvice.candidates[0].label, '常规推关', '过期占用不能当作当前事实');
const expiringOccupancy = structuredClone(profile); expiringOccupancy.snapshot.groups.base.expiresAt = Date.now() + 10000;
assert.equal(recommendAccountLineups(expiringOccupancy, config).expiresAt, expiringOccupancy.snapshot.groups.base.expiresAt);
const expiredMuseum = structuredClone(profile);
expiredMuseum.snapshot.groups.museum = { status: 'fresh', expiresAt: Date.now() - 1,
  data: { stages: [{ expedition: { heroIds: ['a'], endTime: '100' } }] } };
const expiredMuseumAdvice = recommendAccountLineups(expiredMuseum, config);
assert(expiredMuseumAdvice.warnings.some(warning => warning.includes('博物馆探险占用')));
assert.equal(expiredMuseumAdvice.candidates[0].label, '常规推关');
const expiringMuseum = structuredClone(profile);
expiringMuseum.snapshot.groups.museum = { status: 'fresh', expiresAt: Date.now() + 10000, data: { stages: [] } };
assert.equal(recommendAccountLineups(expiringMuseum, config).expiresAt, expiringMuseum.snapshot.groups.museum.expiresAt);
const duplicatedCurrent = structuredClone(compared);
duplicatedCurrent.snapshot.groups.lineup.data.formation.heroPositions[1].heroId = 'a';
assert.equal(recommendAccountLineups(duplicatedCurrent, config).candidates[0].comparison.state, 'unknown');
const occupied = structuredClone(profile);
occupied.snapshot.groups.base.data.buildings.push({ buildingId: '1远征船', level: 1, formation: { heroes: [{ heroId: 'a' }] } });
const fallback = recommendAccountLineups(occupied, config);
assert.equal(fallback.candidates[0].label, '按现有培养程度组成的候选');
assert(!fallback.candidates[0].heroes.some(hero => hero.heroId === 'a'));
const noGuideConfig = structuredClone(config); noGuideConfig.tables.HeroStrategyFormationCfg.data = [];
const fallbackProfile = structuredClone(profile); fallbackProfile.snapshot.groups.lineup.data.capacity = 2;
fallbackProfile.snapshot.groups.heroes.data.heroes = [
  { heroId: 'a', name: '射手', career: '射手', level: 10, power: '100' },
  { heroId: 'b', name: '法师', career: '法师', level: 10, power: '90' },
  { heroId: 'c', name: '坦克', career: '坦克', level: 1, power: '10' },
];
const fallbackChoices = recommendAccountLineups(fallbackProfile, noGuideConfig);
assert.equal(fallbackChoices.candidates.length, 2);
assert.equal(fallbackChoices.candidates[0].label, '按现有培养程度组成的候选', '职业备选不应被无条件视为更强');
assert.equal(fallbackChoices.candidates[1].label, '兼顾职业的备选');
assert(fallbackChoices.candidates[1].heroes.some(hero => hero.career === '坦克'));
assert.match(fallbackChoices.candidates[1].ranking.summary, /职业与战力存在取舍/);
const keepWeak = recommendAccountLineups(fallbackProfile, noGuideConfig, null, null, null, null, ['c']);
assert.equal(keepWeak.state, 'ready'); assert(keepWeak.candidates.every(item => item.heroes.some(hero => hero.heroId === 'c')), '低战力指定英雄也必须保留');
assert.deepEqual(keepWeak.lockedHeroIds, ['c']); assert.match(keepWeak.candidates[0].reason, /保留指定英雄/, '说明用户选择对推荐的影响');
const keepBoth = recommendAccountLineups(fallbackProfile, noGuideConfig, null, null, null, null, ['b', 'a']);
assert.deepEqual(keepBoth.lockedHeroIds, ['a', 'b']);
assert(keepBoth.candidates.every(item => ['a', 'b'].every(id => item.heroes.some(hero => hero.heroId === id))), '职业备选不能替换指定英雄');
assert.equal(recommendAccountLineups(fallbackProfile, noGuideConfig, null, null, null, null, ['missing']).state, 'no_candidate');
assert.equal(recommendAccountLineups(fallbackProfile, noGuideConfig, null, null, null, null, ['a', 'b', 'c']).state, 'no_candidate');
assert.equal(recommendAccountLineups(fallbackProfile, noGuideConfig, null, null, null, null, ['a', 'a']).state, 'waiting');
const occupiedTank = structuredClone(fallbackProfile);
occupiedTank.snapshot.groups.base.data.buildings.push({ buildingId: '1远征船', level: 1, formation: { heroes: [{ heroId: 'c' }] } });
assert(!recommendAccountLineups(occupiedTank, noGuideConfig).candidates.some(item => item.label === '兼顾职业的备选'), '不能使用已知占用的英雄');
assert.match(recommendAccountLineups(occupiedTank, noGuideConfig, null, null, null, null, ['c']).message, /占用|舰队/);
assert(fallback.candidates[0].note.includes('尚未验证'));
const expired = structuredClone(profile); expired.snapshot.groups.heroes.expiresAt = Date.now() - 1;
assert.equal(recommendAccountLineups(expired, config).state, 'waiting');
const missing = structuredClone(profile); missing.snapshot.groups.heroes.status = 'stale';
assert.equal(recommendAccountLineups(missing, config).state, 'waiting');
const unknown = structuredClone(profile); unknown.snapshot.groups.base.status = 'failed';
assert(recommendAccountLineups(unknown, config).warnings.some(warning => warning.includes('舰队编队')));
const noCapacity = structuredClone(profile); noCapacity.snapshot.groups.lineup.data.capacity = null;
assert.equal(recommendAccountLineups(noCapacity, config).state, 'waiting');
const noConfig = recommendAccountLineups(profile, { tables: {} });
assert.equal(noConfig.state, 'no_candidate');
const partialGuideConfig = structuredClone(config);
partialGuideConfig.tables.HeroStrategyFormationCfg.data = [{ formId: 1, formInfo: '小队推关', heros: [['a'], ['b']], heroPos: [['前'], ['后']], heroStance: [['1,1'], ['4,4']] }];
const currentProfile = structuredClone(profile);
currentProfile.snapshot.groups.lineup.data.formation = { presetId: 1, petUid: '0', heroPositions: [
  { heroId: 'a', pos: { x: 1, y: 1 } }, { heroId: 'b', pos: { x: 4, y: 4 } }, { heroId: 'c', pos: { x: 2, y: 2 } },
] };
const currentAdvice = recommendAccountLineups(currentProfile, partialGuideConfig);
assert.equal(currentAdvice.candidates[0].source, 'current', '满员的合法现用队不能被不满员攻略忽略');
assert.equal(currentAdvice.candidates[0].label, '当前主线队伍');
assert.match(currentAdvice.candidates[0].ranking.summary, /上阵 3\/3 人/);
assert.deepEqual(currentAdvice.candidates[0].comparison.added, []);
const sameAsGuide = recommendAccountLineups(currentProfile, config);
assert.equal(sameAsGuide.candidates.length, 1, '当前队伍与攻略站位一致时不能重复展示');
const unicodeProfile = structuredClone(profile), composed = 'é', decomposed = 'e\u0301';
unicodeProfile.snapshot.groups.heroes.data.heroes = [composed, decomposed].map(heroId => ({ heroId, name: heroId, career: '战士', level: 1, power: '1' }));
unicodeProfile.snapshot.groups.lineup.data.capacity = 2;
unicodeProfile.snapshot.groups.lineup.data.formation = { presetId: 1, heroPositions: [
  { heroId: decomposed, pos: { x: 4, y: 4 } }, { heroId: composed, pos: { x: 1, y: 1 } },
] };
const unicodeConfig = structuredClone(config);
unicodeConfig.tables.HeroCfg.data = [composed, decomposed].map(id => ({ id, name: id, career: '战士' }));
unicodeConfig.tables.HeroStrategyFormationCfg.data = [{ formId: 1, formInfo: '字符测试', heros: [[composed], [decomposed]],
  heroPos: [['前'], ['后']], heroStance: [['1,1'], ['4,4']] }];
assert.equal(recommendAccountLineups(unicodeProfile, unicodeConfig).candidates.length, 1, '相同站位的不同顺序应精确去重');
const manyProfile = structuredClone(profile);
manyProfile.snapshot.groups.heroes.data.heroes = ['a', 'b', 'c', 'd', 'e'].map((heroId, index) => ({ heroId, name: heroId,
  career: '战士', level: 10, power: String([1000, 900, 800, 10, 1][index]) }));
manyProfile.snapshot.groups.lineup.data.capacity = 2;
manyProfile.snapshot.groups.lineup.data.formation = { presetId: 1, heroPositions: [
  { heroId: 'd', pos: { x: 1, y: 1 } }, { heroId: 'e', pos: { x: 4, y: 4 } },
] };
const manyConfig = structuredClone(config);
manyConfig.tables.HeroCfg.data = manyProfile.snapshot.groups.heroes.data.heroes.map(hero => ({ id: hero.heroId, name: hero.name, career: hero.career }));
manyConfig.tables.HeroStrategyFormationCfg.data = ['b', 'c', 'd'].map((id, index) => ({ formId: 1, formInfo: '推关' + index,
  heros: [['a'], [id]], heroPos: [['前'], ['后']], heroStance: [['1,1'], ['4,4']] }));
const manyAdvice = recommendAccountLineups(manyProfile, manyConfig);
assert.equal(manyAdvice.candidates.length, 3); assert.equal(manyAdvice.candidates[0].source, 'guide');
assert(manyAdvice.candidates.some(item => item.source === 'current'), '多个攻略候选时仍应保留合法现用队');
const invalidCurrent = structuredClone(currentProfile); invalidCurrent.snapshot.groups.lineup.data.formation.heroPositions[2].heroId = 'missing';
assert(!recommendAccountLineups(invalidCurrent, partialGuideConfig).candidates.some(item => item.source === 'current'), '未持有英雄不能作为当前可用队');
const reservedCurrent = structuredClone(currentProfile);
reservedCurrent.snapshot.groups.base.data.buildings.push({ buildingId: '1远征船', level: 1, formation: { heroes: [{ heroId: 'c' }] } });
assert(!recommendAccountLineups(reservedCurrent, partialGuideConfig).candidates.some(item => item.source === 'current'), '已知占用队员不可纳入候选');
const lockedCurrent = structuredClone(currentProfile); lockedCurrent.snapshot.groups.lineup.data.unlockedPresetIds = [];
assert(!recommendAccountLineups(lockedCurrent, partialGuideConfig).candidates.some(item => item.source === 'current'));
const multiConfig = structuredClone(config);
multiConfig.tables.HeroUpgradeCfg = { data: Array.from({ length: 12 }, (_, index) => ({ level: index + 1, reqPlayerLv: 1, exp: 1 })) };
multiConfig.tables.HeroStrategyFormationCfg.data.push({ formId: 1, formInfo: '另一套推关', heros: [['b'], ['c']], heroPos: [['前'], ['后']], heroStance: [['1,1'], ['4,4']] });
const multiProfile = structuredClone(profile);
multiProfile.identity = { level: 30 };
multiProfile.snapshot.groups.inventory = group({ items: [{ itemId: '英雄经验', quantity: '3' }] });
const multi = recommendAccountLineups(multiProfile, multiConfig, { reserve: 0, pending: false, revision: 1 });
assert.equal(multi.candidates.length, 2);
assert.equal(multi.candidates[0].growth.steps[0].heroId, 'c');
assert.equal(multi.candidates[1].growth.steps[0].heroId, 'c');
assert.equal(multi.growth.steps[0].heroId, 'c', '首页仍使用首选阵容的等级优先顺序');
const cappedMulti = recommendAccountLineups(multiProfile, multiConfig, { reserve: 0, pending: false, revision: 1 }, 1);
assert.deepEqual(cappedMulti.candidates.map(candidate => candidate.growth.total), [1, 1], '各候选分别估算，不合并或重复共享预算');
assert.deepEqual(cappedMulti.candidates.map(candidate => candidate.growth.steps[0].heroId), ['c', 'c']);
const compileArgs = { profile: multiProfile, candidate: multi.candidates[0], config: multiConfig, settingsRevision: 1 };
const compiled = compileDevelopmentSteps(compileArgs);
assert.deepEqual(compiled, [{ heroId: 'c', from: 8, to: 9, exp: 1 }, { heroId: 'c', from: 9, to: 10, exp: 1 }, { heroId: 'c', from: 10, to: 11, exp: 1 }]);
const forgedPriority = structuredClone(multi.candidates[0]); forgedPriority.growth.priority.heroIds.reverse();
assert.throws(() => compileDevelopmentSteps({ ...compileArgs, candidate: forgedPriority }), /优先顺序/, '不能接受被篡改的培养顺序');
const staleCompile = structuredClone(multiProfile); staleCompile.snapshot.groups.inventory.expiresAt = Date.now() - 1;
assert.throws(() => compileDevelopmentSteps({ ...compileArgs, profile: staleCompile }), /过期/);
assert.throws(() => compileDevelopmentSteps({ ...compileArgs, settingsRevision: 2 }), /版本/);
const alteredLevel = structuredClone(multiProfile); alteredLevel.snapshot.groups.heroes.data.heroes[0].level++;
assert.throws(() => compileDevelopmentSteps({ ...compileArgs, profile: alteredLevel }), /等级/);
const alteredCost = structuredClone(multiConfig); alteredCost.tables.HeroUpgradeCfg.data[10].exp = 2;
assert.throws(() => compileDevelopmentSteps({ ...compileArgs, config: alteredCost }), /费用|预算/);
const unsafeBudget = structuredClone(multi.candidates[0]); unsafeBudget.growth.budget = 4;
assert.throws(() => compileDevelopmentSteps({ ...compileArgs, candidate: unsafeBudget }), /库存|预算/);
const hugeStock = structuredClone(multiProfile); hugeStock.snapshot.groups.inventory.data.items[0].quantity = '9'.repeat(30);
assert.throws(() => compileDevelopmentSteps({ ...compileArgs, profile: hugeStock }), /库存/);
const duplicates = structuredClone(multi.candidates[0]); duplicates.heroes.push(duplicates.heroes[0]);
assert.throws(() => compileDevelopmentSteps({ ...compileArgs, candidate: duplicates }), /重复/);
const root = fs.realpathSync(os.tmpdir());
const temporary = fs.mkdtempSync(path.join(root, 'cw-plan-pipeline-'));
try {
  const plan = createDevelopmentBudget('a', 'pipeline', { file: path.join(temporary, 'plan.json') });
  const proposal = plan.create({ roleKey: '1@2', snapshotId: multiProfile.snapshot.id, snapshotRevision: multiProfile.snapshot.revision,
    settingsRevision: 1, configVersion: 'cfg-1', ruleVersion: 'rules-1', expiresAt: Math.min(...['heroes', 'lineup', 'inventory'].map(key => multiProfile.snapshot.groups[key].expiresAt)),
    minReserve: multi.growth.reserve, maxExp: multi.growth.budget, steps: compiled });
  plan.authorize({ digest: proposal.digest, roleKey: '1@2', snapshotId: multiProfile.snapshot.id, snapshotRevision: multiProfile.snapshot.revision,
    settingsRevision: 1, configVersion: 'cfg-1', ruleVersion: 'rules-1', consent: true });
  const scope = { roleKey: '1@2', settingsRevision: 1, configVersion: 'cfg-1', ruleVersion: 'rules-1' };
  const outOfOrder = compiled.at(-1);
  assert.throws(() => plan.reserve({ ...scope, id: 'early', heroId: outOfOrder.heroId, level: outOfOrder.from, exp: outOfOrder.exp }), /变化/);
  for (const [index, step] of compiled.entries()) {
    const id = 'step-' + index;
    assert.equal(plan.reserve({ ...scope, id, heroId: step.heroId, level: step.from, exp: step.exp }).sendAllowed, true);
    plan.confirm({ id, roleKey: '1@2', heroId: step.heroId, from: step.from, to: step.to });
  }
  assert.equal(plan.read().basis.maxExp, multi.growth.budget);
  assert.equal(plan.read().spent, multi.growth.total);
  assert.equal(plan.read().state, 'completed');
} finally {
  assert.equal(path.dirname(temporary), root);
  fs.rmSync(temporary, { recursive: true, force: true });
}
console.log('阵容建议通过：已拥有/解锁/容量、占用排除、稀疏候选、大整数和过期资料');
