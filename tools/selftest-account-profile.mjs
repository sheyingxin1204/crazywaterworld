import assert from 'node:assert/strict';
import { createDeclaredProtocol } from './fixtures/declared-protocol.mjs';
import { createAccountProfile, PROFILE_GROUPS, PROFILE_READ_REQUESTS, profileInteger } from '../src/account-profile.mjs';

const protocolNames = Object.entries(PROFILE_READ_REQUESTS).flat();
const protocol = createDeclaredProtocol(protocolNames);
const originalPlayerId = '9007199254740993', petUid = '9007199254740997';
const responses = {
  AllHeroRequest: { heroes: [{ heroId: 'captain', level: 42, star: 3, power: originalPlayerId, skillLevels: [2, 3], skinId: 1, equips: [{ uid: '9007199254741001' }], badges: [{ uid: '9007199254741003' }], secretEquipment: { token: 'secret-equipment' } }] },
  GetFormationRequest: { formation: { presetId: 2, petUid: { low: 5, high: 2097152, unsigned: false }, heroPositions: [{ heroId: 'captain', pos: { x: 1, y: 2 } }] } },
  MyFormationPresetRequest: { ids: [2, 3] },
  AllItemRequest: { items: [{ itemId: 'iron', num: { low: 1, high: 2097152, unsigned: false }, internal: 'secret-item' }] },
  AllResourceRequest: { list: [{ res: 1, amount: '9007199254740995' }] },
  MainTaskInfoRequest: { task: { taskId: 1001, progress: '9007199254740995' } },
  AllAntiqueRequest: { antiques: [{ id: 'test-antique', star: 2 }], suits: [{ id: 1, level: 3 }], masterLv: 4 },
  MyFleetsRequest: { fleets: [{ buildingId: '1远征船', state: 1, durability: 100, maxDura: 200 }] },
  DailyTaskInfoRequest: { dailyTask: [{ id: 1001, progress: 3, targetProgress: 3, rewardClaimed: false }], dailyActivity: 30, weeklyActivity: 50, dailyRewardClaimed: [1], weeklyRewardClaimed: [] },
  WeekInfoRequest: { activityTime: [{ type: 2, period: 2, startTime: 1700000000, endTime: 1700100000 }] },
  MuseumInfoRequest: { exploreStages: [{ stageId: 1, progress: 2 }] },
  OnWaterRequest: { building: [{ buildingId: '1博物馆', level: 3, buildStartTime: 0, buildFinishTime: 0 }] },
  BadgesRequest: { badge: [{ uid: '9007199254741003', badgeId: 'test-badge', level: 3, star: 1, exp: 4 }] },
  EquipsRequest: { equip: [{ uid: '9007199254741001', equipId: 'test-gear', level: 3, star: 1 }] },
  AllPetRequest: { pets: [{ uid: '9007199254740997', petId: 'test-pet', level: 5, star: 2 }] },
  TrialRaidInfoRequest: { raid: { raidId: 2, passedStage: 3, buySweepTimes: 1, sweepTimes: 2 } },
};
function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
// Preserve protobuf-style prototype defaults; structuredClone would erase this distinction.
function decoded(defaults, fields = {}) { return Object.assign(Object.create(defaults), fields); }
function fixture(options = {}) {
  const state = { time: 1_700_000_000_000, observedAt: 1_700_000_000_000, requests: [], pending: 0, maxPending: 0, scheduled: 0, hook: null, scheduleHook: null, closed: false };
  const account = { id: 'profile-a', label: '测试账号', roleId: originalPlayerId, url: 'ws://fixture.invalid/secret-url', login: { worldId: 12, token: 'secret-token', eworldParams: { openId: 'secret-openid' } }, loginFrameHex: 'secret-frame' };
  state.config = { version: 'fixture-v1', tables: {
    ModuleOpenCfg: { data: [{ moduleId: '英雄装备', playerLevel: 16 }, { moduleId: '英雄徽章', playerLevel: 16 }, { moduleId: '世界', playerLevel: 20 }, { moduleId: '藏品', playerLevel: 20 }] },
    BuildingUnlockCfg: { data: [{ buildingType: '博物馆', buildingId: '1博物馆' }] },
    HeroCfg: { data: [{ id: 'captain', name: '测试船长', quality: 'SR', career: '辅助', faction: '海洋' }] },
    FormationHeroNumCfg: { data: [{ mainlineStage: 0, heroNum: 3 }, { mainlineStage: 20, heroNum: 4 }] },
    TrialRaidCfg: { data: [{ raidId: 2, title: '开放试炼' }, { raidId: 3, title: '未开放试炼' }] },
    TrialRaidStageCfg: { data: [{ raidId: 2, stageId: 2001, stageLevel: 1, openLevel: 10 }, { raidId: 3, stageId: 3001, stageLevel: 1, openLevel: 80 }] },
  }, materialName: () => '铁矿', resourceName: () => '金币' };
  const client = { connected: true, protocol,
    async request(name, body, replyName, timeout) {
      assert(Object.hasOwn(PROFILE_READ_REQUESTS, name), '禁止读资料时发送写请求或猜测消息');
      assert.equal(replyName, PROFILE_READ_REQUESTS[name]); assert(timeout > 0 && timeout <= 8000);
      assert(this.protocol[name] && this.protocol[replyName], '缺协议消息时不能尝试发送');
      if (name === 'GetFormationRequest') assert.deepEqual(body, { module: 1 });
      if (name === 'TrialRaidInfoRequest') assert.deepEqual(body, { raidId: 2 });
      state.pending++; state.maxPending = Math.max(state.maxPending, state.pending); assert.equal(state.pending, 1, 'PromptResponse 通道禁止并发在途');
      state.requests.push({ name, body: structuredClone(body) });
      try {
        const custom = await state.hook?.(name, body);
        return custom === undefined ? structuredClone(responses[name]) : custom;
      } finally { state.pending--; }
    },
    connect() { assert.fail('读资料不能自动登录'); }, sendWatch() { assert.fail('读资料不能发送无应答写请求'); }, send() { assert.fail('读资料不能绕过 request'); },
  };
  const player = { playerId: { low: 1, high: 2097152, unsigned: false }, worldId: 18, guildId: 0, bornWorldId: 12, nickname: '大整数角色', level: 42, mainlineStage: 25, power: '9007199254740999', vip: { vipLevel: 4 }, secret: 'secret-player' };
  const session = { generation: 1, player, client, paused: false };
  const service = createAccountProfile({
    getContext: id => ({ account: id === account.id ? account : null, session: id === account.id ? session : null, config: state.config,
      protocol: session.client?.protocol, readFleetOccupancy: state.readFleetOccupancy, playerObservedAt: state.observedAt, closed: state.closed }),
    schedule: async (context, work, enabled) => {
      state.scheduled++; const custom = state.scheduleHook?.(context, work, enabled);
      if (custom !== undefined) return custom;
      if (enabled()) return work();
    }, now: () => state.time, ...options,
  });
  const refresh = async groups => { const accepted = service.refresh(account.id, groups); assert.equal(accepted.statusCode, 202, JSON.stringify(accepted.body.reason)); await service.drain(account.id); return service.get(account.id); };
  return { service, state, account, session, client, player, refresh };
}

// Exact IDs/quantities, including signed protobufjs Long-like objects.
assert.equal(profileInteger(originalPlayerId), originalPlayerId);
assert.equal(profileInteger(Number(originalPlayerId)), null);
assert.equal(profileInteger({ low: 1, high: 2097152, unsigned: false }), originalPlayerId);
assert.equal(profileInteger({ low: -1, high: 0, unsigned: false }), '4294967295');
assert.equal(profileInteger({ low: -1, high: -1, unsigned: false }), null);
assert.equal(profileInteger({ low: -1, high: -1, unsigned: true }), null);
assert.equal(profileInteger('9223372036854775807'), '9223372036854775807');
assert.equal(profileInteger('9223372036854775808'), null);
assert.equal(profileInteger('0'), null); assert.equal(profileInteger(0, { zero: true }), '0');
assert.equal(profileInteger(-1, { zero: true }), null); assert.equal(profileInteger(Infinity), null);

