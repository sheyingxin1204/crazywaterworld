// Internal managed-plan scheduler. No HTTP endpoint or real receipt verifier
// is wired here. Every step still requires the exclusive coordinator's guards.
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import { settingsFile } from './automation-settings.mjs';
import { createDevelopmentBudget } from './development-budget.mjs';
import { startConfirmedDevelopment, matchesDevelopmentBudget } from './development-coordinator.mjs';
import { isDevelopmentApplication } from './development-application.mjs';
import { normalizeLockedHeroIds } from './lineup-advice.mjs';

const running = new Map();
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
const natural = value => Number.isSafeInteger(value) && value >= 0;

// A crash or duplicate start must use the same operation id for the same step.
export function developmentStepId(accountId, transactionId, cursor) {
  if (typeof accountId !== 'string' || !accountId || !uuid(transactionId) || !natural(cursor) || cursor > 1000)
    throw new Error('方案步骤身份无效');
  const hex = createHash('sha256').update(JSON.stringify(['managed-step-v1', accountId, transactionId, cursor])).digest('hex');
  return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-4' + hex.slice(13, 16) + '-' +
    (8 + (parseInt(hex[16], 16) & 3)).toString(16) + hex.slice(17, 20) + '-' + hex.slice(20, 32);
}

export async function runDevelopmentSchedule(input, { signal, intervalMs = 1000, onProgress = () => {} } = {}) {
  if (!input || input.consent !== true || typeof input.accountId !== 'string' || !input.accountId ||
      !uuid(input.transactionId) || typeof input.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(input.fingerprint) ||
      typeof input.getRuntime !== 'function' || !Number.isSafeInteger(intervalMs) || intervalMs < 100 || intervalMs > 60000 ||
      typeof onProgress !== 'function' || signal !== undefined && !(signal instanceof AbortSignal))
    throw new Error('缺少明确确认或有效的方案调度参数');
  // Freeze the caller's confirmed identity and selectors for the whole run.
  // Context stays live so the coordinator can detect later rule changes.
  let expected;
  try { expected = structuredClone(input.expected); } catch { throw new Error('方案选择无法核对'); }
  const confirmed = { ...input, expected };
  const budget = createDevelopmentBudget(confirmed.accountId, confirmed.transactionId);
  const settingsPath = path.resolve(settingsFile());
  const key = (process.platform === 'win32' ? settingsPath.toLowerCase() : settingsPath) + '\0' + confirmed.accountId;
  if (running.has(key)) return { status: 'busy', message: '当前账号已有方案正在调度。' };
  const token = {}; running.set(key, token);
  const validExisting = saved => {
    try {
      const application = confirmed.application, journalFile = path.join(path.dirname(settingsPath), 'development-applications.json');
      if (!isDevelopmentApplication(application, { journalFile, settingsFile: settingsPath }) || application.activeId(confirmed.accountId) !== confirmed.transactionId) return false;
      const record = application.inspect(confirmed.accountId, confirmed.transactionId).record, preview = record.basis.preview;
      const locked = normalizeLockedHeroIds(confirmed.expected?.lockedHeroIds ?? []);
      if (!locked) return false;
      return preview.accountId === confirmed.accountId && preview.fingerprint === confirmed.fingerprint &&
        preview.budget?.requestedMaxExp === (confirmed.maxExp ?? null) &&
        ['snapshotId', 'snapshotRevision', 'settingsRevision', 'settingsToken', 'candidateId'].every(key => preview[key] === confirmed.expected?.[key]) &&
        JSON.stringify(preview.lockedHeroIds ?? []) === JSON.stringify(locked) &&
        matchesDevelopmentBudget(record, saved);
    } catch { return false; }
  };
  const report = value => { try { onProgress(structuredClone(value)); } catch { /* Observers cannot affect execution. */ } };
  const snapshot = () => { const value = budget.find(); return value && validExisting(value) ? { state: value.state, completed: value.cursor, steps: value.basis.steps.length,
    spent: value.spent, total: value.basis.maxExp, awaitingConfirmation: value.pending !== null } : null; };
  const stopResult = (status, message) => ({ status, message, budget: snapshot() });
  const pause = () => {
    const current = budget.find();
    if (current && !validExisting(current)) throw new Error('方案记录与确认内容不一致');
    if (current?.state === 'authorized') {
      try { budget.pause(); } catch { /* Re-read the durable state after a concurrent stop. */ }
      if (budget.find()?.state === 'authorized') throw new Error('未能暂停方案，请重新核对状态');
    }
  };
  const interrupted = () => {
    const beforePause = budget.find();
    if (beforePause && !validExisting(beforePause)) return { status: 'review', message: '方案记录与确认内容不一致，请重新核对。', budget: null };
    pause();
    const saved = budget.find();
    if (saved?.pending) return stopResult('pending', '步骤结果待确认，请先核对。');
    if (saved?.state === 'completed') return stopResult('completed', '方案步骤已完成。');
    if (saved?.state === 'stopped') return stopResult('stopped', '方案已停止。');
    if (saved?.state === 'voided' || saved?.state === 'draft') return stopResult('review', '方案尚未完成授权，请先核对。');
    return stopResult('paused', '方案已暂停，不会继续发送步骤。');
  };
  const currentRuntime = () => {
    const runtime = confirmed.getRuntime();
    if (signal?.aborted && runtime && typeof runtime === 'object' && typeof runtime.then !== 'function') return { ...runtime, running: false };
    return runtime;
  };
  try {
    for (;;) {
      const before = budget.find();
      if (before && !validExisting(before)) return { status: 'review', message: '方案记录与确认内容不一致，请重新核对。', budget: null };
      if (signal?.aborted) return interrupted();
      if (before?.pending) return stopResult('pending', '上一步结果待确认，不会重复发送。');
      if (before && !['draft', 'authorized'].includes(before.state))
        return stopResult(before.state, before.state === 'completed' ? '方案步骤已完成。' : '方案当前不能继续执行。');
      const cursor = before?.cursor ?? 0, stepId = developmentStepId(confirmed.accountId, confirmed.transactionId, cursor);
      let result;
      try {
        result = await startConfirmedDevelopment({ ...confirmed, stepId, getRuntime: currentRuntime });
      } catch {
        if (signal?.aborted) return interrupted();
        const beforePause = budget.find();
        if (beforePause && !validExisting(beforePause)) return { status: 'review', message: '方案记录与确认内容不一致，请重新核对。', budget: null };
        pause();
        const saved = budget.find();
        if (saved?.pending) return stopResult('pending', '步骤结果待确认，请先核对。');
        if (saved?.state === 'stopped') return stopResult('stopped', '方案已停止。');
        if (saved?.state === 'completed') return stopResult('completed', '方案步骤已完成。');
        return stopResult('review', '方案或连接状态需要核对，未继续执行。');
      }
      if (result.status !== 'confirmed') {
        if (result.status === 'not_sent') pause();
        return stopResult(result.status === 'not_sent' ? 'waiting' : result.status, result.message || '方案当前不能继续执行。');
      }
      const after = budget.read();
      if (!validExisting(after)) return { status: 'review', message: '方案记录与确认内容不一致，请重新核对。', budget: null };
      if (after.pending) return stopResult('pending', '步骤结果待确认，请先核对。');
      if (after.cursor !== cursor + 1) {
        pause(); return stopResult('review', '方案进度发生变化，请先核对。');
      }
      if (after.state === 'paused') return stopResult('paused', '方案已暂停，不会继续发送步骤。');
      if (after.state === 'stopped') return stopResult('stopped', '方案已停止。');
      if (!['authorized', 'completed'].includes(after.state)) return stopResult('review', '方案进度发生变化，请先核对。');
      report({ status: 'confirmed', completed: after.cursor, steps: after.basis.steps.length, spent: after.spent, total: after.basis.maxExp });
      if (after.state === 'completed') {
        const final = budget.read();
        if (!validExisting(final) || final.state !== 'completed' || final.cursor !== after.cursor)
          return { status: 'review', message: '方案状态已变化，请重新核对。', budget: null };
        return stopResult('completed', '方案步骤已完成。');
      }
      if (signal?.aborted) return interrupted();
      try { await delay(intervalMs, undefined, signal ? { signal } : {}); }
      catch (error) {
        if (error?.name !== 'AbortError') throw error;
        return interrupted();
      }
    }
  } finally { if (running.get(key) === token) running.delete(key); }
}
