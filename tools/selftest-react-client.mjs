import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { build } from "esbuild";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-react-client-"));
process.env.CW_DATA_DIR = directory;
process.env.CW_CONFIG_PACK = path.join(directory, "config.json");
process.env.CW_RESOURCE_AUTO_UPDATE = "0";
fs.writeFileSync(process.env.CW_CONFIG_PACK, "[]");
const { saveStore, loadStore } = await import("../src/accounts.mjs");
const { createConsole } = await import("../src/server.mjs");
const { GameClient } = await import("../src/client.mjs");
let connections = 0;
GameClient.prototype.connect = async () => {
  connections++;
  throw new Error("测试禁止连接游戏");
};
saveStore({
  version: 1,
  activeId: "a",
  accounts: ["a", "b"].map((id) => ({
    id,
    label: `验收账号 ${id}`,
    url: "wss://fixture.invalid",
    login: {},
    automation: { enabled: false, autoStart: false, paused: true },
  })),
});
const app = createConsole({ port: 0, protocol: {} });
let passed = 0;
async function test(name, run) {
  await run();
  passed++;
  console.log(`通过：${name}`);
}

try {
  const outfile = path.join(directory, "client-contracts.mjs");
  await build({
    stdin: {
      contents:
        'export * from "./src/ui/client/contracts/login-settings.ts"; export * from "./src/ui/client/contracts/home.ts"; export * from "./src/ui/client/contracts/plan.ts"; export * from "./src/ui/client/contracts/daily-tasks.ts"; export * from "./src/ui/client/lib/api.ts"; export * from "./src/ui/client/lib/time.ts";',
      resolveDir: path.resolve(import.meta.dirname, ".."),
    },
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    logLevel: "silent",
  });
  const {
    parseLoginSettings,
    parseDailyTasks,
    dailyCounts,
    dailyStatus,
    toDraft,
    validateDraft,
    createAccountApi,
    ApiError,
    formatGameTime,
    selectedActions,
    concreteActions,
    reason,
    blockedTarget,
    status,
    rewardPlan,
    applyChoices,
    describePlanChanges,
    choicesMatch,
    planSelected,
    snapshot,
  } = await import(pathToFileURL(outfile).href);
  await test("日常达标、已领与待确认分别统计，不把零钻石招募当成免费", () => {
    const tasks = parseDailyTasks({
      tasks: [
        {
          task: { id: 1, title: "待领奖", progress: 1, targetProgress: 1 },
          manual: { token: "a", ruby: 0, label: "领取" },
        },
        {
          task: {
            id: 2,
            title: "已领奖",
            progress: 1,
            targetProgress: 1,
            rewardClaimed: true,
          },
          manual: {},
        },
        {
          task: { id: 3, title: "结果待核对", progress: 1, targetProgress: 1 },
          manual: { reason: "上次操作结果待确认，请稍后刷新" },
        },
        {
          task: {
            id: 4,
            title: "招募",
            desc: "持有招募券后执行",
            progress: 0,
            targetProgress: 1,
          },
          manual: { token: "b", ruby: 0, label: "完成此项" },
          actions: [{ note: "招募", cost: "消耗招募券 ×1" }],
        },
      ],
    });
    assert.deepEqual(dailyCounts(tasks), {
      reached: 3,
      claimed: 1,
      unclaimed: 2,
      claimable: 1,
    });
    assert.deepEqual(tasks.map(dailyStatus), [
      "达标未领",
      "已领取",
      "结果待确认",
      "可执行",
    ]);
    assert.deepEqual(tasks[3].costs, ["消耗招募券 ×1"]);
    assert.equal(tasks[3].condition, "持有招募券后执行");
    assert.throws(() =>
      parseDailyTasks({
        tasks: [
          {
            task: { id: 1, title: "异常", targetProgress: 1, progress: -1 },
            manual: {},
          },
        ],
      }),
    );
  });
  await test("首页区分已选动作和总开关，逐级定位受限任务", async () => {
    const { defaultSettings } = await import("../src/automation-settings.mjs");
    const { automationControlView } = await import(
      "../src/automation-controls.mjs"
    );
    const saved = defaultSettings();
    saved.building.collect = true;
    for (const [base, building, target] of [
      [false, false, "loop.world"],
      [true, false, "building.enabled"],
      [false, true, "loop.world"],
      [true, true, undefined],
    ]) {
      saved.loop.world = base;
      saved.building.enabled = building;
      const controls = automationControlView(saved).filter((item) =>
        ["loop.world", "building.enabled", "building.collect"].includes(
          item.key,
        ),
      );
      controls.find((item) => item.key === "building.enabled").observation = {
        text: "分组控制，具体动作状态见下方子项",
      };
      const actions = selectedActions(controls);
      assert.equal(actions.length, 1);
      assert.equal(status(actions[0]), target ? "需处理" : "未检查");
      assert.equal(
        blockedTarget(actions[0], controls),
        target ?? "building.collect",
      );
      assert.equal(saved.building.collect, true);
    }
  });

  await test("报告动作按键去重，关闭开关也不隐藏未确认结果", () => {
    const task = {
      key: "gift",
      label: "奖励",
      enabled: true,
      observation: { state: "waiting", text: "等待" },
    };
    const pending = {
      key: "mail",
      label: "邮件",
      enabled: false,
      blockedBy: ["总控"],
      observation: { state: "pending", text: "回执待核对" },
    };
    const controls = [
      task,
      { ...task },
      pending,
      {
        key: "gate",
        label: "总控",
        enabled: true,
        group: "总控制",
        observation: { state: "pending" },
      },
    ];
    assert.equal(concreteActions(controls).length, 2);
    assert.equal(selectedActions(controls).length, 1);
    assert.equal(status(pending), "待确认");
    assert.equal(reason(pending), "回执待核对");
  });
  await test("首页不把等待和执行失败的任务标成就绪", () => {
    const sample = ["waiting", "pending", "error", "ok"].map((state) => ({
      key: state,
      label: state,
      enabled: true,
      observation: { state, text: state },
    }));
    assert.deepEqual(selectedActions(sample).map(status), [
      "等待中",
      "待确认",
      "需处理",
      "最近成功",
    ]);
    assert.deepEqual(selectedActions([]), []);
  });
  await test("计划预览区分动作与总控，保留全部变更和原参数", () => {
    const source = {
      settings: {
        dailies: { enabled: false, claimGift: false },
        schedule: {},
        activityAutomation: { festivalGifts: true },
        tasks: { main: false },
        heroes: { enabled: false },
        loop: { heroes: true },
        resources: { diamondDailyLimit: 125 },
        orders: ["甲", "乙"],
      },
      revision: 1,
      baseRevision: "base",
      mappedTasks: [],
      names: {},
    };
    const tasks = [
      {
        key: "dailies.enabled",
        label: "每日总控",
        enabled: false,
        group: "总控制",
      },
      {
        key: "dailies.claimGift",
        label: "赠礼",
        enabled: false,
        gates: ["dailies.enabled"],
      },
      {
        key: "heroes.enabled",
        label: "英雄总控",
        enabled: false,
        group: "总控制",
        fields: ["heroes.enabled", "loop.heroes"],
      },
    ];
    const patch = {
      "dailies.enabled": true,
      "dailies.claimGift": true,
      "activityAutomation.festivalGifts": false,
      "tasks.main": true,
      "loop.heroes": false,
    };
    const original = structuredClone(source),
      review = describePlanChanges(source, patch, tasks);
    assert.equal(review.opened.length, 1);
    assert.equal(review.opened[0].key, "dailies.claimGift");
    assert.equal(review.enabled, 1);
    assert.equal(review.fields.length, 5);
    assert.equal(review.adjusted.length, 1);
    assert(
      review.rows.some((row) => row.label.includes("每日免费礼包") && row.gate),
    );
    const applied = applyChoices(source, patch);
    assert.equal(applied.settings.resources.diamondDailyLimit, 125);
    assert.deepEqual(applied.settings.orders, ["甲", "乙"]);
    assert.deepEqual(source, original);
    const saved = { ...source, settings: applied.settings };
    assert(choicesMatch(saved, patch));
    assert(!choicesMatch(source, patch));
    assert(planSelected(source, patch, tasks[1]));
  });
  await test("免费方案拒绝异常配置，保留用户参数与登录策略，舰队加速需先处理", async () => {
    const { defaultSettings, settingsUiRules, validateSettings } = await import(
      "../src/automation-settings.mjs"
    );
    const { automationControlView } = await import(
      "../src/automation-controls.mjs"
    );
    const settings = defaultSettings();
    settings.resources.allowDiamonds = true;
    settings.schedule.seasonChest = true;
    settings.building.upgrade = true;
    settings.treasure.enabled = true;
    settings.treasure.fleetIds = ["1远征船"];
    const source = snapshot({
      settings,
      baseRevision: "abc",
      revision: 1,
      rules: settingsUiRules(),
    });
    const c = automationControlView(settings);
    const original = structuredClone(settings);
    assert.throws(() => rewardPlan(source, []));
    assert.throws(() =>
      applyChoices(source, { "constructor.prototype": false }),
    );
    const patched = applyChoices(source, rewardPlan(source, c));
    assert.deepEqual(original, settings);
    assert.deepEqual(
      patched.settings.treasure.fleetIds,
      settings.treasure.fleetIds,
    );
    assert.deepEqual(patched.settings.login, original.login);
    assert.equal(patched.settings.resources.allowDiamonds, false);
    assert.equal(patched.settings.schedule.seasonChest, false);
    const valid = validateSettings(patched.settings);
    assert.deepEqual(
      automationControlView(valid)
        .filter((x) => x.enabled)
        .map((x) => x.key)
        .sort(),
      [
        "dailies.enabled",
        "dailies.claimGift",
        "dailies.claimTasks",
        "dailies.claimDailyChest",
        "dailies.claimWeeklyChest",
      ].sort(),
    );
    settings.fleetSpeed.fleets[0].march = true;
    assert.throws(() => rewardPlan(source, c), /加速/);
  });
  const base = await app.listen();
  const transport = (url, options) => fetch(new URL(url, base), options);
  const first = createAccountApi("a", transport);
  const second = createAccountApi("b", transport);
  const read = (client) => client.load(new AbortController().signal);
  const initial = await read(first);

  await test("接口契约读取服务器默认值，并拒绝缺字段或错误类型", () => {
    assert.equal(initial.settings.baseDelaySeconds, 900);
    assert.equal(initial.revision, 0);
    for (const payload of [
      null,
      {},
      { ...initial, revision: -1 },
      { ...initial, settings: { ...initial.settings, maxRetries: "5" } },
      { ...initial, settings: { ...initial.settings, deep: null } },
    ]) {
      assert.throws(() => parseLoginSettings(payload), /响应格式无效/);
    }
  });

  await test("数字留空、越界、小数和无效时间均在发送前被拒绝", () => {
    const draft = toDraft(initial.settings);
    assert.deepEqual(validateDraft(draft), {
      settings: initial.settings,
      fields: {},
    });
    const invalid = {
      ...draft,
      jitterSeconds: "",
      baseDelaySeconds: "0",
      maxRetries: "1.5",
      deep: { ...draft.deep, start: "25:00", delaySeconds: "86401" },
    };
    assert.deepEqual(Object.keys(validateDraft(invalid).fields).sort(), [
      "baseDelaySeconds",
      "deep.delaySeconds",
      "deep.start",
      "jitterSeconds",
      "maxRetries",
    ]);
  });

  await test("请求绑定明确账号，切换服务端默认账号也不能串写", async () => {
    const store = loadStore();
    store.activeId = "b";
    saveStore(store);
    const saved = await first.save(
      { ...initial.settings, baseDelaySeconds: 1234 },
      initial.revision,
    );
    assert.equal(saved.settings.baseDelaySeconds, 1234);
    assert.equal((await read(second)).settings.baseDelaySeconds, 900);
    assert.equal((await read(first)).revision, saved.revision);
    await assert.rejects(
      first.save(initial.settings, initial.revision),
      (error) => error instanceof ApiError && !!error.fields.revision,
    );
    assert.equal((await read(first)).settings.baseDelaySeconds, 1234);
  });

  await test("未确认的保存失败只发送一次，读取取消信号传给 fetch", async () => {
    let calls = 0;
    const failing = createAccountApi("a", async () => {
      calls++;
      throw new Error("响应丢失");
    });
    await assert.rejects(failing.save(initial.settings, 0), /响应丢失/);
    assert.equal(calls, 1);
    const controller = new AbortController();
    controller.abort();
    let seen;
    const aborted = createAccountApi("a", async (_url, options) => {
      seen = options.signal;
      assert.equal(
        new Headers(options.headers).has("X-CW-Console-Version"),
        false,
        "Node 调用没有页面时不伪造版本",
      );
      options.signal.throwIfAborted();
    });
    await assert.rejects(
      aborted.load(controller.signal),
      (error) => error.name === "AbortError",
    );
    assert.equal(seen, controller.signal);
    assert.throws(() => createAccountApi(""), /选择账号/);
  });

  let browserModuleSequence = 0;
  async function withBrowserApi(version, bridge, run) {
    const documentDescriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      "document",
    );
    const windowDescriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      "window",
    );
    let metaVersion = version;
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: {
        querySelector(selector) {
          assert.equal(selector, 'meta[name="cw-console-version"]');
          return { getAttribute: () => metaVersion };
        },
      },
    });
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { cwConsoleVersion: bridge },
    });
    try {
      const browserApi = await import(
        `${pathToFileURL(outfile).href}?version-test=${++browserModuleSequence}`
      );
      await run(browserApi, (value) => {
        metaVersion = value;
      });
    } finally {
      if (documentDescriptor)
        Object.defineProperty(globalThis, "document", documentDescriptor);
      else delete globalThis.document;
      if (windowDescriptor)
        Object.defineProperty(globalThis, "window", windowDescriptor);
      else delete globalThis.window;
    }
  }

  await test("React API冻结初始页面版本，读取和保存均携带；新版响应不能套用旧界面", async () => {
    await withBrowserApi(
      "page-a",
      undefined,
      async (browserApi, changeMeta) => {
        let replyVersion = "page-a";
        const requests = [];
        const transport = async (_url, options) => {
          requests.push(options);
          return new Response(
            replyVersion === "page-b" ? "not-json" : JSON.stringify(initial),
            {
              headers: { "X-CW-Console-Version": replyVersion },
            },
          );
        };
        const client = browserApi.createAccountApi("a", transport);
        await read(client);
        changeMeta("page-b");
        await browserApi
          .createAccountApi("a", transport)
          .save(initial.settings, 0);
        assert.deepEqual(
          requests.map((request) =>
            request.headers.get("X-CW-Console-Version"),
          ),
          ["page-a", "page-a"],
        );
        replyVersion = "page-b";
        await assert.rejects(
          read(client),
          (error) =>
            error instanceof browserApi.ApiError &&
            error.status === 409 &&
            !!error.fields.revision,
        );
        assert.equal(requests[2].headers.get("X-CW-Console-Version"), "page-a");
        await assert.rejects(
          browserApi.createAccountApi("a", transport).save(initial.settings, 0),
          /页面已过期/,
        );
        assert.equal(
          requests.length,
          3,
          "已知过期后新建客户端也不能再发保存请求",
        );
      },
    );
  });

  await test("缺少版本响应头的409仍通知全局过期保护，且不重试保存", async () => {
    let stale = false,
      rejections = 0,
      calls = 0;
    const bridge = {
      version: "page-a",
      isStale: () => stale,
      observe() {},
      reject() {
        stale = true;
        rejections++;
      },
    };
    await withBrowserApi("page-a", bridge, async (browserApi) => {
      const client = browserApi.createAccountApi("a", async (_url, options) => {
        calls++;
        assert.equal(options.headers.get("X-CW-Console-Version"), "page-a");
        return new Response(
          JSON.stringify({
            code: "CLIENT_VERSION_MISMATCH",
            error: "请刷新页面",
            fields: { revision: "请刷新页面" },
          }),
          { status: 409 },
        );
      });
      const settings = structuredClone(initial.settings),
        before = structuredClone(settings);
      await assert.rejects(
        client.save(settings, 0),
        (error) =>
          error instanceof browserApi.ApiError && !!error.fields.revision,
      );
      assert.deepEqual(settings, before);
      assert.equal(rejections, 1);
      assert.equal(calls, 1);
      await assert.rejects(client.save(settings, 0), /页面已过期/);
      assert.equal(calls, 1, "版本拒绝不能自动重发或沿用新版本继续保存");
    });
  });

  await test("全局已发现版本更新时阻止保存，已在途的成功响应也不清除草稿", async () => {
    let stale = false,
      calls = 0,
      complete;
    const bridge = {
      version: "page-a",
      isStale: () => stale,
      observe() {},
      reject() {
        stale = true;
      },
    };
    await withBrowserApi("page-a", bridge, async (browserApi) => {
      const client = browserApi.createAccountApi("a", async () => {
        calls++;
        return new Promise((resolve) => {
          complete = resolve;
        });
      });
      let applied = false;
      const pending = client.save(initial.settings, 0).then((value) => {
        applied = true;
        return value;
      });
      stale = true;
      complete(
        new Response(JSON.stringify(initial), {
          headers: { "X-CW-Console-Version": "page-a" },
        }),
      );
      await assert.rejects(
        pending,
        (error) => error instanceof browserApi.ApiError && error.status === 409,
      );
      assert.equal(applied, false, "旧页面不能接纳晚到保存结果并覆盖其草稿");
      await assert.rejects(
        browserApi
          .createAccountApi("b", async () => {
            calls++;
          })
          .save(initial.settings, 0),
        /页面已过期/,
      );
      assert.equal(calls, 1);
    });
  });

  await test("Day.js 展示使用北京时间，跨日与无效日期结果明确", () => {
    assert.equal(formatGameTime("2026-11-17T15:59:59Z"), "2026-11-17 23:59:59");
    assert.equal(formatGameTime("2026-11-17T16:00:00Z"), "2026-11-18 00:00:00");
    assert.equal(
      formatGameTime(Date.UTC(2026, 10, 17, 16)),
      "2026-11-18 00:00:00",
    );
    for (const value of [null, undefined, "", "invalid"])
      assert.equal(formatGameTime(value), "");
  });

  function raw(url, headers = {}, method = "GET") {
    return new Promise((resolve, reject) => {
      const req = http.request(
        new URL(url, base),
        { headers, method },
        (res) => {
          const parts = [];
          res.on("data", (part) => parts.push(part));
          res.on("end", () =>
            resolve({
              status: res.statusCode,
              headers: res.headers,
              body: Buffer.concat(parts),
            }),
          );
        },
      );
      req.on("error", reject);
      req.end();
    });
  }
  await test("客户端入口支持 gzip、ETag 和 HEAD，入口与哈希资源分别缓存", async () => {
    const entry = await raw("/ui/console-client.js");
    assert.equal(entry.status, 200);
    assert.match(entry.headers["content-type"], /javascript/);
    assert.equal(entry.headers["cache-control"], "no-cache");
    assert.equal(entry.headers["x-content-type-options"], "nosniff");
    const zipped = await raw("/ui/console-client.js", {
      "accept-encoding": "gzip",
    });
    assert.deepEqual(gunzipSync(zipped.body), entry.body);
    assert(zipped.body.length < 4096, "首屏入口 gzip 不超过 4 KiB");
    assert.equal(
      (
        await raw("/ui/console-client.js", {
          "if-none-match": entry.headers.etag,
        })
      ).status,
      304,
    );
    assert.equal(
      (await raw("/ui/console-client.js", {}, "HEAD")).body.length,
      0,
    );
    const chunks = fs.readdirSync(
      new URL("../src/ui/dist/client/chunks/", import.meta.url),
    );
    for (const name of chunks) {
      const result = await raw(`/ui/chunks/${name}`);
      assert.equal(result.status, 200);
      assert.match(result.headers["cache-control"], /immutable/);
      assert(
        gzipSync(result.body).length < 115 * 1024,
        "首张 React 页面 gzip 不超过 115 KiB",
      );
    }
    console.log(
      `入口 gzip ${zipped.body.length} bytes，按需页面 ${chunks.length} 个 JS 分块`,
    );
  });

  await test("静态资源仅允许生成文件，源码、凭证路径与未知资源不可读取", async () => {
    for (const name of [
      "/ui/missing.js",
      "/ui/data/accounts.json",
      "/ui/src/server.mjs",
      "/ui/..%2f..%2fdata/accounts.json",
    ]) {
      assert.equal((await raw(name)).status, 404, name);
    }
    assert.equal((await raw("/ui/console-client.js", {}, "POST")).status, 404);
    const page = await raw("/");
    assert.match(
      page.body.toString(),
      /type="module" src="\/ui\/console-client\.js"/,
    );
    assert.doesNotMatch(page.body.toString(), /function loginSettingsRead/);
    assert.equal(connections, 0);
  });
  console.log(`React 客户端离线测试 ${passed}/${passed} 通过`);
} finally {
  app.server.closeAllConnections();
  await app.close();
  fs.rmSync(directory, { recursive: true, force: true });
}
