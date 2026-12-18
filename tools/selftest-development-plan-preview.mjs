import assert from 'node:assert/strict';
import { defaultSettings } from '../src/automation-settings.mjs';
import { recommendAccountLineups } from '../src/lineup-advice.mjs';
import { buildDevelopmentPlanPreview } from '../src/development-plan-preview.mjs';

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
assert(preview.blockers.length); assert.equal(JSON.stringify(args), before, '只读预览不能修改资料或设置');
const conflict = (value, code) => assert.throws(() => buildDevelopmentPlanPreview(value), error => error.code === code);
conflict({ ...args, expected: { ...expected, snapshotRevision: 5 } }, 'preview_changed');
conflict({ ...args, expected: { ...expected, settingsRevision: 8 } }, 'preview_changed');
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
console.log('发展方案预览通过：身份版本、候选、预算、有效期、冲突和只读不变性');
