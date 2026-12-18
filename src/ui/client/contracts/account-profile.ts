import { isRecord } from "./login-settings";

export const profileGroups = [
  "identity",
  "heroes",
  "lineup",
  "pets",
  "equipment",
  "badges",
  "base",
  "fleets",
  "collections",
  "museum",
  "activities",
  "guild",
  "rewards",
  "inventory",
  "progression",
] as const;
export type ProfileGroupId = (typeof profileGroups)[number];
export type ProfileStatus =
  "fresh" | "stale" | "locked" | "unsupported" | "failed" | "pending";
export interface ProfileReason {
  code: string;
  message: string;
}
export interface ProfileIdentity {
  playerId: string;
  worldId: string;
  bornWorldId: string | null;
  loginWorldId: string | null;
  roleKey: string;
  nickname: string | null;
  level: number | null;
}
export interface ProfileGroup {
  status: ProfileStatus;
  reason: ProfileReason | null;
  data: Record<string, unknown> | null;
  readAt: number | null;
  expiresAt: number | null;
  attemptedAt: number | null;
  source: {
    kind: "session" | "game" | "mixed";
    requests: string[];
    observedAt: number | null;
    startedAt: number | null;
    finishedAt: number | null;
  } | null;
}
export interface ProfileTask {
  id: string;
  status: "pending" | "running" | "completed" | "cancelled";
  groups: ProfileGroupId[];
  completedGroups: ProfileGroupId[];
  completed: number;
  total: number;
  startedAt: number | null;
  finishedAt: number | null;
  reason: ProfileReason | null;
}
export interface AccountProfile {
  schemaVersion: 1;
  account: { id: string; label: string | null } | null;
  connected: boolean;
  paused: boolean;
  canRefresh: boolean;
  reason: ProfileReason | null;
  identity: ProfileIdentity | null;
  generation: {
    session: number | null;
    identity: string | null;
    config: number;
  };
  config: { generation: number; version: string | null };
  nextRefreshAt: number | null;
  snapshot: {
    id: string;
    revision: number;
    accountId: string;
    identity: ProfileIdentity | null;
    sessionGeneration: number | null;
    configGeneration: number;
    configVersion: string | null;
    startedAt: number | null;
    finishedAt: number | null;
    atomic: false;
    groups: Record<ProfileGroupId, ProfileGroup>;
  } | null;
  taskId: string | null;
  task: ProfileTask | null;
}

const statuses = new Set<string>([
  "fresh",
  "stale",
  "locked",
  "unsupported",
  "failed",
  "pending",
]);
const integer = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const timestamp = (value: unknown) => value === null || integer(value);
const nullableString = (value: unknown) =>
  value === null || typeof value === "string";
const exactId = (value: unknown) =>
  typeof value === "string" &&
  /^[1-9]\d{0,18}$/.test(value) &&
  BigInt(value) <= 9223372036854775807n;
const quantity = (value: unknown) => value === "0" || exactId(value);
const reasonValid = (value: unknown) =>
  value === null ||
  (isRecord(value) &&
    typeof value.code === "string" &&
    typeof value.message === "string");
function identityValid(value: unknown): value is ProfileIdentity {
  return (
    isRecord(value) &&
    exactId(value.playerId) &&
    exactId(value.worldId) &&
    (value.bornWorldId === null || exactId(value.bornWorldId)) &&
    (value.loginWorldId === null || quantity(value.loginWorldId)) &&
    value.roleKey === `${value.playerId}@${value.worldId}` &&
    nullableString(value.nickname) &&
    (value.level === null || integer(value.level))
  );
}
const nullableInteger = (value: unknown) => value === null || integer(value);
const nullableQuantity = (value: unknown) => value === null || quantity(value);
const records = (value: unknown): value is Record<string, unknown>[] =>
  Array.isArray(value) && value.length <= 10000 && value.every(isRecord);
const identifier = (value: unknown) =>
  typeof value === "string" && value.length > 0 && value.length <= 128;
