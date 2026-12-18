import assert from 'node:assert/strict';
import { rankMainlineCandidates } from '../src/lineup-ranking.mjs';

const hero = (heroId, career) => ({ heroId, career });
const team = (label, heroes, power) => ({ label, heroes, power });
const input = [
  team('少人高战', [hero('a', '射手')], '999999999999999999'),
  team('满员双输出', [hero('a', '射手'), hero('b', '法师')], '999'),
  team('满员含前排', [hero('a', '射手'), hero('c', '坦克')], '100'),
];
const before = JSON.stringify(input), result = rankMainlineCandidates(input, { capacity: 2, currentIds: ['a', 'c'] });
assert.deepEqual(result.map(item => item.label), ['满员含前排', '满员双输出', '少人高战']);
assert.match(result[0].ranking.summary, /上阵 2\/2 人.*包含坦克或战士/);
assert.match(result[0].ranking.summary, /无需更换队员/);
assert.match(result[0].ranking.summary, /职业与战力存在取舍/, '不可把职业和战力取舍伪装成确定优势');
const noCurrent = rankMainlineCandidates(input.slice(1), { capacity: 2 });
assert.equal(noCurrent[0].label, '满员双输出', '没有当前队伍时不能无条件把低战力角色视为更优');
const clearImprovement = [team('原队', [hero('a', '坦克'), hero('b', '射手')], '100'),
  team('同职业更高战', [hero('a', '坦克'), hero('c', '射手')], '200')];
assert.equal(rankMainlineCandidates(clearImprovement, { capacity: 2, currentIds: ['a', 'b'] })[0].label, '同职业更高战',
  '可核对维度均不差时不应因为换人而忽略改善');
assert.match(result[0].ranking.limitation, /未评估技能配合/);
assert.equal(JSON.stringify(input), before, '排序不能修改输入');
const unknownRole = [team('未知高战', [hero('a', null), hero('b', '射手')], '1000'), team('坦克低战', [hero('a', '坦克'), hero('c', '射手')], '100')];
const roleResult = rankMainlineCandidates(unknownRole, { capacity: 2 });
assert.equal(roleResult[0].label, '未知高战'); assert.equal(roleResult[0].ranking.roleCompared, false, '未知职业不能当成缺少前排');
const unknownPower = [team('未知战力', [hero('a', '坦克'), hero('b', '射手')], null), team('已知战力', [hero('c', '坦克'), hero('d', '射手')], '100')];
const powerResult = rankMainlineCandidates(unknownPower, { capacity: 2, currentIds: ['a', 'b'] });
assert.equal(powerResult[0].label, '未知战力'); assert.equal(powerResult[0].ranking.powerCompared, false, '未知战力不能按零排序');
const big = [team('较小', [hero('a', '坦克')], '9007199254740993'), team('较大', [hero('b', '坦克')], '9007199254740994')];
assert.equal(rankMainlineCandidates(big, { capacity: 1 })[0].label, '较大', '大整数战力必须精确比较');
assert.deepEqual(rankMainlineCandidates([], { capacity: 2 }), []);
console.log('主线排序通过：满员、职业、未知战力、调整量和精确大整数');
