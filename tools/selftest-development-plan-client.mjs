import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = fs.realpathSync(os.tmpdir()), dir = fs.mkdtempSync(path.join(root, 'cw-plan-client-'));
try {
  const outfile = path.join(dir, 'contract.mjs');
  await build({ entryPoints: [path.resolve('src/ui/client/contracts/development-plan.ts')], outfile, bundle: true, platform: 'node', format: 'esm', logLevel: 'silent' });
  const { parseDevelopmentPlanPreview, parseSavedDevelopmentDraft, parseSavedDraftHistory } = await import(pathToFileURL(outfile));
  const expected = { accountId: 'a', roleKey: '1@2', snapshotId: 'snapshot', snapshotRevision: 4,
    candidateId: 'a'.repeat(64), settingsRevision: 0, settingsToken: 'b'.repeat(64), maxExp: 10, now: 1000 };
  const valid = { schemaVersion: 1, state: 'review_only', accountId: 'a', roleKey: '1@2', snapshotId: 'snapshot', snapshotRevision: 4,
    candidateId: expected.candidateId, settingsRevision: 0, settingsToken: expected.settingsToken, message: '仅供核对', expiresAt: 2000,
    fingerprint: 'c'.repeat(64), team: { label: '主线', heroes: [{ heroId: 'h', name: '船长', level: 1 }] },
    budget: { requestedMaxExp: 10, maxExp: 10, reserve: 2, estimatedExp: 5 },
    steps: [{ heroId: 'h', from: 1, to: 2, exp: 2 }, { heroId: 'h', from: 2, to: 3, exp: 3 }] };
  assert.equal(parseDevelopmentPlanPreview(valid, expected).state, 'review_only');
  const locked = { ...valid, lockedHeroIds: ['h'] }, lockedExpected = { ...expected, lockedHeroIds: ['h'] };
  assert.equal(parseDevelopmentPlanPreview(locked, lockedExpected).state, 'review_only');
  assert.throws(() => parseDevelopmentPlanPreview(locked, expected), /无效/);
  assert.throws(() => parseDevelopmentPlanPreview({ ...locked, lockedHeroIds: ['other'] }, { ...expected, lockedHeroIds: ['other'] }), /无效/);
  assert.throws(() => parseDevelopmentPlanPreview({ ...locked, lockedHeroIds: ['h', 'h'] }, { ...expected, lockedHeroIds: ['h', 'h'] }), /无效/);
  const balanced = structuredClone(valid);
  balanced.team.heroes = [{ heroId: 'h', name: '高等级', level: 5 }, { heroId: 'k', name: '低等级', level: 1 }];
  balanced.growthRuleVersion = 'lowest-level-v1'; balanced.growthOrder = ['k', 'h'];
  balanced.growthPriorityReason = '低等级优先'; balanced.growthPriorityLimitation = '未评估实战';
  balanced.steps = [{ heroId: 'k', from: 1, to: 2, exp: 2 }, { heroId: 'h', from: 5, to: 6, exp: 3 }];
  assert.equal(parseDevelopmentPlanPreview(balanced, expected).state, 'review_only');
  const wrongOrder = structuredClone(balanced); wrongOrder.growthOrder = ['h', 'k'];
  assert.throws(() => parseDevelopmentPlanPreview(wrongOrder, expected), /无效/);
  const duplicateOrder = structuredClone(balanced); duplicateOrder.growthOrder = ['k', 'k'];
  assert.throws(() => parseDevelopmentPlanPreview(duplicateOrder, expected), /无效/);
  const wrongRule = structuredClone(balanced); wrongRule.growthRuleVersion = 'unknown-v2';
  assert.throws(() => parseDevelopmentPlanPreview(wrongRule, expected), /无效/);
  const outOfSequence = structuredClone(balanced); outOfSequence.steps.reverse();
  assert.throws(() => parseDevelopmentPlanPreview(outOfSequence, expected), /无效/);
  const versioned = { ...valid, recommendationRuleVersion: 'mainline-rank-v1' };
  assert.equal(parseDevelopmentPlanPreview(versioned, expected).recommendationRuleVersion, 'mainline-rank-v1');
  assert.throws(() => parseDevelopmentPlanPreview({ ...versioned, recommendationRuleVersion: 'bad version' }, expected), /无效/);
  const mapped = structuredClone(valid); mapped.configuration = { state: 'mapped', message: '只读', settingsDigest: 'd'.repeat(64),
    lineup: { action: 'create', name: '推荐主线', previous: '当前阵容', pet: '保留当前海兽', message: '需核对' } };
  assert.equal(parseDevelopmentPlanPreview(mapped, expected).configuration.state, 'mapped');
  const canonicalMapping = structuredClone(mapped); canonicalMapping.configuration.digestFormat = 'stable-v1';
  assert.equal(parseDevelopmentPlanPreview(canonicalMapping, expected).configuration.digestFormat, 'stable-v1');
  canonicalMapping.configuration.digestFormat = 'unknown'; assert.throws(() => parseDevelopmentPlanPreview(canonicalMapping, expected), /无效/);
  const badMapping = structuredClone(mapped); badMapping.configuration.proposedSettings = { secret: true };
  assert.throws(() => parseDevelopmentPlanPreview(badMapping, expected), /无效/);
  const blockedMapping = structuredClone(valid); blockedMapping.configuration = { state: 'blocked', code: 'pet_unknown', message: '海兽未确认' };
  assert.equal(parseDevelopmentPlanPreview(blockedMapping, expected).configuration.state, 'blocked');
  const invalid = mutate => { const copy = structuredClone(valid); mutate(copy); assert.throws(() => parseDevelopmentPlanPreview(copy, expected), /无效/); };
  invalid(v => { v.accountId = 'b'; }); invalid(v => { v.roleKey = '9@2'; });
  invalid(v => { v.snapshotRevision++; }); invalid(v => { v.settingsToken = '0'.repeat(64); });
  invalid(v => { v.candidateId = '0'.repeat(64); }); invalid(v => { v.expiresAt = 1000; });
  invalid(v => { v.budget.maxExp = 11; }); invalid(v => { v.budget.reserve = -1; });
  invalid(v => { v.budget.estimatedExp = 4; }); invalid(v => { v.steps[1].from = 1; });
  invalid(v => { v.steps[0].heroId = 'other'; }); invalid(v => { v.steps[0].exp = Number.MAX_SAFE_INTEGER; });
  invalid(v => { v.team.heroes.push({ ...v.team.heroes[0] }); });
  invalid(v => { v.team.heroes.push({ heroId: 'k', name: '水手', level: 1 });
    v.steps = [{ heroId: 'h', from: 1, to: 2, exp: 1 }, { heroId: 'k', from: 1, to: 2, exp: 1 }, { heroId: 'h', from: 2, to: 3, exp: 3 }]; });
  const blocked = { schemaVersion: 1, state: 'blocked', accountId: 'a', roleKey: '1@2', snapshotId: 'snapshot', snapshotRevision: 4,
    candidateId: expected.candidateId, settingsRevision: 0, settingsToken: expected.settingsToken, requestedMaxExp: 10, message: '经验不足' };
  assert.equal(parseDevelopmentPlanPreview(blocked, expected).state, 'blocked');
  assert.throws(() => parseDevelopmentPlanPreview({ ...blocked, requestedMaxExp: 0 }, expected), /无效/);
  const manual = { ...blocked, state: 'manual_only', expiresAt: 2000, message: '只供手动核对',
    manual: { kind: 'skill', title: '船长升级技能需技能书 2', reason: '先确认材料' } };
  assert.equal(parseDevelopmentPlanPreview(manual, expected).state, 'manual_only');
  for (const change of [v => { v.expiresAt = 1000; }, v => { v.manual.kind = 'level'; },
    v => { v.manual.title = ''; }, v => { v.manual.extra = true; }, v => { v.steps = []; },
    v => { v.fingerprint = 'c'.repeat(64); }, v => { v.requestedMaxExp = 0; }]) {
    const invalidManual = structuredClone(manual); change(invalidManual);
    assert.throws(() => parseDevelopmentPlanPreview(invalidManual, expected), /无效/);
  }
  const enriched = { ...valid, manual: { kind: 'star', title: '船长升星需碎片 2', reason: '未计入等级预算' } };
  assert.equal(parseDevelopmentPlanPreview(enriched, expected).manual.kind, 'star');
  assert.throws(() => parseDevelopmentPlanPreview({ ...enriched, manual: { kind: 'other', title: 'x', reason: 'x' } }, expected), /无效/);
  const savedLocked = { schemaVersion: 1, record: { id: locked.fingerprint, instance: 'd'.repeat(48), savedAt: 500, expired: true, preview: locked } };
  assert.deepEqual(parseSavedDevelopmentDraft(savedLocked, 'a', '1@2').preview.lockedHeroIds, ['h']);
  const saved = { schemaVersion: 1, record: { id: valid.fingerprint, instance: 'd'.repeat(48), savedAt: 500, expired: true, preview: valid } };
  assert.equal(parseSavedDevelopmentDraft({ schemaVersion: 1, record: null }, 'a', '1@2'), null);
  assert.equal(parseSavedDevelopmentDraft(saved, 'a', '1@2').id, valid.fingerprint, '过期草稿仍可展示但不能当作当前预览');
  assert.throws(() => parseSavedDevelopmentDraft(saved, 'b', '1@2'), /无效/);
  assert.throws(() => parseSavedDevelopmentDraft(saved, 'a', '9@2'), /无效/);
  assert.throws(() => parseSavedDevelopmentDraft({ ...saved, record: { ...saved.record, id: '0'.repeat(64) } }, 'a', '1@2'), /无法读取/);
  const savedBadCost = structuredClone(saved); savedBadCost.record.preview.steps[0].exp = 99;
  assert.throws(() => parseSavedDevelopmentDraft(savedBadCost, 'a', '1@2'), /无效/);
  const row = { id: valid.fingerprint, instance: 'd'.repeat(48), accountId: 'a', roleKey: '1@2', savedAt: 500,
    expiresAt: 2000, expired: true, label: '主线', estimatedExp: 5, steps: 2 };
  assert.equal(parseSavedDraftHistory({ schemaVersion: 1, records: [row] }, 'a', '1@2').length, 1);
  assert.throws(() => parseSavedDraftHistory({ schemaVersion: 1, records: [row] }, 'b', ''), /无法读取/);
  assert.throws(() => parseSavedDraftHistory({ schemaVersion: 1, records: [row] }, 'a', '9@2'), /无法读取/);
  assert.throws(() => parseSavedDraftHistory({ schemaVersion: 1, records: [row, row] }, 'a', ''), /无法读取/);
  console.log('方案预览客户端契约通过：账号、角色、版本、有效期与预算一致性');
} finally { assert.equal(path.dirname(dir), root); fs.rmSync(dir, { recursive: true, force: true }); }
