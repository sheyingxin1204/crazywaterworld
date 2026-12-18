// Pure configuration proposal for a server-generated review. It does not save,
// authorize, bind a game formation or start the existing automation loop.
import { stableSettingsDigest } from './development-settings-digest.mjs';
import { isDeepStrictEqual } from 'node:util';
import { validateSettings } from './automation-settings.mjs';
import { normalizeFormation, formationSignature } from './saved-lineups.mjs';
import { developmentDesiredSettings, developmentPreview } from './development-preview.mjs';
import { lineupCandidateId } from './lineup-advice.mjs';
import { determineHeroGrowthPriority } from './hero-growth-priority.mjs';

const fields = new Set(['loop.heroes', 'heroes.enabled', 'heroes.level', 'heroes.star', 'heroes.skill',
  'heroes.skillAdvance', 'heroes.exclusiveLevel', 'heroes.exclusiveStar', 'heroes.equipment', 'heroes.badge',
  'heroes.showSkillReward', 'heroes.universal', 'heroes.needsSelection', 'heroes.targetLevel', 'heroes.heroIds']);
const read = (obj, key) => key.split('.').reduce((value, part) => value?.[part], obj);
const positiveId = value => typeof value === 'string' && /^(?:0|[1-9]\d{0,18})$/.test(value) && BigInt(value) <= (1n << 63n) - 1n;
const blocked = (code, message) => ({ state: 'blocked', code, message });

// The caller must first validate account/session freshness and recompute the candidate on the server.
export function buildDevelopmentConfiguration({ profile, candidate, settingsEntry, config }) {
  const preview = developmentPreview(profile, candidate, settingsEntry);
  const settings = settingsEntry?.settings, formation = profile?.snapshot?.groups?.lineup?.data?.formation;
  if (preview?.state !== 'review_only' || !Array.isArray(preview.changes) || !settings || !candidate ||
      typeof candidate.candidateId !== 'string' || lineupCandidateId(candidate) !== candidate.candidateId || typeof candidate.label !== 'string')
    return blocked('settings_unavailable', '当前配置或队伍尚未完整确认。');
  if (!positiveId(formation?.petUid)) return blocked('pet_unknown', '当前海兽未确认，暂不能生成阵容绑定。');
  if (!Array.isArray(candidate.heroes) || !candidate.heroes.length || !Array.isArray(candidate.formation?.heroPositions) ||
      candidate.heroes.length !== candidate.formation.heroPositions.length ||
      candidate.heroes.some((hero, index) => hero.heroId !== candidate.formation.heroPositions[index]?.heroId))
    return blocked('team_mismatch', '推荐队伍和站位不一致，请重新读取。');
  let normalized;
  try { normalized = normalizeFormation({ ...candidate.formation, petUid: formation.petUid }); }
  catch { return blocked('formation_invalid', '推荐阵型或海兽信息不完整。'); }
  const lineup = profile?.snapshot?.groups?.lineup?.data, roster = profile?.snapshot?.groups?.heroes?.data?.heroes;
  const configured = config?.tables?.FormationTypePositionCfg?.data;
  const allowed = Array.isArray(configured) ? configured.filter(row => row?.id === normalized.presetId && Array.isArray(row.position) &&
    row.position.length === 2 && row.position.every(Number.isSafeInteger)).map(row => row.position.join(',')) : [];
  if (!Number.isSafeInteger(lineup?.capacity) || lineup.capacity < normalized.heroPositions.length ||
      !Array.isArray(lineup.unlockedPresetIds) || !lineup.unlockedPresetIds.includes(normalized.presetId) ||
      !Array.isArray(roster) || normalized.heroPositions.some(slot => !roster.some(hero => hero?.heroId === slot.heroId)) ||
      !allowed.length || new Set(allowed).size !== allowed.length ||
      normalized.heroPositions.some(slot => !allowed.includes(slot.pos.x + ',' + slot.pos.y)))
    return blocked('formation_invalid', '推荐阵容的人数、站位或英雄尚未确认。');
  if (candidate.growth?.priority !== undefined) {
    const known = new Set((config?.tables?.HeroCfg?.data ?? []).map(hero => hero?.id));
    const priority = determineHeroGrowthPriority(candidate, roster, known);
    if (!priority || candidate.growth.priority.ruleVersion !== priority.ruleVersion ||
        !isDeepStrictEqual(candidate.growth.priority.heroIds, priority.heroIds))
      return blocked('priority_changed', '培养顺序已变化，请重新预览。');
  }
  let original;
  try { original = validateSettings(settings); }
  catch { return blocked('settings_invalid', '当前配置无法安全生成方案。'); }
  if (!isDeepStrictEqual(original, settings)) return blocked('settings_changed', '当前配置需要先重新读取。');
  const target = developmentDesiredSettings(candidate);
  if (!target) return blocked('team_mismatch', '推荐队伍不完整，请重新读取。');
  const proposed = structuredClone(settings), seen = new Set();
  for (const [path, , value] of target) {
    if (!fields.has(path) || seen.has(path) || read(settings, path) === undefined)
      return blocked('settings_changed', '配置比较结果已变化，请重新预览。');
    seen.add(path);
    const [group, field] = path.split('.'); proposed[group][field] = structuredClone(value);
  }
  const id = 'development-' + candidate.candidateId;
  const existing = proposed.lineups.presets.find(item => item.id === id);
  if (existing && formationSignature(existing.formation) !== formationSignature(normalized))
    return blocked('preset_conflict', '推荐阵容编号与已有阵容冲突，未覆盖原阵容。');
  const presetName = ('推荐主线 · ' + candidate.label).slice(0, 60).trim();
  if (!presetName) return blocked('formation_invalid', '推荐阵容名称无效。');
  if (!existing) proposed.lineups.presets.push({ id, name: presetName, formation: normalized });
  const beforeId = settings.lineups.mainlinePresetId;
  const beforeName = settings.lineups.presets.find(item => item.id === beforeId)?.name ?? (beforeId ? '原绑定待核对' : '使用当前阵容');
  proposed.lineups.mainlinePresetId = id;
  let checked;
  try { checked = validateSettings(proposed); }
  catch { return blocked('settings_invalid', '推荐配置未通过现有设置校验。'); }
  if (!isDeepStrictEqual(checked, proposed)) return blocked('settings_changed', '推荐配置不能无损保留现有字段。');
  return { state: 'ready', message: '已生成配置映射；尚未保存、应用或启动。',
    proposedSettings: proposed, settingsDigest: stableSettingsDigest(proposed),
    lineup: { action: existing ? 'reuse' : 'create', name: existing?.name ?? presetName,
      previous: beforeName, pet: formation.petUid === '0' ? '当前未携带海兽' : '保留当前海兽',
      message: '绑定和海兽仍需在应用前重新核对。' } };
}
