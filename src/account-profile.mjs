import { createHash, randomUUID } from 'node:crypto';
import { describeDailyTask } from './dailies.mjs';

export const PROFILE_GROUPS = Object.freeze(['identity', 'heroes', 'lineup', 'pets', 'equipment', 'badges', 'base', 'fleets', 'collections', 'museum', 'activities', 'guild', 'rewards', 'inventory', 'progression']);
export const PROFILE_TTL_MS = 60_000;
export const PROFILE_REFRESH_INTERVAL_MS = 2_000;
// Explicit pure reads only: game.mjs ENTRY_QUERIES, saved-lineups.mjs
// readLineupEditor, and trials.mjs readRaid. Never call their login/write wrappers.
export const PROFILE_READ_REQUESTS = Object.freeze({
  AllHeroRequest: 'AllHeroResponse',
  GetFormationRequest: 'GetFormationResponse',
  MyFormationPresetRequest: 'MyFormationPresetResponse',
  AllPetRequest: 'AllPetResponse',
  EquipsRequest: 'EquipsResponse',
  BadgesRequest: 'BadgesResponse',
  OnWaterRequest: 'OnWaterResponse',
  MyFleetsRequest: 'MyFleetsResponse',
  AllAntiqueRequest: 'AllAntiqueResponse',
  MuseumInfoRequest: 'MuseumInfoResponse',
  WeekInfoRequest: 'WeekInfoResponse',
  WeekLotteryInfoRequest: 'WeekLotteryInfoResponse',
  WeekBattlePassInfoRequest: 'WeekBattlePassInfoResponse',
  WeekOrderInfoRequest: 'WeekOrderInfoResponse',
  WeekHeroStarInfoRequest: 'WeekHeroStarInfoResponse',
  DailyTaskInfoRequest: 'DailyTaskInfoResponse',
  GuildInfoRequest: 'GuildInfoResponse',
  GuildTechInfoRequest: 'GuildTechInfoResponse',
  SeasonTaskStageRequest: 'SeasonTaskStageResponse',
  MyGuildAidRequest: 'MyGuildAidResponse',
  GuildAidListRequest: 'GuildAidListResponse',
  GuildShipRequest: 'GuildShipResponse',
  AllItemRequest: 'AllItemResponse',
  AllResourceRequest: 'AllResourceResponse',
  MainTaskInfoRequest: 'MainTaskInfoResponse',
  TrialRaidInfoRequest: 'TrialRaidInfoResponse',
});
const GROUP_REQUESTS = Object.freeze({
  identity: [], heroes: ['AllHeroRequest'],
  lineup: ['GetFormationRequest', 'MyFormationPresetRequest'],
  pets: ['AllPetRequest'], equipment: ['EquipsRequest'], badges: ['BadgesRequest'], base: ['OnWaterRequest'], fleets: ['MyFleetsRequest'], collections: ['AllAntiqueRequest'], museum: ['OnWaterRequest'], activities: ['WeekInfoRequest'], guild: [], rewards: ['DailyTaskInfoRequest'],
  inventory: ['AllItemRequest', 'AllResourceRequest'],
  progression: ['MainTaskInfoRequest'],
});
const MAX_ROWS = 10_000, MAX_TRIALS = 16, REQUEST_TIMEOUT_MS = 8_000;
const MAX_INT64 = (1n << 63n) - 1n;
const reason = (code, message) => ({ code, message });
const text = (value, limit = 160) => typeof value === 'string' ? value.slice(0, limit) : null;
const number = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
// Decoded protobuf instances expose defaults (0, empty arrays, etc.) on their
// prototype. Only own fields are evidence; constructor-owned empty arrays are valid.
const ownField = (value, key) => value != null && Object.hasOwn(value, key) ? value[key] : undefined;
const rows = (config, name) => Array.isArray(config?.tables?.[name]?.data) ? config.tables[name].data : [];
const timestamp = value => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;

// IDs, quantities and power must never round-trip through an unsafe Number.
export function profileInteger(value, { zero = false } = {}) {
  let result;
  if (typeof value === 'string' && /^\d{1,19}$/.test(value)) result = BigInt(value);
  else if (typeof value === 'bigint') result = value;
  else if (Number.isSafeInteger(value)) result = BigInt(value);
  else if (Number.isInteger(value?.low) && Number.isInteger(value?.high)
    && value.low >= -0x80000000 && value.low <= 0xffffffff && value.high >= -0x80000000 && value.high <= 0xffffffff) {
    result = (BigInt(value.high >>> 0) << 32n) + BigInt(value.low >>> 0);
    if (value.unsigned !== true && (value.high >>> 0) >= 0x80000000) result -= 1n << 64n;
  }
  return result !== undefined && result >= (zero ? 0n : 1n) && result <= MAX_INT64 ? result.toString() : null;
}

