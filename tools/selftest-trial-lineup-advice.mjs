import assert from 'node:assert/strict';
import { recommendTrialLineups } from '../src/trial-lineup-advice.mjs';
const now = Date.now(), group = data => ({ status: 'fresh', expiresAt: now + 60000, data });
const hero = (heroId, name) => ({ heroId, name, career: '坦克', power: '100' });
const team = (label, id) => ({ label, heroes: [hero(id, id)], power: '100' });
const formation = heroId => ({ presetId: 1, petUid: '0', heroPositions: [{ heroId, pos: { x: 1, y: 1 } }] });
const profile = { identity: { level: 20 }, snapshot: { groups: {
  heroes: group({ heroes: [hero('a', '甲'), hero('b', '乙')] }),
  lineup: group({ capacity: 1, unlockedPresetIds: [1], formation: formation('a') }),
  progression: group({ trials: [{ raidId: 1, name: '英雄试炼', status: 'fresh', passedStage: 101 },
    { raidId: 2, name: '资源试炼', status: 'fresh', passedStage: 0 }, { raidId: 3, name: '未开放', status: 'locked', reason: { message: '角色 40 级开放' } }] }),
} } };
const config = { tables: { FormationTypePositionCfg: { data: [{ id: 1, position: [1, 1] }] }, TrialRaidStageCfg: { data: [
  { raidId: 1, stageId: 101, stageLevel: 1, openLevel: 10 }, { raidId: 1, stageId: 102, stageLevel: 2, openLevel: 10 },
  { raidId: 2, stageId: 201, stageLevel: 1, openLevel: 10 }, { raidId: 3, stageId: 301, stageLevel: 1, openLevel: 40 },
] } } };
const settings = { settings: { lineups: { presets: [{ id: 'b-team', name: '乙队', formation: formation('b') }], mainlinePresetId: '',
  trialPresets: [{ raidId: '2', presetId: 'b-team' }] } } };
const mainline = { expiresAt: now + 50000, candidates: [team('甲队', 'a'), team('乙队', 'b')] };
const before = JSON.stringify({ profile, config, settings, mainline });
const result = recommendTrialLineups(profile, config, mainline, settings, now);
assert.equal(result.state, 'ready'); assert.equal(result.expiresAt, now + 50000);
assert.equal(result.raids[0].progress.stageLevel, 2); assert.equal(result.raids[0].current.source, 'current');
assert.equal(result.raids[0].options[0].label, '甲队');
assert.equal(result.raids[1].progress.stageLevel, 1); assert.equal(result.raids[1].current.name, '乙队');
assert.equal(result.raids[1].options[0].label, '乙队', '按每个副本的独立绑定比较');
assert.equal(result.raids[2].progress.state, 'locked'); assert.equal(result.raids[2].options.length, 0);
assert.equal(JSON.stringify({ profile, config, settings, mainline }), before, '不得修改资料或设置');
const unknown = structuredClone(profile); unknown.snapshot.groups.progression.data.trials[0].passedStage = 999;
assert.equal(recommendTrialLineups(unknown, config, mainline, settings, now).raids[0].progress.state, 'unknown');
const stale = structuredClone(profile); stale.snapshot.groups.progression.expiresAt = now;
assert.equal(recommendTrialLineups(stale, config, mainline, settings, now).state, 'waiting');
const duplicate = structuredClone(config); duplicate.tables.TrialRaidStageCfg.data.push(duplicate.tables.TrialRaidStageCfg.data[0]);
assert.equal(recommendTrialLineups(profile, duplicate, mainline, settings, now).raids[0].progress.state, 'unknown');
const missing = recommendTrialLineups(profile, config, mainline, null, now);
assert.equal(missing.raids[1].current.state, 'unknown');
const gone = structuredClone(settings); gone.settings.lineups.presets[0].formation.heroPositions[0].heroId = 'missing';
assert.equal(recommendTrialLineups(profile, config, mainline, gone, now).raids[1].current.state, 'unknown');
const complete = structuredClone(profile); complete.snapshot.groups.progression.data.trials[0].passedStage = 102;
assert.equal(recommendTrialLineups(complete, config, mainline, settings, now).raids[0].progress.state, 'complete');
const gated = structuredClone(profile); gated.identity.level = 5;
assert.equal(recommendTrialLineups(gated, config, mainline, settings, now).raids[0].progress.state, 'locked');
console.log('试炼阵容建议通过：独立绑定与下一关、等级门槛、失效及未知数据均只读处理');