{
  const f = fixture();
  const missing = f.service.get(null); assert.equal(missing.account, null); assert.equal(missing.snapshot, null); assert.equal(missing.canRefresh, false);
  const initial = f.service.get(f.account.id); assert.equal(f.state.requests.length, 0); assert.equal(initial.identity.playerId, originalPlayerId);
  assert(PROFILE_GROUPS.every(key => initial.snapshot.groups[key].status === 'pending'));
  const view = await f.refresh();
  assert.equal(view.task.status, 'completed'); assert.equal(view.task.completed, PROFILE_GROUPS.length); assert.deepEqual(view.task.completedGroups, PROFILE_GROUPS);
  assert.equal(view.snapshot.atomic, false); assert(view.snapshot.finishedAt >= view.snapshot.startedAt);
  for (const key of PROFILE_GROUPS) assert.equal(view.snapshot.groups[key].status, 'fresh', key);
  const groups = view.snapshot.groups;
  assert.equal(groups.identity.data.playerId, originalPlayerId); assert.equal(groups.identity.data.worldId, '18'); assert.equal(groups.identity.data.bornWorldId, '12');
  assert.equal(groups.identity.data.power, '9007199254740999'); assert.equal(groups.identity.data.vipLevel, 4); assert.deepEqual(groups.identity.source.requests, []);
  assert.equal(groups.heroes.data.count, 1); assert.equal(groups.heroes.data.heroes[0].name, '测试船长'); assert.equal(groups.heroes.data.heroes[0].power, originalPlayerId);
  assert.deepEqual(groups.heroes.data.heroes[0].equipmentUids, ['9007199254741001']);
  assert.deepEqual(groups.heroes.data.heroes[0].badgeUids, ['9007199254741003']);
  assert.equal(groups.badges.data.badges[0].uid, '9007199254741003');
  assert.equal(groups.lineup.data.formation.petUid, petUid); assert.equal(groups.lineup.data.capacity, 4); assert.deepEqual(groups.lineup.data.unlockedPresetIds, [1, 2, 3]);
  assert.equal(groups.pets.data.pets[0].uid, petUid); assert.equal(groups.pets.data.pets[0].petId, 'test-pet');
  assert.equal(groups.inventory.data.items[0].quantity, originalPlayerId); assert.equal(groups.inventory.data.resources[0].quantity, '9007199254740995');
  assert.equal(groups.inventory.data.reservationStatus, 'not_included');
  assert.equal(groups.progression.data.mainline.stage, 25); assert.equal(groups.progression.data.mainTask.taskId, '1001');
  assert.equal(groups.progression.data.trials[0].passedStage, 3); assert.equal(groups.progression.data.trials[1].status, 'locked'); assert.equal(groups.progression.data.trials[1].passedStage, null);
  assert.deepEqual(f.state.requests.map(item => item.name), ['AllHeroRequest', 'GetFormationRequest', 'MyFormationPresetRequest', 'AllPetRequest', 'EquipsRequest', 'BadgesRequest', 'OnWaterRequest', 'MyFleetsRequest', 'AllAntiqueRequest', 'OnWaterRequest', 'MuseumInfoRequest', 'WeekInfoRequest', 'DailyTaskInfoRequest', 'AllItemRequest', 'AllResourceRequest', 'MainTaskInfoRequest', 'TrialRaidInfoRequest']);
  assert.equal(f.state.maxPending, 1); assert.equal(f.state.scheduled, PROFILE_GROUPS.length);
  const serialized = JSON.stringify(view); for (const secret of ['secret-token', 'secret-openid', 'secret-frame', 'secret-player', 'secret-equipment', 'secret-item', 'secret-url']) assert(!serialized.includes(secret), secret);
  // Returned envelopes must not give callers mutable access to the cache.
  view.snapshot.groups.heroes.data.heroes.length = 0; assert.equal(f.service.get(f.account.id).snapshot.groups.heroes.data.count, 1); assert.equal(f.service.get(f.account.id).snapshot.groups.heroes.data.heroes.length, 1);
  const reads = f.state.requests.length; f.state.time += 60_001;
  const old = f.service.get(f.account.id); assert(PROFILE_GROUPS.every(key => old.snapshot.groups[key].status === 'stale')); assert.equal(f.state.requests.length, reads);
  const again = await f.refresh(['identity', 'progression']);
  assert.equal(again.snapshot.groups.identity.readAt, f.state.observedAt); assert.equal(again.snapshot.groups.identity.status, 'stale');
  assert.equal(again.snapshot.groups.progression.status, 'stale'); assert.equal(again.snapshot.groups.progression.data.mainline.observedAt, f.state.observedAt);
  assert.equal(again.snapshot.groups.progression.data.trials[0].readAt, f.state.time); assert.equal(again.snapshot.groups.heroes.status, 'stale');
}

// Deduplication is account/group scoped; do not silently drop groups or retry automatically.
{
  const f = fixture(), gate = deferred(), entered = deferred();
  f.state.hook = async name => { if (name === 'AllHeroRequest') { entered.resolve(); await gate.promise; } };
  const accepted = f.service.refresh(f.account.id, ['heroes', 'lineup']); assert.equal(accepted.statusCode, 202); await entered.promise;
  const duplicate = f.service.refresh(f.account.id, ['heroes']); assert.equal(duplicate.statusCode, 200); assert.equal(duplicate.body.deduplicated, true); assert.equal(duplicate.body.taskId, accepted.body.taskId);
  assert.equal(f.service.refresh(f.account.id, ['inventory']).statusCode, 409);
  assert.equal(f.service.status('profile-b', accepted.body.taskId).statusCode, 404); assert.equal(f.service.status(f.account.id, null).statusCode, 400);
  assert.equal(f.service.get(f.account.id).task.completed, 0); gate.resolve(); await f.service.drain(f.account.id);
  assert.equal(f.service.get(f.account.id).task.completed, 2); assert.equal(f.service.refresh(f.account.id, ['heroes']).statusCode, 429);
  f.state.time += 2_000; await f.refresh(['heroes']); assert.equal(f.state.requests.filter(row => row.name === 'AllHeroRequest').length, 2);
  for (const invalidGroups of [[], ['all'], ['heroes', 'x'], 'heroes', null, Array(PROFILE_GROUPS.length + 1).fill('heroes')]) assert.equal(f.service.refresh(f.account.id, invalidGroups).statusCode, 400);
}

