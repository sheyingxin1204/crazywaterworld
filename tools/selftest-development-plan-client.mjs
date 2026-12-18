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
  const { parseDevelopmentPlanPreview } = await import(pathToFileURL(outfile));
  const expected = { accountId: 'a', roleKey: '1@2', snapshotId: 'snapshot', snapshotRevision: 4,
    candidateId: 'a'.repeat(64), settingsRevision: 0, settingsToken: 'b'.repeat(64), maxExp: 10, now: 1000 };
  const valid = { schemaVersion: 1, state: 'review_only', accountId: 'a', roleKey: '1@2', snapshotId: 'snapshot', snapshotRevision: 4,
    candidateId: expected.candidateId, settingsRevision: 0, settingsToken: expected.settingsToken, message: '仅供核对', expiresAt: 2000,
    fingerprint: 'c'.repeat(64), team: { label: '主线', heroes: [{ heroId: 'h', name: '船长', level: 1 }] },
    budget: { requestedMaxExp: 10, maxExp: 10, reserve: 2, estimatedExp: 5 },
    steps: [{ heroId: 'h', from: 1, to: 2, exp: 2 }, { heroId: 'h', from: 2, to: 3, exp: 3 }] };
  assert.equal(parseDevelopmentPlanPreview(valid, expected).state, 'review_only');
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
  console.log('方案预览客户端契约通过：账号、角色、版本、有效期与预算一致性');
} finally { assert.equal(path.dirname(dir), root); fs.rmSync(dir, { recursive: true, force: true }); }