class ProfileError extends Error {
  constructor(code, message, { cancel = false, status = 'failed' } = {}) {
    super(message); this.code = code; this.cancel = cancel; this.status = status;
  }
}
const invalid = () => new ProfileError('invalid_response', '游戏返回的资料不完整，未覆盖上次数据');
function list(value, maximum = MAX_ROWS) {
  if (!Array.isArray(value) || value.length > maximum) throw invalid();
  return value;
}
function identifier(value) {
  const result = text(value, 128);
  if (!result || value.length > 128) throw invalid();
  return result;
}
function unique(values, key) {
  if (new Set(values.map(key)).size !== values.length) throw invalid();
  return values;
}
function roleIdentity(context) {
  const player = context.session?.player;
  const playerId = profileInteger(ownField(player, 'playerId') ?? ownField(player, 'id')), worldId = profileInteger(ownField(player, 'worldId'));
  if (!playerId || !worldId) return null;
  return { playerId, worldId, bornWorldId: profileInteger(ownField(player, 'bornWorldId')),
    loginWorldId: profileInteger(context.account?.login?.worldId, { zero: true }),
    roleKey: playerId + '@' + worldId, nickname: text(ownField(player, 'nickname'), 80), level: number(ownField(player, 'level')) };
}
function emptyGroup() {
  return { status: 'pending', reason: reason('not_read', '尚未读取'), data: null, readAt: null, expiresAt: null, attemptedAt: null, source: null };
}
function emptySnapshot(accountId, revision = 0) {
  return { id: randomUUID(), revision, accountId, identity: null, sessionGeneration: null, configGeneration: 0, configVersion: null,
    startedAt: null, finishedAt: null, atomic: false, groups: Object.fromEntries(PROFILE_GROUPS.map(key => [key, emptyGroup()])) };
}
function availability(context, identity) {
  const session = context.session;
  if (!context.account) return reason('no_account', '请先添加或选择账号');
  if (context.closed) return reason('closed', '控制台正在关闭');
  if (session?.paused) return reason('paused', '账号已暂停；缓存仍可查看，请先明确恢复连接');
  if (!session?.client?.connected || !session.player) return reason('disconnected', '尚未连接；更新资料不会自动登录，请先连接账号');
  if (session.connecting || session.connectionDrain) return reason('connection_busy', '账号连接正在切换，请稍后重试');
  if (session.syncingProduction || session.productionSyncRequired) return reason('production_sync', '连接后的安全同步尚未完成，请稍后重试');
  if (!identity) return reason('identity_unavailable', '无法精确核验当前角色和区服');
  const pinned = context.account.roleId == null ? null : profileInteger(context.account.roleId);
  if (context.account.roleId != null && (!pinned || pinned !== identity.playerId)) return reason('identity_mismatch', '连接角色与保存角色不一致，请核对账号');
  const loginWorld = identity.loginWorldId;
  // A merged role's login selector may be its birth world, not its current world.
  if (context.account.login?.worldId != null && loginWorld === null) return reason('identity_unavailable', '无法精确核验保存的登录区服');
  if (loginWorld && loginWorld !== '0' && loginWorld !== identity.worldId && loginWorld !== identity.bornWorldId) {
    return reason('identity_mismatch', '连接区服与保存区服不一致，请核对账号');
  }
  return null;
}
function assertReplyIdentity(reply, identity) {
  if (!reply || typeof reply !== 'object' || Array.isArray(reply)) throw invalid();
  // Most of these replies have no owner field; the guarded session is their owner.
  // If a reply does carry owner evidence, never ignore a contradictory identity.
  for (const owner of [reply, ownField(reply, 'playerInfo')].filter(Boolean)) {
    const playerId = ownField(owner, 'playerId'), worldId = ownField(owner, 'worldId');
    if (playerId != null && profileInteger(playerId) !== identity.playerId
      || worldId != null && profileInteger(worldId) !== identity.worldId) {
      throw new ProfileError('response_identity_mismatch', '资料响应的角色或区服不一致，已丢弃结果', { cancel: true });
    }
  }
}
function projectHeroes(reply, config, observedAt) {
  const definitions = new Map(rows(config, 'HeroCfg').map(row => [row.id, row]));
  const heroes = unique(list(ownField(reply, 'heroes')).map(hero => {
    const heroId = identifier(ownField(hero, 'heroId')), definition = definitions.get(heroId);
    const equips = ownField(hero, 'equips');
    const equipmentUids = equips == null ? null : unique(list(equips, 100).map(item => {
      const uid = profileInteger(ownField(item, 'uid'));
      if (!uid) throw invalid();
      return uid;
    }), uid => uid);
    const badges = ownField(hero, 'badges');
    const badgeUids = badges == null ? null : unique(list(badges, 100).map(item => {
      const uid = profileInteger(ownField(item, 'uid'));
      if (!uid) throw invalid();
      return uid;
    }), uid => uid);
    const skills = ownField(hero, 'skillLevels');
    let skillLevels = null;
    if (skills != null) {
      skillLevels = list(skills, 32).map(level => { if (number(level) === null) throw invalid(); return level; });
    }
    return { heroId, name: text(definition?.name) || heroId, level: number(ownField(hero, 'level')), star: number(ownField(hero, 'star')),
      power: profileInteger(ownField(hero, 'power'), { zero: true }), skillLevels, equipmentUids, badgeUids, quality: text(definition?.quality),
      career: text(definition?.career), faction: text(definition?.faction), skinId: number(ownField(hero, 'skinId')) };
  }), hero => hero.heroId);
  return { count: heroes.length, heroes, source: 'game', observedAt };
}
function projectLineup(reply, presets, config, player, playerObservedAt, observedAt) {
  const formation = ownField(reply, 'formation'), presetId = ownField(formation, 'presetId');
  if (!Number.isSafeInteger(presetId) || presetId < 1) throw invalid();
  const heroPositions = unique(list(ownField(formation, 'heroPositions'), 100).map(slot => {
    const pos = ownField(slot, 'pos'), x = ownField(pos, 'x'), y = ownField(pos, 'y');
    if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y)) throw invalid();
    return { heroId: identifier(ownField(slot, 'heroId')), pos: { x, y } };
  }), slot => slot.heroId);
  unique(heroPositions, slot => slot.pos.x + ',' + slot.pos.y);
  const pet = ownField(formation, 'petUid'), petUid = profileInteger(pet, { zero: true });
  // '0' is confirmed no pet; null means the reply supplied no usable evidence.
  if (pet != null && petUid === null) throw invalid();
  const unlockedPresetIds = [...new Set([1, ...list(ownField(presets, 'ids'), 100).map(id => {
    if (!Number.isSafeInteger(id) || id < 1) throw invalid(); return id;
  })])].sort((a, b) => a - b);
  const mainlineStage = number(ownField(player, 'mainlineStage'));
  const capacities = rows(config, 'FormationHeroNumCfg').filter(row => mainlineStage !== null
    && Number.isSafeInteger(row.mainlineStage) && mainlineStage > row.mainlineStage && number(row.heroNum) !== null);
  const capacity = capacities.length ? Math.max(...capacities.map(row => row.heroNum)) : null;
  return { formation: { presetId, petUid, heroPositions }, unlockedPresetIds, capacity,
    capacityBasisAt: playerObservedAt, source: 'game', observedAt };
}
function projectPets(reply, config, observedAt) {
  const breeds = new Map(rows(config, 'PetBreedCfg').map(row => [row.petId, row]));
  const species = new Map(rows(config, 'PetSpeciesCfg').map(row => [row.spId, row]));
  const pets = unique(list(ownField(reply, 'pets')).map(pet => {
    const uid = profileInteger(ownField(pet, 'uid'));
    if (!uid) throw invalid();
    const petId = identifier(ownField(pet, 'petId'));
    const breed = breeds.get(petId);
    return { uid, petId, name: text(species.get(breed?.spId)?.name) || petId,
      quality: text(breed?.quality), level: number(ownField(pet, 'level')),
      star: number(ownField(pet, 'star')) };
  }), pet => pet.uid);
  return { count: pets.length, pets, source: 'game', observedAt };
}
function projectEquipment(reply, config, observedAt) {
  const definitions = new Map(rows(config, 'EquipCfg').map(row => [row.id, row]));
  const items = unique(list(ownField(reply, 'equip')).map(item => {
    const uid = profileInteger(ownField(item, 'uid'));
    if (!uid) throw invalid();
    const equipId = identifier(ownField(item, 'equipId')), definition = definitions.get(equipId);
    return { uid, equipId, name: text(definition?.name) || equipId, type: text(definition?.type),
      qualityIndex: number(definition?.qualityIndex), level: number(ownField(item, 'level')),
      star: number(ownField(item, 'star')) };
  }), item => item.uid);
  return { count: items.length, items, source: 'game', observedAt };
}
function projectBadges(reply, observedAt) {
  const badges = unique(list(ownField(reply, 'badge')).map(badge => {
    const uid = profileInteger(ownField(badge, 'uid'));
    if (!uid) throw invalid();
    return { uid, badgeId: identifier(ownField(badge, 'badgeId')),
      level: number(ownField(badge, 'level')), star: number(ownField(badge, 'star')),
      exp: number(ownField(badge, 'exp')) };
  }), badge => badge.uid);
  return { count: badges.length, badges, source: 'game', observedAt };
}
function projectBase(reply, observedAt) {
  const buildings = unique(list(ownField(reply, 'building')).map(building => {
    const buildingId = identifier(ownField(building, 'buildingId'));
    const farm = ownField(building, 'farm'), factory = ownField(building, 'factory');
    const queue = ownField(factory, 'factoryQ');
    const finished = ownField(factory, 'finishedProducts');
    const formation = ownField(ownField(building, 'fleet'), 'formation');
    const positions = ownField(formation, 'heroPositions');
    return {
      buildingId, level: number(ownField(building, 'level')),
      formation: formation == null ? null : {
        presetId: number(ownField(formation, 'presetId')),
        petUid: profileInteger(ownField(formation, 'petUid'), { zero: true }),
        heroes: positions == null ? null : unique(list(positions, 100).map(slot => ({
          heroId: identifier(ownField(slot, 'heroId')),
          x: Number.isSafeInteger(ownField(ownField(slot, 'pos'), 'x')) ? ownField(ownField(slot, 'pos'), 'x') : null,
          y: Number.isSafeInteger(ownField(ownField(slot, 'pos'), 'y')) ? ownField(ownField(slot, 'pos'), 'y') : null,
        })), slot => slot.heroId),
      },
      buildFinishTime: profileInteger(ownField(building, 'buildFinishTime'), { zero: true }),
      farm: farm == null ? null : { productId: text(ownField(farm, 'productId')), ripeTime: profileInteger(ownField(farm, 'ripeTime'), { zero: true }) },
      factory: factory == null ? null : {
        queue: queue == null ? null : list(queue).map(job => ({ productId: text(ownField(job, 'productId')), index: number(ownField(job, 'idx')), finishTime: profileInteger(ownField(job, 'finishTime'), { zero: true }) })),
        finished: finished == null ? null : list(finished).map(item => ({ itemId: text(ownField(item, 'id')), quantity: profileInteger(ownField(item, 'num'), { zero: true }) })),
      },
    };
  }), building => building.buildingId);
  const rawOrders = ownField(reply, 'workerOrder');
  const orders = rawOrders == null ? null : list(rawOrders).map(order => {
    const requirements = ownField(order, 'requirements');
    return { index: number(ownField(order, 'index')), workerId: text(ownField(order, 'workerId')),
      refreshTime: profileInteger(ownField(order, 'refreshTime'), { zero: true }),
      requirements: requirements == null ? null : list(requirements).map(item => ({
        itemId: text(ownField(item, 'id')), quantity: profileInteger(ownField(item, 'num'), { zero: true }),
      })) };
  });
  return { count: buildings.length, buildings, orders, source: 'game', observedAt };
}
function projectFleets(reply, observedAt, occupancy) {
  const fleets = unique(list(ownField(reply, 'fleets')).map(fleet => ({
    buildingId: identifier(ownField(fleet, 'buildingId')),
    state: number(ownField(fleet, 'state')),
    currentGrid: profileInteger(ownField(fleet, 'curGridIdx'), { zero: true }),
    targetGrid: profileInteger(ownField(fleet, 'targetGridIdx'), { zero: true }),
    autoFight: typeof ownField(ownField(fleet, 'autoFight'), 'isOn') === 'boolean' ? ownField(ownField(fleet, 'autoFight'), 'isOn') : null,
    durability: profileInteger(ownField(fleet, 'durability'), { zero: true }),
    maxDurability: profileInteger(ownField(fleet, 'maxDura'), { zero: true }),
    power: profileInteger(ownField(fleet, 'power'), { zero: true }),
    toolOccupancy: occupancy?.[ownField(fleet, 'buildingId')] ?? null,
  })), fleet => fleet.buildingId);
  return { count: fleets.length, fleets, source: 'game', observedAt };
}
function projectGuildAssets(value, config) {
  if (value == null) return null;
  return list(value, 100).map(item => {
    const id = identifier(ownField(item, 'id')), name = config?.materialName?.(id);
    return { id, name: text(name) || id, quantity: profileInteger(ownField(item, 'num'), { zero: true }), type: number(ownField(item, 'type')) };
  });
}
function projectGuildShips(value, config) {
  return unique(list(value, 200).map(ship => {
    const shipId = number(ownField(ship, 'shipId'));
    if (shipId === null || shipId === 0) throw invalid();
    const rawCabins = ownField(ship, 'cabin');
    let cabins = null, cabinCount = null, occupiedCount = null;
    if (rawCabins !== undefined && rawCabins !== null) {
      cabins = unique(list(rawCabins, 50).map(cabin => {
        const id = number(ownField(cabin, 'crewId'));
        if (id === null || id === 0) throw invalid();
        const occupant = ownField(cabin, 'player');
        const playerId = occupant === null ? '0' : profileInteger(ownField(occupant, 'playerId'), { zero: true });
        return { id, occupied: playerId === null ? null : playerId !== '0', requirements: projectGuildAssets(ownField(cabin, 'order'), config) };
      }), cabin => cabin.id);
      cabinCount = cabins.length;
      if (cabins.every(cabin => cabin.occupied !== null)) occupiedCount = cabins.filter(cabin => cabin.occupied).length;
    }
    return { shipId, type: number(ownField(ship, 'type')), state: number(ownField(ship, 'state')),
      preparedEndTime: profileInteger(ownField(ship, 'preparedEndTime'), { zero: true }),
      arrivalTime: profileInteger(ownField(ship, 'mvEndTime'), { zero: true }), cabinCount, occupiedCount, cabins,
      rewards: projectGuildAssets(ownField(ownField(ship, 'reward'), 'asset'), config) };
  }), ship => ship.shipId);
}