// Building data requires an explicit list; incomplete refresh preserves the old snapshot.
{
  const f = fixture();
  f.state.hook = name => name === 'OnWaterRequest' ? { building: [{ buildingId: '1食品厂', level: 3, factory: { factoryQ: [{ idx: 0, productId: '面包', finishTime: 1800000000 }], finishedProducts: [{ id: '面包', num: 2 }] } }] } : undefined;
  const first = await f.refresh(['base']);
  assert.equal(first.snapshot.groups.base.data.buildings[0].factory.queue[0].finishTime, '1800000000');
  assert.equal(first.snapshot.groups.base.data.buildings[0].factory.finished[0].quantity, '2');
  f.state.time += 2_000;
  f.state.hook = name => name === 'OnWaterRequest' ? {} : undefined;
  const failed = await f.refresh(['base']);
  assert.equal(failed.snapshot.groups.base.status, 'failed');
  assert.deepEqual(failed.snapshot.groups.base.data, first.snapshot.groups.base.data);
}
// Orders are read from the same base response and missing order data stays unknown.
{
  const f = fixture();
  f.state.hook = name => name === 'OnWaterRequest' ? { building: [], workerOrder: [{ index: 2, requirements: [{ id: '面包', num: 3 }] }] } : undefined;
  const view = await f.refresh(['base']);
  assert.equal(view.snapshot.groups.base.data.orders[0].requirements[0].quantity, '3');
  f.state.time += 2_000;
  f.state.hook = name => name === 'OnWaterRequest' ? { building: [] } : undefined;
  const unknown = await f.refresh(['base']);
  assert.equal(unknown.snapshot.groups.base.data.orders, null);
  f.player.level = 19;
  f.state.time += 2_000;
  const before = f.state.requests.length;
  const locked = await f.refresh(['fleets']);
  assert.equal(locked.snapshot.groups.fleets.status, 'locked');
  assert.equal(f.state.requests.length, before);
}
// Fleet formations preserve exact IDs and distinguish absent positions from an empty lineup.
{
  const f = fixture();
  f.state.hook = name => name === 'OnWaterRequest' ? { building: [
    { buildingId: '1远征船', fleet: { formation: { presetId: 1, petUid: '9007199254740997', heroPositions: [{ heroId: 'captain', pos: { x: 1, y: 2 } }] } } },
    { buildingId: '2远征船', fleet: { formation: { presetId: 1 } } },
  ] } : undefined;
  const view = await f.refresh(['base']);
  assert.equal(view.snapshot.groups.base.data.buildings[0].formation.petUid, '9007199254740997');
  assert.equal(view.snapshot.groups.base.data.buildings[0].formation.heroes[0].heroId, 'captain');
  assert.equal(view.snapshot.groups.base.data.buildings[1].formation.heroes, null);
}
// Occupancy is sourced from tool records, never inferred as free when unavailable.
{
  const f = fixture();
  f.state.hook = name => name === 'MyFleetsRequest' ? { fleets: [{ buildingId: '1远征船', state: 1, curGridIdx: 9 }] } : undefined;
  f.state.readFleetOccupancy = () => ({ '1远征船': { reason: '舰队的城战任务尚未结束', reserved: ['城战接续'] } });
  const view = await f.refresh(['fleets']);
  assert.equal(view.snapshot.groups.fleets.data.fleets[0].currentGrid, '9');
  assert.equal(view.snapshot.groups.fleets.data.fleets[0].toolOccupancy.reason, '舰队的城战任务尚未结束');
  f.state.time += 2_000;
  f.state.readFleetOccupancy = () => { throw Error('账本不可读'); };
  const unknown = await f.refresh(['fleets']);
  assert.equal(unknown.snapshot.groups.fleets.data.fleets[0].toolOccupancy, null);
}
// Collections respect the unlock level and retain the last complete snapshot on malformed lists.
{
  const f = fixture();
  f.player.level = 19;
  const locked = await f.refresh(['collections']);
  assert.equal(locked.snapshot.groups.collections.status, 'locked');
  assert(!f.state.requests.some(row => row.name === 'AllAntiqueRequest'));
  f.player.level = 20;
  f.state.time += 2_000;
  const first = await f.refresh(['collections']);
  assert.equal(first.snapshot.groups.collections.data.antiques[0].star, 2);
  assert.equal(first.snapshot.groups.collections.data.suits[0].level, 3);
  f.state.time += 2_000;
  f.state.hook = name => name === 'AllAntiqueRequest' ? { antiques: [] } : undefined;
  const failed = await f.refresh(['collections']);
  assert.equal(failed.snapshot.groups.collections.status, 'failed');
  assert.deepEqual(failed.snapshot.groups.collections.data, first.snapshot.groups.collections.data);
}
// Museum reads only after the building is confirmed and never sends collection actions.
{
  const f = fixture();
  f.state.hook = name => name === 'OnWaterRequest' ? { building: [] } : undefined;
  const locked = await f.refresh(['museum']);
  assert.equal(locked.snapshot.groups.museum.status, 'locked');
  assert(!f.state.requests.some(row => row.name === 'MuseumInfoRequest'));
  f.state.time += 2_000;
  f.state.hook = undefined;
  const ready = await f.refresh(['museum']);
  assert.equal(ready.snapshot.groups.museum.data.stages[0].stageId, 1);
  f.state.time += 2_000;
  f.state.hook = name => name === 'MuseumInfoRequest' ? {
    exploreStages: [], popularity: '9007199254740995', uncollectedRevenue: '0',
    exhibitions: [{ exhibitionId: 1, level: 2, cases: [{ caseIndex: 1, antiqueId: '', unlocked: true }] }],
  } : undefined;
  const exhibit = await f.refresh(['museum']);
  assert.equal(exhibit.snapshot.groups.museum.data.popularity, '9007199254740995');
  assert.equal(exhibit.snapshot.groups.museum.data.uncollectedRevenue, '0');
  assert.equal(exhibit.snapshot.groups.museum.data.exhibitions[0].cases[0].antiqueId, '');
  assert.equal(exhibit.snapshot.groups.museum.data.exhibitions[0].cases[0].level, null);
  f.state.time += 2_000;
  f.state.hook = name => name === 'MuseumInfoRequest' ? { exploreStages: [], exhibitions: [{ exhibitionId: 1, cases: [{ caseIndex: 1 }, { caseIndex: 1 }] }] } : undefined;
  const invalidExhibit = await f.refresh(['museum']);
  assert.equal(invalidExhibit.snapshot.groups.museum.status, 'failed');
  assert.deepEqual(invalidExhibit.snapshot.groups.museum.data, exhibit.snapshot.groups.museum.data);
  f.state.time += 2_000;
  f.state.hook = name => name === 'MuseumInfoRequest' ? {} : undefined;
  const failed = await f.refresh(['museum']);
  assert.equal(failed.snapshot.groups.museum.status, 'failed');
  assert.deepEqual(failed.snapshot.groups.museum.data, exhibit.snapshot.groups.museum.data);
}
// Weekly activity data remains read-only and an incomplete response does not erase a snapshot.
{
  const f = fixture();
  const first = await f.refresh(['activities']);
  assert.equal(first.snapshot.groups.activities.data.activities[0].startTime, '1700000000');
  f.state.time += 2_000;
  f.state.hook = name => name === 'WeekInfoRequest' ? {} : undefined;
  const failed = await f.refresh(['activities']);
  assert.equal(failed.snapshot.groups.activities.status, 'failed');
  assert.deepEqual(failed.snapshot.groups.activities.data, first.snapshot.groups.activities.data);
}
// Reward readiness and claim receipts remain separate; unknown booleans stay unknown.
{
  const f = fixture();
  const first = await f.refresh(['rewards']);
  assert.equal(first.snapshot.groups.rewards.data.tasks[0].progress, 3);
  assert.equal(first.snapshot.groups.rewards.data.tasks[0].target, 3);
  assert.equal(first.snapshot.groups.rewards.data.tasks[0].claimed, false);
  f.state.time += 2_000;
  f.state.hook = name => name === 'DailyTaskInfoRequest' ? { dailyTask: [{ id: 1001 }] } : undefined;
  const unknown = await f.refresh(['rewards']);
  assert.equal(unknown.snapshot.groups.rewards.data.tasks[0].claimed, null);
  assert.equal(unknown.snapshot.groups.rewards.data.dailyActivity, null);
  f.state.time += 2_000;
  f.state.hook = name => name === 'DailyTaskInfoRequest' ? {} : undefined;
  const failed = await f.refresh(['rewards']);
  assert.equal(failed.snapshot.groups.rewards.status, 'failed');
  assert.deepEqual(failed.snapshot.groups.rewards.data, unknown.snapshot.groups.rewards.data);
}
// Lottery progress is bound to the observed event period and unknown values remain unknown.
{
  const f = fixture();
  let period = 2;
  f.state.hook = name => name === 'WeekInfoRequest' ? { activityTime: [{ type: 4, period, startTime: 1699990000, endTime: 1700010000 }] }
    : name === 'WeekLotteryInfoRequest' ? { gotInfo: { times: 6, gotStage: 2 } } : undefined;
  const first = await f.refresh(['activities']);
  assert.equal(first.snapshot.groups.activities.data.lottery.period, '2');
  assert.equal(first.snapshot.groups.activities.data.lottery.claimedStage, 2);
  f.state.time += 2_000;
  let reads = 0;
  f.state.hook = name => name === 'WeekInfoRequest' ? { activityTime: [{ type: 4, period: ++reads === 1 ? 2 : 3, startTime: 1699990000, endTime: 1700010000 }] }
    : name === 'WeekLotteryInfoRequest' ? { gotInfo: { times: 6, gotStage: 2 } } : undefined;
  const changed = await f.refresh(['activities']);
  assert.equal(changed.snapshot.groups.activities.data.lotteryStatus, 'failed');
  assert.equal(changed.snapshot.groups.activities.data.lottery, null);
}
// Battle pass results are read only within one confirmed event period.
{
  const f = fixture();
  f.state.hook = name => name === 'WeekInfoRequest' ? { activityTime: [{ type: 1, period: 3, startTime: 1699990000, endTime: 1700010000 }] }
    : name === 'WeekBattlePassInfoRequest' ? { score: 30, activePay: false, task: [{ taskId: 8, progress: 2, isGot: false }], got: [{ stage: 1, freeGot: true, payGot: false }] } : undefined;
  const first = await f.refresh(['activities']);
  assert.equal(first.snapshot.groups.activities.data.battlePass.score, 30);
  assert.equal(first.snapshot.groups.activities.data.battlePass.tasks[0].claimed, false);
  assert.equal(first.snapshot.groups.activities.data.battlePass.rewards[0].freeClaimed, true);
  f.state.time += 2_000;
  let reads = 0;
  f.state.hook = name => name === 'WeekInfoRequest' ? { activityTime: [{ type: 1, period: ++reads === 1 ? 3 : 4, startTime: 1699990000, endTime: 1700010000 }] }
    : name === 'WeekBattlePassInfoRequest' ? { score: 30, task: [], got: [] } : undefined;
  const changed = await f.refresh(['activities']);
  assert.equal(changed.snapshot.groups.activities.data.battlePassStatus, 'failed');
  assert.equal(changed.snapshot.groups.activities.data.battlePass, null);
  f.state.time += 2_000;
  reads = 0;
  f.state.hook = name => name === 'WeekInfoRequest' ? { activityTime: ++reads === 1
    ? [{ type: 1, period: 3, startTime: 1699990000, endTime: 1700010000 }]
    : [{ type: 1, period: 3, startTime: 1699990000, endTime: 1700010000 }, { type: 1, period: 4, startTime: 1699990000, endTime: 1700010000 }] }
    : name === 'WeekBattlePassInfoRequest' ? { score: 30, task: [], got: [] } : undefined;
  const ambiguous = await f.refresh(['activities']);
  assert.equal(ambiguous.snapshot.groups.activities.data.battlePassStatus, 'failed');
  assert.equal(ambiguous.snapshot.groups.activities.data.battlePass, null);
}
// Hero-star rewards and roster are only combined within a stable activity period.
{
  const f = fixture();
  f.state.config.tables.WeekHeroStarPeriodCfg = { data: [{ periodId: 3, showHero1: 'captain', showHero2: 'other' }] };
  f.state.config.tables.WeekHeroStarRwdCfg = { data: [{ periodId: 3, rwdId: 1, hero1Star: 2, hero2Star: 2 }, { periodId: 3, rwdId: 2, hero1Star: 4, hero2Star: 5 }] };
  f.state.hook = name => name === 'WeekInfoRequest' ? { activityTime: [{ type: 3, period: 3, startTime: 1699990000, endTime: 1700010000 }] }
    : name === 'WeekHeroStarInfoRequest' ? { gotStage: 1 } : undefined;
  const first = await f.refresh(['activities']);
  const activity = first.snapshot.groups.activities.data;
  assert.equal(activity.heroStarStatus, 'fresh'); assert.equal(activity.heroStar.claimedStage, 1);
  assert.equal(activity.heroStar.expiresAt, 1700010000000, '以本地时钟表示活动结束时间');
  assert.deepEqual(activity.heroStar.heroes, [{ id: 'captain', name: '测试船长', owned: true, star: 3 }, { id: 'other', name: 'other', owned: false, star: null }]);
  assert.deepEqual(activity.heroStar.next, { stage: 2, stars: [4, 5] });
  assert.deepEqual(f.state.requests.map(item => item.name), ['WeekInfoRequest', 'WeekHeroStarInfoRequest', 'AllHeroRequest', 'WeekInfoRequest']);
  f.client.serverClockOffsetMs = 7500; f.state.time += 2_000;
  const offset = await f.refresh(['activities']);
  assert.equal(offset.snapshot.groups.activities.data.heroStar.expiresAt, 1700009992500, '服务端时间偏移应折算至本地过期时刻');
  f.client.serverClockOffsetMs = 0;
  f.state.time += 2_000;
  f.state.hook = name => name === 'WeekInfoRequest' ? { activityTime: [{ type: 3, period: 3, startTime: 1699990000, endTime: 1700010000 }] }
    : name === 'WeekHeroStarInfoRequest' ? decoded({ gotStage: 0 }) : undefined;
  const unknown = await f.refresh(['activities']);
  assert.equal(unknown.snapshot.groups.activities.data.heroStar.claimedStage, null, '未返回不能当成零');
  assert.equal(unknown.snapshot.groups.activities.data.heroStar.next, null);
  f.state.time += 2_000;
  let reads = 0;
  f.state.hook = name => name === 'WeekInfoRequest' ? { activityTime: [{ type: 3, period: ++reads === 1 ? 3 : 4, startTime: 1699990000, endTime: 1700010000 }] }
    : name === 'WeekHeroStarInfoRequest' ? { gotStage: 1 } : undefined;
  const changed = await f.refresh(['activities']);
  assert.equal(changed.snapshot.groups.activities.data.heroStarStatus, 'failed'); assert.equal(changed.snapshot.groups.activities.data.heroStar, null);
  f.state.time += 2_000;
  f.state.hook = name => name === 'WeekInfoRequest' ? { activityTime: [{ type: 3, period: 3, startTime: 1699990000, endTime: 1700010000 }, { type: 3, period: 4, startTime: 1699990000, endTime: 1700010000 }] } : undefined;
  const before = f.state.requests.length, duplicate = await f.refresh(['activities']);
  assert.equal(duplicate.snapshot.groups.activities.data.heroStarStatus, 'unknown');
  assert.deepEqual(f.state.requests.slice(before).map(item => item.name), ['WeekInfoRequest']);
  f.state.time += 2_000;
  f.state.hook = name => name === 'WeekInfoRequest' ? { activityTime: [{ type: 3, period: 3, startTime: 1699990000 }] } : undefined;
  const incompleteStart = f.state.requests.length, incomplete = await f.refresh(['activities']);
  assert.equal(incomplete.snapshot.groups.activities.data.heroStarStatus, 'unknown', '缺少结束时间不能判定活动未开放');
  assert.deepEqual(f.state.requests.slice(incompleteStart).map(item => item.name), ['WeekInfoRequest']);
  f.state.time += 2_000;
  f.state.hook = name => name === 'WeekInfoRequest' ? { activityTime: [{ type: 3, period: 3, startTime: 1699990000, endTime: 1700010000 }] }
    : name === 'WeekHeroStarInfoRequest' ? { gotStage: 1 }
    : name === 'AllHeroRequest' ? { heroes: [{ heroId: 'captain', star: 3 }, { heroId: 'captain', star: 4 }] } : undefined;
  const malformed = await f.refresh(['activities']);
  assert.equal(malformed.snapshot.groups.activities.data.heroStarStatus, 'failed');
  assert.equal(malformed.snapshot.groups.activities.data.heroStar, null, '重复英雄不能产生误导性建议');
  f.state.time += 2_000;
  f.state.config.tables.WeekHeroStarPeriodCfg = { data: [] };
  f.state.hook = name => name === 'WeekInfoRequest' ? { activityTime: [{ type: 3, period: 3, startTime: 1699990000, endTime: 1700010000 }] }
    : name === 'WeekHeroStarInfoRequest' ? { gotStage: 1 } : undefined;
  const partialStart = f.state.requests.length, partial = await f.refresh(['activities']);
  assert.equal(partial.snapshot.groups.activities.data.heroStar.claimedStage, 1);
  assert.equal(partial.snapshot.groups.activities.data.heroStar.heroes, null, '缺少本期配置不猜测英雄');
  assert.deepEqual(f.state.requests.slice(partialStart).map(item => item.name), ['WeekInfoRequest', 'WeekHeroStarInfoRequest', 'WeekInfoRequest']);
  f.state.time += 2_000;
  f.client.protocol = { ...f.client.protocol }; delete f.client.protocol.WeekHeroStarInfoResponse;
  const unsupportedStart = f.state.requests.length, unsupported = await f.refresh(['activities']);
  assert.equal(unsupported.snapshot.groups.activities.data.heroStarStatus, 'unknown');
  assert.deepEqual(f.state.requests.slice(unsupportedStart).map(item => item.name), ['WeekInfoRequest']);
}
// Merchant order rewards and materials stay bound to one confirmed event period.
{
  const f = fixture();
  f.state.hook = name => name === 'WeekInfoRequest' ? { activityTime: [{ type: 5, period: 3, startTime: 1699990000, endTime: 1700010000 }] }
    : name === 'WeekOrderInfoRequest' ? { gotRwdId: [1], order: [{ id: '面包', num: 3 }], isGotFinal: false } : undefined;
  const first = await f.refresh(['activities']);
  assert.deepEqual(first.snapshot.groups.activities.data.weekOrder.rewards, [1]);
  assert.equal(first.snapshot.groups.activities.data.weekOrder.materials[0].quantity, '3');
  assert.equal(first.snapshot.groups.activities.data.weekOrder.finalClaimed, false);
  f.state.time += 2_000;
  let reads = 0;
  f.state.hook = name => name === 'WeekInfoRequest' ? { activityTime: [{ type: 5, period: ++reads === 1 ? 3 : 4, startTime: 1699990000, endTime: 1700010000 }] }
    : name === 'WeekOrderInfoRequest' ? { gotRwdId: [1], order: [] } : undefined;
  const changed = await f.refresh(['activities']);
  assert.equal(changed.snapshot.groups.activities.data.weekOrderStatus, 'failed');
  assert.equal(changed.snapshot.groups.activities.data.weekOrder, null);
}
// Locked badges must not be queried; malformed refreshes retain the last roster.
{
  const f = fixture();
  f.player.level = 15;
  const locked = await f.refresh(['badges']);
  assert.equal(locked.snapshot.groups.badges.status, 'locked');
  assert(!f.state.requests.some(row => row.name === 'BadgesRequest'));
  f.player.level = 16;
  f.state.time += 2_000;
  const first = await f.refresh(['badges']);
  assert.equal(first.snapshot.groups.badges.data.badges[0].uid, '9007199254741003');
  f.state.time += 2_000;
  f.state.hook = name => name === 'BadgesRequest' ? {} : undefined;
  const failed = await f.refresh(['badges']);
  assert.equal(failed.snapshot.groups.badges.status, 'failed');
  assert.deepEqual(failed.snapshot.groups.badges.data, first.snapshot.groups.badges.data);
}
// Equipment remains locked below its configured level and never sends a query.
{
  const f = fixture();
  f.player.level = 15;
  const view = await f.refresh(['equipment']);
  assert.equal(view.snapshot.groups.equipment.status, 'locked');
  assert(!f.state.requests.some(row => row.name === 'EquipsRequest'));
  f.player.level = 16;
  f.state.time += 2_000;
  const unlocked = await f.refresh(['equipment']);
  assert.equal(unlocked.snapshot.groups.equipment.data.items[0].uid, '9007199254741001');
  f.state.time += 2_000;
  f.state.hook = name => name === 'EquipsRequest' ? {} : undefined;
  const failed = await f.refresh(['equipment']);
  assert.equal(failed.snapshot.groups.equipment.status, 'failed');
  assert.deepEqual(failed.snapshot.groups.equipment.data, unlocked.snapshot.groups.equipment.data);
}
// Missing or duplicate pets cannot replace a previously valid roster.
{
  const f = fixture();
  const first = await f.refresh(['pets']);
  const prior = first.snapshot.groups.pets.data;
  f.state.time += 2_000;
  f.state.hook = name => name === 'AllPetRequest' ? {} : undefined;
  const missing = await f.refresh(['pets']);
  assert.equal(missing.snapshot.groups.pets.status, 'failed');
  assert.deepEqual(missing.snapshot.groups.pets.data, prior);
  f.state.time += 2_000;
  f.state.hook = name => name === 'AllPetRequest' ? { pets: [responses.AllPetRequest.pets[0], responses.AllPetRequest.pets[0]] } : undefined;
  const duplicate = await f.refresh(['pets']);
  assert.equal(duplicate.snapshot.groups.pets.status, 'failed');
  assert.deepEqual(duplicate.snapshot.groups.pets.data, prior);
}
// Partial errors preserve old values and old successful timestamps; unknown is not zero.
{
  const f = fixture(), first = await f.refresh(['heroes', 'inventory']);
  f.state.time += 2_000;
  f.state.hook = async name => { if (name === 'AllResourceRequest') throw new Error('secret-token raw protocol payload'); };
  const failed = await f.refresh(['heroes', 'inventory']); const old = first.snapshot.groups.inventory, current = failed.snapshot.groups.inventory;
  assert.equal(failed.task.status, 'completed'); assert.equal(current.status, 'failed'); assert.deepEqual(current.data, old.data); assert.equal(current.readAt, old.readAt); assert.equal(current.expiresAt, old.expiresAt); assert(current.attemptedAt > old.attemptedAt);
  assert.equal(failed.snapshot.groups.heroes.status, 'fresh'); assert(!JSON.stringify(failed).includes('secret-token'));
  const beforeRetry = f.state.requests.length; f.state.time += 2_000; f.state.hook = null;
  const retried = await f.refresh(['inventory']); assert.equal(retried.snapshot.groups.inventory.status, 'fresh'); assert.equal(retried.task.total, 1);
  assert.deepEqual(f.state.requests.slice(beforeRetry).map(row => row.name), ['AllItemRequest', 'AllResourceRequest']);
  const neverRead = fixture(); neverRead.state.hook = async name => { if (name === 'AllItemRequest') throw new Error('fail'); };
  const unavailable = await neverRead.refresh(['inventory']); assert.equal(unavailable.snapshot.groups.inventory.status, 'failed'); assert.equal(unavailable.snapshot.groups.inventory.data, null); assert.equal(unavailable.snapshot.groups.inventory.readAt, null);
  for (const badReply of [{}, { items: [{ itemId: 'iron', num: Number(originalPlayerId) }] }, { items: [{ itemId: 'iron', num: -1 }] }]) {
    const bad = fixture(); bad.state.hook = async name => name === 'AllItemRequest' ? badReply : undefined; const result = await bad.refresh(['inventory']); assert.equal(result.snapshot.groups.inventory.status, 'failed'); assert.equal(result.snapshot.groups.inventory.data, null);
  }
}

