import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { createDevelopmentDrafts } from '../src/development-plan-drafts.mjs';
import { defaultSettings } from '../src/automation-settings.mjs';
import { recommendAccountLineups } from '../src/lineup-advice.mjs';
import { buildDevelopmentPlanPreview } from '../src/development-plan-preview.mjs';
import { buildDevelopmentConfiguration } from '../src/development-configuration.mjs';

const now = Date.now(), group = data => ({ status: 'fresh', expiresAt: now + 60_000, data });
const profile = { account: { id: 'a' }, connected: true, paused: false, reason: null,
  identity: { roleKey: '1@2', level: 10 }, generation: { session: 3 }, config: { generation: 1, version: 'v1' },
  snapshot: { id: 'snapshot', revision: 4, identity: { roleKey: '1@2', level: 10 }, sessionGeneration: 3, configGeneration: 1, configVersion: 'v1', groups: {
    heroes: group({ heroes: [{ heroId: 'a', name: '船长', level: 1, power: '10' }, { heroId: 'b', name: '水手', level: 1, power: '8' }] }),
    lineup: group({ capacity: 2, unlockedPresetIds: [1] }), inventory: group({ items: [{ itemId: '英雄经验', quantity: '6' }] }),
    base: group({ buildings: [] }), museum: { status: 'locked', data: null },
  } } };
