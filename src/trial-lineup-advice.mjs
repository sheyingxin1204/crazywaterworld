// Trial-specific, read-only comparison. Progress and bindings are considered per
// raid; general formations are starting points, never a prediction of victory.
import { normalizeFormation, validateLineupSettings } from './saved-lineups.mjs';
import { rankMainlineCandidates } from './lineup-ranking.mjs';

const fresh = (group, now) => group?.status === 'fresh' && Number.isSafeInteger(group.expiresAt) && group.expiresAt > now;
const positive = value => Number.isSafeInteger(value) && value > 0;

function baseline(raidId, lineup, heroes, config, settingsEntry) {
  let settings;
  try { settings = validateLineupSettings(settingsEntry?.settings?.lineups); }
  catch { return { state: 'unknown', message: '试炼阵容设置尚未确认。' }; }
  if (!settingsEntry?.settings?.lineups) return { state: 'unknown', message: '试炼阵容设置尚未确认。' };
  const binding = settings.trialPresets.find(item => item.raidId === String(raidId));
  const saved = binding && settings.presets.find(item => item.id === binding.presetId);
  let formation;
  try { formation = normalizeFormation(binding ? saved?.formation : lineup?.formation); }
  catch { return { state: 'unknown', message: binding ? '已绑定阵容不完整，请检查原阵容设置。' : '当前主线阵容不完整，请先更新资料。' }; }
  const slots = config?.tables?.FormationTypePositionCfg?.data;
  const positions = Array.isArray(slots) ? slots.filter(row => row?.id === formation.presetId && Array.isArray(row.position) &&
    row.position.length === 2 && row.position.every(Number.isSafeInteger)).map(row => row.position.join(',')) : [];
  if (!positive(lineup?.capacity) || formation.heroPositions.length > lineup.capacity || !Array.isArray(lineup.unlockedPresetIds) ||
      !lineup.unlockedPresetIds.includes(formation.presetId) || !Array.isArray(heroes) || !positions.length ||
      new Set(positions).size !== positions.length || formation.heroPositions.some(slot => !positions.includes(slot.pos.x + ',' + slot.pos.y) ||
        !heroes.some(hero => hero?.heroId === slot.heroId)))
    return { state: 'unknown', message: '已选阵容的英雄、站位或解锁状态尚未全部确认。' };
  const roster = new Map(heroes.map(hero => [hero.heroId, hero]));
  return { state: 'known', source: binding ? 'saved' : 'current', name: binding ? saved.name : '游戏当前主线阵容',
    heroes: formation.heroPositions.map(slot => ({ heroId: slot.heroId, name: roster.get(slot.heroId)?.name || slot.heroId })),
    message: binding ? '挑战时计划使用已保存阵容；实际状态和占用仍需在挑战前核对。' : '未绑定独立阵容；挑战时使用游戏当时的当前阵容，可能与本次读取不同。' };
}

function progress(row, stages, playerLevel) {
  if (row.status === 'locked') return { state: 'locked', message: row.reason?.message || '尚未解锁。' };
  if (row.status !== 'fresh' || !Number.isSafeInteger(row.passedStage) || row.passedStage < 0)
    return { state: 'unknown', message: '通关进度尚未确认。' };
  const list = stages.filter(stage => stage?.raidId === row.raidId).sort((a, b) => a.stageId - b.stageId);
  if (!list.length || list.some(stage => !positive(stage.stageId) || !positive(stage.stageLevel) || !Number.isSafeInteger(stage.openLevel) || stage.openLevel < 0) ||
      new Set(list.map(stage => stage.stageId)).size !== list.length ||
      list.some((stage, index) => index && stage.stageLevel <= list[index - 1].stageLevel))
    return { state: 'unknown', message: '副本关卡配置不完整，暂不能判断下一关。' };
  const index = row.passedStage === 0 ? -1 : list.findIndex(stage => stage.stageId === row.passedStage);
  if (row.passedStage !== 0 && index < 0) return { state: 'unknown', message: '已通关关卡未匹配到配置，请重新读取。' };
  const next = list[index + 1];
  if (!next) return { state: 'complete', message: '已知配置中的关卡已全部通关。' };
  if (!positive(playerLevel)) return { state: 'unknown', message: '角色等级尚未确认，无法判断下一关开放条件。' };
  return { state: playerLevel < next.openLevel ? 'locked' : 'ready', stageLevel: next.stageLevel, openLevel: next.openLevel,
    message: playerLevel < next.openLevel ? '下一关需要角色 ' + next.openLevel + ' 级。' : '已知下一关为第 ' + next.stageLevel + ' 关。' };
}

export function recommendTrialLineups(profile, config, mainline, settingsEntry, now = Date.now()) {
  const group = profile?.snapshot?.groups?.progression, result = { state: 'waiting', message: '更新试炼进度后查看各副本参考。', raids: [] };
  if (!fresh(group, now) || !Number.isSafeInteger(mainline?.expiresAt) || mainline.expiresAt <= now ||
      !Array.isArray(group.data?.trials) || !Array.isArray(mainline.candidates)) return result;
  const trials = group.data.trials, stages = config?.tables?.TrialRaidStageCfg?.data;
  if (!Array.isArray(stages) || !trials.length || trials.length > 16 || trials.some(row => !positive(row?.raidId)) ||
      new Set(trials.map(row => row.raidId)).size !== trials.length) return result;
  const lineup = profile.snapshot.groups.lineup.data, heroes = profile.snapshot.groups.heroes.data.heroes;
  result.expiresAt = Math.min(group.expiresAt, mainline.expiresAt);
  result.state = 'ready';
  result.message = '按各副本进度和绑定分别比较；通用候选尚未验证针对该副本的效果。';
  result.raids = trials.map(row => {
    const current = baseline(row.raidId, lineup, heroes, config, settingsEntry);
    const state = progress(row, stages, profile.identity?.level);
    const currentIds = current.state === 'known' ? current.heroes.map(hero => hero.heroId) : null;
    const options = state.state === 'ready' ? rankMainlineCandidates(mainline.candidates, { capacity: lineup.capacity, currentIds }).slice(0, 2)
      .map(candidate => ({ label: candidate.label, heroes: candidate.heroes.map(hero => ({ heroId: hero.heroId, name: hero.name })),
        summary: candidate.ranking.summary })) : [];
    return { raidId: row.raidId, name: typeof row.name === 'string' && row.name ? row.name : '试炼 ' + row.raidId, progress: state, current, options };
  });
  return result;
}