// Prototype defaults are not observations. Nullable scalars stay unknown; own zeros stay zero.
{
  const f = fixture(), defaults = { level: 0, star: 0, power: { low: 0, high: 0, unsigned: false }, skillLevels: [], skinId: 0 };
  f.state.hook = name => name === 'AllHeroRequest' ? decoded({ playerId: 0, worldId: 0 }, {
    heroes: [decoded(defaults, { heroId: 'captain' })], playerInfo: decoded({ playerId: 0, worldId: 0 }),
  }) : undefined;
  const unknown = (await f.refresh(['heroes'])).snapshot.groups.heroes;
  assert.equal(unknown.status, 'fresh', 'inherited owner defaults are not contradictory owner evidence');
  for (const field of ['level', 'star', 'power', 'skillLevels', 'skinId']) assert.equal(unknown.data.heroes[0][field], null, field);
  f.state.time += 2000;
  f.state.hook = name => name === 'AllHeroRequest' ? { heroes: [decoded(defaults, { heroId: 'captain', level: 0, star: 0, power: 0, skillLevels: [], skinId: 0 })] } : undefined;
  const zero = (await f.refresh(['heroes'])).snapshot.groups.heroes.data.heroes[0];
  for (const field of ['level', 'star', 'skinId']) assert.equal(zero[field], 0, field);
  assert.equal(zero.power, '0'); assert.deepEqual(zero.skillLevels, []);
}
{
  const f = fixture();
  for (const field of ['nickname', 'level', 'mainlineStage', 'power']) delete f.player[field];
  Object.setPrototypeOf(f.player, { nickname: '', level: 0, mainlineStage: 0, power: 0 });
  f.player.vip = decoded({ vipLevel: 0 });
  f.state.hook = name => name === 'MainTaskInfoRequest' ? { task: decoded({ progress: 0 }, { taskId: 1001 }) }
    : name === 'GetFormationRequest' ? { formation: decoded({ petUid: 0 }, { presetId: 1, heroPositions: [] }) } : undefined;
  const unknown = (await f.refresh(['identity', 'lineup', 'progression'])).snapshot.groups;
  for (const field of ['nickname', 'level', 'power', 'vipLevel']) assert.equal(unknown.identity.data[field], null, field);
  assert.equal(unknown.lineup.data.capacity, null); assert.equal(unknown.lineup.data.formation.petUid, null, 'missing pet is unknown, not confirmed empty');
  assert.equal(unknown.progression.data.mainline.stage, null); assert.equal(unknown.progression.data.mainTask.progress, null);
  assert(unknown.progression.data.trials.every(row => row.status === 'unsupported' && row.reason.code === 'unlock_unknown'));
  assert(!f.state.requests.some(row => row.name === 'TrialRaidInfoRequest'), 'unknown level must not be treated as a locked level zero');
  f.state.time += 2000; Object.assign(f.player, { nickname: '', level: 0, mainlineStage: 0, power: 0, vip: { vipLevel: 0 } });
  f.state.hook = name => name === 'MainTaskInfoRequest' ? { task: { taskId: 1001, progress: 0 } }
    : name === 'GetFormationRequest' ? { formation: { presetId: 1, heroPositions: [{ heroId: 'captain', pos: { x: 0, y: 0 } }], petUid: 0 } } : undefined;
  const zero = (await f.refresh(['identity', 'lineup', 'progression'])).snapshot.groups;
  assert.equal(zero.identity.data.level, 0); assert.equal(zero.identity.data.power, '0'); assert.equal(zero.identity.data.vipLevel, 0);
  assert.equal(zero.lineup.data.formation.petUid, '0'); assert.deepEqual(zero.lineup.data.formation.heroPositions[0].pos, { x: 0, y: 0 });
  assert.equal(zero.progression.data.mainline.stage, 0); assert.equal(zero.progression.data.mainTask.progress, '0');
  assert(zero.progression.data.trials.every(row => row.status === 'locked'));
}
{
  const f = fixture(), defaults = { passedStage: 0, buySweepTimes: 0, sweepTimes: 0 };
  f.state.hook = name => name === 'TrialRaidInfoRequest' ? { raid: decoded(defaults, { raidId: 2 }) } : undefined;
  const unknown = (await f.refresh(['progression'])).snapshot.groups.progression.data.trials[0];
  for (const field of Object.keys(defaults)) assert.equal(unknown[field], null, field);
  f.state.time += 2000; f.state.hook = name => name === 'TrialRaidInfoRequest' ? { raid: decoded(defaults, { raidId: 2, ...defaults }) } : undefined;
  const zero = (await f.refresh(['progression'])).snapshot.groups.progression.data.trials[0];
  for (const field of Object.keys(defaults)) assert.equal(zero[field], 0, field);
}

