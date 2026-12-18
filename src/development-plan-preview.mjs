import { createHash } from 'node:crypto';
import { compileDevelopmentSteps } from './development-plan-steps.mjs';
import { lineupCandidateId, normalizeLockedHeroIds } from './lineup-advice.mjs';
import { developmentSettingsToken } from './development-preview.mjs';
import { buildDevelopmentConfiguration } from './development-configuration.mjs';
import { stableSettingsDigest } from './development-settings-digest.mjs';
import { MAINLINE_RANKING_VERSION } from './lineup-ranking.mjs';
import { nextDevelopmentStep } from './development-next-step.mjs';

export class DevelopmentPreviewError extends Error {
  constructor(code, message, status = 409) { super(message); this.code = code; this.status = status; }
}
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const validInteger = value => Number.isSafeInteger(value) && value >= 0;

// This is a single explanatory item, never a step in the executable budget.
function manualSuggestion(candidate) {
  const current = nextDevelopmentStep(candidate);
  const choice = current.kind === 'level' ? nextDevelopmentStep({ ...candidate, growth: { state: 'waiting' } }) : current;
  if (choice.state !== 'ready' || !['skill', 'star'].includes(choice.kind) ||
      typeof choice.title !== 'string' || !choice.title || choice.title.length > 600 ||
      typeof choice.reason !== 'string' || !choice.reason || choice.reason.length > 600) return null;
  return { kind: choice.kind, title: choice.title,
    reason: current.kind === 'level' ? '该项未计入等级预算；材料占用、保留量及其他条件需重新核对。' : choice.reason };
}
function previewExpiry(snapshot, advice, now) {
  const groups = snapshot?.groups;
  const expiry = ['heroes', 'lineup', 'inventory'].map(key => {
    if (groups?.[key]?.status !== 'fresh') throw new DevelopmentPreviewError('preview_changed', '账号资料已过期，请重新读取。');
    return groups[key].expiresAt;
  });
  for (const key of ['base', 'museum']) {
    if (groups[key]?.status === 'fresh') {
      if (!validInteger(groups[key].expiresAt) || groups[key].expiresAt <= now) throw new DevelopmentPreviewError('preview_changed', '英雄占用资料已过期，请重新读取。');
      expiry.push(groups[key].expiresAt);
    }
  }
  if (validInteger(advice?.expiresAt)) expiry.push(advice.expiresAt);
  const expiresAt = Math.min(...expiry);
  if (!validInteger(expiresAt) || expiresAt <= now) throw new DevelopmentPreviewError('preview_changed', '账号资料已过期，请重新读取。');
  return expiresAt;
}