function dataValid(id: ProfileGroupId, data: Record<string, unknown>): boolean {
  if (id === "identity")
    return (
      identityValid(data) &&
      nullableQuantity(data.power) &&
      nullableInteger(data.vipLevel) &&
      data.source === "session" &&
      timestamp(data.observedAt)
    );
  if (id === "heroes")
    return (
      records(data.heroes) &&
      data.count === data.heroes.length &&
      data.heroes.every(
        (hero) =>
          identifier(hero.heroId) &&
          typeof hero.name === "string" &&
          nullableInteger(hero.level) &&
          nullableInteger(hero.star) &&
          nullableQuantity(hero.power) &&
          nullableString(hero.quality) &&
          nullableString(hero.career) &&
          nullableString(hero.faction) &&
          nullableInteger(hero.skinId) &&
          (hero.badgeUids === null ||
            (Array.isArray(hero.badgeUids) && hero.badgeUids.every(exactId))) &&
          (hero.equipmentUids === null ||
            (Array.isArray(hero.equipmentUids) &&
              hero.equipmentUids.every(exactId))) &&
          (hero.skillLevels === null ||
            (Array.isArray(hero.skillLevels) &&
              hero.skillLevels.every(integer))),
      )
    );
  if (id === "lineup") {
    const formation = data.formation;
    return (
      isRecord(formation) &&
      integer(formation.presetId) &&
      nullableQuantity(formation.petUid) &&
      records(formation.heroPositions) &&
      formation.heroPositions.every(
        (slot) =>
          identifier(slot.heroId) &&
          isRecord(slot.pos) &&
          Number.isSafeInteger(slot.pos.x) &&
          Number.isSafeInteger(slot.pos.y),
      ) &&
      Array.isArray(data.unlockedPresetIds) &&
      data.unlockedPresetIds.every(integer) &&
      nullableInteger(data.capacity) &&
      timestamp(data.capacityBasisAt)
    );
  }
  if (id === "pets")
    return (
      records(data.pets) &&
      data.count === data.pets.length &&
      data.pets.every(
        (pet) =>
          exactId(pet.uid) &&
          identifier(pet.petId) &&
          typeof pet.name === "string" &&
          nullableString(pet.quality) &&
          nullableInteger(pet.level) &&
          nullableInteger(pet.star),
      )
    );
  if (id === "equipment")
    return (
      records(data.items) &&
      data.count === data.items.length &&
      data.items.every(
        (item) =>
          exactId(item.uid) &&
          identifier(item.equipId) &&
          typeof item.name === "string" &&
          nullableString(item.type) &&
          nullableInteger(item.qualityIndex) &&
          nullableInteger(item.level) &&
          nullableInteger(item.star),
      )
    );
  if (id === "badges")
    return (
      records(data.badges) &&
      data.count === data.badges.length &&
      data.badges.every(
        (badge) =>
          exactId(badge.uid) &&
          identifier(badge.badgeId) &&
          nullableInteger(badge.level) &&
          nullableInteger(badge.star) &&
          nullableInteger(badge.exp),
      )
    );
  if (id === "base")
    return (
      records(data.buildings) &&
      data.count === data.buildings.length &&
      data.buildings.every(
        (building) =>
          identifier(building.buildingId) &&
          nullableInteger(building.level) &&
          nullableQuantity(building.buildFinishTime) &&
          (building.farm === null || isRecord(building.farm)) &&
          (building.factory === null || isRecord(building.factory)) &&
          (building.formation === null || isRecord(building.formation)),
      )
    );
  if (id === "fleets")
    return (
      records(data.fleets) &&
      data.count === data.fleets.length &&
      data.fleets.every(
        (fleet) =>
          identifier(fleet.buildingId) &&
          nullableInteger(fleet.state) &&
          nullableQuantity(fleet.currentGrid) &&
          nullableQuantity(fleet.targetGrid) &&
          (fleet.autoFight === null || typeof fleet.autoFight === "boolean") &&
          nullableQuantity(fleet.durability) &&
          nullableQuantity(fleet.maxDurability) &&
          nullableQuantity(fleet.power) &&
          (fleet.toolOccupancy === null ||
            (isRecord(fleet.toolOccupancy) &&
              nullableString(fleet.toolOccupancy.reason) &&
              Array.isArray(fleet.toolOccupancy.reserved) &&
              fleet.toolOccupancy.reserved.every(
                (value) => typeof value === "string",
              ))),
      )
    );
  if (id === "collections")
    return (
      records(data.antiques) &&
      data.count === data.antiques.length &&
      data.antiques.every(
        (item) =>
          identifier(item.id) &&
          typeof item.name === "string" &&
          nullableInteger(item.star),
      ) &&
      records(data.suits) &&
      data.suits.every(
        (suit) => integer(suit.id) && nullableInteger(suit.level),
      ) &&
      nullableInteger(data.masterLevel)
    );
  if (id === "museum")
    return (
      (data.exhibitions === null || records(data.exhibitions)) &&
      nullableQuantity(data.popularity) &&
      nullableQuantity(data.topPopularity) &&
      nullableQuantity(data.uncollectedRevenue) &&
      nullableQuantity(data.revenueLastSettleTime) &&
      records(data.stages) &&
      data.stages.every(
        (stage) =>
          integer(stage.stageId) &&
          nullableInteger(stage.progress) &&
          (stage.expedition === null || isRecord(stage.expedition)),
      )
    );
  if (id === "activities")
    return (
      records(data.activities) &&
      data.activities.every(
        (activity) =>
          nullableInteger(activity.type) &&
          nullableQuantity(activity.period) &&
          nullableQuantity(activity.startTime) &&
          nullableQuantity(activity.endTime),
      ) &&
      ["inactive", "unknown", "failed", "fresh"].includes(
        String(data.weekOrderStatus),
      ) &&
      (data.weekOrder === null ||
        (isRecord(data.weekOrder) &&
          nullableQuantity(data.weekOrder.period) &&
          (data.weekOrder.finalClaimed === null ||
            typeof data.weekOrder.finalClaimed === "boolean") &&
          (data.weekOrder.rewards === null ||
            (Array.isArray(data.weekOrder.rewards) &&
              data.weekOrder.rewards.every(integer))) &&
          (data.weekOrder.materials === null ||
            records(data.weekOrder.materials)))) &&
      ["inactive", "unknown", "failed", "fresh"].includes(
        String(data.battlePassStatus),
      ) &&
      (data.battlePass === null ||
        (isRecord(data.battlePass) &&
          nullableQuantity(data.battlePass.period) &&
          nullableInteger(data.battlePass.score) &&
          (data.battlePass.activePay === null ||
            typeof data.battlePass.activePay === "boolean") &&
          (data.battlePass.tasks === null || records(data.battlePass.tasks)) &&
          (data.battlePass.rewards === null ||
            records(data.battlePass.rewards)))) &&
      ["inactive", "unknown", "failed", "fresh"].includes(
        String(data.weekOrderStatus),
      ) &&
      (data.weekOrder === null ||
        (isRecord(data.weekOrder) &&
          nullableQuantity(data.weekOrder.period) &&
          (data.weekOrder.finalClaimed === null ||
            typeof data.weekOrder.finalClaimed === "boolean") &&
          (data.weekOrder.rewards === null ||
            (Array.isArray(data.weekOrder.rewards) &&
              data.weekOrder.rewards.every(integer))) &&
          (data.weekOrder.materials === null ||
            records(data.weekOrder.materials)))) &&
      (data.heroStarStatus === undefined ||
        (["inactive", "unknown", "failed", "fresh"].includes(
          String(data.heroStarStatus),
        ) &&
          (data.heroStar === null ||
            (isRecord(data.heroStar) &&
              nullableQuantity(data.heroStar.period) &&
              nullableInteger(data.heroStar.claimedStage) &&
              (data.heroStar.expiresAt === undefined ||
                nullableInteger(data.heroStar.expiresAt)) &&
              (data.heroStar.heroes === null ||
                (records(data.heroStar.heroes) &&
                  data.heroStar.heroes.length === 2 &&
                  data.heroStar.heroes.every(
                    (hero) =>
                      typeof hero.id === "string" &&
                      typeof hero.name === "string" &&
                      typeof hero.owned === "boolean" &&
                      nullableInteger(hero.star),
                  ))) &&
              (data.heroStar.next === null ||
                (isRecord(data.heroStar.next) &&
                  integer(data.heroStar.next.stage) &&
                  Array.isArray(data.heroStar.next.stars) &&
                  data.heroStar.next.stars.length === 2 &&
                  data.heroStar.next.stars.every(integer))))))) &&
      ["inactive", "unknown", "failed", "fresh"].includes(
        String(data.lotteryStatus),
      ) &&
      (data.lottery === null ||
        (isRecord(data.lottery) &&
          nullableQuantity(data.lottery.period) &&
          nullableInteger(data.lottery.times) &&
          nullableInteger(data.lottery.claimedStage)))
    );
  if (id === "guild") {
    const status = (value: unknown) =>
      ["fresh", "unsupported", "failed", "not_applicable"].includes(
        String(value),
      );
    const member = data.membership === "member";
    const shipStatus = (value: unknown) =>
      status(value) || value === "locked" || value === "inactive";
    const assetsValid = (value: unknown) =>
      value === null ||
      (records(value) &&
        value.length <= 100 &&
        value.every(
          (item) =>
            identifier(item.id) &&
            typeof item.name === "string" &&
            nullableQuantity(item.quantity) &&
            nullableInteger(item.type),
        ));
    const cabinsValid = (row: Record<string, unknown>) => {
      if (row.cabins === null)
        return row.cabinCount === null && row.occupiedCount === null;
      return (
        records(row.cabins) &&
        row.cabins.length <= 50 &&
        row.cabinCount === row.cabins.length &&
        new Set(row.cabins.map((cabin) => cabin.id)).size ===
          row.cabins.length &&
        row.cabins.every(
          (cabin) =>
            integer(cabin.id) &&
            cabin.id > 0 &&
            (cabin.occupied === null || typeof cabin.occupied === "boolean") &&
            assetsValid(cabin.requirements),
        ) &&
        (row.occupiedCount === null ||
          (row.cabins.every((cabin) => typeof cabin.occupied === "boolean") &&
            row.occupiedCount ===
              row.cabins.filter((cabin) => cabin.occupied === true).length))
      );
    };
    const shipsValid = (value: unknown) =>
      records(value) &&
      value.length <= 200 &&
      new Set(value.map((row) => row.shipId)).size === value.length &&
      value.every(
        (row) =>
          integer(row.shipId) &&
          row.shipId > 0 &&
          nullableInteger(row.type) &&
          nullableInteger(row.state) &&
          nullableQuantity(row.preparedEndTime) &&
          nullableQuantity(row.arrivalTime) &&
          nullableInteger(row.cabinCount) &&
          nullableInteger(row.occupiedCount) &&
          cabinsValid(row) &&
          assetsValid(row.rewards),
      );
    return (
      (member
        ? exactId(data.guildId)
        : data.membership === "not_joined" && data.guildId === "0") &&
      nullableString(data.name) &&
      nullableInteger(data.level) &&
      nullableInteger(data.memberCount) &&
      nullableInteger(data.title) &&
      nullableInteger(data.welfareCount) &&
      (member ||
        (data.name === null &&
          data.level === null &&
          data.memberCount === null &&
          data.title === null &&
          data.welfareCount === null)) &&
      status(data.techStatus) &&
      status(data.stageStatus) &&
      status(data.aidStatus) &&
      status(data.memberAidStatus) &&
      shipStatus(data.shipStatus) &&
      (member
        ? [
            data.techStatus,
            data.stageStatus,
            data.aidStatus,
            data.memberAidStatus,
            data.shipStatus,
          ].every((value) => value !== "not_applicable")
        : [
            data.techStatus,
            data.stageStatus,
            data.aidStatus,
            data.memberAidStatus,
            data.shipStatus,
          ].every((value) => value === "not_applicable")) &&
      (data.techStatus === "fresh"
        ? records(data.technologies) &&
          new Set(data.technologies.map((item) => item.id)).size ===
            data.technologies.length &&
          data.technologies.every(
            (item) =>
              integer(item.id) &&
              item.id > 0 &&
              typeof item.name === "string" &&
              nullableInteger(item.level),
          )
        : data.technologies === null) &&
      (data.stageStatus === "fresh"
        ? integer(data.stage)
        : data.stage === null) &&
      (data.aidStatus === "fresh"
        ? records(data.myAids) &&
          new Set(data.myAids.map((item) => item.id)).size ===
            data.myAids.length &&
          data.myAids.every(
            (item) =>
              exactId(item.id) &&
              identifier(item.itemId) &&
              typeof item.name === "string" &&
              nullableQuantity(item.endTime) &&
              (item.ready === null || typeof item.ready === "boolean"),
          )
        : data.myAids === null) &&
      (data.memberAidStatus === "fresh"
        ? records(data.memberAids) &&
          new Set(data.memberAids.map((item) => item.id)).size ===
            data.memberAids.length &&
          data.memberAids.every(
            (item) =>
              exactId(item.id) &&
              identifier(item.itemId) &&
              typeof item.name === "string" &&
              nullableString(item.requester) &&
              (item.isSelf === null || typeof item.isSelf === "boolean") &&
              nullableQuantity(item.askTime) &&
              nullableQuantity(item.endTime),
          )
        : data.memberAids === null) &&
      (data.shipStatus === "fresh"
        ? integer(data.shipPeriod) &&
          data.shipPeriod > 0 &&
          shipsValid(data.ships) &&
          shipsValid(data.ownShips)
        : data.shipStatus === "inactive"
          ? data.shipPeriod === 0 &&
            data.ships === null &&
            data.ownShips === null
          : data.shipPeriod === null &&
            data.ships === null &&
            data.ownShips === null)
    );
  }
  if (id === "rewards")
    return (
      records(data.tasks) &&
      data.tasks.every(
        (task) =>
          integer(task.id) &&
          typeof task.title === "string" &&
          nullableInteger(task.progress) &&
          nullableInteger(task.target) &&
          (task.claimed === null || typeof task.claimed === "boolean"),
      ) &&
      nullableInteger(data.dailyActivity) &&
      nullableInteger(data.weeklyActivity) &&
      (data.dailyClaimed === null ||
        (Array.isArray(data.dailyClaimed) &&
          data.dailyClaimed.every(integer))) &&
      (data.weeklyClaimed === null ||
        (Array.isArray(data.weeklyClaimed) &&
          data.weeklyClaimed.every(integer))) &&
      nullableQuantity(data.dailyResetTime)
    );
  if (id === "inventory")
    return (
      data.reservationStatus === "not_included" &&
      records(data.items) &&
      records(data.resources) &&
      data.items.every(
        (item) =>
          identifier(item.itemId) &&
          typeof item.name === "string" &&
          quantity(item.quantity),
      ) &&
      data.resources.every(
        (item) =>
          identifier(item.res) &&
          typeof item.name === "string" &&
          quantity(item.quantity),
      )
    );
  const mainline = data.mainline,
    task = data.mainTask;
  return (
    isRecord(mainline) &&
    nullableInteger(mainline.stage) &&
    mainline.source === "session" &&
    timestamp(mainline.observedAt) &&
    (task === null ||
      (isRecord(task) &&
        identifier(task.taskId) &&
        nullableQuantity(task.progress) &&
        task.source === "game" &&
        timestamp(task.readAt))) &&
    ["fresh", "locked", "unsupported"].includes(String(data.trialsStatus)) &&
    reasonValid(data.trialsReason) &&
    records(data.trials) &&
    data.trials.every(
      (trial) =>
        integer(trial.raidId) &&
        typeof trial.name === "string" &&
        ["fresh", "locked", "unsupported"].includes(String(trial.status)) &&
        reasonValid(trial.reason) &&
        nullableInteger(trial.passedStage) &&
        nullableInteger(trial.buySweepTimes) &&
        nullableInteger(trial.sweepTimes) &&
        timestamp(trial.readAt),
    )
  );
}
function groupValid(value: unknown, id: ProfileGroupId): boolean {
  if (
    !isRecord(value) ||
    typeof value.status !== "string" ||
    !statuses.has(value.status) ||
    !reasonValid(value.reason) ||
    !(value.data === null || isRecord(value.data)) ||
    !timestamp(value.readAt) ||
    !timestamp(value.expiresAt) ||
    !timestamp(value.attemptedAt) ||
    (isRecord(value.data) && !dataValid(id, value.data))
  )
    return false;
  if (
    value.status === "fresh" &&
    (value.data === null ||
      !isRecord(value.source) ||
      !integer(value.readAt) ||
      !integer(value.expiresAt) ||
      value.expiresAt <= value.readAt)
  )
    return false;
  const source = value.source;
  return (
    source === null ||
    (isRecord(source) &&
      ["session", "game", "mixed"].includes(String(source.kind)) &&
      Array.isArray(source.requests) &&
      source.requests.every((name) => typeof name === "string") &&
      timestamp(source.observedAt) &&
      timestamp(source.startedAt) &&
      timestamp(source.finishedAt))
  );
}
const groupIdsValid = (value: unknown): value is ProfileGroupId[] =>
  Array.isArray(value) &&
  value.length <= profileGroups.length &&
  new Set(value).size === value.length &&
  value.every((id) => profileGroups.includes(id));
