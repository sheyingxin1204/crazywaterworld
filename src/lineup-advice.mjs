import { createHash } from 'node:crypto';
import { editorLineupRecommendations } from './lineups.mjs';
import { recommendHeroLevels } from './hero-growth-advice.mjs';
import { recommendHeroSkills } from './hero-skill-advice.mjs';
import { recommendHeroStars } from './hero-star-advice.mjs';
import { recommendTeamEquipment } from './team-equipment-advice.mjs';
import { recommendEquipmentEnhancements } from './team-equipment-enhancement-advice.mjs';
import { nextDevelopmentStep } from './development-next-step.mjs';
import { developmentPreview } from './development-preview.mjs';
import { MAINLINE_RANKING_VERSION, rankMainlineCandidates } from './lineup-ranking.mjs';

// Bind a user selection to the exact server-generated formation and ordering.
export function lineupCandidateId(candidate) {
  const formation = candidate?.formation;
  if (typeof candidate?.label !== 'string' || !Number.isSafeInteger(formation?.presetId) || formation.presetId < 1 || !Array.isArray(formation.heroPositions)) return null;
  const slots = formation.heroPositions.map(row => [row?.heroId, row?.pos?.x, row?.pos?.y]);
  if (!slots.length || slots.some(([id, x, y]) => typeof id !== 'string' || !id || !Number.isSafeInteger(x) || !Number.isSafeInteger(y)) ||
      new Set(slots.map(([id]) => id)).size !== slots.length || new Set(slots.map(([, x, y]) => x + ',' + y)).size !== slots.length) return null;
  return createHash('sha256').update(JSON.stringify([candidate.label, formation.presetId, slots])).digest('hex');
}

// Untrusted selections are normalized so previews and saves bind the same choice.
export function normalizeLockedHeroIds(value) {
  if (!Array.isArray(value) || value.length > 20 || value.some(id => typeof id !== 'string' || !id.trim() || id.length > 128) || new Set(value).size !== value.length) return null;
  return [...value].sort();
}

// Compare only the observed mainline heroes and positions; pet and battle outcome are not inferred.
function compareLineup(current, proposed, roster) {
  const slots = current?.heroPositions;
  if (!Number.isSafeInteger(current?.presetId) || current.presetId < 1 || !Array.isArray(slots) || slots.length > 100 ||
      slots.some(slot => typeof slot?.heroId !== 'string' || !slot.heroId || !Number.isSafeInteger(slot.pos?.x) || !Number.isSafeInteger(slot.pos?.y)) ||
      new Set(slots.map(slot => slot.heroId)).size !== slots.length ||
      new Set(slots.map(slot => slot.pos.x + ',' + slot.pos.y)).size !== slots.length) return { state: 'unknown' };
  const before = new Map(slots.map(slot => [slot.heroId, slot.pos]));
  const after = new Map(proposed.heroPositions.map(slot => [slot.heroId, slot.pos]));
  const display = id => ({ heroId: id, name: roster.get(id)?.name || id });
  return { state: 'available', added: [...after.keys()].filter(id => !before.has(id)).map(display),
    removed: [...before.keys()].filter(id => !after.has(id)).map(display),
    moved: [...after.keys()].filter(id => before.has(id) && (before.get(id).x !== after.get(id).x || before.get(id).y !== after.get(id).y)).map(display),
    formationChanged: current.presetId !== proposed.presetId };
}

