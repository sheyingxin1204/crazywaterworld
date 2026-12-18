import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createDevelopmentBudget, developmentBudgetFile } from '../src/development-budget.mjs';

if (process.argv[2] === 'worker') {
  const budget = createDevelopmentBudget('a', 'race', { file: process.argv[3] });
  const result = budget.reserve({ id: process.argv[4], roleKey: '1@2', settingsRevision: 3, configVersion: 'cfg-1', ruleVersion: 'rules-1', heroId: 'hero-a', level: 1, exp: 4 });
  console.log(JSON.stringify(result));
} else {
  const tempRoot = fs.realpathSync(os.tmpdir());
  const temporary = fs.mkdtempSync(path.join(tempRoot, 'cw-plan-budget-'));
  let clock = 1_800_000_000_000;
  const now = () => clock;
  const file = path.join(temporary, 'plan.json');
  const ledger = createDevelopmentBudget('a', 'plan-1', { file, now });
  const basis = { roleKey: '1@2', snapshotId: 'snapshot', snapshotRevision: 4, settingsRevision: 3, configVersion: 'cfg-1', ruleVersion: 'rules-1',
    expiresAt: clock + 1000, maxExp: 10,
    steps: [{ heroId: 'hero-a', from: 1, to: 2, exp: 4 }, { heroId: 'hero-b', from: 4, to: 5, exp: 6 }] };
  try {
    assert.notEqual(developmentBudgetFile('a', 'plan-1'), developmentBudgetFile('b', 'plan-1'));
    assert.notEqual(developmentBudgetFile('a', 'plan-1'), developmentBudgetFile('a', 'plan-2'));
    assert.throws(() => ledger.read(), /不存在/);
    const draft = ledger.create(basis);
    assert.equal(draft.state, 'draft'); assert.equal(draft.spent, 0);
    assert.throws(() => ledger.create(basis), /不能覆盖/);
    const input = { id: 'one', roleKey: '1@2', settingsRevision: 3, configVersion: 'cfg-1', ruleVersion: 'rules-1', heroId: 'hero-a', level: 1, exp: 4 };
    assert.equal(ledger.reserve(input).sendAllowed, false, '未确认方案不能发送');
    const approval = { digest: draft.digest, roleKey: '1@2', snapshotId: 'snapshot', snapshotRevision: 4, settingsRevision: 3, configVersion: 'cfg-1', ruleVersion: 'rules-1', consent: true };
    for (const invalid of [{ ...approval, consent: false }, { ...approval, digest: 'changed' }, { ...approval, snapshotRevision: 3 }, { ...approval, roleKey: '9@2' }, { ...approval, settingsRevision: 4 }, { ...approval, configVersion: 'changed' }, { ...approval, ruleVersion: 'changed' }]) {
      assert.throws(() => ledger.authorize(invalid), /变化/);
    }
    const authorized = ledger.authorize(approval);
    assert.equal(authorized.state, 'authorized'); assert.equal(authorized.authorizedAt, clock);
    assert.equal(ledger.authorize(approval).revision, 1, '重复确认不增加版本');
    assert.throws(() => ledger.reserve({ ...input, roleKey: '9@2' }), /变化/);
    assert.throws(() => ledger.reserve({ ...input, settingsRevision: 4 }), /变化/);
    assert.throws(() => ledger.reserve({ ...input, configVersion: 'changed' }), /变化/);
    assert.throws(() => ledger.reserve({ ...input, ruleVersion: 'changed' }), /变化/);
    assert.throws(() => ledger.reserve({ ...input, level: 2 }), /变化/);
    assert.throws(() => ledger.reserve({ ...input, exp: 3 }), /变化/);
    assert.equal(ledger.reserve(input).sendAllowed, true);
    assert.deepEqual(ledger.summary(), { state: 'authorized', total: 10, spent: 0, pendingExp: 4, remaining: 6, completed: 0, steps: 2, awaitingConfirmation: true });
    assert.equal(ledger.reserve(input).sendAllowed, false, '相同操作不能重新发送');
    assert.equal(ledger.reserve({ ...input, id: 'another' }).reason, 'pending');
    assert.throws(() => ledger.cancelUnsent({ id: 'one', notSent: false }), /保留/);
    assert.throws(() => ledger.confirm({ id: 'one', roleKey: '1@2', heroId: 'hero-a', from: 1, to: 3 }), /不足以确认/);
    const invalidClock = createDevelopmentBudget('a', 'plan-1', { file, now: () => NaN });
    assert.throws(() => invalidClock.confirm({ id: 'one', roleKey: '1@2', heroId: 'hero-a', from: 1, to: 2 }), /系统时间/);
    assert.equal(ledger.read().pending.id, 'one');
    const reopened = createDevelopmentBudget('a', 'plan-1', { file, now });
    clock += 86_400_000;
    assert.equal(reopened.read().pending.id, 'one', '重启和跨日保留未知操作');
    assert.equal(reopened.reserve({ ...input, id: 'other-day' }).reason, 'pending');
    assert.throws(() => createDevelopmentBudget('b', 'plan-1', { file, now }).read(), /不属于/);
    assert.throws(() => createDevelopmentBudget('a', 'plan-2', { file, now }).read(), /不属于/);
    reopened.cancelUnsent({ id: 'one', notSent: true });
    assert.equal(reopened.reserve(input).reason, 'already_recorded', '已取消的请求标识不能重发');
    assert.equal(reopened.reserve({ ...input, id: 'two' }).sendAllowed, true);
    const evidence = { id: 'two', roleKey: '1@2', heroId: 'hero-a', from: 1, to: 2 };
    let record = reopened.confirm(evidence); assert.equal(record.spent, 4); assert.equal(record.cursor, 1);
    assert.equal(reopened.confirm(evidence).spent, 4, '重复回读不能重复扣额度');
    assert.throws(() => reopened.confirm({ ...evidence, to: 3 }), /不一致/);
    assert.equal(reopened.reserve({ id: 'three', roleKey: '1@2', settingsRevision: 3, configVersion: 'cfg-1', ruleVersion: 'rules-1', heroId: 'hero-b', level: 4, exp: 6 }).sendAllowed, true);
    record = reopened.confirm({ id: 'three', roleKey: '1@2', heroId: 'hero-b', from: 4, to: 5 });
    assert.equal(record.state, 'completed'); assert.equal(record.spent, 10);
    assert.equal(reopened.summary().remaining, 0); assert.equal(reopened.summary().awaitingConfirmation, false);
    const corruptFile = path.join(temporary, 'corrupt.json');
    const corrupt = createDevelopmentBudget('a', 'plan-1', { file: corruptFile, now });
    fs.writeFileSync(corruptFile, JSON.stringify({ ...record, spent: 9 }));
    assert.throws(() => corrupt.read(), /不一致/);
    const repeated = structuredClone(record); repeated.history.push({ ...repeated.history[0] });
    fs.writeFileSync(corruptFile, JSON.stringify(repeated));
    assert.throws(() => corrupt.read(), /损坏/);
    assert.equal(reopened.reserve({ ...input, id: 'four' }).sendAllowed, false);

    const invalidFile = path.join(temporary, 'invalid.json');
    const invalid = createDevelopmentBudget('a', 'invalid', { file: invalidFile, now });
    const fresh = { ...basis, expiresAt: clock + 1000 };
    assert.throws(() => invalid.create({ ...fresh, maxExp: 9 }), /超过/);
    assert.throws(() => invalid.create({ ...fresh, steps: [{ heroId: 'h', from: 1, to: 3, exp: 1 }] }), /步骤/);
    assert.throws(() => invalid.create({ ...fresh, roleKey: '9223372036854775808@2' }), /身份/);
    const expired = invalid.create(fresh);
    clock += 1000;
    assert.throws(() => invalid.authorize({ ...approval, digest: expired.digest }), /有效期/);
    const modified = JSON.parse(fs.readFileSync(invalidFile, 'utf8'));
    modified.basis.steps[0].exp = 3; fs.writeFileSync(invalidFile, JSON.stringify(modified));
    assert.throws(() => invalid.read(), /损坏/);
    fs.writeFileSync(invalidFile, JSON.stringify(expired));
    const wrongTime = createDevelopmentBudget('a', 'invalid', { file: invalidFile, now: () => NaN });
    assert.throws(() => wrongTime.authorize({ ...approval, digest: expired.digest }), /系统时间/);
    fs.writeFileSync(invalidFile, '{bad'); assert.throws(() => invalid.read(), /无法读取/);
    fs.unlinkSync(invalidFile); assert.throws(() => invalid.read(), /不存在/);

    const raceFile = path.join(temporary, 'race.json');
    const race = createDevelopmentBudget('a', 'race', { file: raceFile });
    const raceBasis = { ...basis, expiresAt: Date.now() + 60_000 };
    const raceDraft = race.create(raceBasis);
    race.authorize({ ...approval, digest: raceDraft.digest });
    const run = promisify(execFile);
    const results = await Promise.all(['race-one', 'race-two'].map(id => run(process.execPath, [import.meta.filename, 'worker', raceFile, id]).then(({ stdout }) => JSON.parse(stdout))));
    assert.equal(results.filter(result => result.sendAllowed).length, 1, '跨进程竞争只能有一方获准发送');
    assert.equal(results.filter(result => result.reason === 'pending').length, 1);
    assert.equal(race.read().spent, 0); assert(race.read().pending);
    console.log('方案经验账本通过：授权版本、顺序与额度、跨日重启、未知结果、幂等和跨进程竞争');
  } finally { assert.equal(path.dirname(temporary), tempRoot); fs.rmSync(temporary, { recursive: true, force: true }); }
}