function taskValid(value: unknown): value is ProfileTask | null {
  if (value !== null && isRecord(value)) {
    const groups = value.groups,
      completed = value.completedGroups;
    if (
      !groupIdsValid(groups) ||
      !groupIdsValid(completed) ||
      !completed.every((id) => groups.includes(id))
    )
      return false;
  }
  return (
    value === null ||
    (isRecord(value) &&
      typeof value.id === "string" &&
      ["pending", "running", "completed", "cancelled"].includes(
        String(value.status),
      ) &&
      groupIdsValid(value.groups) &&
      groupIdsValid(value.completedGroups) &&
      integer(value.completed) &&
      integer(value.total) &&
      value.completed === value.completedGroups.length &&
      value.total === value.groups.length &&
      value.completed <= value.total &&
      timestamp(value.startedAt) &&
      timestamp(value.finishedAt) &&
      reasonValid(value.reason))
  );
}

// HTTP payloads remain unknown until identity, generation, task and per-group metadata pass this boundary.
// Data is intentionally a record, not trusted JSX/HTML; individual viewers below read only known scalar fields.
export function parseAccountProfile(
  value: unknown,
  accountId: string,
): AccountProfile {
  const fail = () => {
    throw new Error("账号资料响应无效，请重新查看缓存；未执行写操作");
  };
  if (
    !isRecord(value) ||
    value.schemaVersion !== 1 ||
    !isRecord(value.account) ||
    value.account.id !== accountId ||
    !nullableString(value.account.label) ||
    typeof value.connected !== "boolean" ||
    typeof value.paused !== "boolean" ||
    typeof value.canRefresh !== "boolean" ||
    !reasonValid(value.reason) ||
    !(value.identity === null || identityValid(value.identity)) ||
    !isRecord(value.generation) ||
    !timestamp(value.generation.session) ||
    !nullableString(value.generation.identity) ||
    !integer(value.generation.config) ||
    !isRecord(value.config) ||
    !integer(value.config.generation) ||
    !nullableString(value.config.version) ||
    !timestamp(value.nextRefreshAt) ||
    !nullableString(value.taskId) ||
    !taskValid(value.task)
  )
    return fail();
  const snapshot = value.snapshot;
  if (snapshot !== null) {
    if (
      !isRecord(snapshot) ||
      typeof snapshot.id !== "string" ||
      !integer(snapshot.revision) ||
      snapshot.accountId !== accountId ||
      !(snapshot.identity === null || identityValid(snapshot.identity)) ||
      !timestamp(snapshot.sessionGeneration) ||
      !integer(snapshot.configGeneration) ||
      !nullableString(snapshot.configVersion) ||
      snapshot.atomic !== false ||
      !timestamp(snapshot.startedAt) ||
      !timestamp(snapshot.finishedAt) ||
      !isRecord(snapshot.groups) ||
      !profileGroups.every(
        (id) =>
          isRecord(snapshot.groups) && groupValid(snapshot.groups[id], id),
      )
    )
      return fail();
    if (
      identityValid(value.identity) &&
      identityValid(snapshot.identity) &&
      snapshot.identity.roleKey !== value.identity.roleKey
    )
      return fail();
    if (
      snapshot.identity === null &&
      Object.values(snapshot.groups).some(
        (group) => isRecord(group) && group.data !== null,
      )
    )
      return fail();
    const identityGroup = snapshot.groups.identity;
    if (
      identityValid(snapshot.identity) &&
      isRecord(identityGroup) &&
      isRecord(identityGroup.data) &&
      identityGroup.data.roleKey !== snapshot.identity.roleKey
    )
      return fail();
    if (
      Object.values(snapshot.groups).some(
        (group) => isRecord(group) && group.status === "fresh",
      ) &&
      (snapshot.sessionGeneration !== value.generation.session ||
        snapshot.configGeneration !== value.generation.config)
    )
      return fail();
  }
  if (
    identityValid(value.identity) &&
    value.generation.identity !== value.identity.roleKey
  )
    return fail();
  if (
    value.canRefresh &&
    (!value.connected || value.paused || !identityValid(value.identity))
  )
    return fail();
  if (isRecord(value.task) && value.taskId !== value.task.id) return fail();
  return value as unknown as AccountProfile;
}

export function profileStatus(
  group: ProfileGroup | undefined,
  now: number,
): ProfileStatus {
  if (!group) return "pending";
  return group.status === "fresh" &&
    (group.expiresAt === null || group.expiresAt <= now)
    ? "stale"
    : group.status;
}
export function profileTaskRunning(task: ProfileTask | null | undefined) {
  return task?.status === "pending" || task?.status === "running";
}
export const profileStatusNames: Record<ProfileStatus, string> = {
  fresh: "有效期内",
  stale: "已过期 / 来源较旧",
  locked: "未解锁",
  unsupported: "暂不支持",
  failed: "读取失败",
  pending: "未读取",
};