// Preview only. Profiles are separately timed observations, not an atomic game snapshot.
export function recommendAccountLineups(profile, config, growthBasis = null, maxExp = null, settingsEntry = null, materialBasis = null, lockedHeroIds = []) {
  const snapshot = profile?.snapshot, groups = snapshot?.groups;
  const result = { accountId: profile?.account?.id ?? null, snapshotId: snapshot?.id ?? null,
    revision: snapshot?.revision ?? null, roleKey: snapshot?.identity?.roleKey ?? null, ruleVersion: MAINLINE_RANKING_VERSION, state: 'waiting', message: '', warnings: [], candidates: [] };
  const locked = normalizeLockedHeroIds(lockedHeroIds);
  if (!locked) { result.message = '指定英雄无效，请重新选择。'; return result; }
  result.lockedHeroIds = locked;
  if (!profile?.account || !snapshot?.identity || !groups) {
    result.message = '请先选择账号并读取英雄和主线阵容资料。'; return result;
  }
  if (profile.identity?.roleKey && profile.identity.roleKey !== snapshot.identity.roleKey) {
    result.message = '角色已变化，请更新账号资料后查看建议。'; return result;
  }
  if (!['heroes', 'lineup'].every(key => groups[key]?.status === 'fresh' && groups[key].data)) {
    result.message = '请先更新英雄和主线阵容资料，再查看建议。'; return result;
  }
  const now = Date.now();
  if (![groups.heroes.expiresAt, groups.lineup.expiresAt].every(value => Number.isFinite(value) && value > now)) {
    result.message = '英雄或主线阵容资料已过期，请重新读取。'; return result;
  }
  result.expiresAt = Math.min(groups.heroes.expiresAt, groups.lineup.expiresAt);
  const heroes = groups.heroes.data.heroes, lineup = groups.lineup.data;
  if (!Array.isArray(heroes) || !Number.isSafeInteger(lineup.capacity) || lineup.capacity < 1 || !Array.isArray(lineup.unlockedPresetIds)) {
    result.message = '上阵人数或英雄资料尚未确认，请重新读取。'; return result;
  }
  const roster = new Map(heroes.map(hero => [hero.heroId, hero]));
  if (locked.length > lineup.capacity || locked.some(id => !roster.has(id))) {
    result.state = 'no_candidate'; result.message = '指定英雄超过上阵人数或不在已读取名单，请重新选择。'; return result;
  }
  const reserved = new Set();
  const base = groups.base;
  if (base?.status === 'fresh' && Number.isFinite(base.expiresAt) && base.expiresAt > now && Array.isArray(base.data?.buildings)) {
    result.expiresAt = Math.min(result.expiresAt, base.expiresAt);
    const fleetBuildings = base.data.buildings.filter(row => /远征船$/.test(row.buildingId));
    if (fleetBuildings.some(row => row.level === null)) result.warnings.push('部分舰队建筑等级未确认');
    const docks = fleetBuildings.filter(row => row.level > 0);
    for (const dock of docks) {
      if (!Array.isArray(dock.formation?.heroes)) result.warnings.push(dock.buildingId + '编队未完整读取');
      else for (const hero of dock.formation.heroes) reserved.add(hero.heroId);
    }
  } else result.warnings.push('舰队编队尚未读取或已过期');
  const museum = groups.museum;
  if (museum?.status === 'fresh' && Number.isFinite(museum.expiresAt) && museum.expiresAt > now && Array.isArray(museum.data?.stages)) {
    result.expiresAt = Math.min(result.expiresAt, museum.expiresAt);
    for (const stage of museum.data.stages) {
      if (!stage.expedition) continue;
      if (!Array.isArray(stage.expedition.heroIds) || stage.expedition.endTime == null) result.warnings.push('博物馆探险队伍或结束时间未确认');
      else if (BigInt(stage.expedition.endTime) > 0n) for (const id of stage.expedition.heroIds) reserved.add(id);
    }
  } else if (museum?.status !== 'locked') result.warnings.push('博物馆探险占用尚未确认');
  if (locked.some(id => reserved.has(id))) {
    result.state = 'no_candidate'; result.message = '指定英雄正在已知舰队或探险中，请先调整选择或更新资料。'; return result;
  }
  result.warnings.push('上阵人数依据角色上次同步进度，使用前需核对。');
  result.warnings.push('其他玩法的英雄占用尚未全部核对，保存或出战前需要重新检查。');
  const editor = { heroes, capacity: lineup.capacity, formations: lineup.unlockedPresetIds.map(presetId => ({ presetId, unlocked: true })) };
  const choices = editorLineupRecommendations(config, editor).filter(choice => choice.formation && choice.label.split(' / ').some(label => !/PVP|巅峰赛|城战|克制|二队|BOSS/i.test(label)));
  result.candidates = choices.filter(choice => choice.formation.heroPositions.every(slot => !reserved.has(slot.heroId)) &&
    locked.every(id => choice.formation.heroPositions.some(slot => slot.heroId === id)))
    .map(choice => {
      const team = choice.formation.heroPositions.map(slot => {
        const hero = roster.get(slot.heroId);
        return { heroId: slot.heroId, name: hero?.name || slot.heroId, level: hero?.level ?? null,
          power: hero?.power ?? null, career: hero?.career ?? null, position: slot.pos };
      });
      const completePower = team.every(hero => typeof hero.power === 'string' && /^\d+$/.test(hero.power));
      const resolvedName = choice.formation.presetId === 1 ? '基础阵型' :
        (config?.tables?.FormationTypeUnlockCfg?.data ?? []).find(row => row?.id === choice.formation.presetId)?.name || choice.presetName;
      return { label: choice.label, presetName: resolvedName, formation: choice.formation, heroes: team,
        power: completePower ? team.reduce((total, hero) => total + BigInt(hero.power), 0n).toString() : null,
        source: 'guide', reason: '攻略阵容与已拥有英雄、解锁阵型和主线上阵人数匹配', note: choice.note };
    });
  if (!result.candidates.length && lineup.unlockedPresetIds.includes(1)) {
    const positions = (config?.tables?.FormationTypePositionCfg?.data ?? [])
      .filter(row => row.id === 1 && Array.isArray(row.position) && row.position.length === 2 && row.position.every(Number.isSafeInteger))
      .map(row => ({ x: row.position[0], y: row.position[1] }))
      .sort((a, b) => b.x - a.x || a.y - b.y);
    const available = heroes.filter(hero => !reserved.has(hero.heroId));
    const allPowerKnown = available.every(hero => typeof hero.power === 'string' && /^\d+$/.test(hero.power));
    available.sort((a, b) => {
      if (allPowerKnown && BigInt(a.power) !== BigInt(b.power)) return BigInt(a.power) > BigInt(b.power) ? -1 : 1;
      return (b.level ?? -1) - (a.level ?? -1) || a.heroId.localeCompare(b.heroId);
    });
    const limit = Math.min(lineup.capacity, positions.length);
    const picked = locked.length <= limit ? [...locked.map(id => roster.get(id)), ...available.filter(hero => !locked.includes(hero.heroId))].slice(0, limit) : [];
    const roleOrder = ['坦克', '战士', '法师', '射手'];
    picked.sort((a, b) => {
      const role = hero => roleOrder.includes(hero.career) ? roleOrder.indexOf(hero.career) : roleOrder.length;
      return role(a) - role(b);
    });
    if (picked.length && new Set(positions.map(position => position.x + ',' + position.y)).size === positions.length) {
      const formation = { presetId: 1, heroPositions: picked.map((hero, index) => ({ heroId: hero.heroId, pos: positions[index] })) };
      result.candidates.push({ label: '按现有培养程度组成的候选', presetName: '基础阵型', formation,
        heroes: picked.map((hero, index) => ({ heroId: hero.heroId, name: hero.name || hero.heroId, level: hero.level, power: hero.power, career: hero.career ?? null, position: positions[index] })),
        power: allPowerKnown ? picked.reduce((total, hero) => total + BigInt(hero.power), 0n).toString() : null,
        source: 'fallback', reason: locked.length ? (allPowerKnown ? '保留指定英雄，其余位置优先参考战力，并按职业安排基础站位' : '保留指定英雄，其余位置参考已知等级及职业安排基础站位') :
          (allPowerKnown ? '优先选择已拥有英雄中战力较高者，并按职业安排基础站位' : '战力数据不全，参考已知等级及职业安排基础站位'),
        note: '尚未验证敌方克制和实际战斗表现' });
      // Offer a second, explicitly heuristic composition when the strongest
      // available group lacks one of the two known broad career categories.
      if (picked.length >= 2) {
        const front = new Set(['坦克', '战士']), ranged = new Set(['法师', '射手']);
        const strength = new Map(available.map((hero, index) => [hero.heroId, index]));
        const balanced = [...picked];
        const ensure = (wanted, protect) => {
          if (balanced.some(hero => wanted.has(hero.career))) return;
          const replacement = available.find(hero => wanted.has(hero.career) && !balanced.some(item => item.heroId === hero.heroId));
          if (!replacement) return;
          const protectedCount = balanced.filter(hero => protect.has(hero.career)).length;
          const victim = [...balanced].sort((a, b) => strength.get(b.heroId) - strength.get(a.heroId))
            .find(hero => !locked.includes(hero.heroId) && (!protect.has(hero.career) || protectedCount > 1));
          if (victim) balanced[balanced.indexOf(victim)] = replacement;
        };
        ensure(front, ranged); ensure(ranged, front);
        balanced.sort((a, b) => {
          const role = hero => roleOrder.includes(hero.career) ? roleOrder.indexOf(hero.career) : roleOrder.length;
          return role(a) - role(b);
        });
        if (balanced.some(hero => front.has(hero.career)) && balanced.some(hero => ranged.has(hero.career)) &&
            balanced.some((hero, index) => hero.heroId !== picked[index].heroId)) {
          const positionsForTeam = balanced.map((hero, index) => ({ heroId: hero.heroId, pos: positions[index] }));
          const powerKnown = balanced.every(hero => typeof hero.power === 'string' && /^\d+$/.test(hero.power));
          result.candidates.push({ label: '兼顾职业的备选', presetName: '基础阵型',
            formation: { presetId: 1, heroPositions: positionsForTeam },
            heroes: balanced.map((hero, index) => ({ heroId: hero.heroId, name: hero.name || hero.heroId, level: hero.level,
              power: hero.power, career: hero.career ?? null, position: positions[index] })),
            power: powerKnown ? balanced.reduce((total, hero) => total + BigInt(hero.power), 0n).toString() : null,
            source: 'fallback', reason: '在已拥有英雄中同时考虑坦克或战士与法师或射手',
            note: '职业只作粗略参考，尚未验证敌方克制和实战效果' });
        }
      }
    }
  }
  // The currently observed lineup is a valid option only when every member,
  // position, capacity and unlocked formation can be checked from this snapshot.
  const current = lineup.formation, currentSlots = current?.heroPositions;
  const currentAllowed = (config?.tables?.FormationTypePositionCfg?.data ?? [])
    .filter(row => row?.id === current?.presetId && Array.isArray(row.position) && row.position.length === 2 && row.position.every(Number.isSafeInteger))
    .map(row => row.position.join(','));
  const configuredHeroes = new Set((config?.tables?.HeroCfg?.data ?? []).map(hero => hero?.id));
  const currentValid = locked.every(id => Array.isArray(currentSlots) && currentSlots.some(slot => slot.heroId === id)) && Number.isSafeInteger(current?.presetId) && lineup.unlockedPresetIds.includes(current.presetId) &&
    Array.isArray(currentSlots) && currentSlots.length > 0 && currentSlots.length <= lineup.capacity &&
    currentAllowed.length > 0 && new Set(currentAllowed).size === currentAllowed.length &&
    currentSlots.every(slot => typeof slot?.heroId === 'string' && roster.has(slot.heroId) && configuredHeroes.has(slot.heroId) &&
      !reserved.has(slot.heroId) && Number.isSafeInteger(slot.pos?.x) && Number.isSafeInteger(slot.pos?.y) &&
      currentAllowed.includes(slot.pos.x + ',' + slot.pos.y)) &&
    new Set(currentSlots.map(slot => slot.heroId)).size === currentSlots.length &&
    new Set(currentSlots.map(slot => slot.pos.x + ',' + slot.pos.y)).size === currentSlots.length;
  const key = formation => JSON.stringify([formation.presetId, formation.heroPositions.map(slot => [slot.heroId, slot.pos.x, slot.pos.y])
    .sort((left, right) => left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0)]);
  if (currentValid) {
    const formation = { presetId: current.presetId, heroPositions: currentSlots.map(slot => ({ heroId: slot.heroId, pos: { ...slot.pos } })) };
    if (!result.candidates.some(candidate => key(candidate.formation) === key(formation))) {
      const team = formation.heroPositions.map(slot => { const hero = roster.get(slot.heroId); return { heroId: slot.heroId,
        name: hero.name || slot.heroId, level: hero.level ?? null, power: hero.power ?? null, career: hero.career ?? null, position: slot.pos }; });
      const completePower = team.every(hero => typeof hero.power === 'string' && /^\d+$/.test(hero.power));
      const presetName = current.presetId === 1 ? '基础阵型' :
        (config?.tables?.FormationTypeUnlockCfg?.data ?? []).find(row => row?.id === current.presetId)?.name || '当前阵型';
      result.candidates.push({ label: '当前主线队伍', presetName, formation, heroes: team,
        power: completePower ? team.reduce((sum, hero) => sum + BigInt(hero.power), 0n).toString() : null,
        source: 'current', reason: '保留已确认的当前主线队伍', note: '仍需核对其他玩法占用及实际战斗表现' });
    }
  }
  const ranked = rankMainlineCandidates(result.candidates, { capacity: lineup.capacity,
    currentIds: currentValid ? currentSlots.map(slot => slot.heroId) : null });
  result.candidates = ranked.slice(0, 3);
  // Keep the observed valid team available as a conservative comparison even
  // when more than three guide formations rank ahead of it.
  if (currentValid) {
    const currentKey = key({ presetId: current.presetId, heroPositions: currentSlots });
    if (!result.candidates.some(candidate => key(candidate.formation) === currentKey)) {
      const currentOption = ranked.find(candidate => key(candidate.formation) === currentKey);
      if (currentOption) {
        if (result.candidates.length === 3) result.candidates[2] = currentOption;
        else result.candidates.push(currentOption);
      }
    }
  }
  result.candidates = result.candidates.map(candidate => {
    const growth = recommendHeroLevels(profile, config, candidate, growthBasis, maxExp);
    const proposed = { ...candidate, growth };
    const candidateId = lineupCandidateId(proposed);
    const skills = recommendHeroSkills(profile, config, candidate, Date.now(), materialBasis);
    const stars = recommendHeroStars(profile, config, candidate, skills, materialBasis);
    const nextStep = nextDevelopmentStep({ ...proposed, skills, stars });
    const equipmentAdvice = recommendTeamEquipment(profile, candidate);
    const equipmentEnhancement = recommendEquipmentEnhancements(profile, config, candidate, materialBasis);
    return { ...proposed, skills, stars, equipmentAdvice, equipmentEnhancement, nextStep, candidateId, comparison: candidateId ? compareLineup(lineup.formation, candidate.formation, roster) : { state: 'unknown' },
      development: developmentPreview(profile, proposed, settingsEntry) };
  }).filter(candidate => candidate.candidateId !== null);
  result.growth = result.candidates[0]?.growth ?? recommendHeroLevels(profile, config, null, growthBasis, maxExp);
  result.growthExpiresAt = Number.isFinite(groups.inventory?.expiresAt) ? Math.min(result.expiresAt, groups.inventory.expiresAt) : null;
  result.state = result.candidates.length ? 'ready' : 'no_candidate';
  result.message = result.candidates.length ? (locked.length ? '已按指定英雄生成主线阵容参考。' : '根据当前资料生成主线阵容参考。') :
    (locked.length ? '当前阵型或站位无法容纳指定英雄，请调整选择或更新资料。' : '当前资料不足以生成阵容，请保留现有阵容并更新资料。');
  result.warnings = [...new Set(result.warnings)];
  return result;
}