const config = { tables: {
  HeroCfg: { data: [{ id: 'a', name: '船长' }, { id: 'b', name: '水手' }] },
  HeroUpgradeCfg: { data: [{ level: 1, reqPlayerLv: 1, exp: 0 }, { level: 2, reqPlayerLv: 1, exp: 2 }, { level: 3, reqPlayerLv: 1, exp: 2 }] },
  FormationTypePositionCfg: { data: [{ id: 1, position: [1, 1] }, { id: 1, position: [2, 1] }] },
  FormationHeroNumCfg: { data: [{ mainlineStage: 0, heroNum: 2 }] },
  HeroStrategyFormationCfg: { data: [{ formId: 1, formInfo: '主线', heros: [['a'], ['b']], heroPos: [['前'], ['后']], heroStance: [['1,1'], ['2,1']] }] },
} };
const settings = defaultSettings(); settings.heroes.keepExp = 1;
const settingsEntry = { settings, revision: 7 }, growthBasis = { reserve: 1, revision: 7, pending: false }, maxExp = 3;
const advice = recommendAccountLineups(profile, config, growthBasis, maxExp, settingsEntry);
const expected = { snapshotId: 'snapshot', snapshotRevision: 4, settingsRevision: 7, settingsToken: advice.candidates[0].development.settingsToken, candidateId: advice.candidates[0].candidateId };
const args = { profile, advice, config, settingsEntry, growthBasis, expected, maxExp, now };
const before = JSON.stringify(args), preview = buildDevelopmentPlanPreview(args);
assert.equal(preview.state, 'review_only'); assert.equal(preview.accountId, 'a'); assert.equal(preview.roleKey, '1@2');
assert.deepEqual(preview.budget, { requestedMaxExp: 3, maxExp: 3, reserve: 1, estimatedExp: 2 });
assert.deepEqual(preview.steps, [{ heroId: 'a', from: 1, to: 2, exp: 2 }]);
assert.equal(preview.team.heroes[0].name, '船长'); assert.equal(preview.expiresAt, now + 60_000);
assert.match(preview.fingerprint, /^[a-f0-9]{64}$/); assert.equal(buildDevelopmentPlanPreview(args).fingerprint, preview.fingerprint);
assert.equal(preview.configuration.state, 'blocked'); assert.equal(preview.configuration.code, 'pet_unknown');
const withPet = structuredClone(profile); withPet.snapshot.groups.lineup.data.formation = { presetId: 1, petUid: '9007199254740997', heroPositions: [] };
const mapped = buildDevelopmentPlanPreview({ ...args, profile: withPet });
assert.equal(mapped.configuration.state, 'mapped'); assert.equal(mapped.configuration.lineup.pet, '保留当前海兽');
assert.equal(mapped.configuration.digestFormat, 'stable-v1');
assert.equal(mapped.configuration.lineup.previous, '使用当前阵容'); assert.match(mapped.configuration.settingsDigest, /^[a-f0-9]{64}$/);
assert.equal(mapped.configuration.proposedSettings, undefined, '预览不得发送完整配置');
assert.notEqual(mapped.fingerprint, preview.fingerprint, '海兽和绑定变化必须纳入预览指纹');
const currentProfile = structuredClone(withPet);
currentProfile.snapshot.groups.lineup.data.formation = { presetId: 1, petUid: '0', heroPositions: [
  { heroId: 'a', pos: { x: 1, y: 1 } }, { heroId: 'b', pos: { x: 2, y: 1 } },
] };
const partialConfig = structuredClone(config);
partialConfig.tables.HeroStrategyFormationCfg.data[0].heros = [['a']];
partialConfig.tables.HeroStrategyFormationCfg.data[0].heroPos = [['前']];
partialConfig.tables.HeroStrategyFormationCfg.data[0].heroStance = [['1,1']];
const currentAdvice = recommendAccountLineups(currentProfile, partialConfig, growthBasis, maxExp, settingsEntry);
assert.equal(currentAdvice.candidates[0].source, 'current');
const currentExpected = { ...expected, candidateId: currentAdvice.candidates[0].candidateId };
const currentPlan = buildDevelopmentPlanPreview({ ...args, profile: currentProfile, config: partialConfig, advice: currentAdvice, expected: currentExpected });
assert.equal(currentPlan.configuration.state, 'mapped'); assert.equal(currentPlan.configuration.lineup.pet, '当前未携带海兽');
assert.equal(currentPlan.recommendationRuleVersion, 'mainline-rank-v1');
assert(preview.blockers.length); assert.equal(JSON.stringify(args), before, '只读预览不能修改资料或设置');
const conflict = (value, code) => assert.throws(() => buildDevelopmentPlanPreview(value), error => error.code === code);
conflict({ ...args, expected: { ...expected, snapshotRevision: 5 } }, 'preview_changed');
conflict({ ...args, expected: { ...expected, settingsRevision: 8 } }, 'preview_changed');
conflict({ ...args, advice: { ...advice, ruleVersion: 'old-rule' } }, 'preview_changed');
conflict({ ...args, expected: { ...expected, settingsToken: '0'.repeat(64) } }, 'preview_changed');
conflict({ ...args, expected: { ...expected, candidateId: '0'.repeat(64) } }, 'candidate_changed');
const duplicateAdvice = structuredClone(advice); duplicateAdvice.candidates.push(structuredClone(duplicateAdvice.candidates[0]));
conflict({ ...args, advice: duplicateAdvice }, 'candidate_changed');
conflict({ ...args, expected: { ...expected, candidateId: 'bad' } }, 'invalid_preview');
conflict({ ...args, maxExp: -1 }, 'invalid_preview');
conflict({ ...args, maxExp: 4 }, 'preview_changed');
const paused = structuredClone(profile); paused.paused = true;
conflict({ ...args, profile: paused }, 'profile_unavailable');
const changedRole = structuredClone(profile); changedRole.identity.roleKey = '9@2';
conflict({ ...args, profile: changedRole }, 'profile_unavailable');
const changedLevel = structuredClone(profile); changedLevel.identity.level++;
conflict({ ...args, profile: changedLevel }, 'profile_unavailable');
const running = structuredClone(profile); running.task = { status: 'running' };
conflict({ ...args, profile: running }, 'profile_unavailable');
const expiredBase = structuredClone(profile); expiredBase.snapshot.groups.base.expiresAt = now - 1;
conflict({ ...args, profile: expiredBase }, 'preview_changed');
const changedConfig = structuredClone(config); changedConfig.tables.HeroUpgradeCfg.data[1].exp = 3;
conflict({ ...args, config: changedConfig }, 'preview_changed');
const pendingBasis = { ...growthBasis, pending: true }, pendingAdvice = recommendAccountLineups(profile, config, pendingBasis, maxExp, settingsEntry);
conflict({ ...args, growthBasis: pendingBasis, advice: pendingAdvice }, 'budget_unavailable');
const zeroAdvice = recommendAccountLineups(profile, config, growthBasis, 0, settingsEntry);
const blocked = buildDevelopmentPlanPreview({ ...args, advice: zeroAdvice, maxExp: 0 });
assert.equal(blocked.state, 'blocked'); assert.equal(blocked.candidateId, expected.candidateId); assert.equal(blocked.steps, undefined);
const defaultEntry = { settings: structuredClone(settings), revision: 0, baseRevision: 'a'.repeat(64) };
const defaultBasis = { reserve: 1, revision: 0, pending: false };
const defaultAdvice = recommendAccountLineups(profile, config, defaultBasis, maxExp, defaultEntry);
const defaultExpected = { ...expected, settingsRevision: 0, settingsToken: defaultAdvice.candidates[0].development.settingsToken };
const defaultPreview = buildDevelopmentPlanPreview({ ...args, advice: defaultAdvice, settingsEntry: defaultEntry, growthBasis: defaultBasis, expected: defaultExpected });
assert.equal(defaultPreview.state, 'review_only', '未保存高级设置的新账号也能查看只读方案');
const changedDefaults = { ...defaultEntry, baseRevision: 'b'.repeat(64) };
conflict({ ...args, advice: defaultAdvice, settingsEntry: changedDefaults, growthBasis: defaultBasis, expected: defaultExpected }, 'preview_changed');
const tempRoot = fs.realpathSync(os.tmpdir()), temp = fs.mkdtempSync(path.join(tempRoot, 'cw-plan-draft-'));
try {
  let current = now;
  const file = path.join(temp, 'drafts.json'), drafts = createDevelopmentDrafts({ file, now: () => current });
  assert.equal(drafts.latest('a', '1@2'), null); assert.equal(fs.existsSync(file), false, '读取空草稿不能写盘');
  assert.throws(() => drafts.save('a', preview, '0'.repeat(64)), /变化/);
  assert.throws(() => drafts.save('b', preview, preview.fingerprint), /变化/);
  assert.equal(fs.existsSync(file), false);
  const hugeFile = path.join(temp, 'huge.json'), huge = structuredClone(preview); huge.message = 'x'.repeat(9 * 1024 * 1024);
  assert.throws(() => createDevelopmentDrafts({ file: hugeFile, now: () => now }).save('a', huge, huge.fingerprint), /过大/);
  assert.equal(fs.existsSync(hugeFile), false, '超过容量的写入不能留下无法读取的文件');
  const oldPreview = structuredClone(preview); delete oldPreview.configuration; delete oldPreview.recommendationRuleVersion;
  const oldSemantic = { ...oldPreview };
  for (const key of ['schemaVersion', 'state', 'message', 'fingerprint']) delete oldSemantic[key];
  oldPreview.fingerprint = createHash('sha256').update(JSON.stringify(oldSemantic)).digest('hex');
  const oldStore = createDevelopmentDrafts({ file: path.join(temp, 'old-review.json'), now: () => now });
  oldStore.save('a', oldPreview, oldPreview.fingerprint);
  assert.equal(oldStore.latest('a', '1@2').preview.configuration, undefined, '历史预览缺少新映射时仍可读取');
  const oldMapped = structuredClone(mapped); delete oldMapped.configuration.digestFormat; delete oldMapped.recommendationRuleVersion;
  const oldMapping = buildDevelopmentConfiguration({ profile: withPet, candidate: advice.candidates[0], settingsEntry, config });
  oldMapped.settingsDigest = createHash('sha256').update(JSON.stringify(settingsEntry.settings)).digest('hex');
  oldMapped.configuration.settingsDigest = createHash('sha256').update(JSON.stringify(oldMapping.proposedSettings)).digest('hex');
  const oldMappedSemantic = { ...oldMapped };
  for (const key of ['schemaVersion', 'state', 'message', 'fingerprint']) delete oldMappedSemantic[key];
  oldMapped.fingerprint = createHash('sha256').update(JSON.stringify(oldMappedSemantic)).digest('hex');
  oldStore.save('a', oldMapped, oldMapped.fingerprint);
  assert.equal(oldStore.latest('a', '1@2').preview.configuration.digestFormat, undefined, '旧版映射摘要仍可只读查看');
  const saved = drafts.save('a', preview, preview.fingerprint);
  assert.equal(saved.id, preview.fingerprint); assert.equal(saved.savedAt, now);
  assert.deepEqual(drafts.save('a', preview, preview.fingerprint), saved, '重复保存保持幂等');
  const otherRoleProfile = structuredClone(profile);
  otherRoleProfile.identity.roleKey = '9@2'; otherRoleProfile.snapshot.identity.roleKey = '9@2';
  const otherRoleAdvice = recommendAccountLineups(otherRoleProfile, config, growthBasis, maxExp, settingsEntry);
  const otherRole = buildDevelopmentPlanPreview({ ...args, profile: otherRoleProfile, advice: otherRoleAdvice });
  drafts.save('a', otherRole, otherRole.fingerprint);
  assert.equal(drafts.latest('a', '1@2').id, saved.id, '同账号不同角色不能混用草稿');
  assert.equal(drafts.latest('a').id, otherRole.fingerprint, '身份未知时可查看最近预览');
  const list = drafts.list('a'); assert.equal(list.length, 2); assert.equal(list[0].id, otherRole.fingerprint);
  assert.equal(drafts.list('a', '1@2').length, 1); assert.equal(drafts.list('b').length, 0);
  assert.equal(drafts.get('b', saved.id), null); assert.equal(drafts.get('a', saved.id).id, saved.id);
  assert.deepEqual(drafts.remove('b', saved.id, saved.instance), { removed: false });
  assert.throws(() => drafts.remove('a', saved.id, '0'.repeat(48)), /变化/);
  assert.deepEqual(drafts.remove('a', saved.id, saved.instance), { removed: true });
  assert.deepEqual(drafts.remove('a', saved.id, saved.instance), { removed: false }, '重复删除不会影响其他方案');
  const recreated = drafts.save('a', preview, preview.fingerprint);
  assert.notEqual(recreated.instance, saved.instance, '重新保存必须有新的记录代次');
  assert.throws(() => drafts.remove('a', saved.id, saved.instance), /变化/, '迟到删除不能移除重新保存的预览');
  assert.equal(drafts.get('a', saved.id).instance, recreated.instance);
  const legacyFile = path.join(temp, 'legacy.json'), legacyData = JSON.parse(fs.readFileSync(file, 'utf8'));
  delete legacyData.accounts.a[0].instance; fs.writeFileSync(legacyFile, JSON.stringify(legacyData));
  const legacy = createDevelopmentDrafts({ file: legacyFile, now: () => current });
  const old = legacy.list('a').find(row => row.id === otherRole.fingerprint);
  assert.match(old.instance, /^[a-f0-9]{64}$/); assert.deepEqual(legacy.remove('a', old.id, old.instance), { removed: true });
  assert.equal(legacy.get('a', saved.id).id, saved.id, '旧记录删除不影响其他方案');
  const raceFile = path.join(temp, 'race.json'), workerModule = pathToFileURL(path.resolve('src/development-plan-drafts.mjs')).href;
  const script = `const {createDevelopmentDrafts}=await import(process.argv[1]);const p=JSON.parse(process.argv[3]);const v=createDevelopmentDrafts({file:process.argv[2],now:()=>${now}}).save('a',p,p.fingerprint);console.log(JSON.stringify(v));`;
  const exec = promisify(execFile);
  const race = await Promise.all([1, 2].map(() => exec(process.execPath, ['--input-type=module', '-e', script, workerModule, raceFile, JSON.stringify(preview)])));
  assert.equal(JSON.parse(race[0].stdout).id, JSON.parse(race[1].stdout).id);
  assert.equal(JSON.parse(fs.readFileSync(raceFile, 'utf8')).accounts.a.length, 1, '跨进程重复保存只能形成一条记录');
  const raceRow = JSON.parse(race[0].stdout);
  const removeScript = `const {createDevelopmentDrafts}=await import(process.argv[1]);console.log(JSON.stringify(createDevelopmentDrafts({file:process.argv[2]}).remove('a',process.argv[3],process.argv[4])));`;
  const removed = await Promise.all([1, 2].map(() => exec(process.execPath, ['--input-type=module', '-e', removeScript, workerModule, raceFile, raceRow.id, raceRow.instance])));
  assert.deepEqual(removed.map(result => JSON.parse(result.stdout).removed).sort(), [false, true], '并发重复删除只能成功一次');
  let clockCalls = 0;
  const crossingExpiry = createDevelopmentDrafts({ file, now: () => ++clockCalls === 1 ? now : preview.expiresAt });
  assert.throws(() => crossingExpiry.save('a', preview, preview.fingerprint), /过期/, '排队等待后过期不能视为有效保存');
  assert.equal(drafts.latest('a', '1@2').expired, false);
  assert.equal(drafts.latest('a', '11@2'), null); assert.equal(drafts.latest('b', '1@2'), null);
  const changed = structuredClone(preview); changed.steps[0].exp++;
  assert.throws(() => drafts.save('a', changed, preview.fingerprint), /变化/);
  current = preview.expiresAt;
  assert.equal(drafts.latest('a', '1@2').expired, true);
  assert.throws(() => drafts.save('a', preview, preview.fingerprint), /变化|过期/);
  const corrupt = JSON.parse(fs.readFileSync(file, 'utf8')); corrupt.accounts.a[0].preview.steps[0].exp++;
  fs.writeFileSync(file, JSON.stringify(corrupt));
  assert.throws(() => drafts.latest('a', '1@2'), /损坏/);
} finally { assert.equal(path.dirname(temp), tempRoot); fs.rmSync(temp, { recursive: true, force: true }); }
console.log('发展方案预览通过：身份版本、候选、预算、有效期、冲突和只读不变性');