// Required missing quantities/coordinates/collections fail without replacing last good data or time.
for (const [group, request, reply] of [
  ['inventory', 'AllItemRequest', { items: [decoded({ num: 0 }, { itemId: 'iron' })] }],
  ['inventory', 'AllResourceRequest', { list: [decoded({ amount: 0 }, { res: 1 })] }],
  ['inventory', 'AllResourceRequest', { list: [decoded({ res: 0 }, { amount: 0 })] }],
  ['inventory', 'AllItemRequest', decoded({ items: [] })],
  ['inventory', 'AllResourceRequest', decoded({ list: [] })],
  ['heroes', 'AllHeroRequest', decoded({ heroes: [] })],
  ['lineup', 'GetFormationRequest', { formation: { presetId: 1, heroPositions: [{ heroId: 'captain', pos: decoded({ x: 0, y: 0 }, { y: 0 }) }] } }],
  ['lineup', 'GetFormationRequest', { formation: decoded({ heroPositions: [] }, { presetId: 1, petUid: 0 }) }],
  ['lineup', 'MyFormationPresetRequest', decoded({ ids: [] })],
]) {
  const f = fixture(), old = (await f.refresh([group])).snapshot.groups[group]; f.state.time += 2000;
  f.state.hook = name => name === request ? reply : undefined;
  const failed = (await f.refresh([group])).snapshot.groups[group];
  assert.equal(failed.status, 'failed', request); assert.equal(failed.reason.code, 'invalid_response', request);
  assert.deepEqual(failed.data, old.data, request); assert.equal(failed.readAt, old.readAt, request);
  assert.equal(failed.expiresAt, old.expiresAt, request); assert.deepEqual(failed.source, old.source, request);
}
{
  const f = fixture();
  f.state.hook = name => name === 'AllItemRequest' ? { items: [{ itemId: 'iron', num: 0 }] }
    : name === 'AllResourceRequest' ? { list: [{ res: 0, amount: 0 }] } : undefined;
  const zero = (await f.refresh(['inventory'])).snapshot.groups.inventory;
  assert.equal(zero.status, 'fresh'); assert.equal(zero.data.items[0].quantity, '0');
  assert.equal(zero.data.resources[0].res, '0'); assert.equal(zero.data.resources[0].quantity, '0');
}
{
  const f = fixture(), emptyReplies = {
    AllHeroRequest: decoded({ heroes: [] }, { heroes: [] }),
    GetFormationRequest: { formation: decoded({ heroPositions: [], petUid: 0 }, { presetId: 1, heroPositions: [], petUid: 0 }) },
    MyFormationPresetRequest: decoded({ ids: [] }, { ids: [] }),
    AllItemRequest: decoded({ items: [] }, { items: [] }), AllResourceRequest: decoded({ list: [] }, { list: [] }),
  };
  f.state.hook = name => emptyReplies[name];
  const empty = (await f.refresh(['heroes', 'lineup', 'inventory'])).snapshot.groups;
  for (const key of ['heroes', 'lineup', 'inventory']) assert.equal(empty[key].status, 'fresh', 'constructor-owned empty arrays remain valid: ' + key);
  assert.equal(empty.heroes.data.count, 0); assert.deepEqual(empty.lineup.data.formation.heroPositions, []);
  assert.equal(empty.lineup.data.formation.petUid, '0'); assert.deepEqual(empty.lineup.data.unlockedPresetIds, [1]);
  assert.deepEqual(empty.inventory.data.items, []); assert.deepEqual(empty.inventory.data.resources, []);
}

