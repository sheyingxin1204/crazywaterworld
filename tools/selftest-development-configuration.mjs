import assert from 'node:assert/strict';
import { defaultSettings, validateSettings } from '../src/automation-settings.mjs';
import { buildDevelopmentConfiguration } from '../src/development-configuration.mjs';
import { developmentDesiredSettings, developmentPreview } from '../src/development-preview.mjs';
import { lineupCandidateId } from '../src/lineup-advice.mjs';

const settings = defaultSettings();
settings.resources.allowDiamonds = true; settings.resources.diamondDailyLimit = 17;
settings.heroes.keepExp = 123; settings.heroes.star = true; settings.heroes.heroIds = ['old'];
settings.lineups.presets = [{ id: 'existing', name: '用户原阵容', formation: { presetId: 1, petUid: '0', heroPositions: [{ heroId: 'old', pos: { x: 1, y: 1 } }] } }];
settings.lineups.mainlinePresetId = 'existing'; settings.lineups.trialPresets = [{ raidId: '2', presetId: 'existing' }];
const entry = { settings: validateSettings(settings), revision: 3 };
const candidate = { label: '主线参考', heroes: [{ heroId: 'h1' }, { heroId: 'h2' }],
  formation: { presetId: 1, heroPositions: [{ heroId: 'h1', pos: { x: 1, y: 1 } }, { heroId: 'h2', pos: { x: 2, y: 1 } }] }, growth: { state: 'ready' } };
