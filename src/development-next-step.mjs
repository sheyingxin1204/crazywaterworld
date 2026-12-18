// A single, read-only next step for the already-selected team. This is an
// explainable order of existing estimates, not an authorization or battle model.
const text = value => typeof value === 'string' && value.trim() ? value.trim() : null;
const natural = value => Number.isSafeInteger(value) && value >= 0;

export function nextDevelopmentStep(candidate) {
  const members = Array.isArray(candidate?.heroes) ? candidate.heroes : [];
  const ids = members.map(hero => hero?.heroId);
  if (!ids.length || ids.some(id => !text(id)) || new Set(ids).size !== ids.length)
    return { state: 'waiting', kind: 'unknown', title: '队伍资料尚未确认。', reason: '请先更新账号资料。' };
  const has = value => text(value) && ids.includes(value);
  const growth = candidate.growth, levels = Array.isArray(growth?.steps) ? growth.steps : [];
  const otherPending = candidate.skills?.pendingMaterials === true || candidate.stars?.pendingMaterials === true;
  const level = levels.find(step => has(step?.heroId) && text(step.name) && natural(step.from) && natural(step.to) && step.to > step.from && natural(step.exp));
  if (growth?.state === 'ready' && level) return { state: 'ready', kind: 'level',
    title: text(level.name) + '：' + level.from + ' → ' + level.to + ' 级，预计需要 ' + level.exp + ' 英雄经验。',
    reason: (members.length === 1 ? '按当前库存和角色等级上限估算。' : (text(growth.priority?.reason) || '先参考当前队伍的等级培养。')) +
      ' 不代表实战最优。' + (otherPending ? ' 其他材料仍有待确认消费。' : '') };
  const experiencePending = growth?.state === 'waiting' && growth.blocker === 'pending_material';
  const missing = growth?.shortage;
  const knownShortage = growth?.state === 'waiting_materials' && has(missing?.heroId) && text(missing.name) &&
    natural(missing.nextLevel) && natural(missing.needed) && missing.needed > 0;
  const levelContext = experiencePending || otherPending ? '有其他材料消费待核对；' : knownShortage
    ? (growth.budgetLimited ? '本次经验上限不足；' : '等级培养账面还差 ' + missing.needed + ' 英雄经验；')
    : '等级暂时没有可估算的提升；';
  const skills = candidate.skills, skillRows = Array.isArray(skills?.suggestions) ? skills.suggestions : [];
  const skill = skillRows.find(row => has(row?.heroId) && text(row.name) && text(row.skillName) && text(row.itemName) &&
    natural(row.from) && natural(row.to) && row.to === row.from + 1 && natural(row.cost) && row.cost > 0);
  if (skills?.state === 'ready' && skill) return { state: 'ready', kind: 'skill',
    title: text(skill.name) + '「' + text(skill.skillName) + '」：' + skill.from + ' → ' + skill.to + ' 级，需要 ' + text(skill.itemName) + ' ' + skill.cost + '。',
    reason: levelContext + '该技能的材料保留量和其他来源占用仍需确认。' };
  const starRows = Array.isArray(candidate.stars?.options) ? candidate.stars.options : [];
  const validStar = row => has(row?.heroId) && text(row.name) && text(row.itemName) && natural(row.from) && natural(row.to) && row.to === row.from + 1 &&
    natural(row.cost) && row.cost > 0 && Array.isArray(row.unlocks) && row.unlocks.some(text);
  const star = starRows.find(row => validStar(row) && row.status === 'covered');
  if (star) return { state: 'ready', kind: 'star',
    title: text(star.name) + '：' + star.from + ' → ' + star.to + ' 星，需要 ' + text(star.itemName) + ' ' + star.cost + '。',
    reason: levelContext + '下一星可满足「' + text(star.unlocks.find(text)) + '」的已知星级门槛；专属碎片是否使用及其他条件请先确认。' };
  if (experiencePending || otherPending) return { state: 'waiting', kind: 'pending',
    title: '先核对待确认的材料消费。', reason: '结果确认后重新分析，避免重复使用同一批材料。' };
  if (knownShortage)
    return { state: 'waiting', kind: 'experience', title: text(missing.name) + '升至 ' + missing.nextLevel + ' 级还需 ' + missing.needed + ' 英雄经验。',
      reason: growth.budgetLimited ? '本次预览的经验上限不足，可在资料页调整后重新估算。' : '这是保留量内的账面缺口，库存变化后请重新核对。' };
  const skillMissing = Array.isArray(skills?.shortages) ? skills.shortages.find(row => has(row?.heroId) && text(row.name) && text(row.skillName) &&
    text(row.itemName) && typeof row.missing === 'string' && /^[1-9]\d{0,39}$/.test(row.missing)) : null;
  if (skillMissing) return { state: 'waiting', kind: 'material',
    title: text(skillMissing.name) + '「' + text(skillMissing.skillName) + '」账面还差 ' + text(skillMissing.itemName) + ' ' + skillMissing.missing + '。',
    reason: '已知技能材料不足；其他来源占用和保留量仍需核对。' };
  const starWait = starRows.find(row => validStar(row) && ['shortage', 'unknown'].includes(row.status));
  if (starWait) return { state: 'waiting', kind: 'star',
    title: starWait.status === 'shortage' && typeof starWait.missing === 'string' && /^[1-9]\d{0,39}$/.test(starWait.missing)
      ? text(starWait.name) + '升至 ' + starWait.to + ' 星账面还差 ' + text(starWait.itemName) + ' ' + starWait.missing + '。'
      : text(starWait.name) + '的升星碎片尚未核对。',
    reason: '下一星可满足「' + text(starWait.unlocks.find(text)) + '」的已知星级门槛；其他升级条件仍需核对。' };
  return { state: 'waiting', kind: 'unknown', title: '暂时没有可核对的下一步。',
    reason: '更新账号资料后，再查看等级、技能与升星的详细参考。' };
}
