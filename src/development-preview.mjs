import { createHash } from 'node:crypto';
import { HERO_GROWTH_RULE_VERSION } from './hero-growth-priority.mjs';

// This is a read-only explanation of a possible future configuration, never an application payload.
const fields = [
  ['loop.heroes', '挂机中检查英雄养成', true],
  ['heroes.enabled', '英雄养成总开关', true],
  ['heroes.level', '英雄等级升级', true],
  ['heroes.star', '英雄升星', false],
  ['heroes.skill', '英雄技能升级', false],
  ['heroes.skillAdvance', '主技能进阶', false],
  ['heroes.exclusiveLevel', '专属武器升级', false],
  ['heroes.exclusiveStar', '专属武器升星', false],
  ['heroes.equipment', '英雄装备养成', false],
  ['heroes.badge', '英雄徽章养成', false],
  ['heroes.showSkillReward', '英雄技能展示领奖', false],
  ['heroes.universal', '使用万能碎片', false],
  ['heroes.needsSelection', '等待选择英雄', false],
  ['heroes.targetLevel', '等级目标（0 表示按角色等级上限）', 0],
];
const get = (obj, path) => path.split('.').reduce((value, key) => value?.[key], obj);

// The same target drives the visible diff and the internal configuration proposal.
export function developmentDesiredSettings(candidate) {
  const ids = Array.isArray(candidate?.heroes) ? candidate.heroes.map(hero => hero?.heroId) : null;
  if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length) return null;
  const priority = candidate?.growth?.priority;
  if (priority !== undefined && (priority?.ruleVersion !== HERO_GROWTH_RULE_VERSION || !Array.isArray(priority.heroIds) ||
      priority.heroIds.length !== ids.length || new Set(priority.heroIds).size !== ids.length || priority.heroIds.some(id => !ids.includes(id)))) return null;
  return [...fields.map(field => [...field]), ['heroes.heroIds', '培养英雄名单', priority ? [...priority.heroIds] : ids]];
}

export function developmentSettingsToken(entry) {
  if (!entry?.settings || !Number.isSafeInteger(entry.revision) || entry.revision < 0 ||
      entry.revision === 0 && (typeof entry.baseRevision !== 'string' || !/^[a-f0-9]{64}$/.test(entry.baseRevision))) return null;
  return createHash('sha256').update(JSON.stringify([entry.revision, entry.baseRevision ?? null, entry.settings])).digest('hex');
}

export function developmentPreview(profile, candidate, entry) {
  const result = { state: 'waiting', message: '', changes: [], blockers: [], scope: '主线队伍等级培养',
    accountId: profile?.account?.id ?? null, snapshotId: profile?.snapshot?.id ?? null,
    snapshotRevision: profile?.snapshot?.revision ?? null, settingsRevision: null, settingsToken: null };
  const settingsToken = developmentSettingsToken(entry);
  if (!Array.isArray(candidate?.heroes) || !candidate.heroes.length || !settingsToken || entry.recovery?.required) {
    result.message = '当前已保存配置尚未完整确认，暂不能比较配置变化。'; return result;
  }
  const ids = candidate.heroes.map(hero => hero?.heroId);
  const settings = entry.settings;
  if (ids.some(id => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length ||
      !Array.isArray(settings.heroes?.heroIds) || settings.heroes.heroIds.some(id => typeof id !== 'string') ||
      fields.some(([path, , value]) => typeof get(settings, path) !== typeof value) ||
      !Number.isSafeInteger(settings.heroes.targetLevel) || !Number.isSafeInteger(settings.heroes.keepExp)) {
    result.message = '队伍或已保存配置不完整，暂不能比较配置变化。'; return result;
  }
  result.settingsRevision = entry.revision;
  result.settingsToken = settingsToken;
  const proposed = developmentDesiredSettings(candidate);
  if (!proposed) { result.message = '培养顺序不完整，请重新查看。'; return result; }
  result.changes = proposed.flatMap(([path, label, after]) => {
    const before = get(settings, path);
    return JSON.stringify(before) === JSON.stringify(after) ? [] : [{ path, label, before, after }];
  });
  result.unchangedReserve = settings.heroes.keepExp;
  result.lineup = { label: candidate.label, heroes: candidate.heroes.map(hero => ({ heroId: hero.heroId, name: hero.name })),
    message: '需要核对目标队伍的保存状态和主线绑定；海兽及其他玩法占用也需在应用前核对。' };
  result.budget = candidate.growth?.budget ?? null;
  result.estimatedCost = candidate.growth?.total ?? null;
  result.blockers = [
    '累计经验额度的执行保护尚未接入，不能保证托管消耗不超过预览上限。',
    '现有等级目标不能表达每名英雄的预览目标；原执行器按游戏英雄列表排序，不能保证预览顺序，需先接入逐步执行控制。',
    '目标阵容的保存和主线绑定尚未核对，应用前需要检查角色、海兽和英雄占用。',
    '资料、库存、配置及待确认消费需要在应用前重新核对。',
  ];
  result.warnings = ['其他已启用的任务和购买权限会保持原配置，需单独核对。'];
  if (settings.resources?.allowDiamonds === true) result.warnings.push('当前配置允许使用钻石，本预览不会关闭该权限。');
  if (candidate.growth?.state !== 'ready') result.blockers.unshift('当前没有完整可执行的等级培养估算。');
  result.state = 'review_only';
  result.message = '以下是按当前建议推算的配置变化，尚不能保存或启动。';
  return result;
}
