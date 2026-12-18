// Saved reviews are local records, never execution authorization.
// Callers must recompute a fresh preview before saving and again before any future application.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { atomicJson, readJson, withFileLock } from './json-store.mjs';
import { accountKey, dataDirectory } from './usage-ledger.mjs';

const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const natural = value => Number.isSafeInteger(value) && value >= 0;
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const id = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const role = value => typeof value === 'string' && /^[1-9]\d{0,18}@[1-9]\d{0,18}$/.test(value) &&
  value.split('@').every(part => BigInt(part) <= (1n << 63n) - 1n);
const filePath = () => path.join(dataDirectory(), 'development-plan-drafts.json');
const instanceId = row => row.instance ?? hash(['legacy-draft', row.id, row.savedAt]);
const validInstance = value => typeof value === 'string' && /^(?:[a-f0-9]{48}|[a-f0-9]{64})$/.test(value);
const expose = row => ({ ...structuredClone(row), instance: instanceId(row) });
const digest = preview => {
  const { schemaVersion, state, message, fingerprint, ...semantic } = preview;
  return hash(semantic);
};

function validPreview(preview, account) {
  return plain(preview) && preview.schemaVersion === 1 && preview.state === 'review_only' &&
    typeof preview.message === 'string' && preview.accountId === account && role(preview.roleKey) &&
    id(preview.fingerprint) && preview.fingerprint === digest(preview) && natural(preview.expiresAt) &&
    natural(preview.snapshotRevision) && natural(preview.settingsRevision) && id(preview.settingsToken) && id(preview.candidateId) &&
    typeof preview.snapshotId === 'string' && preview.snapshotId.length > 0 && preview.snapshotId.length <= 200 &&
    plain(preview.team) && typeof preview.team.label === 'string' && Array.isArray(preview.team.heroes) && preview.team.heroes.length > 0 &&
    Array.isArray(preview.steps) && preview.steps.length > 0 && preview.steps.length <= 1000 && plain(preview.budget) &&
    natural(preview.budget.maxExp) && natural(preview.budget.reserve) && natural(preview.budget.estimatedExp) &&
    preview.budget.estimatedExp <= preview.budget.maxExp;
}

// Files are shared by all accounts; corrupt data is not silently overwritten.
function load(file) {
  try { if (fs.statSync(file).size > 8 * 1024 * 1024) throw new Error('已保存方案文件过大，已停止读取'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const store = readJson(file, { version: 1, accounts: {} });
  if (!plain(store) || store.version !== 1 || !plain(store.accounts)) throw new Error('已保存方案文件损坏');
  for (const [account, entries] of Object.entries(store.accounts)) {
    accountKey(account);
    if (!Array.isArray(entries) || entries.length > 50 || new Set(entries.map(row => row?.id)).size !== entries.length ||
        entries.some(row => !plain(row) || !id(row.id) || !natural(row.savedAt) || (row.instance !== undefined && !validInstance(row.instance)) || !validPreview(row.preview, account) || row.savedAt >= row.preview.expiresAt || row.id !== row.preview.fingerprint))
      throw new Error('已保存方案记录损坏');
  }
  return store;
}

export function createDevelopmentDrafts({ file = filePath(), now = Date.now } = {}) {
  const time = () => { const value = now(); if (!natural(value)) throw new Error('系统时间不可用'); return value; };
  return {
    save(account, preview, fingerprint) {
      accountKey(account);
      if (!validPreview(preview, account) || preview.fingerprint !== fingerprint || preview.expiresAt <= time())
        throw new Error('方案或资料已变化，请重新预览');
      return withFileLock(file, () => {
        const store = load(file), entries = Object.hasOwn(store.accounts, account) ? store.accounts[account] : [];
        const savedAt = time();
        if (savedAt >= preview.expiresAt) throw new Error('方案或资料已过期，请重新预览');
        const existing = entries.find(row => row.id === fingerprint);
        if (existing) return expose(existing);
        if (entries.length >= 50) throw new Error('已保存方案数量达到上限');
        const record = { id: fingerprint, instance: randomBytes(24).toString('hex'), savedAt, preview: structuredClone(preview) };
        if (!Object.hasOwn(store.accounts, account)) store.accounts[account] = entries;
        entries.push(record);
        if (Buffer.byteLength(JSON.stringify(store, null, 2), 'utf8') > 8 * 1024 * 1024)
          throw new Error('已保存方案文件过大，无法继续保存');
        atomicJson(file, store); return expose(record);
      });
    },
    latest(account, roleKey = null) {
      accountKey(account);
      if (roleKey !== null && !role(roleKey)) throw new Error('角色标识不合法');
      const entries = load(file).accounts[account] ?? [];
      const record = entries.filter(row => roleKey === null || row.preview.roleKey === roleKey).at(-1);
      return record ? { ...expose(record), expired: record.preview.expiresAt <= time() } : null;
    },
    list(account, roleKey = null) {
      accountKey(account);
      if (roleKey !== null && !role(roleKey)) throw new Error('角色标识不合法');
      const current = time(), entries = load(file).accounts[account] ?? [];
      return entries.filter(row => roleKey === null || row.preview.roleKey === roleKey).slice().reverse().map(row => ({
        id: row.id, instance: instanceId(row), accountId: account, roleKey: row.preview.roleKey, savedAt: row.savedAt,
        expiresAt: row.preview.expiresAt, expired: row.preview.expiresAt <= current,
        label: row.preview.team.label, estimatedExp: row.preview.budget.estimatedExp, steps: row.preview.steps.length,
      }));
    },
    get(account, planId) {
      accountKey(account);
      if (!id(planId)) throw new Error('方案标识不合法');
      const record = (load(file).accounts[account] ?? []).find(row => row.id === planId);
      return record ? { ...expose(record), expired: record.preview.expiresAt <= time() } : null;
    },
    remove(account, planId, instance) {
      accountKey(account);
      if (!id(planId) || !validInstance(instance)) throw new Error('方案标识不合法');
      return withFileLock(file, () => {
        const store = load(file), entries = store.accounts[account] ?? [];
        const index = entries.findIndex(row => row.id === planId);
        if (index < 0) return { removed: false };
        if (instanceId(entries[index]) !== instance) throw Object.assign(new Error('保存记录已变化，请重新查看'), { code: 'DRAFT_CHANGED' });
        entries.splice(index, 1);
        if (!entries.length) delete store.accounts[account];
        atomicJson(file, store);
        return { removed: true };
      });
    },
  };
}
