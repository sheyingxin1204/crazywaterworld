// Explainable ordering of already-valid mainline candidates. These are
// conservative heuristics, not a prediction of damage or battle outcome.
// Bump whenever ranking semantics change; previews and future authorization bind this value.
export const MAINLINE_RANKING_VERSION = 'mainline-rank-v1';
const careers = new Set(['坦克', '战士', '法师', '射手']);
const power = value => typeof value === 'string' && /^\d{1,40}$/.test(value) ? BigInt(value) : null;

export function rankMainlineCandidates(candidates, { capacity, currentIds = null } = {}) {
  if (!Array.isArray(candidates) || !Number.isSafeInteger(capacity) || capacity < 1) return [];
  const current = Array.isArray(currentIds) && new Set(currentIds).size === currentIds.length &&
    currentIds.every(id => typeof id === 'string' && id) ? new Set(currentIds) : null;
  const ranked = candidates.map((candidate, index) => {
    const heroes = Array.isArray(candidate?.heroes) ? candidate.heroes : [];
    const rolesKnown = heroes.length > 0 && heroes.every(hero => careers.has(hero?.career));
    const front = heroes.some(hero => hero?.career === '坦克' || hero?.career === '战士') ? true : rolesKnown ? false : null;
    const ids = new Set(heroes.map(hero => hero.heroId));
    const changeCount = current ? [...ids].filter(id => !current.has(id)).length + [...current].filter(id => !ids.has(id)).length : null;
    return { candidate, index, count: heroes.length, front, power: power(candidate.power), changeCount };
  });
  const roleComparable = capacity > 1 && ranked.length > 1 && ranked.every(item => item.front !== null);
  const powerComparable = ranked.length > 1 && ranked.every(item => item.power !== null);
  const changeComparable = ranked.length > 1 && ranked.every(item => item.changeCount !== null);
  // When occupation and power disagree, neither is treated as objectively
  // stronger. Compare dominance first; prefer fewer changes on unresolved ties.
  const dominates = (left, right) => left.count === right.count &&
    (!roleComparable || Number(left.front) >= Number(right.front)) &&
    (!powerComparable || left.power >= right.power) &&
    (roleComparable && left.front !== right.front || powerComparable && left.power !== right.power);
  for (const item of ranked) item.dominatedBy = ranked.filter(other => dominates(other, item)).length;
  ranked.sort((a, b) => {
    if (a.count !== b.count) return b.count - a.count;
    if (a.dominatedBy !== b.dominatedBy) return a.dominatedBy - b.dominatedBy;
    if (changeComparable && a.changeCount !== b.changeCount) return a.changeCount - b.changeCount;
    if (powerComparable && a.power !== b.power) return a.power > b.power ? -1 : 1;
    if (roleComparable && a.front !== b.front) return a.front ? -1 : 1;
    return a.index - b.index;
  });
  return ranked.map(item => {
    const factors = [`上阵 ${item.count}/${capacity} 人`];
    if (roleComparable) factors.push(item.front ? '包含坦克或战士' : '未发现坦克或战士');
    if (roleComparable && powerComparable && ranked.some(other => other.count === item.count && other.front !== item.front &&
      (item.front ? item.power < other.power : item.power > other.power))) factors.push('职业与战力存在取舍');
    if (powerComparable) factors.push('已比较队员战力');
    if (changeComparable) factors.push(item.changeCount === 0 ? '无需更换队员' : `上阵或下阵 ${item.changeCount} 人次`);
    return { ...item.candidate, ranking: { summary: factors.join('，'), roleCompared: roleComparable,
      powerCompared: powerComparable, changeCompared: changeComparable,
      limitation: '职业仅作粗略参考，未评估技能配合、敌方克制或实战胜负。' } };
  });
}
