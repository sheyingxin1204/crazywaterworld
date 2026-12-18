import { createHash } from 'node:crypto';
import { editorLineupRecommendations } from './lineups.mjs';
import { recommendHeroLevels } from './hero-growth-advice.mjs';
import { developmentPreview } from './development-preview.mjs';

// Bind a user selection to the exact server-generated formation and ordering.
export function lineupCandidateId(candidate) {
  const formation = candidate?.formation;
  if (typeof candidate?.label !== 'string' || !Number.isSafeInteger(formation?.presetId) || formation.presetId < 1 || !Array.isArray(formation.heroPositions)) return null;
  const slots = formation.heroPositions.map(row => [row?.heroId, row?.pos?.x, row?.pos?.y]);
  if (!slots.length || slots.some(([id, x, y]) => typeof id !== 'string' || !id || !Number.isSafeInteger(x) || !Number.isSafeInteger(y)) ||
      new Set(slots.map(([id]) => id)).size !== slots.length || new Set(slots.map(([, x, y]) => x + ',' + y)).size !== slots.length) return null;
  return createHash('sha256').update(JSON.stringify([candidate.label, formation.presetId, slots])).digest('hex');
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
export function recommendAccountLineups(profile, config, growthBasis = null, maxExp = null, settingsEntry = null) {
  const snapshot = profile?.snapshot, groups = snapshot?.groups;
  const result = { accountId: profile?.account?.id ?? null, snapshotId: snapshot?.id ?? null,
    revision: snapshot?.revision ?? null, state: 'waiting', message: '', warnings: [], candidates: [] };
  if (!profile?.account || !snapshot?.identity || !groups) {
    result.message = '请先选择账号并读取英雄和主线阵容资料。'; return result;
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
  result.warnings.push('上阵人数依据角色上次同步进度，使用前需核对。');
  result.warnings.push('其他玩法的英雄占用尚未全部核对，保存或出战前需要重新检查。');
  const editor = { heroes, capacity: lineup.capacity, formations: lineup.unlockedPresetIds.map(presetId => ({ presetId, unlocked: true })) };
  const choices = editorLineupRecommendations(config, editor).filter(choice => choice.formation && choice.label.split(' / ').some(label => !/PVP|巅峰赛|城战|克制|二队|BOSS/i.test(label)));
  result.candidates = choices.filter(choice => choice.formation.heroPositions.every(slot => !reserved.has(slot.heroId)))
    .map(choice => {
      const team = choice.formation.heroPositions.map(slot => {
        const hero = roster.get(slot.heroId);
        return { heroId: slot.heroId, name: hero?.name || slot.heroId, level: hero?.level ?? null,
          power: hero?.power ?? null, position: slot.pos };
      });
      const completePower = team.every(hero => typeof hero.power === 'string' && /^\d+$/.test(hero.power));
      return { label: choice.label, presetName: choice.presetName, formation: choice.formation, heroes: team,
        power: completePower ? team.reduce((total, hero) => total + BigInt(hero.power), 0n).toString() : null,
        reason: '攻略阵容与已拥有英雄、解锁阵型和主线上阵人数匹配', note: choice.note };
    }).sort((a, b) => a.power !== null && b.power !== null ? (BigInt(a.power) > BigInt(b.power) ? -1 : BigInt(a.power) < BigInt(b.power) ? 1 : 0) : 0).slice(0, 3);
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
    const picked = available.slice(0, Math.min(lineup.capacity, positions.length));
    const roleOrder = ['坦克', '战士', '法师', '射手'];
    picked.sort((a, b) => {
      const role = hero => roleOrder.includes(hero.career) ? roleOrder.indexOf(hero.career) : roleOrder.length;
      return role(a) - role(b);
    });
    if (picked.length && new Set(positions.map(position => position.x + ',' + position.y)).size === positions.length) {
      const formation = { presetId: 1, heroPositions: picked.map((hero, index) => ({ heroId: hero.heroId, pos: positions[index] })) };
      result.candidates.push({ label: '按现有培养程度组成的候选', presetName: '基础阵型', formation,
        heroes: picked.map((hero, index) => ({ heroId: hero.heroId, name: hero.name || hero.heroId, level: hero.level, power: hero.power, position: positions[index] })),
        power: allPowerKnown ? picked.reduce((total, hero) => total + BigInt(hero.power), 0n).toString() : null,
        reason: allPowerKnown ? '优先选择已拥有英雄中战力较高者，并按职业安排基础站位' : '战力数据不全，参考已知等级及职业安排基础站位',
        note: '尚未验证敌方克制和实际战斗表现' });
    }
  }
  result.candidates = result.candidates.map(candidate => {
    const growth = recommendHeroLevels(profile, config, candidate, growthBasis, maxExp);
    const proposed = { ...candidate, growth };
    const candidateId = lineupCandidateId(proposed);
    return { ...proposed, candidateId, comparison: candidateId ? compareLineup(lineup.formation, candidate.formation, roster) : { state: 'unknown' },
      development: developmentPreview(profile, proposed, settingsEntry) };
  }).filter(candidate => candidate.candidateId !== null);
  result.growth = result.candidates[0]?.growth ?? recommendHeroLevels(profile, config, null, growthBasis, maxExp);
  result.growthExpiresAt = Number.isFinite(groups.inventory?.expiresAt) ? Math.min(result.expiresAt, groups.inventory.expiresAt) : null;
  result.state = result.candidates.length ? 'ready' : 'no_candidate';
  result.message = result.candidates.length ? '根据当前资料生成主线阵容参考。' : '当前资料不足以生成阵容，请保留现有阵容并更新资料。';
  result.warnings = [...new Set(result.warnings)];
  return result;
}