// Pure, ephemeral review only. The caller must supply server-generated advice;
// neither candidate details nor an executable budget are accepted from a client.
export function buildDevelopmentPlanPreview({ profile, advice, config, settingsEntry, growthBasis, expected, maxExp = null, now = Date.now() }) {
  if (!expected || typeof expected.snapshotId !== 'string' || !expected.snapshotId ||
      !validInteger(expected.snapshotRevision) || !Number.isSafeInteger(expected.settingsRevision) || expected.settingsRevision < 0 ||
      typeof expected.settingsToken !== 'string' || !/^[a-f0-9]{64}$/.test(expected.settingsToken) ||
      typeof expected.candidateId !== 'string' || !/^[a-f0-9]{64}$/.test(expected.candidateId) ||
      !(maxExp === null || validInteger(maxExp)) || !validInteger(now)) {
    throw new DevelopmentPreviewError('invalid_preview', '方案选择或预算无效，请重新选择。', 400);
  }
  const locked = normalizeLockedHeroIds(expected.lockedHeroIds ?? []), actualLocked = normalizeLockedHeroIds(advice?.lockedHeroIds ?? []);
  if (!locked || !actualLocked || JSON.stringify(locked) !== JSON.stringify(actualLocked))
    throw new DevelopmentPreviewError('candidate_changed', '保留英雄已变化，请重新查看建议。');
  const lockFields = locked.length ? { lockedHeroIds: locked } : {};
  const snapshot = profile?.snapshot, identity = profile?.identity;
  if (!profile?.account?.id || !identity?.roleKey || !snapshot?.identity || snapshot.identity.roleKey !== identity.roleKey || snapshot.identity.level !== identity.level ||
      profile.connected !== true || profile.paused !== false || !validInteger(profile.generation?.session) ||
      snapshot.sessionGeneration !== profile.generation.session || snapshot.configGeneration !== profile.config?.generation ||
      snapshot.configVersion !== profile.config?.version || ['pending', 'running'].includes(profile.task?.status) ||
      profile.reason && profile.reason.code !== 'rate_limited') {
    throw new DevelopmentPreviewError('profile_unavailable', '账号连接或资料状态已变化，请更新资料后重试。');
  }
  if (snapshot.id !== expected.snapshotId || snapshot.revision !== expected.snapshotRevision ||
      settingsEntry?.revision !== expected.settingsRevision || developmentSettingsToken(settingsEntry) !== expected.settingsToken || settingsEntry?.recovery?.required ||
      !growthBasis || growthBasis.revision !== expected.settingsRevision) {
    throw new DevelopmentPreviewError('preview_changed', '账号资料或配置已变化，请重新查看建议。');
  }
  if (advice?.ruleVersion !== MAINLINE_RANKING_VERSION) throw new DevelopmentPreviewError('preview_changed', '推荐规则已变化，请重新查看建议。');
  const matches = Array.isArray(advice?.candidates) ? advice.candidates.filter(candidate =>
    candidate.candidateId === expected.candidateId && lineupCandidateId(candidate) === expected.candidateId) : [];
  if (matches.length !== 1) throw new DevelopmentPreviewError('candidate_changed', '队伍建议已变化，请重新选择。');
  const candidate = matches[0], growth = candidate.growth, development = candidate.development;
  if (locked.length && (!Array.isArray(candidate.heroes) || !locked.every(id => candidate.heroes.some(hero => hero?.heroId === id))))
    throw new DevelopmentPreviewError('candidate_changed', '队伍未包含指定英雄，请重新选择。');
  if (development?.state !== 'review_only') {
    throw new DevelopmentPreviewError('budget_unavailable', '经验保留量或待确认消费尚未核对，请先检查。');
  }
  const manual = manualSuggestion(candidate);
  if (growthBasis.pending || growth?.state !== 'ready') {
    if (manual) return { schemaVersion: 1, state: 'manual_only', accountId: profile.account.id,
      snapshotId: snapshot.id, snapshotRevision: snapshot.revision, roleKey: identity.roleKey, settingsRevision: settingsEntry.revision,
      settingsToken: expected.settingsToken, candidateId: expected.candidateId, requestedMaxExp: maxExp, ...lockFields,
      expiresAt: previewExpiry(snapshot, advice, now), manual,
      message: '当前仅供手动核对，未保存配置，也不会启动或执行游戏操作。' };
    if (growthBasis.pending) throw new DevelopmentPreviewError('budget_unavailable', '经验保留量或待确认消费尚未核对，请先检查。');
    return { schemaVersion: 1, state: 'blocked', accountId: profile.account.id,
      snapshotId: snapshot.id, snapshotRevision: snapshot.revision, roleKey: identity.roleKey, settingsRevision: settingsEntry.revision,
      settingsToken: expected.settingsToken, candidateId: expected.candidateId, requestedMaxExp: maxExp, ...lockFields,
      message: typeof growth?.message === 'string' ? growth.message : '当前资料不足以生成培养步骤。' };
  }
  if (growth.maxExp !== maxExp || growth.reserve !== growthBasis.reserve || growth.settingsRevision !== settingsEntry.revision)
    throw new DevelopmentPreviewError('preview_changed', '预算或保留量已变化，请重新查看建议。');
  let steps;
  try { steps = compileDevelopmentSteps({ profile, candidate, config, settingsRevision: expected.settingsRevision, now }); }
  catch { throw new DevelopmentPreviewError('preview_changed', '培养资料或费用不完整，请重新读取后查看。'); }
  const groups = snapshot.groups;
  const stock = groups.inventory.data.items.find(item => item.itemId === '英雄经验');
  const available = Math.max(0, Number(stock.quantity) - growth.reserve);
  if (growth.available !== available || growth.budget !== (maxExp === null ? available : Math.min(maxExp, available)))
    throw new DevelopmentPreviewError('preview_changed', '库存或预算已变化，请重新查看建议。');
  const expiresAt = previewExpiry(snapshot, advice, now);
  const tables = ['HeroCfg', 'HeroUpgradeCfg', 'FormationTypePositionCfg', 'FormationHeroNumCfg', 'FormationTypeUnlockCfg', 'HeroStrategyFormationCfg'];
  if (!config?.tables || !Array.isArray(config.tables.HeroCfg?.data) || !Array.isArray(config.tables.HeroUpgradeCfg?.data)) {
    throw new DevelopmentPreviewError('config_unavailable', '英雄配置尚未完整读取，请稍后重试。');
  }
  const configDigest = hash(tables.map(name => [name, config.tables[name]?.data ?? null]));
  const settingsDigest = stableSettingsDigest(settingsEntry.settings);
  const mapped = buildDevelopmentConfiguration({ profile, candidate, settingsEntry, config });
  const configuration = mapped.state === 'ready'
    ? { state: 'mapped', message: mapped.message, lineup: mapped.lineup, settingsDigest: mapped.settingsDigest, digestFormat: 'stable-v1' }
    : { state: 'blocked', code: mapped.code, message: mapped.message };
  const semantic = { accountId: profile.account.id, roleKey: identity.roleKey, playerLevel: identity.level, snapshotId: snapshot.id,
    snapshotRevision: snapshot.revision, sessionGeneration: snapshot.sessionGeneration, configGeneration: snapshot.configGeneration,
    settingsRevision: settingsEntry.revision, settingsToken: expected.settingsToken, configDigest, settingsDigest, expiresAt, candidateId: expected.candidateId,
    recommendationRuleVersion: advice.ruleVersion, growthRuleVersion: growth.priority.ruleVersion, growthOrder: growth.priority.heroIds,
    growthPriorityReason: growth.priority.reason, growthPriorityLimitation: growth.priority.limitation,
    ...lockFields, configuration, goal: 'mainline_growth', team: { label: candidate.label, heroes: candidate.heroes.map(hero => ({ heroId: hero.heroId, name: hero.name, level: hero.level })) },
    formation: candidate.formation, budget: { requestedMaxExp: maxExp, maxExp: growth.budget, reserve: growth.reserve, estimatedExp: growth.total },
    steps, changes: development.changes, warnings: [...new Set([...(advice.warnings ?? []), ...(development.warnings ?? []), ...(growth.warnings ?? [])])],
    blockers: development.blockers, ...(manual ? { manual } : {}) };
  return { schemaVersion: 1, state: 'review_only', message: '这是只读方案预览，当前尚不能应用或启动。',
    ...semantic, fingerprint: hash(semantic) };
}