// Missing declared protocol/configuration and locked trial gates never send guessed requests.
{
  const f = fixture(); f.client.protocol = createDeclaredProtocol(['AllHeroRequest']);
  const unsupported = await f.refresh(['heroes', 'inventory', 'progression']);
  for (const key of ['heroes', 'inventory', 'progression']) assert.equal(unsupported.snapshot.groups[key].status, 'unsupported'); assert.equal(f.state.requests.length, 0);
  const unknown = fixture(); unknown.state.observedAt = null; unknown.state.config = null;
  const result = await unknown.refresh(['identity', 'lineup', 'progression']); assert.equal(result.snapshot.groups.identity.status, 'stale'); assert.equal(result.snapshot.groups.identity.readAt, null);
  assert.equal(result.snapshot.groups.lineup.data.capacity, null); assert.equal(result.snapshot.groups.progression.data.trialsStatus, 'unsupported'); assert.equal(result.snapshot.groups.progression.status, 'stale');
  assert(!unknown.state.requests.some(row => row.name === 'TrialRaidInfoRequest'));
  const locked = fixture(); locked.player.level = 1; const lockedView = await locked.refresh(['progression']);
  assert.equal(lockedView.snapshot.groups.progression.data.trialsStatus, 'locked'); assert(!locked.state.requests.some(row => row.name === 'TrialRaidInfoRequest'));
  const tooMany = fixture(); tooMany.state.config.tables.TrialRaidCfg.data = Array.from({ length: 17 }, (_, i) => ({ raidId: i + 1 }));
  const bounded = await tooMany.refresh(['progression']); assert.equal(bounded.snapshot.groups.progression.data.trialsStatus, 'unsupported'); assert(!tooMany.state.requests.some(row => row.name === 'TrialRaidInfoRequest'));
}

// Lifecycle changes during a request discard its late reply and prevent the next read.
for (const [label, mutate] of [
  ['pause', f => { f.session.paused = true; }],
  ['disconnect', f => { f.client.connected = false; }],
  ['generation', f => { f.session.generation++; }],
  ['player reference', f => { f.session.player = { ...f.player }; }],
  ['player id', f => { f.player.playerId = '9007199254740995'; }],
  ['world id', f => { f.player.worldId++; }],
  ['client reference', f => { f.session.client = { ...f.client }; }],
  ['account credentials', f => { f.account.login.token = 'replaced-token'; }],
  ['account raw login frame', f => { f.account.loginFrameHex = 'replaced-frame'; }],
  ['protocol reference', f => { f.client.protocol = createDeclaredProtocol(protocolNames); }],
  ['account pinned role', f => { f.account.roleId = '9007199254740995'; }],
  ['configuration', f => { f.state.config = { ...f.state.config, version: 'fixture-v2' }; }],
] ) {
  const f = fixture(), gate = deferred(), entered = deferred();
  f.state.hook = async name => { if (name === 'AllHeroRequest') { entered.resolve(); await gate.promise; } };
  f.service.refresh(f.account.id, ['heroes', 'lineup', 'inventory']); await entered.promise; mutate(f);
  const cancelled = f.service.get(f.account.id); assert.equal(cancelled.task.status, 'cancelled', label); assert.equal(cancelled.task.completed, 0, label);
  const cancelledAt = cancelled.task.finishedAt; f.state.time++; assert.equal(f.service.get(f.account.id).task.finishedAt, cancelledAt, label);
  if (label === 'generation') { const retry = f.service.refresh(f.account.id, ['heroes']); assert.equal(retry.statusCode, 409); assert.equal(retry.body.reason.code, 'refresh_running', 'cancelled in-flight gate must drain before retry'); }
  gate.resolve(); await f.service.drain(f.account.id); const final = f.service.get(f.account.id);
  assert.equal(final.task.status, 'cancelled', label); assert.equal(final.snapshot.groups.heroes.data, null, label); assert.deepEqual(f.state.requests.map(row => row.name), ['AllHeroRequest'], label);
}

{
  // Do not erase a completed group's progress or count unprocessed cancelled groups.
  const f = fixture(), gate = deferred(), entered = deferred();
  f.state.hook = async name => { if (name === 'AllHeroRequest') { entered.resolve(); await gate.promise; } };
  f.service.refresh(f.account.id, ['identity', 'heroes', 'inventory']); await entered.promise; assert.equal(f.service.get(f.account.id).task.completed, 1);
  f.session.generation++; gate.resolve(); await f.service.drain(f.account.id); const result = f.service.get(f.account.id);
  assert.deepEqual(result.task.completedGroups, ['identity']); assert.equal(result.task.completed, 1); assert.equal(result.task.total, 3); assert.equal(result.snapshot.groups.identity.status, 'stale');
}

{
  const f = fixture(); await f.refresh(); const reads = f.state.requests.length;
  f.session.paused = true; const paused = f.service.get(f.account.id); assert.equal(paused.canRefresh, false); assert.equal(paused.reason.code, 'paused'); assert(paused.snapshot.groups.heroes.data); assert.equal(paused.snapshot.groups.heroes.status, 'stale');
  assert.equal(f.service.refresh(f.account.id, ['heroes']).statusCode, 409); assert.equal(f.state.requests.length, reads);
  f.session.paused = false; f.player.playerId = '9007199254740995'; f.account.roleId = '9007199254740995';
  const changed = f.service.get(f.account.id); assert.equal(changed.snapshot.identity, null); assert(PROFILE_GROUPS.every(key => changed.snapshot.groups[key].data === null));
}

{
  const f = fixture(); f.state.hook = async name => name === 'AllHeroRequest' ? { ...structuredClone(responses[name]), playerId: '9007199254740995' } : undefined;
  const wrongOwner = await f.refresh(['heroes', 'inventory']); assert.equal(wrongOwner.task.status, 'cancelled'); assert.equal(wrongOwner.task.reason.code, 'response_identity_mismatch'); assert.equal(wrongOwner.snapshot.groups.heroes.data, null); assert.equal(f.state.requests.length, 1);
  const skipped = fixture(); skipped.state.scheduleHook = () => Promise.resolve(undefined); const noGate = await skipped.refresh(['heroes']); assert.equal(noGate.snapshot.groups.heroes.status, 'failed'); assert.equal(noGate.snapshot.groups.heroes.reason.code, 'read_queue_busy'); assert.equal(skipped.state.requests.length, 0);
  const stopped = fixture(); stopped.service.close(); assert.equal(stopped.service.refresh(stopped.account.id, ['heroes']).statusCode, 409); assert.equal(stopped.state.requests.length, 0);
}

// Explicitly show that simultaneous accounts get no shared task/cache data.
{
  let time = 1_700_000_000_000; const contexts = new Map(); const sharedConfig = { version: 'fixture', tables: {} };
  for (const id of ['a', 'b']) contexts.set(id, { account: { id, label: id, roleId: id === 'a' ? '11' : '22', login: {} },
    session: { generation: 1, player: { playerId: id === 'a' ? '11' : '22', worldId: 1, nickname: id, level: 1 }, client: { connected: true } }, config: sharedConfig, protocol, playerObservedAt: time });
  const service = createAccountProfile({ getContext: id => contexts.get(id), schedule: (context, work) => work(), now: () => time, maxTasks: 2 });
  const a = service.refresh('a', ['identity']), b = service.refresh('b', ['identity']); await Promise.all([service.drain('a'), service.drain('b')]);
  assert.equal(service.get('a').snapshot.groups.identity.data.playerId, '11'); assert.equal(service.get('b').snapshot.groups.identity.data.playerId, '22');
  assert.equal(service.status('a', b.body.taskId).statusCode, 404); assert.equal(service.status('b', a.body.taskId).statusCode, 404);
  for (let i = 0; i < 3; i++) { time += 2000; service.refresh('a', ['identity']); await service.drain('a'); }
  assert.equal(service.status('a', a.body.taskId).statusCode, 404);
  const deletedTaskId = service.get('a').taskId; const savedA = contexts.get('a'); contexts.delete('a');
  const deleted = service.get('a'); assert.equal(deleted.account, null); assert.equal(deleted.snapshot, null); assert.equal(deleted.taskId, null); assert.equal(deleted.identity, null); assert.equal(service.status('a', deletedTaskId).statusCode, 404);
  contexts.set('a', savedA); assert.equal(service.get('a').snapshot.groups.identity.data, null, 'removing then readding an id must not resurrect the previous cache');
}

// Request windows are not the same as original login observations or a fabricated atomic snapshot.
{
  const f = fixture(); const initial = await f.refresh(['heroes']); f.state.time += 2001;
  f.state.hook = async () => { throw new Error('secret-token'); }; const failed = await f.refresh(['heroes']);
  assert.equal(failed.snapshot.groups.heroes.status, 'failed'); assert.equal(failed.snapshot.groups.heroes.readAt, initial.snapshot.groups.heroes.readAt); assert.equal(failed.snapshot.groups.heroes.data.count, 1); assert(!JSON.stringify(failed).includes('secret-token'));
  f.session.generation++; assert.equal(f.service.get(f.account.id).snapshot.groups.heroes.status, 'stale', 'failed retained data must also invalidate on lineage changes');
}