candidate.candidateId = lineupCandidateId(candidate);
const profile = { account: { id: 'a' }, snapshot: { id: 's', revision: 1, groups: {
  heroes: { data: { heroes: [{ heroId: 'h1' }, { heroId: 'h2' }] } },
  lineup: { data: { capacity: 2, unlockedPresetIds: [1], formation: { presetId: 1, petUid: '9007199254740997', heroPositions: [] } } },
} } };
const config = { tables: { FormationTypePositionCfg: { data: [{ id: 1, position: [1, 1] }, { id: 1, position: [2, 1] }] } } };
const args = { profile, candidate, settingsEntry: entry, config }, before = JSON.stringify(args);
const mutatedTargets = developmentDesiredSettings(candidate); mutatedTargets[0][2] = false;
assert.equal(developmentDesiredSettings(candidate)[0][2], true, '调用方不能修改共享映射规则');
assert.equal(buildDevelopmentConfiguration({ ...args, candidate: { heroes: 'bad' } }).code, 'settings_unavailable');
const proposal = buildDevelopmentConfiguration(args);
assert.equal(proposal.state, 'ready', JSON.stringify(proposal));
assert.equal(JSON.stringify(args), before, '映射不得更改原资料和配置');
assert.match(proposal.settingsDigest, /^[a-f0-9]{64}$/);
assert.equal(proposal.lineup.previous, '用户原阵容'); assert.equal(proposal.lineup.pet, '保留当前海兽');
assert.equal(proposal.lineup.action, 'create');
const output = proposal.proposedSettings, id = 'development-' + candidate.candidateId;
assert.equal(output.lineups.mainlinePresetId, id);
assert.deepEqual(output.lineups.presets[0], entry.settings.lineups.presets[0]);
assert.deepEqual(output.lineups.trialPresets, entry.settings.lineups.trialPresets);
assert.equal(output.lineups.presets[1].formation.petUid, '9007199254740997', '大整数海兽UID不得丢失');
assert.equal(output.heroes.keepExp, 123); assert.equal(output.resources.allowDiamonds, true);
assert.equal(output.heroes.level, true); assert.equal(output.heroes.star, false);
assert.deepEqual(output.heroes.heroIds, ['h1', 'h2']);
const priorityProfile = structuredClone(profile); priorityProfile.snapshot.groups.heroes.data.heroes[0].level = 5;
priorityProfile.snapshot.groups.heroes.data.heroes[1].level = 1;
const priorityConfig = structuredClone(config); priorityConfig.tables.HeroCfg = { data: [{ id: 'h1' }, { id: 'h2' }] };
const priorityCandidate = structuredClone(candidate); priorityCandidate.growth.priority = { ruleVersion: 'lowest-level-v1', heroIds: ['h2', 'h1'] };
const prioritized = buildDevelopmentConfiguration({ ...args, profile: priorityProfile, candidate: priorityCandidate, config: priorityConfig });
assert.equal(prioritized.state, 'ready'); assert.deepEqual(prioritized.proposedSettings.heroes.heroIds, ['h2', 'h1']);
const forgedPriority = structuredClone(priorityCandidate); forgedPriority.growth.priority.heroIds.reverse();
assert.equal(buildDevelopmentConfiguration({ ...args, profile: priorityProfile, candidate: forgedPriority, config: priorityConfig }).code, 'priority_changed');
const changes = developmentPreview(profile, candidate, entry).changes;
const get = (object, path) => path.split('.').reduce((value, key) => value[key], object);
for (const change of changes) {
  assert.deepEqual(get(entry.settings, change.path), change.before);
  assert.deepEqual(get(output, change.path), change.after, '界面变化必须与配置映射一致');
}
const targetChanges = developmentDesiredSettings(candidate).filter(([path, , after]) => JSON.stringify(get(entry.settings, path)) !== JSON.stringify(after));
assert.deepEqual(changes.map(change => change.path), targetChanges.map(([path]) => path));
const untouched = structuredClone(output); untouched.lineups = structuredClone(entry.settings.lineups);
for (const [path] of developmentDesiredSettings(candidate)) { const [group, field] = path.split('.'); untouched[group][field] = structuredClone(entry.settings[group][field]); }
assert.deepEqual(untouched, entry.settings, '无关的所有设置必须逐项保留');
const reuseSettings = structuredClone(output); reuseSettings.lineups.presets[1].name = '已有名称';
const reused = buildDevelopmentConfiguration({ ...args, settingsEntry: { ...entry, settings: reuseSettings } });
assert.equal(reused.state, 'ready'); assert.equal(reused.lineup.action, 'reuse');
assert.equal(reused.proposedSettings.lineups.presets[1].name, '已有名称');
const conflictSettings = structuredClone(reuseSettings); conflictSettings.lineups.presets[1].formation.heroPositions[0].pos.x = 9;
assert.equal(buildDevelopmentConfiguration({ ...args, settingsEntry: { ...entry, settings: conflictSettings } }).code, 'preset_conflict');
const unknownPet = structuredClone(profile); unknownPet.snapshot.groups.lineup.data.formation.petUid = null;
assert.equal(buildDevelopmentConfiguration({ ...args, profile: unknownPet }).code, 'pet_unknown');
const noPet = structuredClone(profile); noPet.snapshot.groups.lineup.data.formation.petUid = '0';
assert.equal(buildDevelopmentConfiguration({ ...args, profile: noPet }).lineup.pet, '当前未携带海兽');
const differentOrder = structuredClone(candidate); differentOrder.heroes.reverse();
assert.equal(buildDevelopmentConfiguration({ ...args, candidate: differentOrder }).code, 'team_mismatch');
const staleCandidate = structuredClone(candidate); staleCandidate.formation.heroPositions[0].pos.x = 9;
assert.equal(buildDevelopmentConfiguration({ ...args, candidate: staleCandidate }).code, 'settings_unavailable', '旧候选标识不能绑定新的站位');
const locked = structuredClone(profile); locked.snapshot.groups.lineup.data.unlockedPresetIds = [];
assert.equal(buildDevelopmentConfiguration({ ...args, profile: locked }).code, 'formation_invalid');
const notOwned = structuredClone(profile); notOwned.snapshot.groups.heroes.data.heroes.pop();
assert.equal(buildDevelopmentConfiguration({ ...args, profile: notOwned }).code, 'formation_invalid');
const badPosition = structuredClone(candidate); badPosition.formation.heroPositions[0].pos.x = 9; badPosition.candidateId = lineupCandidateId(badPosition);
assert.equal(buildDevelopmentConfiguration({ ...args, candidate: badPosition }).code, 'formation_invalid');
const badCapacity = structuredClone(profile); badCapacity.snapshot.groups.lineup.data.capacity = 1;
assert.equal(buildDevelopmentConfiguration({ ...args, profile: badCapacity }).code, 'formation_invalid');
assert.equal(buildDevelopmentConfiguration({ ...args, settingsEntry: { ...entry, recovery: { required: true } } }).code, 'settings_unavailable');
console.log('培养配置映射通过：原字段保留、阵容与海兽、绑定冲突和非法资料');
