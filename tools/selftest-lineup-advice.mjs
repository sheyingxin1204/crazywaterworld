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
assert.equal(matched.candidates[0].label, '常规推关');
assert.match(matched.candidates[0].candidateId, /^[a-f0-9]{64}$/);
const badFormation = structuredClone(matched.candidates[0]); badFormation.formation.heroPositions[1].pos = structuredClone(badFormation.formation.heroPositions[0].pos);
assert.equal(lineupCandidateId(badFormation), null, '重复站位不可生成候选标识');
const badHero = structuredClone(matched.candidates[0]); badHero.formation.heroPositions[1].heroId = badHero.formation.heroPositions[0].heroId;
assert.equal(lineupCandidateId(badHero), null, '重复英雄不可生成候选标识');
assert.equal(matched.candidates[0].power, '9007199254741010');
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
const multiConfig = structuredClone(config);
multiConfig.tables.HeroUpgradeCfg = { data: Array.from({ length: 12 }, (_, index) => ({ level: index + 1, reqPlayerLv: 1, exp: 1 })) };
multiConfig.tables.HeroStrategyFormationCfg.data.push({ formId: 1, formInfo: '另一套推关', heros: [['b'], ['c']], heroPos: [['前'], ['后']], heroStance: [['1,1'], ['4,4']] });
const multiProfile = structuredClone(profile);
multiProfile.identity = { level: 30 };
multiProfile.snapshot.groups.inventory = group({ items: [{ itemId: '英雄经验', quantity: '3' }] });
const multi = recommendAccountLineups(multiProfile, multiConfig, { reserve: 0, pending: false, revision: 1 });
assert.equal(multi.candidates.length, 2);
assert.equal(multi.candidates[0].growth.steps[0].heroId, 'a');
assert.equal(multi.candidates[1].growth.steps[0].heroId, 'b');
assert.equal(multi.growth.steps[0].heroId, 'a', '首页仍使用首选阵容估算');
const cappedMulti = recommendAccountLineups(multiProfile, multiConfig, { reserve: 0, pending: false, revision: 1 }, 1);
assert.deepEqual(cappedMulti.candidates.map(candidate => candidate.growth.total), [1, 1], '各候选分别估算，不合并或重复共享预算');
assert.deepEqual(cappedMulti.candidates.map(candidate => candidate.growth.steps[0].heroId), ['a', 'b']);
const compileArgs = { profile: multiProfile, candidate: multi.candidates[0], config: multiConfig, settingsRevision: 1 };
const compiled = compileDevelopmentSteps(compileArgs);
assert.deepEqual(compiled, [{ heroId: 'a', from: 10, to: 11, exp: 1 }, { heroId: 'a', from: 11, to: 12, exp: 1 }, { heroId: 'b', from: 9, to: 10, exp: 1 }]);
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