{
  const f = fixture(); f.state.time += 120_000; const first = f.state.time;
  f.state.hook = async () => { f.state.time += 100; }; const view = await f.refresh(['identity', 'inventory', 'progression']);
  const { identity, inventory, progression } = view.snapshot.groups;
  assert.equal(identity.source.startedAt, f.state.observedAt); assert.equal(identity.source.finishedAt, f.state.observedAt); assert.equal(identity.status, 'stale');
  assert.equal(inventory.source.startedAt, first); assert.equal(inventory.source.finishedAt, first + 200); assert.equal(inventory.readAt, first + 200);
  assert.equal(progression.source.startedAt, first + 200); assert.equal(progression.source.finishedAt, first + 400); assert.equal(progression.readAt, f.state.observedAt); assert.equal(progression.data.mainTask.readAt, first + 300);
  assert.equal(view.snapshot.startedAt, f.state.observedAt); assert.equal(view.snapshot.finishedAt, first + 400); assert.equal(view.snapshot.atomic, false);
}

{
  const unknownWorld = fixture(); delete unknownWorld.player.bornWorldId; assert.equal(unknownWorld.service.refresh(unknownWorld.account.id, ['heroes']).body.reason.code, 'identity_mismatch'); assert.equal(unknownWorld.state.requests.length, 0);
  const badResources = fixture(); badResources.state.hook = async name => name === 'AllResourceRequest' ? { res: [{ res: 1, num: 999 }] } : undefined;
  const failed = await badResources.refresh(['inventory']); assert.equal(failed.snapshot.groups.inventory.status, 'failed'); assert.equal(failed.snapshot.groups.inventory.data, null, 'do not guess a different resource response schema');
}