function projectCollections(reply, config, observedAt) {
  const definitions = new Map(rows(config, 'AntiqueBaseCfg').map(row => [row.antiqueId, row]));
  const antiques = unique(list(ownField(reply, 'antiques')).map(item => {
    const id = identifier(ownField(item, 'id'));
    return { id, name: text(definitions.get(id)?.showName) || id, star: number(ownField(item, 'star')) };
  }), item => item.id);
  const suits = unique(list(ownField(reply, 'suits')).map(item => {
    const id = number(ownField(item, 'id'));
    if (id === null || id === 0) throw invalid();
    return { id, level: number(ownField(item, 'level')) };
  }), item => item.id);
  return { count: antiques.length, antiques, suits, masterLevel: number(ownField(reply, 'masterLv')), source: 'game', observedAt };
}
function projectMuseum(reply, observedAt) {
  const stages = unique(list(ownField(reply, 'exploreStages')).map(stage => {
    const stageId = number(ownField(stage, 'stageId'));
    if (stageId === null || stageId === 0) throw invalid();
    const expedition = ownField(stage, 'expedition');
    const heroes = ownField(expedition, 'heroIds');
    return { stageId, progress: number(ownField(stage, 'progress')),
      expedition: expedition == null ? null : {
        heroIds: heroes == null ? null : unique(list(heroes, 100).map(identifier), id => id),
        startTime: profileInteger(ownField(expedition, 'startTime'), { zero: true }),
        endTime: profileInteger(ownField(expedition, 'endTime'), { zero: true }),
      } };
  }), stage => stage.stageId);
  const rawExhibitions = ownField(reply, 'exhibitions');
  const exhibitions = rawExhibitions == null ? null : unique(list(rawExhibitions).map(exhibition => {
    const exhibitionId = number(ownField(exhibition, 'exhibitionId'));
    if (exhibitionId === null || exhibitionId === 0) throw invalid();
    const rawCases = ownField(exhibition, 'cases');
    return { exhibitionId, level: number(ownField(exhibition, 'level')),
      cases: rawCases == null ? null : unique(list(rawCases).map(item => {
        const caseIndex = number(ownField(item, 'caseIndex'));
        if (caseIndex === null || caseIndex === 0) throw invalid();
        const unlocked = ownField(item, 'unlocked');
        return { caseIndex, level: number(ownField(item, 'level')),
          unlocked: typeof unlocked === 'boolean' ? unlocked : null,
          antiqueId: text(ownField(item, 'antiqueId')),
          popularity: profileInteger(ownField(item, 'popularity'), { zero: true }),
          upgradeFinishTime: profileInteger(ownField(item, 'upgradeFinishTime'), { zero: true }) };
      }), item => item.caseIndex) };
  }), exhibition => exhibition.exhibitionId);
  return { stages, exhibitions, popularity: profileInteger(ownField(reply, 'popularity'), { zero: true }),
    topPopularity: profileInteger(ownField(reply, 'topPopularity'), { zero: true }),
    uncollectedRevenue: profileInteger(ownField(reply, 'uncollectedRevenue'), { zero: true }),
    revenueLastSettleTime: profileInteger(ownField(reply, 'revenueLastSettleTime'), { zero: true }), source: 'game', observedAt };
}
function projectActivities(reply, observedAt) {
  const activities = list(ownField(reply, 'activityTime')).map(row => ({
    type: number(ownField(row, 'type')), period: profileInteger(ownField(row, 'period'), { zero: true }),
    startTime: profileInteger(ownField(row, 'startTime'), { zero: true }),
    endTime: profileInteger(ownField(row, 'endTime'), { zero: true }),
  }));
  return { activities, source: 'game', observedAt };
}
function projectRewards(reply, config, observedAt) {
  const tasks = unique(list(ownField(reply, 'dailyTask')).map(task => {
    const id = number(ownField(task, 'id'));
    if (id === null || id === 0) throw invalid();
    const claimed = ownField(task, 'rewardClaimed');
    return { id, title: text(describeDailyTask({ id }, config).title) || String(id), progress: number(ownField(task, 'progress')), target: number(ownField(task, 'targetProgress')),
      claimed: typeof claimed === 'boolean' ? claimed : null };
  }), task => task.id);
  const rewardList = key => {
    const value = ownField(reply, key);
    return value == null ? null : list(value, 100).map(id => { if (number(id) === null) throw invalid(); return id; });
  };
  return { tasks, dailyActivity: number(ownField(reply, 'dailyActivity')), weeklyActivity: number(ownField(reply, 'weeklyActivity')),
    dailyClaimed: rewardList('dailyRewardClaimed'), weeklyClaimed: rewardList('weeklyRewardClaimed'),
    dailyResetTime: profileInteger(ownField(reply, 'dailyResetTime'), { zero: true }), source: 'game', observedAt };
}
function projectInventory(itemsReply, resourcesReply, config, observedAt) {
  // Existing game.mjs reads AllItemResponse.items[].num and AllResourceResponse.list[].amount.
  const items = unique(list(ownField(itemsReply, 'items')).map(item => {
    const itemId = identifier(ownField(item, 'itemId')), quantity = profileInteger(ownField(item, 'num'), { zero: true });
    if (quantity === null) throw invalid();
    return { itemId, name: text(config?.materialName?.(itemId)) || itemId, quantity };
  }), item => item.itemId);
  const resources = unique(list(ownField(resourcesReply, 'list')).map(item => {
    const resource = ownField(item, 'res'), res = typeof resource === 'string' ? identifier(resource) : number(resource)?.toString();
    const quantity = profileInteger(ownField(item, 'amount'), { zero: true });
    if (!res || quantity === null) throw invalid();
    return { res, name: text(config?.resourceName?.(resource)) || res, quantity };
  }), item => item.res);
  return { items, resources, reservationStatus: 'not_included', source: 'game', observedAt };
}

/** In-memory, account-scoped read model. getContext must not login or create a session.
 * schedule must use the existing account queue/read gate without formation recovery.
 * No payload, credentials, raw player/config/client or disk persistence is cached here. */
