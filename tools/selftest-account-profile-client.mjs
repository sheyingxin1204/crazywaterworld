import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import {
  createAccountProfile,
  PROFILE_READ_REQUESTS,
} from "../src/account-profile.mjs";
import { createDeclaredProtocol } from "./fixtures/declared-protocol.mjs";

// No accounts/server import, filesystem data root, socket, login or game write is needed.
const temporary = fs.mkdtempSync(
  path.join(fs.realpathSync(os.tmpdir()), "cw-profile-client-"),
);
const protocol = createDeclaredProtocol(
  Object.entries(PROFILE_READ_REQUESTS).flat(),
);
const uid = "9007199254740993";
let clock = 1_700_000_000_000;
const observedAt = clock - 100;
const requests = [];
const account = {
  id: "profile/a +中文",
  label: "契约验收",
  roleId: uid,
  login: { worldId: 0 },
};
const player = {
  playerId: uid,
  worldId: "12",
  guildId: 0,
  bornWorldId: null,
  nickname: "船长",
  level: 20,
  mainlineStage: 21,
  power: "9007199254740999",
  vip: { vipLevel: 0 },
};
const replies = {
  AllHeroRequest: {
    heroes: [
      {
        heroId: "captain",
        level: 20,
        star: 3,
        power: uid,
        skillLevels: [1, 0],
        skinId: 0,
      },
    ],
  },
  GetFormationRequest: {
    formation: {
      presetId: 1,
      petUid: "9007199254740997",
      heroPositions: [{ heroId: "captain", pos: { x: -1, y: 2 } }],
    },
  },
  MyFormationPresetRequest: { ids: [2] },
  AllItemRequest: { items: [{ itemId: "iron", num: uid }] },
  AllResourceRequest: { list: [{ res: 1, amount: "0" }] },
  MainTaskInfoRequest: { task: { taskId: 101, progress: uid } },
  AllAntiqueRequest: {
    antiques: [{ id: "test-antique", star: 2 }],
    suits: [{ id: 1, level: 3 }],
    masterLv: 4,
  },
  MyFleetsRequest: {
    fleets: [
      { buildingId: "1远征船", state: 1, durability: 100, maxDura: 200 },
    ],
  },
  DailyTaskInfoRequest: {
    dailyTask: [
      { id: 1001, progress: 3, targetProgress: 3, rewardClaimed: false },
    ],
    dailyActivity: 30,
    weeklyActivity: 50,
    dailyRewardClaimed: [1],
    weeklyRewardClaimed: [],
  },
  WeekInfoRequest: {
    activityTime: [
      { type: 2, period: 2, startTime: 1700000000, endTime: 1700100000 },
    ],
  },
  MuseumInfoRequest: { exploreStages: [{ stageId: 1, progress: 2 }] },
  OnWaterRequest: {
    building: [
      {
        buildingId: "1博物馆",
        level: 3,
        buildStartTime: 0,
        buildFinishTime: 0,
      },
    ],
  },
  BadgesRequest: {
    badge: [
      {
        uid: "9007199254741003",
        badgeId: "test-badge",
        level: 3,
        star: 1,
        exp: 4,
      },
    ],
  },
  EquipsRequest: {
    equip: [
      { uid: "9007199254741001", equipId: "test-gear", level: 3, star: 1 },
    ],
  },
  AllPetRequest: {
    pets: [{ uid: "9007199254740997", petId: "test-pet", level: 5, star: 2 }],
  },
  TrialRaidInfoRequest: {
    raid: { raidId: 2, passedStage: 2001, buySweepTimes: 0, sweepTimes: 1 },
  },
};
const client = {
  connected: true,
  protocol,
  async request(name, body, responseName) {
    assert(
      Object.hasOwn(PROFILE_READ_REQUESTS, name),
      "只能发送已核实纯读消息",
    );
    assert.equal(responseName, PROFILE_READ_REQUESTS[name]);
    requests.push({ name, body });
    clock += 10;
    return structuredClone(replies[name]);
  },
};
const session = { generation: 1, player, client, paused: false };
const config = {
  version: "fixture-v1",
  tables: {
    ModuleOpenCfg: {
      data: [
        { moduleId: "英雄装备", playerLevel: 16 },
        { moduleId: "英雄徽章", playerLevel: 16 },
        { moduleId: "世界", playerLevel: 20 },
        { moduleId: "藏品", playerLevel: 20 },
      ],
    },
    BuildingUnlockCfg: {
      data: [{ buildingType: "博物馆", buildingId: "1博物馆" }],
    },
    HeroCfg: {
      data: [
        {
          id: "captain",
          name: "船长",
          quality: "SR",
          career: "辅助",
          faction: "海洋",
        },
      ],
    },
    FormationHeroNumCfg: { data: [{ mainlineStage: 0, heroNum: 3 }] },
    TrialRaidCfg: { data: [{ raidId: 2, title: "已知试炼" }] },
    TrialRaidStageCfg: {
      data: [{ raidId: 2, stageId: 2001, stageLevel: 1, openLevel: 1 }],
    },
  },
  materialName: () => "铁矿",
  resourceName: () => "金币",
};
const service = createAccountProfile({
  now: () => clock,
  getContext: (id) =>
    id === account.id
      ? { account, session, protocol, config, playerObservedAt: observedAt }
      : {},
  schedule: async (_context, job) => job(),
});
let count = 0;
async function test(name, run) {
  await run();
  count++;
  console.log(`通过：${name}`);
}
try {
  const outfile = path.join(temporary, "client.mjs");
  await build({
    stdin: {
      contents: [
        'export * from "./src/ui/client/contracts/account-profile.ts";',
        'export * from "./src/ui/client/lib/api.ts";',
      ].join("\n"),
      resolveDir: path.resolve(import.meta.dirname, ".."),
    },
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    logLevel: "silent",
  });
  const {
    parseAccountProfile,
    profileStatus,
    profileTaskRunning,
    createAccountRequest,
    ApiError,
  } = await import(pathToFileURL(outfile));
  const parse = (value) => parseAccountProfile(value, account.id);
  const initial = service.get(account.id);
  await test("初次GET空快照与未连接/暂停缓存可解析，不假造身份资料", () => {
    assert.equal(parse(initial).snapshot.identity, null);
    for (const group of Object.values(initial.snapshot.groups)) {
      assert.equal(group.status, "pending");
      assert.equal(group.source, null);
      assert.equal(group.data, null);
    }
    client.connected = false;
    assert.equal(parse(service.get(account.id)).canRefresh, false);
    client.connected = true;
    session.paused = true;
    assert.equal(parse(service.get(account.id)).paused, true);
    session.paused = false;
    assert.equal(requests.length, 0);
    assert.throws(() => parse(service.get("missing")), /响应无效/);
  });
  let complete;
  await test("后端已接入资料投影可解析、精确UID/数量/0与原采集时间不失真", async () => {
    const accepted = service.refresh(account.id);
    assert.equal(accepted.statusCode, 202);
    assert.equal(profileTaskRunning(parse(accepted.body).task), true);
    await service.drain(account.id);
    complete = parse(service.get(account.id));
    assert.equal(complete.task.status, "completed");
    assert.equal(
      complete.task.completed,
      Object.keys(complete.snapshot.groups).length,
    );
    assert.equal(complete.identity.playerId, uid);
    assert.equal(complete.identity.loginWorldId, "0");
    assert.equal(complete.snapshot.groups.identity.readAt, observedAt);
    assert.equal(
      complete.snapshot.groups.inventory.data.items[0].quantity,
      uid,
    );
    assert.equal(
      complete.snapshot.groups.inventory.data.resources[0].quantity,
      "0",
    );
    assert.equal(
      complete.snapshot.groups.lineup.data.formation.petUid,
      "9007199254740997",
    );
    assert.equal(
      complete.snapshot.groups.progression.data.mainTask.progress,
      uid,
    );
    assert.equal(
      complete.snapshot.groups.progression.data.trials[0].passedStage,
      2001,
    );
    assert.equal(complete.snapshot.groups.identity.data.vipLevel, 0);
    assert.equal(requests.length, 17);
  });
  await test("拒绝跨账号、角色、代次、损坏任务和伪fresh，而不是默认为0", () => {
    const invalid = (mutate) => {
      const copy = structuredClone(complete);
      mutate(copy);
      assert.throws(() => parse(copy), /响应无效/);
    };
    invalid((v) => {
      v.account.id = "b";
    });
    invalid((v) => {
      v.snapshot.accountId = "b";
    });
    invalid((v) => {
      v.snapshot.identity.playerId = "2";
      v.snapshot.identity.roleKey = "2@12";
    });
    invalid((v) => {
      v.identity.playerId = Number(uid);
    });
    invalid((v) => {
      v.snapshot.sessionGeneration++;
    });
    invalid((v) => {
      v.snapshot.configGeneration++;
    });
    invalid((v) => {
      v.generation.identity = "2@12";
    });
    invalid((v) => {
      v.taskId = "other-task";
    });
    invalid((v) => {
      v.task.completed++;
    });
    invalid((v) => {
      v.task.completedGroups.push("identity");
    });
    invalid((v) => {
      v.snapshot.groups.identity.readAt = null;
    });
    invalid((v) => {
      v.snapshot.groups.identity.source = null;
    });
    invalid((v) => {
      v.snapshot.groups.identity.data.playerId = "2";
      v.snapshot.groups.identity.data.roleKey = "2@12";
    });
    const oldActivityCache = structuredClone(complete);
    delete oldActivityCache.snapshot.groups.activities.data.heroStarStatus;
    delete oldActivityCache.snapshot.groups.activities.data.heroStar;
    assert.doesNotThrow(() => parse(oldActivityCache), "旧活动缓存仍可读取");
    invalid((v) => {
      v.snapshot.groups.activities.data.heroStarStatus = "fresh";
      v.snapshot.groups.activities.data.heroStar = {
        period: "2",
        claimedStage: 1,
        heroes: [],
        next: { stage: 2, stars: [4, 5] },
      };
    });
    invalid((v) => {
      v.snapshot.groups.activities.data.heroStarStatus = "fresh";
      v.snapshot.groups.activities.data.heroStar = {
        period: "2",
        claimedStage: 1,
        heroes: null,
        next: { stage: 2, stars: [4, "5"] },
      };
    });
    invalid((v) => {
      delete v.snapshot.groups.inventory.data.items;
    });
    invalid((v) => {
      v.snapshot.groups.inventory.data.items[0].quantity = Number(uid);
    });
    invalid((v) => {
      v.snapshot.groups.heroes.data.count++;
    });
    invalid((v) => {
      v.snapshot.groups.guild.data.name = "旧联盟";
    });
    invalid((v) => {
      v.snapshot.groups.guild.data.guildId = "1001";
    });
    const member = structuredClone(complete);
    member.snapshot.groups.guild.data = {
      membership: "member",
      guildId: "1001",
      name: "测试联盟",
      level: 1,
      memberCount: 2,
      title: null,
      welfareCount: null,
      techStatus: "fresh",
      technologies: [{ id: 7, name: "科技", level: 1 }],
      stageStatus: "fresh",
      stage: 1,
      aidStatus: "fresh",
      myAids: [
        { id: "1", itemId: "iron", name: "铁矿", endTime: null, ready: null },
      ],
      memberAidStatus: "fresh",
      memberAids: [
        {
          id: "2",
          itemId: "iron",
          name: "铁矿",
          requester: "盟友",
          isSelf: false,
          askTime: null,
          endTime: null,
        },
      ],
      shipStatus: "fresh",
      shipPeriod: 3,
      ships: [
        {
          shipId: 1,
          type: 3,
          state: 1,
          preparedEndTime: null,
          arrivalTime: "0",
          cabinCount: 2,
          occupiedCount: 1,
          cabins: [
            {
              id: 1,
              occupied: false,
              requirements: [
                { id: "iron", name: "铁矿", quantity: "4", type: 0 },
              ],
            },
            { id: 2, occupied: true, requirements: null },
          ],
          rewards: [{ id: "iron", name: "铁矿", quantity: "3", type: 0 }],
        },
      ],
      ownShips: [],
    };
    assert.equal(parse(member).snapshot.groups.guild.data.guildId, "1001");
    const duplicateTech = structuredClone(member);
    duplicateTech.snapshot.groups.guild.data.technologies.push({
      id: 7,
      name: "科技",
      level: 2,
    });
    assert.throws(() => parse(duplicateTech), /响应无效/);
    const duplicateAid = structuredClone(member);
    duplicateAid.snapshot.groups.guild.data.myAids.push({
      id: "1",
      itemId: "iron",
      name: "铁矿",
      endTime: null,
      ready: false,
    });
    assert.throws(() => parse(duplicateAid), /响应无效/);
    const duplicateMember = structuredClone(member);
    duplicateMember.snapshot.groups.guild.data.memberAids.push({
      ...duplicateMember.snapshot.groups.guild.data.memberAids[0],
    });
    assert.throws(() => parse(duplicateMember), /响应无效/);
    const impossibleCabins = structuredClone(member);
    impossibleCabins.snapshot.groups.guild.data.ships[0].occupiedCount = 3;
    assert.throws(() => parse(impossibleCabins), /响应无效/);
    const duplicateCabin = structuredClone(member);
    duplicateCabin.snapshot.groups.guild.data.ships[0].cabins[1].id = 1;
    assert.throws(() => parse(duplicateCabin), /响应无效/);
    const mismatchedCabins = structuredClone(member);
    mismatchedCabins.snapshot.groups.guild.data.ships[0].cabins[0].occupied =
      null;
    assert.throws(() => parse(mismatchedCabins), /响应无效/);
    const duplicateShip = structuredClone(member);
    duplicateShip.snapshot.groups.guild.data.ships.push({
      ...duplicateShip.snapshot.groups.guild.data.ships[0],
    });
    assert.throws(() => parse(duplicateShip), /响应无效/);
    const falseInactive = structuredClone(member);
    falseInactive.snapshot.groups.guild.data.shipStatus = "inactive";
    assert.throws(() => parse(falseInactive), /响应无效/);
    invalid((v) => {
      v.snapshot.groups.guild.data.memberAidStatus = "fresh";
      v.snapshot.groups.guild.data.memberAids = [];
    });
    invalid((v) => {
      v.snapshot.atomic = true;
    });
    invalid((v) => {
      v.connected = false;
      v.canRefresh = true;
    });
  });
  await test("缓存TTL仅改变显示状态，失败旧值和未知时间不会伪fresh", () => {
    const before = requests.length;
    const group = complete.snapshot.groups.heroes;
    assert.equal(profileStatus(group, group.expiresAt - 1), "fresh");
    assert.equal(profileStatus(group, group.expiresAt), "stale");
    const failed = structuredClone(complete);
    failed.snapshot.groups.heroes.status = "failed";
    failed.snapshot.groups.heroes.reason = {
      code: "read_failed",
      message: "读取失败",
    };
    assert.equal(
      profileStatus(parse(failed).snapshot.groups.heroes, clock),
      "failed",
    );
    assert.equal(parse(failed).snapshot.groups.heroes.readAt, group.readAt);
    const unknown = structuredClone(complete);
    unknown.snapshot.groups.identity.status = "stale";
    unknown.snapshot.groups.identity.readAt = null;
    unknown.snapshot.groups.identity.expiresAt = null;
    unknown.snapshot.groups.identity.data.level = null;
    assert.equal(parse(unknown).snapshot.groups.identity.data.level, null);
    unknown.snapshot.groups.lineup.data.formation.petUid = null;
    assert.equal(
      parse(unknown).snapshot.groups.lineup.data.formation.petUid,
      null,
    );
    unknown.snapshot.groups.lineup.data.formation.petUid = "0";
    assert.equal(
      parse(unknown).snapshot.groups.lineup.data.formation.petUid,
      "0",
    );
    unknown.snapshot.groups.lineup.data.formation.petUid = 0;
    assert.throws(() => parse(unknown), /资料|无效|契约/);
    assert.equal(requests.length, before);
  });
  await test("带taskId的GET和POST严格绑定捕获账号，信号和错误不被重试", async () => {
    const calls = [];
    const transport = async (url, options) => {
      calls.push({ url: new URL(url, "http://fixture.invalid"), options });
      return new Response(JSON.stringify(complete), {
        headers: { "Content-Type": "application/json" },
      });
    };
    const request = createAccountRequest(account.id, transport);
    const controller = new AbortController();
    await request("/api/account-profile", { signal: controller.signal });
    await request(
      "/api/account-profile/refresh-status?taskId=id%2Fwith%20space&account=wrong&account=also-wrong",
      { signal: controller.signal },
    );
    await request("/api/account-profile/refresh", {
      method: "POST",
      body: JSON.stringify({ groups: ["heroes"] }),
      signal: controller.signal,
    });
    for (const call of calls) {
      assert.deepEqual(call.url.searchParams.getAll("account"), [account.id]);
      assert.equal(call.options.signal, controller.signal);
      assert.equal(call.options.credentials, "same-origin");
    }
    assert.equal(calls[1].url.searchParams.get("taskId"), "id/with space");
    assert.equal(calls[2].options.body, JSON.stringify({ groups: ["heroes"] }));
    let attempts = 0;
    const reject = createAccountRequest(account.id, async () => {
      attempts++;
      return new Response(JSON.stringify({ error: "账号已暂停" }), {
        status: 409,
      });
    });
    await assert.rejects(
      reject("/api/account-profile/refresh", { method: "POST" }),
      (error) =>
        error instanceof ApiError &&
        error.status === 409 &&
        error.message === "账号已暂停",
    );
    assert.equal(attempts, 1);
    assert.throws(() => createAccountRequest(""), /选择账号/);
    const aborted = createAccountRequest(account.id, async (_url, options) => {
      options.signal.throwIfAborted();
      assert.fail("应在传输前拒绝取消");
    });
    controller.abort();
    await assert.rejects(
      aborted("/api/account-profile", { signal: controller.signal }),
      { name: "AbortError" },
    );
  });
  console.log(`账号资料客户端契约 ${count}/${count} 通过`);
} finally {
  service.close();
  await service.drain(account.id);
  assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir()));
  fs.rmSync(temporary, { recursive: true, force: true });
}