// Alliance snapshots use only audited queries and remain tied to the captured guild identity.
{
  const f = fixture(), guildId = '9007199254741001'; f.player.guildId = guildId;
  f.state.config.tables.GuildTechCfg = { data: [{ techId: 7, name: '测试科技' }] };
  const guildReplies = {
    GuildInfoRequest: { guild: { guildId, name: '测试联盟', level: 7, memberCount: 12, gotWelfareTime: 10, welfarePack: [{ createTime: 5 }, { createTime: 20 }], privateToken: 'secret-guild' }, myTitle: 2 },
    GuildTechInfoRequest: { tech: [{ techId: 7, level: 3 }] }, SeasonTaskStageRequest: { stage: 2 },
    GuildAidListRequest: { askItems: [{ reqId: '9007199254741014', reqItemId: 'iron', asker: { playerId: originalPlayerId, nickname: '我' }, endTime: 1800000001 }, { reqId: '9007199254741015', reqItemId: 'wood', asker: { playerId: '22', nickname: '盟友' } }] },
    MyGuildAidRequest: { aids: [{ reqId: '9007199254741011', reqItemId: 'iron', endTime: '1800000000', helper: { playerId: 0 } },
      { reqId: '9007199254741012', reqItemId: 'wood', helper: { playerId: '22', nickname: 'secret-helper' } }, { reqId: '9007199254741013', reqItemId: 'cloth' }] },
  };
  f.state.hook = async (name, body) => { if (name === 'MyGuildAidRequest' || name === 'GuildAidListRequest') assert.deepEqual(body, { type: 0 }); return guildReplies[name]; };
  const view = await f.refresh(['guild']), group = view.snapshot.groups.guild;
  assert.equal(group.status, 'fresh'); assert.equal(group.data.guildId, guildId); assert.equal(group.data.name, '测试联盟');
  assert.equal(group.data.welfareCount, 1); assert.equal(group.data.stage, 2);
  assert(!JSON.stringify(group).includes('secret-guild')); assert(!JSON.stringify(group).includes('secret-helper'));
  assert(!JSON.stringify(group).includes('playerId'), '不暴露协助者身份');
  assert.deepEqual(group.data.technologies, [{ id: 7, name: '测试科技', level: 3 }]);
  assert.deepEqual(group.data.myAids.map(row => [row.id, row.ready]), [['9007199254741011', false], ['9007199254741012', true], ['9007199254741013', null]]);
  assert.deepEqual(group.data.memberAids.map(row => [row.requester, row.isSelf]), [['我', true], ['盟友', false]]);
  assert.equal(group.data.shipStatus, 'unsupported');
  assert.deepEqual(f.state.requests.map(row => row.name), ['GuildInfoRequest', 'GuildTechInfoRequest', 'SeasonTaskStageRequest', 'MyGuildAidRequest', 'GuildAidListRequest', 'GuildInfoRequest']);
  assert.deepEqual(group.source.requests, ['GuildInfoRequest', 'GuildTechInfoRequest', 'SeasonTaskStageRequest', 'MyGuildAidRequest', 'GuildAidListRequest']);
  f.state.config.tables.GuildTechCfg.data.push({ techId: 7, name: '其他赛季科技' }); f.state.time += 2001;
  guildReplies.GuildInfoRequest.guild.gotWelfareTime = '9007199254740993';
  guildReplies.GuildInfoRequest.guild.welfarePack = [{ createTime: '9007199254740993' }, { createTime: '9007199254740994' }];
  const ambiguous = await f.refresh(['guild']);
  assert.equal(ambiguous.snapshot.groups.guild.data.technologies[0].name, '科技 7', '名称冲突时不猜当前赛季');
  assert.equal(ambiguous.snapshot.groups.guild.data.welfareCount, 1, '大整数福利时间不能先转为浮点');
  f.state.time += 2001; f.state.hook = async name => { if (name === 'GuildInfoRequest') throw new Error('secret-guild-error'); };
  const failed = await f.refresh(['guild']);
  assert.equal(failed.snapshot.groups.guild.status, 'failed');
  assert.equal(failed.snapshot.groups.guild.data.guildId, guildId);
  assert.equal(failed.snapshot.groups.guild.readAt, ambiguous.snapshot.groups.guild.readAt, '失败必须保留旧采集时间');
  assert(!JSON.stringify(failed).includes('secret-guild-error'));
  f.player.guildId = '9007199254741003';
  const changed = f.service.get(f.account.id);
  assert.equal(changed.snapshot.groups.guild.data, null, '联盟变化必须丢弃前一联盟资料');
  assert.equal(changed.snapshot.groups.guild.status, 'pending');
  assert(changed.snapshot.revision > view.snapshot.revision);
}
{
  const f = fixture();
  const notJoined = await f.refresh(['guild']); assert.equal(notJoined.snapshot.groups.guild.data.membership, 'not_joined');
  assert.equal(f.state.requests.length, 0, '明确未加入联盟无需联盟查询');
  f.state.time += 2001; delete f.player.guildId;
  const unknown = await f.refresh(['guild']); assert.equal(unknown.snapshot.groups.guild.status, 'unsupported');
  assert.equal(unknown.snapshot.groups.guild.data, null); assert.equal(f.state.requests.length, 0);
  f.state.time += 2001; f.player.guildId = Number('9007199254741001');
  const unsafe = await f.refresh(['guild']); assert.equal(unsafe.snapshot.groups.guild.status, 'unsupported'); assert.equal(f.state.requests.length, 0);
}
{
  const f = fixture(), guildId = '9007199254741001'; f.player.guildId = guildId;
  f.client.protocol = { ...protocol }; delete f.client.protocol.GuildTechInfoResponse;
  f.state.hook = async name => name === 'GuildInfoRequest' ? { guild: { guildId, name: '测试联盟' } }
    : name === 'SeasonTaskStageRequest' ? { stage: 2 }
      : name === 'MyGuildAidRequest' ? { aids: [{ reqId: '1', reqItemId: 'iron' }, { reqId: '1', reqItemId: 'iron' }] } : name === 'GuildAidListRequest' ? { askItems: [] } : undefined;
  const group = (await f.refresh(['guild'])).snapshot.groups.guild;
  assert.equal(group.status, 'fresh'); assert.equal(group.data.techStatus, 'unsupported'); assert.equal(group.data.technologies, null);
  assert.equal(group.data.stageStatus, 'fresh'); assert.equal(group.data.aidStatus, 'failed'); assert.equal(group.data.myAids, null);
  assert.equal(group.data.welfareCount, null, '缺失字段不能假定为零');
  assert.deepEqual(f.state.requests.map(row => row.name), ['GuildInfoRequest', 'SeasonTaskStageRequest', 'MyGuildAidRequest', 'GuildAidListRequest', 'GuildInfoRequest']);
}
{
  const f = fixture(); f.player.guildId = '9007199254741001';
  f.state.hook = async name => name === 'GuildInfoRequest' ? { guild: { guildId: '9007199254741003' } } : undefined;
  const result = await f.refresh(['guild']);
  assert.equal(result.task.status, 'cancelled'); assert.equal(result.snapshot.groups.guild.data, null);
  assert.deepEqual(f.state.requests.map(row => row.name), ['GuildInfoRequest'], '服务器返回不同联盟时不得继续读取');
}
// Valid alliance IDs ending in 000 are verified against the server, not treated as placeholders.
{
  const f = fixture(), guildId = '9007199254742000'; f.player.guildId = guildId;
  f.state.config.tables.ModuleOpenCfg.data.push({ moduleId: '联盟商船', playerLevel: 18 });
  const ship = { shipId: 1, type: 3, state: 1, preparedEndTime: '9007199254740993', mvEndTime: 0,
    cabin: [{ crewId: 1, player: null, order: [{ id: 'iron', num: '9007199254740995', type: 0 }] }, { crewId: 2, player: { playerId: '22', nickname: 'secret-sailor' } }],
    reward: { asset: [{ id: 'iron', num: '9007199254740995', type: 0 }] } };
  const unknownCabin = { shipId: 2, type: 2, state: 2, cabin: [{ crewId: 1 }] };
  const replies = { GuildInfoRequest: { guild: { guildId, name: '有效联盟' } }, GuildTechInfoRequest: { tech: [] },
    SeasonTaskStageRequest: { stage: 1 }, MyGuildAidRequest: { aids: [] }, GuildAidListRequest: { askItems: [] },
    GuildShipRequest: { period: 3, ship: [ship, unknownCabin], ownRun: [ship] } };
  f.state.hook = async name => replies[name];
  let result = await f.refresh(['guild']), data = result.snapshot.groups.guild.data;
  assert.equal(data.guildId, guildId); assert.equal(data.shipStatus, 'fresh'); assert.equal(data.shipPeriod, 3);
  assert.equal(data.ships[0].cabinCount, 2); assert.equal(data.ships[0].occupiedCount, 1);
  assert.equal(data.ships[0].preparedEndTime, '9007199254740993'); assert.equal(data.ships[0].rewards[0].quantity, '9007199254740995');
  assert.equal(data.ships[0].cabins[0].requirements[0].quantity, '9007199254740995');
  assert.equal(data.ships[0].cabins[1].requirements, null, '缺少船舱订单不能当作免费');
  assert.equal(data.ships[1].occupiedCount, null, '缺失船员字段不能当作空舱'); assert.equal(data.ships[1].rewards, null);
  assert.equal(data.ownShips[0].shipId, 1); assert(!JSON.stringify(data).includes('secret-sailor'));
  assert.deepEqual(f.state.requests.map(row => row.name), ['GuildInfoRequest', 'GuildTechInfoRequest', 'SeasonTaskStageRequest', 'MyGuildAidRequest', 'GuildAidListRequest', 'GuildShipRequest', 'GuildInfoRequest']);
  f.state.time += 2001; replies.GuildShipRequest = { period: 0 };
  data = (await f.refresh(['guild'])).snapshot.groups.guild.data;
  assert.equal(data.shipStatus, 'inactive'); assert.equal(data.shipPeriod, 0); assert.equal(data.ships, null);
  f.state.time += 2001; replies.GuildShipRequest = { period: 3, ship: [ship, ship], ownRun: [] };
  data = (await f.refresh(['guild'])).snapshot.groups.guild.data;
  assert.equal(data.shipStatus, 'failed'); assert.equal(data.ships, null, '重复船只不能作为完整列表');
  f.state.time += 2001; replies.GuildShipRequest = { period: 3, ship: Array.from({ length: 201 }, (_, index) => ({ shipId: index + 1 })), ownRun: [] };
  data = (await f.refresh(['guild'])).snapshot.groups.guild.data; assert.equal(data.shipStatus, 'failed', '过大的商船列表必须拒绝');
  f.state.time += 2001; f.player.level = 10; const before = f.state.requests.length;
  data = (await f.refresh(['guild'])).snapshot.groups.guild.data;
  assert.equal(data.shipStatus, 'locked'); assert(!f.state.requests.slice(before).some(row => row.name === 'GuildShipRequest'));
}
// Missing optional protocols remain unsupported and never produce guessed empty lists.
{
  const f = fixture(), guildId = '9007199254742000'; f.player.guildId = guildId;
  f.state.config.tables.ModuleOpenCfg.data.push({ moduleId: '联盟商船', playerLevel: 18 });
  f.client.protocol = { ...protocol }; delete f.client.protocol.GuildShipResponse; delete f.client.protocol.GuildAidListResponse;
  const replies = { GuildInfoRequest: { guild: { guildId } }, GuildTechInfoRequest: { tech: [] }, SeasonTaskStageRequest: { stage: 1 }, MyGuildAidRequest: { aids: [] } };
  f.state.hook = async name => replies[name];
  const group = (await f.refresh(['guild'])).snapshot.groups.guild;
  assert.equal(group.data.shipStatus, 'unsupported'); assert.equal(group.data.ships, null);
  assert.equal(group.data.memberAidStatus, 'unsupported'); assert.equal(group.data.memberAids, null);
  assert(!f.state.requests.some(row => ['GuildShipRequest', 'GuildAidListRequest'].includes(row.name)));
}
// The final identity check is also the newest source for alliance metadata.
{
  const f = fixture(), guildId = '9007199254741001'; f.player.guildId = guildId; let count = 0;
  const replies = { GuildTechInfoRequest: { tech: [] }, SeasonTaskStageRequest: { stage: 1 }, MyGuildAidRequest: { aids: [] }, GuildAidListRequest: { askItems: [] } };
  f.state.hook = async name => name === 'GuildInfoRequest'
    ? { guild: { guildId, name: ++count === 1 ? '旧名称' : '新名称', memberCount: count, gotWelfareTime: 0, welfarePack: count === 1 ? [] : [{ createTime: 10 }] } }
    : replies[name];
  const data = (await f.refresh(['guild'])).snapshot.groups.guild.data;
  assert.equal(data.name, '新名称'); assert.equal(data.memberCount, 2); assert.equal(data.welfareCount, 1); assert.equal(count, 2);
}
// A server-side alliance change without a local player update must still invalidate the whole result.
{
  const f = fixture(), guildId = '9007199254741001'; f.player.guildId = guildId; let count = 0;
  const replies = { GuildTechInfoRequest: { tech: [] }, SeasonTaskStageRequest: { stage: 1 }, MyGuildAidRequest: { aids: [] }, GuildAidListRequest: { askItems: [] } };
  f.state.hook = async name => name === 'GuildInfoRequest' ? { guild: { guildId, name: '旧联盟' } } : replies[name];
  const previous = await f.refresh(['guild']); assert.equal(previous.snapshot.groups.guild.data.name, '旧联盟');
  f.state.time += 2001;
  f.state.hook = async name => name === 'GuildInfoRequest' ? { guild: { guildId: ++count === 1 ? guildId : '9007199254741003' } } : replies[name];
  const result = await f.refresh(['guild']); assert.equal(result.task.status, 'cancelled');
  assert.equal(result.snapshot.groups.guild.data, null, '服务器提示已换联盟时必须清除旧缓存');
  assert(result.snapshot.revision > previous.snapshot.revision); assert(!JSON.stringify(result).includes('旧联盟')); assert.equal(count, 2);
}
for (const changedAt of ['GuildInfoRequest', 'GuildTechInfoRequest', 'SeasonTaskStageRequest', 'MyGuildAidRequest', 'GuildAidListRequest', 'GuildShipRequest']) {
  const f = fixture(), guildId = '9007199254741001'; f.player.guildId = guildId;
  f.state.config.tables.ModuleOpenCfg.data.push({ moduleId: '联盟商船', playerLevel: 18 });
  const replies = { GuildInfoRequest: { guild: { guildId } }, GuildTechInfoRequest: { tech: [] }, SeasonTaskStageRequest: { stage: 1 }, MyGuildAidRequest: { aids: [] }, GuildAidListRequest: { askItems: [] }, GuildShipRequest: { period: 0 } };
  f.state.hook = async name => { if (name === changedAt) f.player.guildId = '9007199254741003'; return replies[name]; };
  const result = await f.refresh(['guild']); assert.equal(result.task.status, 'cancelled', changedAt);
  assert.equal(result.snapshot.groups.guild.data, null); assert.equal(f.state.requests.at(-1).name, changedAt, '身份变化后不能继续请求');
}
{
  const f = fixture(), guildId = '9007199254741001', gate = deferred(), entered = deferred(); f.player.guildId = guildId;
  f.state.scheduleHook = (_context, work) => { entered.resolve(); return gate.promise.then(work); };
  const accepted = f.service.refresh(f.account.id, ['guild']); assert.equal(accepted.statusCode, 202); await entered.promise;
  f.player.guildId = '9007199254741003'; gate.resolve(); await f.service.drain(f.account.id);
  assert.equal(f.service.get(f.account.id).task.status, 'cancelled'); assert.equal(f.state.requests.length, 0, '排队期间换联盟不能发请求');
}
{
  const f = fixture(), guildId = '9007199254741001'; f.player.guildId = guildId;
  f.state.hook = async name => ({ GuildInfoRequest: { guild: { guildId } }, GuildTechInfoRequest: { tech: [] }, SeasonTaskStageRequest: { stage: 1 }, MyGuildAidRequest: { aids: [] }, GuildAidListRequest: { askItems: [] } })[name];
  f.state.scheduleHook = (_context, work) => Promise.resolve(work()).then(result => { f.player.guildId = '9007199254741003'; return result; });
  const result = await f.refresh(['guild']); assert.equal(result.task.status, 'cancelled');
  assert.equal(result.snapshot.groups.guild.data, null, '读取完成到提交之间换联盟不能提交旧资料');
}

console.log('account-profile selftest passed: pure reads, exact integers, own-field unknowns/zeros, cache/TTL, partial retry, gates, lifecycle cancellation and account isolation');