export function createAccountProfile({ getContext, schedule, now = Date.now, ttlMs = PROFILE_TTL_MS,
  minRefreshMs = PROFILE_REFRESH_INTERVAL_MS, maxAccounts = 64, maxTasks = 8 } = {}) {
  if (typeof getContext !== 'function' || typeof schedule !== 'function') throw new TypeError('需要纯读取上下文和安全队列');
  if (![maxAccounts, maxTasks].every(value => Number.isSafeInteger(value) && value > 0)
    || !Number.isFinite(ttlMs) || ttlMs <= 0 || !Number.isFinite(minRefreshMs) || minRefreshMs < 0) throw new TypeError('资料缓存与限流参数无效');
  const entries = new Map(), objects = new WeakMap();
  let objectSequence = 0, configSequence = 0, configSignature = null, closed = false;
  const objectKey = value => {
    if (!value || typeof value !== 'object') return null;
    if (!objects.has(value)) objects.set(value, ++objectSequence);
    return objects.get(value);
  };
  function describe(accountId) {
    const context = { ...(getContext(accountId) ?? {}) };
    if (closed) context.closed = true;
    const config = context.config;
    const version = config?.resources?.version ?? config?.version ?? null;
    const signature = JSON.stringify([objectKey(config), objectKey(config?.tables), config?.generation ?? null, version, config?.resources?.bundleVersions ?? null]);
    if ((context.account || Object.hasOwn(context, 'config')) && configSignature !== signature) { configSignature = signature; configSequence++; }
    const identity = context.account ? roleIdentity(context) : null, problem = availability(context, identity);
    // Fingerprints invalidate credential/selector changes without retaining or exposing secrets.
    const accountKey = context.account ? createHash('sha256').update(JSON.stringify([context.account.id, context.account.roleId, context.account.url, context.account.login, context.account.loginFrameHex])).digest('hex') : null;
    return { ...context, identity, problem, configGeneration: configSequence, configVersion: text(typeof version === 'string' ? version : version == null ? null : String(version)),
      lineage: { accountKey, session: objectKey(context.session), client: objectKey(context.session?.client), player: objectKey(context.session?.player),
        generation: context.session?.generation ?? null, roleKey: identity?.roleKey ?? null, protocol: objectKey(context.protocol), config: configSequence },
      playerObservedAt: timestamp(context.playerObservedAt) };
  }
  function entryFor(accountId) {
    if (!accountId) return null;
    if (!entries.has(accountId)) {
      if (entries.size >= maxAccounts) {
        const disposable = [...entries].find(([, value]) => !value.active);
        if (disposable) entries.delete(disposable[0]);
        else return null;
      }
      entries.set(accountId, { snapshot: emptySnapshot(accountId), lineage: null, active: null, tasks: new Map(), lastTaskId: null, nextRefreshAt: null });
    }
    return entries.get(accountId);
  }
  function changed(left, right) {
    if (!left || !right) return null;
    if (left.roleKey && right.roleKey && left.roleKey !== right.roleKey) return reason('identity_changed', '角色或区服已变化，旧读取结果已失效');
    if (left.accountKey !== right.accountKey) return reason('account_changed', '账号凭据或所选区服已变化，旧读取结果已失效');
    if (left.session !== right.session || left.client !== right.client || left.player !== right.player || left.generation !== right.generation || left.protocol !== right.protocol) return reason('session_changed', '连接会话或协议来源已变化，旧读取结果已失效');
    if (left.config !== right.config) return reason('config_changed', '游戏配置已变化，请更新资料');
    return null;
  }
  function stale(entry, why) {
    for (const group of Object.values(entry.snapshot.groups)) {
      if (group.data !== null) { group.status = 'stale'; group.reason = why; }
    }
  }
  function discard(entry) {
    if (entry.removed) return;
    entry.removed = true; entry.snapshot = emptySnapshot(entry.snapshot.accountId, entry.snapshot.revision + 1);
    entry.tasks.clear(); entry.lastTaskId = null; entry.lineage = null; entry.nextRefreshAt = null;
  }
  function cancel(entry, why) {
    const active = entry.active;
    if (!active || active.cancelled) return;
    active.cancelled = true; active.task.status = 'cancelled'; active.task.finishedAt = now(); active.task.reason = why;
    for (const key of active.task.groups) {
      const group = entry.snapshot.groups[key];
      if (group.status === 'pending') { group.status = group.data === null ? 'pending' : 'stale'; group.reason = why; }
    }
    stale(entry, why);
    // Keep the active slot until the old gate/in-flight read drains. No overlapping retry.
  }
  function invalidateGuild(entry, why) {
    const guild = entry.snapshot.groups.guild;
    if (!guild || guild.data === null && guild.readAt === null && guild.source === null) return;
    Object.assign(guild, { status: 'pending', reason: why, data: null, readAt: null, expiresAt: null, source: null });
    entry.snapshot.revision++;
  }
  function reconcile(entry, context) {
    if (!entry) return;
    if (!context.account) {
      cancel(entry, context.problem); discard(entry);
      if (!entry.active && entries.get(entry.snapshot.accountId) === entry) entries.delete(entry.snapshot.accountId);
      return;
    }
    const mismatch = changed(entry.lineage, context.lineage);
    const problem = context.problem || mismatch;
    if (entry.active && (context.problem || changed(entry.active.lineage, context.lineage))) cancel(entry, context.problem || changed(entry.active.lineage, context.lineage));
    const pinned = profileInteger(context.account?.roleId);
    const wrongRole = entry.snapshot.identity && (context.identity && context.identity.roleKey !== entry.snapshot.identity.roleKey
      || pinned && pinned !== entry.snapshot.identity.playerId);
    if (wrongRole) {
      entry.snapshot = emptySnapshot(entry.snapshot.accountId, entry.snapshot.revision + 1); entry.lineage = null;
    } else if (problem) stale(entry, problem);
    // Alliance membership may change without a role/session generation change.
    // Never expose the former alliance as current after the session reports a change.
    const guild = entry.snapshot.groups.guild;
    if (guild?.data && context.session?.player) {
      const liveGuild = profileInteger(ownField(context.session.player, 'guildId'), { zero: true });
      if (liveGuild === null || liveGuild !== guild.data.guildId)
        invalidateGuild(entry, reason('guild_changed', '联盟身份已变化或无法确认，请重新读取'));
    }
    const time = now();
    for (const group of Object.values(entry.snapshot.groups)) {
      if (group.status === 'fresh' && (!group.expiresAt || time >= group.expiresAt)) { group.status = 'stale'; group.reason = reason('expired', '资料已过期，请更新资料'); }
    }
  }
  function current(accountId, active) {
    if (active.cancelled) throw new ProfileError(active.task.reason.code, active.task.reason.message, { cancel: true });
    const context = describe(accountId), problem = context.problem || changed(active.lineage, context.lineage);
    if (problem) throw new ProfileError(problem.code, problem.message, { cancel: true });
    return context;
  }
  function supports(context, name) { return Boolean(context.protocol?.[name] && context.protocol?.[PROFILE_READ_REQUESTS[name]]); }
  function snapshotTimes(entry) {
    const groups = Object.values(entry.snapshot.groups);
    const starts = groups.flatMap(group => [group.readAt, group.source?.startedAt]).filter(value => timestamp(value) !== null);
    const ends = groups.flatMap(group => [group.readAt, group.source?.finishedAt]).filter(value => timestamp(value) !== null);
    entry.snapshot.startedAt = starts.length ? Math.min(...starts) : null;
    entry.snapshot.finishedAt = ends.length ? Math.max(...ends) : null;
  }
  function envelope(accountId, selectedTaskId) {
    const context = describe(accountId), cached = context.account ? entryFor(context.account.id) : entries.get(accountId);
    reconcile(cached, context);
    // Removed accounts may still have a late request draining; never expose their old cache/task.
    const entry = context.account ? cached : null;
    const taskId = selectedTaskId ?? entry?.active?.task.id ?? entry?.lastTaskId ?? null;
    const task = taskId ? entry?.tasks.get(taskId) ?? null : null;
    let problem = context.problem;
    if (!problem && !entry) problem = reason('capacity', '读取任务已达到上限，请稍后重试');
    if (!problem && entry?.active) problem = reason('refresh_running', '资料读取正在进行');
    if (!problem && entry?.nextRefreshAt > now()) problem = reason('rate_limited', '更新过于频繁，请稍后重试');
    return structuredClone({ schemaVersion: 1, account: context.account ? { id: context.account.id, label: text(context.account.label, 80) || context.identity?.nickname || '未命名账号' } : null,
      connected: Boolean(context.account && context.session?.client?.connected && context.session?.player), paused: Boolean(context.account && context.session?.paused), canRefresh: !problem, reason: problem,
      identity: context.identity, generation: { session: context.account ? context.session?.generation ?? null : null, identity: context.identity?.roleKey ?? null, config: context.configGeneration },
      config: { generation: context.configGeneration, version: context.configVersion }, nextRefreshAt: entry?.nextRefreshAt ?? null,
      snapshot: entry?.snapshot ?? null, taskId, task });
  }
  function failure(accountId, code, why, selectedTaskId) {
    return { statusCode: code, body: { ...envelope(accountId, selectedTaskId), error: why.message, reason: why } };
  }
  async function readGroup(accountId, active, key, context, requests, observation) {
    const requireReads = names => {
      if (names.some(name => !supports(context, name))) throw new ProfileError('protocol_unsupported', '当前协议未声明该组的纯读请求与响应', { status: 'unsupported' });
    };
    requireReads(GROUP_REQUESTS[key]);
    const request = async (name, body = {}) => {
      if (!Object.hasOwn(PROFILE_READ_REQUESTS, name)) throw new ProfileError('unsafe_request', '拒绝未核实的资料请求');
      current(accountId, active); requireReads([name]); requests.push(name);
      observation.startedAt ??= now();
      const reply = await context.session.client.request(name, body, PROFILE_READ_REQUESTS[name], REQUEST_TIMEOUT_MS);
      observation.finishedAt = now();
      current(accountId, active); assertReplyIdentity(reply, context.identity); return reply;
    };
    const player = context.session.player, observedAt = context.playerObservedAt;
    if (key === 'identity') {
      return { data: { ...roleIdentity(context), power: profileInteger(ownField(player, 'power'), { zero: true }), vipLevel: number(ownField(ownField(player, 'vip'), 'vipLevel')), source: 'session', observedAt }, readAt: observedAt, kind: 'session' };
    }
    if (key === 'heroes') {
      const reply = await request('AllHeroRequest'), readAt = now();
      return { data: projectHeroes(reply, context.config, readAt), readAt, kind: 'game' };
    }
    if (key === 'lineup') {
      const formation = await request('GetFormationRequest', { module: 1 });
      const presets = await request('MyFormationPresetRequest'), readAt = now();
      return { data: projectLineup(formation, presets, context.config, player, observedAt, readAt), readAt, kind: 'game' };
    }
    if (key === 'pets') {
      const reply = await request('AllPetRequest'), readAt = now();
      return { data: projectPets(reply, context.config, readAt), readAt, kind: 'game' };
    }
    if (key === 'equipment') {
      const requiredLevel = rows(context.config, 'ModuleOpenCfg').find(row => row.moduleId === '英雄装备')?.playerLevel;
      const playerLevel = number(ownField(player, 'level'));
      if (!Number.isSafeInteger(requiredLevel) || requiredLevel < 1 || playerLevel === null)
        throw new ProfileError('equipment_unlock_unknown', '无法确认英雄装备开放条件', { status: 'unsupported' });
      if (playerLevel < requiredLevel)
        throw new ProfileError('equipment_locked', '英雄装备在 ' + requiredLevel + ' 级开放', { status: 'locked' });
      const reply = await request('EquipsRequest'), readAt = now();
      return { data: projectEquipment(reply, context.config, readAt), readAt, kind: 'game' };
    }
    if (key === 'badges') {
      const requiredLevel = rows(context.config, 'ModuleOpenCfg').find(row => row.moduleId === '英雄徽章')?.playerLevel;
      const playerLevel = number(ownField(player, 'level'));
      if (!Number.isSafeInteger(requiredLevel) || requiredLevel < 1 || playerLevel === null)
        throw new ProfileError('badge_unlock_unknown', '无法确认英雄徽章开放条件', { status: 'unsupported' });
      if (playerLevel < requiredLevel)
        throw new ProfileError('badge_locked', '英雄徽章在 ' + requiredLevel + ' 级开放', { status: 'locked' });
      const reply = await request('BadgesRequest'), readAt = now();
      return { data: projectBadges(reply, readAt), readAt, kind: 'game' };
    }
    if (key === 'base') {
      const reply = await request('OnWaterRequest'), readAt = now();
      return { data: projectBase(reply, readAt), readAt, kind: 'game' };
    }
    if (key === 'fleets') {
      const requiredLevel = rows(context.config, 'ModuleOpenCfg').find(row => row.moduleId === '世界')?.playerLevel;
      const playerLevel = number(ownField(player, 'level'));
      if (!Number.isSafeInteger(requiredLevel) || requiredLevel < 1 || playerLevel === null)
        throw new ProfileError('world_unlock_unknown', '无法确认世界功能开放条件', { status: 'unsupported' });
      if (playerLevel < requiredLevel)
        throw new ProfileError('world_locked', '世界功能在 ' + requiredLevel + ' 级开放', { status: 'locked' });
      const reply = await request('MyFleetsRequest'), readAt = now();
      let occupancy = null;
      try { occupancy = context.readFleetOccupancy?.(list(ownField(reply, 'fleets'))) ?? null; } catch { /* Unknown tool occupancy is never treated as free. */ }
      current(accountId, active);
      return { data: projectFleets(reply, readAt, occupancy), readAt, kind: 'mixed' };
    }
    if (key === 'collections') {
      const requiredLevel = rows(context.config, 'ModuleOpenCfg').find(row => row.moduleId === '藏品')?.playerLevel;
      const playerLevel = number(ownField(player, 'level'));
      if (!Number.isSafeInteger(requiredLevel) || requiredLevel < 1 || playerLevel === null)
        throw new ProfileError('collections_unlock_unknown', '无法确认藏品开放条件', { status: 'unsupported' });
      if (playerLevel < requiredLevel)
        throw new ProfileError('collections_locked', '藏品在 ' + requiredLevel + ' 级开放', { status: 'locked' });
      const reply = await request('AllAntiqueRequest'), readAt = now();
      return { data: projectCollections(reply, context.config, readAt), readAt, kind: 'game' };
    }
    if (key === 'museum') {
      const buildings = rows(context.config, 'BuildingUnlockCfg').filter(row => row.buildingType === '博物馆');
      if (!buildings.length || buildings.some(row => typeof row.buildingId !== 'string' || !row.buildingId))
        throw new ProfileError('museum_unlock_unknown', '无法确认博物馆建筑配置', { status: 'unsupported' });
      const water = await request('OnWaterRequest');
      const owned = list(ownField(water, 'building')).filter(row => buildings.some(item => item.buildingId === ownField(row, 'buildingId')));
      if (new Set(owned.map(row => ownField(row, 'buildingId'))).size !== owned.length) throw invalid();
      if (owned.some(row => number(ownField(row, 'level')) === null || ownField(row, 'buildStartTime') == null || ownField(row, 'buildFinishTime') == null))
        throw new ProfileError('museum_building_unknown', '博物馆建筑状态未完整返回', { status: 'unsupported' });
      if (!owned.some(row => number(ownField(row, 'level')) > 0 && number(ownField(row, 'buildStartTime')) === 0 && number(ownField(row, 'buildFinishTime')) === 0))
        throw new ProfileError('museum_locked', '博物馆尚未建成或仍在施工', { status: 'locked' });
      const reply = await request('MuseumInfoRequest'), readAt = now();
      return { data: projectMuseum(reply, readAt), readAt, kind: 'game' };
    }
    if (key === 'activities') {
      const reply = await request('WeekInfoRequest');
      const data = projectActivities(reply, now());
      const serverNow = Math.floor((now() + (Number.isFinite(context.session.client.serverClockOffsetMs) ? context.session.client.serverClockOffsetMs : 0)) / 1000);
      const activeLotteries = data.activities.filter(row => row.type === 4 && row.period && row.period !== '0'
        && row.startTime && row.endTime && BigInt(row.startTime) <= BigInt(serverNow) && BigInt(row.endTime) > BigInt(serverNow));
      data.lottery = null;
      data.lotteryStatus = activeLotteries.length ? 'unknown' : 'inactive';
      if (activeLotteries.length === 1 && supports(context, 'WeekLotteryInfoRequest')) {
        try {
          const info = await request('WeekLotteryInfoRequest');
          const after = projectActivities(await request('WeekInfoRequest'), now());
          const chosen = activeLotteries[0];
          const afterNow = Math.floor((now() + (Number.isFinite(context.session.client.serverClockOffsetMs) ? context.session.client.serverClockOffsetMs : 0)) / 1000);
          if (BigInt(chosen.endTime) <= BigInt(afterNow) || (after.activities.filter(row => row.type === 4 && row.period && row.period !== '0' && row.startTime && row.endTime && BigInt(row.startTime) <= BigInt(afterNow) && BigInt(row.endTime) > BigInt(afterNow)).length !== 1 || !after.activities.some(row => row.type === 4 && row.period === chosen.period && row.startTime === chosen.startTime && row.endTime === chosen.endTime)))
            throw new Error('活动期次已变化');
          const got = ownField(info, 'gotInfo');
          if (!got || typeof got !== 'object') throw invalid();
          data.lottery = { period: chosen.period, times: number(ownField(got, 'times')), claimedStage: number(ownField(got, 'gotStage')) };
          data.lotteryStatus = 'fresh';
        } catch (error) {
          if (error instanceof ProfileError && error.cancel) throw error;
          data.lotteryStatus = 'failed';
        }
      }
      const activePasses = data.activities.filter(row => row.type === 1 && row.period && row.period !== '0'
        && row.startTime && row.endTime && BigInt(row.startTime) <= BigInt(serverNow) && BigInt(row.endTime) > BigInt(serverNow));
      data.battlePass = null;
      data.battlePassStatus = activePasses.length ? 'unknown' : 'inactive';
      if (activePasses.length === 1 && supports(context, 'WeekBattlePassInfoRequest')) {
        try {
          const info = await request('WeekBattlePassInfoRequest');
          const after = projectActivities(await request('WeekInfoRequest'), now());
          const chosen = activePasses[0];
          const afterNow = Math.floor((now() + (Number.isFinite(context.session.client.serverClockOffsetMs) ? context.session.client.serverClockOffsetMs : 0)) / 1000);
          if (BigInt(chosen.endTime) <= BigInt(afterNow) || (after.activities.filter(row => row.type === 1 && row.period && row.period !== '0' && row.startTime && row.endTime && BigInt(row.startTime) <= BigInt(afterNow) && BigInt(row.endTime) > BigInt(afterNow)).length !== 1 || !after.activities.some(row => row.type === 1 && row.period === chosen.period && row.startTime === chosen.startTime && row.endTime === chosen.endTime)))
            throw new Error('活动期次已变化');
          const task = ownField(info, 'task'), got = ownField(info, 'got'), activePay = ownField(info, 'activePay');
          const bool = value => typeof value === 'boolean' ? value : null;
          const tasks = task == null ? null : unique(list(task).map(row => {
            const taskId = number(ownField(row, 'taskId'));
            if (taskId === null || taskId === 0) throw invalid();
            return { taskId, progress: number(ownField(row, 'progress')), claimed: bool(ownField(row, 'isGot')) };
          }), row => row.taskId);
          const rewards = got == null ? null : unique(list(got).map(row => {
            const stage = number(ownField(row, 'stage'));
            if (stage === null || stage === 0) throw invalid();
            return { stage, freeClaimed: bool(ownField(row, 'freeGot')), paidClaimed: bool(ownField(row, 'payGot')) };
          }), row => row.stage);
          data.battlePass = { period: chosen.period, score: number(ownField(info, 'score')), activePay: bool(activePay), tasks, rewards };
          data.battlePassStatus = 'fresh';
        } catch (error) {
          if (error instanceof ProfileError && error.cancel) throw error;
          data.battlePassStatus = 'failed';
        }
      }
      // The event and hero roster are separate reads: verify the activity period
      // again after both before displaying a combined, read-time reference.
      const activeStars = data.activities.filter(row => row.type === 3 && row.period && row.period !== '0'
        && row.startTime && row.endTime && BigInt(row.startTime) <= BigInt(serverNow) && BigInt(row.endTime) > BigInt(serverNow));
      const incompleteStars = activities => activities.some(row => row.type === 3 && row.period !== '0' &&
        (!row.period || !row.startTime || row.startTime === '0' || !row.endTime || row.endTime === '0'));
      data.heroStar = null;
      data.heroStarStatus = activeStars.length || incompleteStars(data.activities) ? 'unknown' : 'inactive';
      if (activeStars.length === 1 && !incompleteStars(data.activities) && supports(context, 'WeekHeroStarInfoRequest')) {
        try {
          const chosen = activeStars[0], info = await request('WeekHeroStarInfoRequest');
          const gotStage = number(ownField(info, 'gotStage'));
          const periods = rows(context.config, 'WeekHeroStarPeriodCfg').filter(row => profileInteger(row.periodId) === chosen.period);
          const period = periods.length === 1 ? periods[0] : null;
          let heroes = null, next = null;
          if (period && typeof period.showHero1 === 'string' && period.showHero1 && typeof period.showHero2 === 'string' && period.showHero2 &&
              period.showHero1 !== period.showHero2 && supports(context, 'AllHeroRequest')) {
            const roster = await request('AllHeroRequest');
            const owned = unique(list(ownField(roster, 'heroes')).map(hero => ({
              id: identifier(ownField(hero, 'heroId')), star: number(ownField(hero, 'star')),
            })), hero => hero.id);
            heroes = [period.showHero1, period.showHero2].map(id => {
              const hero = owned.find(row => row.id === id);
              const definitions = rows(context.config, 'HeroCfg').filter(row => row.id === id);
              return { id, name: definitions.length === 1 ? text(definitions[0].name) || id : id, owned: Boolean(hero), star: hero?.star ?? null };
            });
            const tiers = rows(context.config, 'WeekHeroStarRwdCfg').filter(row => profileInteger(row.periodId) === chosen.period);
            if (gotStage !== null && tiers.length && tiers.every(row => number(row.rwdId) !== null && row.rwdId > 0 &&
                number(row.hero1Star) !== null && number(row.hero2Star) !== null) && new Set(tiers.map(row => row.rwdId)).size === tiers.length) {
              const tier = tiers.filter(row => row.rwdId > gotStage).sort((a, b) => a.rwdId - b.rwdId)[0];
              if (tier) next = { stage: tier.rwdId, stars: [tier.hero1Star, tier.hero2Star] };
            }
          }
          const after = projectActivities(await request('WeekInfoRequest'), now());
          const afterNow = Math.floor((now() + (Number.isFinite(context.session.client.serverClockOffsetMs) ? context.session.client.serverClockOffsetMs : 0)) / 1000);
          const stillActive = after.activities.filter(row => row.type === 3 && row.period && row.period !== '0' && row.startTime && row.endTime && BigInt(row.startTime) <= BigInt(afterNow) && BigInt(row.endTime) > BigInt(afterNow));
          if (incompleteStars(after.activities) || stillActive.length !== 1 || stillActive[0].period !== chosen.period || stillActive[0].startTime !== chosen.startTime || stillActive[0].endTime !== chosen.endTime) throw new Error('活动期次已变化');
          const offset = Number.isSafeInteger(context.session.client.serverClockOffsetMs) ? context.session.client.serverClockOffsetMs : 0;
          const endMs = BigInt(chosen.endTime) * 1000n - BigInt(offset);
          const expiresAt = endMs > 0n && endMs <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(endMs) : null;
          data.heroStar = { period: chosen.period, claimedStage: gotStage, heroes, next, expiresAt };
          data.heroStarStatus = 'fresh';
        } catch (error) {
          if (error instanceof ProfileError && error.cancel) throw error;
          data.heroStarStatus = 'failed';
        }
      }
      const activeOrders = data.activities.filter(row => row.type === 5 && row.period && row.period !== '0'
        && row.startTime && row.endTime && BigInt(row.startTime) <= BigInt(serverNow) && BigInt(row.endTime) > BigInt(serverNow));
      data.weekOrder = null;
      data.weekOrderStatus = activeOrders.length ? 'unknown' : 'inactive';
      if (activeOrders.length === 1 && supports(context, 'WeekOrderInfoRequest')) {
        try {
          const info = await request('WeekOrderInfoRequest');
          const after = projectActivities(await request('WeekInfoRequest'), now());
          const chosen = activeOrders[0];
          const afterNow = Math.floor((now() + (Number.isFinite(context.session.client.serverClockOffsetMs) ? context.session.client.serverClockOffsetMs : 0)) / 1000);
          const stillActive = after.activities.filter(row => row.type === 5 && row.period && row.period !== '0' && row.startTime && row.endTime && BigInt(row.startTime) <= BigInt(afterNow) && BigInt(row.endTime) > BigInt(afterNow));
          if (stillActive.length !== 1 || stillActive[0].period !== chosen.period || stillActive[0].startTime !== chosen.startTime || stillActive[0].endTime !== chosen.endTime) throw new Error('活动期次已变化');
          const rawRewards = ownField(info, 'gotRwdId'), rawOrder = ownField(info, 'order'), final = ownField(info, 'isGotFinal');
          const rewards = rawRewards == null ? null : unique(list(rawRewards, 100).map(id => {
            if (number(id) === null || id === 0) throw invalid(); return id;
          }), id => id);
          const materials = rawOrder == null ? null : list(rawOrder).map(item => ({
            id: identifier(ownField(item, 'id')), quantity: profileInteger(ownField(item, 'num'), { zero: true }),
          }));
          data.weekOrder = { period: chosen.period, rewards, materials, finalClaimed: typeof final === 'boolean' ? final : null };
          data.weekOrderStatus = 'fresh';
        } catch (error) {
          if (error instanceof ProfileError && error.cancel) throw error;
          data.weekOrderStatus = 'failed';
        }
      }
      const readAt = now();
      return { data, readAt, kind: 'game' };
    }
    if (key === 'guild') {
      const guildId = profileInteger(ownField(player, 'guildId'), { zero: true });
      if (guildId !== active.guildId) throw new ProfileError('guild_changed', '联盟身份已变化，已取消读取', { cancel: true });
      if (guildId === null) throw new ProfileError('guild_identity_unknown', '无法确认当前联盟身份', { status: 'unsupported' });
      const checkGuild = () => {
        const latest = current(accountId, active).session?.player;
        if (profileInteger(ownField(latest, 'guildId'), { zero: true }) !== guildId)
          throw new ProfileError('guild_changed', '联盟身份已变化，已取消读取', { cancel: true });
      };
      if (guildId === '0') {
        checkGuild();
        return { data: { membership: 'not_joined', guildId, name: null, level: null, memberCount: null, title: null,
          welfareCount: null, techStatus: 'not_applicable', technologies: null, stageStatus: 'not_applicable', stage: null,
          aidStatus: 'not_applicable', myAids: null, memberAidStatus: 'not_applicable', memberAids: null,
          shipStatus: 'not_applicable', shipPeriod: null, ships: null, ownShips: null }, readAt: observedAt, kind: 'session' };
      }
      const guildRequest = async (name, body = {}) => { checkGuild(); const reply = await request(name, body); checkGuild(); return reply; };
      requireReads(['GuildInfoRequest']);
      const reply = await guildRequest('GuildInfoRequest'), info = ownField(reply, 'guild');
      if (!info || profileInteger(ownField(info, 'guildId')) !== guildId) throw new ProfileError('guild_changed', '返回的联盟身份不匹配，已取消读取', { cancel: true });
      const details = (envelope, guild) => {
        const got = profileInteger(ownField(guild, 'gotWelfareTime'), { zero: true }), welfare = ownField(guild, 'welfarePack');
        const times = Array.isArray(welfare) && welfare.length <= MAX_ROWS ? welfare.map(row => profileInteger(ownField(row, 'createTime'), { zero: true })) : null;
        return { name: text(ownField(guild, 'name')), level: number(ownField(guild, 'level')),
          memberCount: number(ownField(guild, 'memberCount')), title: number(ownField(envelope, 'myTitle')),
          welfareCount: got !== null && times && times.every(value => value !== null && value !== '0') ? times.filter(value => BigInt(value) > BigInt(got)).length : null };
      };
      const data = { membership: 'member', guildId, ...details(reply, info),
        techStatus: 'unsupported', technologies: null, stageStatus: 'unsupported', stage: null, aidStatus: 'unsupported', myAids: null,
        memberAidStatus: 'unsupported', memberAids: null, shipStatus: 'unsupported', shipPeriod: null, ships: null, ownShips: null };
      const optional = async (name, body, assign) => {
        if (!supports(context, name)) return 'unsupported';
        try { const value = await guildRequest(name, body); assign(value); return 'fresh'; }
        catch (error) { if (error instanceof ProfileError && error.cancel) throw error; checkGuild(); return 'failed'; }
      };
      data.techStatus = await optional('GuildTechInfoRequest', {}, value => {
        const definitions = rows(context.config, 'GuildTechCfg');
        data.technologies = unique(list(ownField(value, 'tech')).map(row => {
          const id = number(ownField(row, 'techId'));
          if (id === null || id === 0) throw invalid();
          const names = [...new Set(definitions.filter(item => item.techId === id).map(item => text(item.name)).filter(Boolean))];
          return { id, name: names.length === 1 ? names[0] : '科技 ' + id, level: number(ownField(row, 'level')) };
        }), row => row.id);
      });
      data.stageStatus = await optional('SeasonTaskStageRequest', {}, value => {
        const stage = number(ownField(value, 'stage')); if (stage === null) throw invalid(); data.stage = stage;
      });
      data.aidStatus = await optional('MyGuildAidRequest', { type: 0 }, value => {
        data.myAids = unique(list(ownField(value, 'aids')).map(row => {
          const id = profileInteger(ownField(row, 'reqId')), itemId = identifier(ownField(row, 'reqItemId'));
          if (!id || !itemId) throw invalid();
          const helper = ownField(row, 'helper'), helperId = profileInteger(ownField(helper, 'playerId'), { zero: true });
          const name = context.config?.materialName?.(itemId);
          return { id, itemId, name: text(name) || itemId, endTime: profileInteger(ownField(row, 'endTime'), { zero: true }),
            ready: helperId === null ? null : helperId !== '0' };
        }), row => row.id);
      });
      data.memberAidStatus = await optional('GuildAidListRequest', { type: 0 }, value => {
        const selfId = profileInteger(ownField(player, 'playerId') ?? ownField(player, 'id'));
        data.memberAids = unique(list(ownField(value, 'askItems')).map(row => {
          const id = profileInteger(ownField(row, 'reqId')), itemId = identifier(ownField(row, 'reqItemId'));
          if (!id || !itemId) throw invalid();
          const asker = ownField(row, 'asker'), askerId = profileInteger(ownField(asker, 'playerId'));
          const material = context.config?.materialName?.(itemId);
          return { id, itemId, name: text(material) || itemId, requester: text(ownField(asker, 'nickname'), 80),
            isSelf: askerId && selfId ? askerId === selfId : null,
            askTime: profileInteger(ownField(row, 'askTime'), { zero: true }), endTime: profileInteger(ownField(row, 'endTime'), { zero: true }) };
        }), row => row.id);
      });
      const shipLevel = rows(context.config, 'ModuleOpenCfg').find(row => row.moduleId === '联盟商船')?.playerLevel;
      const playerLevel = number(ownField(player, 'level'));
      if (Number.isSafeInteger(shipLevel) && shipLevel >= 0 && playerLevel !== null) {
        if (playerLevel < shipLevel) data.shipStatus = 'locked';
        else {
          data.shipStatus = await optional('GuildShipRequest', {}, value => {
            const period = number(ownField(value, 'period'));
            if (period === null) throw invalid();
            if (period === 0) { data.shipPeriod = 0; return; }
            const ships = projectGuildShips(ownField(value, 'ship'), context.config);
            const ownShips = projectGuildShips(ownField(value, 'ownRun'), context.config);
            data.shipPeriod = period; data.ships = ships; data.ownShips = ownShips;
          });
          if (data.shipStatus === 'fresh' && data.shipPeriod === 0) data.shipStatus = 'inactive';
        }
      }
      // Alliance can change server-side without an immediate update to player.guildId.
      const finalInfo = await guildRequest('GuildInfoRequest'), finalGuild = ownField(finalInfo, 'guild');
      if (!finalGuild || profileInteger(ownField(finalGuild, 'guildId')) !== guildId)
        throw new ProfileError('guild_changed', '联盟身份已变化，已取消读取', { cancel: true });
      Object.assign(data, details(finalInfo, finalGuild));
      checkGuild();
      const readAt = now();
      return { data, readAt, kind: 'game' };
    }
    if (key === 'rewards') {
      const reply = await request('DailyTaskInfoRequest'), readAt = now();
      return { data: projectRewards(reply, context.config, readAt), readAt, kind: 'game' };
    }
    if (key === 'inventory') {
      const items = await request('AllItemRequest'), resources = await request('AllResourceRequest'), readAt = now();
      return { data: projectInventory(items, resources, context.config, readAt), readAt, kind: 'game' };
    }
    const taskReply = await request('MainTaskInfoRequest');
    const task = ownField(taskReply, 'task'), taskId = ownField(task, 'taskId');
    const mainTask = task ? { taskId: identifier(typeof taskId === 'number' && Number.isSafeInteger(taskId) ? String(taskId) : taskId),
      progress: profileInteger(ownField(task, 'progress'), { zero: true }), source: 'game', readAt: observation.finishedAt } : null;
    const definitions = rows(context.config, 'TrialRaidCfg'), stages = rows(context.config, 'TrialRaidStageCfg');
    const trialReads = supports(context, 'TrialRaidInfoRequest');
    const trialConfig = definitions.length > 0 && definitions.length <= MAX_TRIALS && stages.length > 0;
    let trialsStatus = 'fresh', trialsReason = null;
    const trials = [];
    if (!trialConfig || !trialReads) {
      trialsStatus = 'unsupported'; trialsReason = reason('trials_unsupported', '缺少可核验的试炼配置或纯读协议，本批不读取试炼');
    } else {
      const seen = new Set();
      const playerLevel = number(ownField(player, 'level'));
      for (const definition of definitions) {
        const raidId = definition.raidId;
        if (!Number.isSafeInteger(raidId) || raidId < 1 || seen.has(raidId)) throw invalid();
        seen.add(raidId);
        const raidStages = stages.filter(row => row.raidId === raidId).sort((left, right) => (number(left.stageLevel) ?? Infinity) - (number(right.stageLevel) ?? Infinity));
        const firstLevel = raidStages.length && raidStages.every(row => number(row.openLevel) !== null && number(row.stageLevel) !== null) ? raidStages[0].openLevel : null;
        const row = { raidId, name: text(definition.title) || '试炼 ' + raidId, status: 'fresh', reason: null, passedStage: null, buySweepTimes: null, sweepTimes: null, readAt: null };
        trials.push(row);
        if (firstLevel === null || playerLevel === null) { row.status = 'unsupported'; row.reason = reason('unlock_unknown', '无法核验试炼开放条件'); continue; }
        if (playerLevel < firstLevel) { row.status = 'locked'; row.reason = reason('level_locked', '角色 ' + firstLevel + ' 级开放'); continue; }
        const reply = await request('TrialRaidInfoRequest', { raidId });
        const raid = ownField(reply, 'raid');
        if (ownField(raid, 'raidId') !== raidId) throw invalid();
        row.passedStage = number(ownField(raid, 'passedStage')); row.buySweepTimes = number(ownField(raid, 'buySweepTimes')); row.sweepTimes = number(ownField(raid, 'sweepTimes')); row.readAt = now();
      }
      if (trials.every(row => row.status === 'locked')) trialsStatus = 'locked';
      else if (trials.some(row => row.status === 'unsupported')) trialsStatus = 'unsupported';
    }
    const readAt = observedAt === null ? null : Math.min(observedAt, now());
    return { data: { mainline: { stage: number(ownField(player, 'mainlineStage')), source: 'session', observedAt }, mainTask, trials, trialsStatus, trialsReason, source: 'mixed', observedAt: readAt }, readAt, kind: 'mixed' };
  }
  async function run(accountId, entry, active) {
    try {
      for (const key of active.task.groups) {
        let attempted = false;
        const requests = [], observation = { startedAt: null, finishedAt: null };
        try {
          const context = current(accountId, active);
          let ran = false;
          const result = await schedule(context, async () => {
            const latest = current(accountId, active); ran = true; attempted = true;
            active.task.status = 'running'; active.task.startedAt ??= now();
            entry.snapshot.groups[key].attemptedAt = now();
            return readGroup(accountId, active, key, latest, requests, observation);
          }, () => { try { current(accountId, active); return true; } catch { return false; } });
          const latest = current(accountId, active);
          if (key === 'guild' && result?.data && profileInteger(ownField(latest.session?.player, 'guildId'), { zero: true }) !== result.data.guildId)
            throw new ProfileError('guild_changed', '联盟身份已变化，已取消读取', { cancel: true });
          if (!ran) throw new ProfileError('read_queue_busy', '读取队列未能安全空闲，请稍后重试');
          const group = entry.snapshot.groups[key], expiresAt = result.readAt === null ? null : result.readAt + ttlMs;
          Object.assign(group, { status: expiresAt !== null && now() < expiresAt ? 'fresh' : 'stale',
            reason: expiresAt !== null && now() < expiresAt ? null : reason('source_stale', '沿用连接内资料的原始采集时间，未重新登录或伪造最新资料'),
            data: result.data, readAt: result.readAt, expiresAt, source: { kind: result.kind, requests: [...new Set(requests)], observedAt: result.readAt,
              startedAt: observation.startedAt ?? result.readAt, finishedAt: observation.finishedAt ?? result.readAt } });
        } catch (error) {
          if (error.cancel || active.cancelled) throw error;
          // Errors can coincide with pause/disconnect. Cancellation wins over failure.
          current(accountId, active);
          const group = entry.snapshot.groups[key];
          group.status = error instanceof ProfileError ? error.status : 'failed';
          group.reason = error instanceof ProfileError ? reason(error.code, error.message) : reason('read_failed', '资料读取失败，请稍后重试；上次数据保持不变');
          if (!attempted) group.attemptedAt = now();
        }
        active.task.completedGroups.push(key); active.task.completed = active.task.completedGroups.length;
        snapshotTimes(entry);
      }
      current(accountId, active); active.task.status = 'completed'; active.task.finishedAt = now();
    } catch (error) {
      const why = error instanceof ProfileError ? reason(error.code, error.message) : reason('cancelled', '读取已取消，未继续发送请求');
      cancel(entry, why);
      if (why.code === 'guild_changed') invalidateGuild(entry, why);
      if (why.code === 'no_account') discard(entry);
    } finally {
      if (entry.active === active) entry.active = null;
      snapshotTimes(entry);
      if (entry.removed && entries.get(accountId) === entry) entries.delete(accountId);
    }
  }
  function refresh(accountId, groups) {
    const context = describe(accountId), entry = context.account ? entryFor(context.account.id) : null;
    reconcile(entry, context);
    if (groups !== undefined && (!Array.isArray(groups) || !groups.length || groups.length > PROFILE_GROUPS.length || groups.some(key => !PROFILE_GROUPS.includes(key)))) {
      return failure(accountId, 400, reason('invalid_groups', 'groups 必须是非空的已支持分组列表'));
    }
    if (context.problem) return failure(accountId, 409, context.problem);
    if (!entry) return failure(accountId, 429, reason('capacity', '读取任务已达到上限，请稍后重试'));
    const selected = PROFILE_GROUPS.filter(key => groups === undefined || groups.includes(key));
    if (entry.active) {
      if (!entry.active.cancelled && selected.every(key => entry.active.task.groups.includes(key))) return { statusCode: 200, body: { ...envelope(accountId), deduplicated: true } };
      return failure(accountId, 409, reason('refresh_running', '上一读取尚未结束，请等待后再重试'));
    }
    if (entry.nextRefreshAt > now()) return failure(accountId, 429, reason('rate_limited', '更新过于频繁，请稍后重试'));
    const task = { id: randomUUID(), status: 'pending', groups: selected, completedGroups: [], completed: 0, total: selected.length, startedAt: null, finishedAt: null, reason: null };
    const active = { task, lineage: context.lineage, cancelled: false,
      guildId: selected.includes('guild') ? profileInteger(ownField(context.session?.player, 'guildId'), { zero: true }) : null };
    entry.active = active; entry.tasks.set(task.id, task); entry.lastTaskId = task.id; entry.nextRefreshAt = now() + minRefreshMs;
    while (entry.tasks.size > maxTasks) entry.tasks.delete(entry.tasks.keys().next().value);
    entry.lineage = context.lineage;
    Object.assign(entry.snapshot, { id: randomUUID(), revision: entry.snapshot.revision + 1, identity: context.identity,
      sessionGeneration: context.lineage.generation, configGeneration: context.configGeneration, configVersion: context.configVersion });
    for (const key of selected) { entry.snapshot.groups[key].status = 'pending'; entry.snapshot.groups[key].reason = reason('queued', '已排队等待安全读取'); }
    // The HTTP POST returns before any game request. The task owns all rejections.
    active.promise = Promise.resolve().then(() => run(accountId, entry, active));
    return { statusCode: 202, body: { ...envelope(accountId), deduplicated: false } };
  }
  return {
    get: accountId => envelope(accountId), refresh,
    status(accountId, taskId) {
      if (typeof taskId !== 'string' || !taskId || taskId.length > 100) return failure(accountId, 400, reason('invalid_task', '请提供 taskId'));
      if (!describe(accountId).account || !entries.get(accountId)?.tasks.has(taskId)) return failure(accountId, 404, reason('task_not_found', '该账号没有这条读取任务'));
      return { statusCode: 200, body: envelope(accountId, taskId) };
    },
    // Deterministic offline fixtures and console shutdown can await their own reads.
    async drain(accountId) { await entries.get(accountId)?.active?.promise; },
    close() { closed = true; for (const entry of entries.values()) cancel(entry, reason('closed', '控制台已关闭，读取已取消')); },
  };
}
