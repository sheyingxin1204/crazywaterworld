import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-react-browser-"));
process.env.CW_DATA_DIR = directory;
process.env.CW_CONFIG_PACK = path.join(directory, "config.json");
process.env.CW_RESOURCE_AUTO_UPDATE = "0";
fs.writeFileSync(process.env.CW_CONFIG_PACK, "[]");
const { saveStore } = await import("../src/accounts.mjs");
const { saveAutomationSettings, loadAutomationSettings } = await import(
  "../src/automation-settings.mjs"
);
const { createConsole } = await import("../src/server.mjs");
const { GameClient } = await import("../src/client.mjs");
let connections = 0;
GameClient.prototype.connect = async () => {
  connections++;
  throw new Error("验收禁止连接真实游戏");
};
saveStore({
  version: 1,
  activeId: "a",
  accounts: ["a", "b"].map((id) => ({
    id,
    label: `重构验收账号 ${id}`,
    lastSeen: {
      nickname: "同名船长",
      worldId: id === "a" ? 1 : 2,
      worldName: id === "a" ? "海岛1服" : "海岛2服",
    },
    url: "wss://fixture.invalid",
    login: {},
    automation: { enabled: false, autoStart: false, paused: true },
  })),
});
const output = path.resolve("output/react-client");
fs.mkdirSync(output, { recursive: true });
const app = createConsole({ port: 0, protocol: {} });
let browser;
let passed = 0;
const errors = [];
async function test(name, work) {
  await work();
  passed++;
  console.log(`通过：${name}`);
}
function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

try {
  const base = await app.listen();
  const executablePath = [
    process.env.CW_BROWSER_TEST_EXECUTABLE,
    chromium.executablePath(),
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  ].find((file) => file && fs.existsSync(file));
  assert(
    executablePath,
    "未找到浏览器；可设置 CW_BROWSER_TEST_EXECUTABLE 或运行 npx playwright-core install chromium",
  );
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1080 },
  });
  page.setDefaultTimeout(10000);
  page.on("pageerror", (error) => errors.push(error.message));
  const requests = [];
  page.on("request", (request) =>
    requests.push({ url: request.url(), method: request.method() }),
  );
  const posts = () =>
    requests.filter(
      (row) => row.url.includes("/api/login-settings") && row.method === "POST",
    ).length;
  const saved = () =>
    page
      .locator("#login-settings-state")
      .filter({ hasText: /设置已保存|使用默认设置/ })
      .waitFor();
  async function closeSettings() {
    if (await page.locator("#account-login-dialog").isVisible()) {
      await page.locator("#account-login-close").click();
      await page.locator("#account-login-dialog").waitFor({ state: "hidden" });
    }
  }
  async function openSettings(id) {
    await closeSettings();
    await page.locator('#tabs [data-tab="account"]').click();
    await page
      .locator("#accounts .account-card")
      .filter({ hasText: `重构验收账号 ${id}` })
      .locator('[data-account-action="login-settings"]')
      .click();
    await page
      .locator("#account-login-title")
      .filter({ hasText: `重构验收账号 ${id}` })
      .waitFor();
    await page
      .locator(`[data-react-page="login-settings"][data-account="${id}"]`)
      .waitFor();
    assert.match(
      await page.locator("#account-login-scope").innerText(),
      id === "a"
        ? /当前账号.*同名船长.*海岛1服/
        : /后台账号.*同名船长.*海岛2服/,
    );
  }

  await test("首页展示暂停状态，登录表单仍按需加载", async () => {
    await page.goto(base);
    await page
      .locator("#account-picker-title")
      .filter({ hasText: "重构验收账号 a" })
      .waitFor();
    await page.locator("#home-root").getByText("今日任务").waitFor();
    await page.locator("#home-profile").getByText("已暂停").waitFor();
    assert(await page.locator("#account-pause").isVisible());
    assert.equal(await page.locator("#loop-toggle").isVisible(), false);
    assert.equal(
      requests.filter((row) => row.url.includes("/api/dailies")).length,
      0,
    );
    assert.equal(
      requests.filter((row) => row.url.includes("/ui/chunks/home-")).length,
      1,
    );
    assert.equal(
      requests.filter((row) => row.url.includes("/ui/chunks/login-settings-"))
        .length,
      0,
    );
    assert.equal(
      requests.filter((row) => row.url.includes("/api/login-settings")).length,
      0,
    );
    assert.equal(
      await page.locator('#tabs [data-tab="login-settings"]').count(),
      0,
    );
    await page.locator('#tabs [data-tab="account"]').click();
    await page.locator("#accounts .account-card").first().waitFor();
    assert.equal(
      await page
        .locator('#accounts [data-account-action="login-settings"]')
        .count(),
      2,
    );
    assert.equal(
      requests.filter((row) => row.url.includes("/ui/chunks/login-settings-"))
        .length,
      0,
    );
    assert.equal(
      requests.filter((row) => row.url.includes("/api/login-settings")).length,
      0,
    );
    await openSettings("a");
    await saved();
    assert.equal(
      await page.locator('[data-react-page="login-settings"]').count(),
      1,
    );
    assert.equal(
      await page.locator("#login-reconnect-delay").inputValue(),
      "900",
    );
    assert.equal(
      requests.filter((row) => row.url.includes("/ui/chunks/login-settings-"))
        .length,
      1,
    );
    assert(
      requests.some(
        (row) => row.url.includes("/ui/assets/") && row.url.endsWith(".css"),
      ),
    );
  });

  await test("桌面、手机和系统深色偏好下保持可读且没有横向溢出", async () => {
    await page.screenshot({
      path: path.join(output, "login-desktop.png"),
      fullPage: true,
      animations: "disabled",
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({
      path: path.join(output, "login-mobile.png"),
      fullPage: true,
      animations: "disabled",
    });
    assert.equal(
      await page.evaluate(() => {
        const dialog = document.getElementById("account-login-dialog");
        return (
          document.documentElement.scrollWidth <= innerWidth &&
          dialog.scrollWidth <= dialog.clientWidth
        );
      }),
      true,
    );
    await page.locator("#login-settings-save").scrollIntoViewIfNeeded();
    const saveBounds = await page.locator("#login-settings-save").boundingBox();
    assert(
      saveBounds &&
        saveBounds.y >= 0 &&
        saveBounds.y + saveBounds.height <= 844,
      "手机弹窗可以滚动到保存按钮",
    );
    await page.screenshot({
      path: path.join(output, "login-mobile-actions.png"),
      animations: "disabled",
    });
    await page.locator("#account-login-close").scrollIntoViewIfNeeded();
    await page.emulateMedia({ colorScheme: "dark" });
    assert.equal(
      await page.evaluate(
        () => getComputedStyle(document.documentElement).colorScheme,
      ),
      "light",
    );
    await page.screenshot({
      path: path.join(output, "login-mobile-light.png"),
      fullPage: true,
      animations: "disabled",
    });
    await page.emulateMedia({ colorScheme: "light" });
    await page.setViewportSize({ width: 1440, height: 1080 });
  });

  await test("窄屏时段成对显示，滚动表单仍可关闭且没有账号串号", async () => {
    const before = posts();
    for (const width of [360, 320]) {
      await page.setViewportSize({ width, height: 720 });
      await page.locator("#login-deep-start").scrollIntoViewIfNeeded();
      const layout = await page.evaluate(() => {
        const dialog = document.getElementById("account-login-dialog"),
          start = document
            .getElementById("login-deep-start")
            .getBoundingClientRect(),
          end = document
            .getElementById("login-deep-end")
            .getBoundingClientRect(),
          close = document
            .getElementById("account-login-close")
            .getBoundingClientRect();
        return {
          fits:
            document.documentElement.scrollWidth <= innerWidth &&
            dialog.scrollWidth <= dialog.clientWidth,
          pair: Math.abs(start.top - end.top) < 2,
          close: close.top >= 0 && close.bottom <= innerHeight,
        };
      });
      assert.deepEqual(layout, { fits: true, pair: true, close: true });
      await page.screenshot({
        path: path.join(output, `login-time-pair-${width}.png`),
        animations: "disabled",
      });
    }
    assert.equal(posts(), before);
    await page.setViewportSize({ width: 1440, height: 1080 });
  });

  await test("React 开关支持键盘，保存仅修改选中账号，恢复草稿不发送请求", async () => {
    const before = await page
      .locator("#login-reconnect-enabled")
      .getAttribute("aria-checked");
    await page.locator("#login-reconnect-enabled").focus();
    await page.keyboard.press("Space");
    assert.notEqual(
      await page
        .locator("#login-reconnect-enabled")
        .getAttribute("aria-checked"),
      before,
    );
    await page.locator("#login-reconnect-delay").fill("1234");
    await page.locator("#login-deep-start").fill("23:00");
    await page.locator("#login-deep-end").fill("06:00");
    await page.locator("#login-settings-save").click();
    await saved();
    assert.equal(
      loadAutomationSettings("a").settings.login.intervalSeconds,
      1234,
    );
    assert.equal(
      loadAutomationSettings("b").settings.login.intervalSeconds,
      900,
    );
    assert.match(
      await page.locator("#login-settings-state").getAttribute("title"),
      /北京时间/,
    );
    const count = posts();
    await page.locator("#login-reconnect-delay").fill("999");
    await page.locator("#login-settings-reset").click();
    assert.equal(
      await page.locator("#login-reconnect-delay").inputValue(),
      "1234",
    );
    assert.equal(posts(), count);
  });

  await test("空值在客户端阻止保存，服务端版本冲突保留草稿并支持重新载入", async () => {
    const count = posts();
    await page.locator("#login-reconnect-jitter").fill("");
    await page.locator("#login-settings-save").click();
    await page
      .locator('#login-reconnect-jitter[aria-invalid="true"]')
      .waitFor();
    assert.equal(posts(), count);
    await page.locator("#login-reconnect-jitter").fill("0");
    const current = loadAutomationSettings("a");
    current.settings.login.intervalSeconds = 444;
    saveAutomationSettings("a", current.settings, {
      revision: current.revision,
    });
    await page.locator("#login-reconnect-delay").fill("666");
    await page.locator("#login-settings-save").click();
    await page
      .locator("#login-settings-state")
      .filter({ hasText: "其他页面更新" })
      .waitFor();
    assert.equal(
      await page.locator("#login-reconnect-delay").inputValue(),
      "666",
    );
    assert.equal(
      loadAutomationSettings("a").settings.login.intervalSeconds,
      444,
    );
    await page.locator("#login-settings-reload").click();
    await saved();
    assert.equal(
      await page.locator("#login-reconnect-delay").inputValue(),
      "444",
    );
  });

  await test("A 账号读取延迟时切到 B，迟到响应不能覆盖 B 的表单", async () => {
    const started = deferred(),
      release = deferred(),
      finished = deferred();
    await page.route(
      "**/api/login-settings?account=a",
      async (route) => {
        const response = await route.fetch();
        started.resolve();
        await release.promise;
        await route.fulfill({ response }).catch(() => {});
        finished.resolve();
      },
      { times: 1 },
    );
    await page.locator("#login-settings-reload").click();
    await started.promise;
    await openSettings("b");
    await saved();
    assert.equal(
      await page.locator("#login-reconnect-delay").inputValue(),
      "900",
    );
    release.resolve();
    await finished.promise;
    assert.equal(
      await page.locator("#login-reconnect-delay").inputValue(),
      "900",
    );
  });

  await test("保存中的重复提交只发送一次，打开其他账号后的保存响应仍归原账号", async () => {
    await openSettings("a");
    await saved();
    const started = deferred(),
      release = deferred(),
      finished = deferred();
    await page.route(
      "**/api/login-settings?account=a",
      async (route) => {
        const response = await route.fetch();
        started.resolve();
        await release.promise;
        await route.fulfill({ response });
        finished.resolve();
      },
      { times: 1 },
    );
    await page.locator("#login-reconnect-delay").fill("777");
    const count = posts();
    await page.locator("#login-settings-form").evaluate((form) => {
      form.requestSubmit();
      form.requestSubmit();
    });
    await started.promise;
    assert.equal(posts(), count + 1);
    assert.equal(await page.locator("#login-settings-save").isDisabled(), true);
    await openSettings("b");
    await saved();
    release.resolve();
    await finished.promise;
    assert.equal(
      await page.locator("#login-reconnect-delay").inputValue(),
      "900",
    );
    assert.equal(
      loadAutomationSettings("a").settings.login.intervalSeconds,
      777,
    );
    await page.waitForFunction(() => {
      const state = window.cwConsoleStore.getState();
      return (
        state.currentAccountId === "a" &&
        state.view.loginSettingsAccountId === "b" &&
        !state.slices["loginSettings:a"]?.saving &&
        state.slices["loginSettings:a"]?.data?.settings.baseDelaySeconds === 777
      );
    });
    assert.equal(
      loadAutomationSettings("b").settings.login.intervalSeconds,
      900,
    );
  });

  await test("读取失败可手动重试，关闭弹窗和切换编辑账号均保留各自草稿", async () => {
    await page.route(
      "**/api/login-settings?account=b",
      (route) =>
        route.fulfill({ status: 503, json: { error: "测试临时失败" } }),
      { times: 1 },
    );
    await page.locator("#login-settings-reload").click();
    await page
      .locator("#login-settings-state")
      .filter({ hasText: "测试临时失败" })
      .waitFor();
    await page.locator("#login-settings-reload").click();
    await saved();
    await page.locator("#login-reconnect-delay").fill("555");
    const count = posts();
    await page.keyboard.press("Escape");
    await page.locator("#account-login-dialog").waitFor({ state: "hidden" });
    await page.locator('#tabs [data-tab="overview"]').click();
    await openSettings("b");
    assert.equal(
      await page.locator("#login-reconnect-delay").inputValue(),
      "555",
    );
    await openSettings("a");
    await saved();
    assert.equal(
      await page.locator("#login-reconnect-delay").inputValue(),
      "777",
    );
    await openSettings("b");
    await page
      .locator("#login-settings-state")
      .filter({ hasText: "有未保存修改" })
      .waitFor();
    assert.equal(
      await page.locator("#login-reconnect-delay").inputValue(),
      "555",
    );
    assert.equal(posts(), count, "关闭和切换编辑账号恢复草稿不自动提交");
    assert.equal(
      requests.filter((row) => row.url.includes("/ui/chunks/login-settings-"))
        .length,
      1,
    );
  });

  await test("编辑非当前账号独立保存，刷新后两个账号分别恢复自己的设置", async () => {
    assert.match(
      await page.locator("#account-picker-title").textContent(),
      /重构验收账号 a/,
    );
    await page.locator("#login-deep-start").fill("23:00");
    await page.locator("#login-deep-end").fill("06:00");
    await page.locator("#login-deep-delay").fill("18");
    await page.locator("#login-reconnect-max-retries").fill("7");
    await page.locator("#login-settings-save").click();
    await saved();
    assert.equal(
      loadAutomationSettings("b").settings.login.intervalSeconds,
      555,
    );
    assert.equal(
      loadAutomationSettings("a").settings.login.intervalSeconds,
      777,
    );
    assert.equal(
      requests.filter((row) => row.url.includes("/api/accounts/active")).length,
      0,
      "打开或保存非当前账号的登录设置不会切换账号",
    );
    await page.reload();
    await page.locator("#accounts .account-card").first().waitFor();
    assert.equal(
      await page.locator("#account-login-dialog").isVisible(),
      false,
    );
    await openSettings("b");
    await saved();
    assert.equal(
      await page.locator("#login-reconnect-delay").inputValue(),
      "555",
    );
    assert.equal(await page.locator("#login-deep-delay").inputValue(), "18");
    assert.equal(await page.locator("#login-deep-start").inputValue(), "23:00");
    assert.equal(await page.locator("#login-deep-end").inputValue(), "06:00");
    assert.equal(
      await page.locator("#login-reconnect-max-retries").inputValue(),
      "7",
    );
    await openSettings("a");
    await saved();
    assert.equal(
      await page.locator("#login-reconnect-delay").inputValue(),
      "777",
    );
    assert.equal(await page.locator("#login-deep-start").inputValue(), "23:00");
    assert.equal(await page.locator("#login-deep-end").inputValue(), "06:00");
  });

  await test("日常任务显示进度，按账号执行所选行并回读，花钻前可取消", async () => {
    await closeSettings();
    await page.locator(".harbor-daily").click();
    const panel = page.locator("#tab-dailies");
    await panel.getByText("账号已暂停，请先恢复托管").waitFor();
    let claimed = false;
    const writes = [];
    await page.route(/\/api\/dailies(?:\/single)?\?/, async (route) => {
      const request = route.request();
      assert.equal(new URL(request.url()).searchParams.get("account"), "a");
      if (request.method() === "POST") {
        writes.push(request.postDataJSON());
        claimed = true;
        return route.fulfill({ json: { ok: true, label: "已完成并领取奖励" } });
      }
      return route.fulfill({
        json: {
          tasks: [
            {
              task: {
                id: 1001,
                title: "登录游戏",
                progress: 1,
                targetProgress: 1,
              },
              status: "done",
              manual: { token: "login", ruby: 0, label: "领取奖励" },
            },
            {
              task: {
                id: 1004,
                title: "领取挂机收益",
                progress: +claimed,
                targetProgress: 1,
                rewardClaimed: claimed,
              },
              status: claimed ? "done" : "ready",
              manual: claimed
                ? { reason: "已领取" }
                : { token: "afk", ruby: 0, label: "完成此项" },
            },
            {
              task: {
                id: 1007,
                title: "折扣商店购买",
                progress: 0,
                targetProgress: 1,
              },
              status: "ready",
              manual: { token: "shop", ruby: 16, label: "完成 · 16 钻石" },
            },
          ],
        },
      });
    });
    app.sessions.get("a").paused = false;
    await page.evaluate(() =>
      window.cwConsoleStore
        .getState()
        .actions.patchStatus("a", { paused: false }),
    );
    await panel.getByText("已达标 1 / 3").waitFor();
    const table = panel.getByRole("table", { name: "日常任务进度" });
    const names = table.locator("tbody tr td:first-child > span");
    const order = ["登录游戏", "领取挂机收益", "折扣商店购买"];
    assert.deepEqual(await names.allTextContents(), order);
    await table.getByRole("button", { name: "领取奖励" }).waitFor();
    const paid = panel.getByRole("button", { name: "完成 · 16 钻石" });
    page.once("dialog", (dialog) => dialog.dismiss());
    await paid.click();
    assert.deepEqual(writes, []);
    await panel.getByRole("button", { name: "完成此项" }).click();
    await panel.getByText("已达标 2 / 3").waitFor();
    await table
      .getByRole("row", { name: /领取挂机收益/ })
      .getByText("已领取")
      .waitFor();
    assert.deepEqual(await names.allTextContents(), order);
    assert.deepEqual(writes, [{ confirm: true, token: "afk", paid: false }]);
    for (const width of [1440, 360]) {
      await page.setViewportSize({ width, height: 880 });
      assert(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth));
      await panel.screenshot({
        path: path.join(output, `daily-tasks-${width}.png`),
      });
    }
    app.sessions.get("a").paused = true;
    await page.locator('#tabs [data-tab="account"]').click();
  });

  await test("自动化中心预览不写入，仅保存免费领奖且不启动，保留其他账号与高级参数", async () => {
    await closeSettings();
    const before = loadAutomationSettings("a");
    const other = loadAutomationSettings("b");
    const example = structuredClone(before.settings);
    example.loop.world = true;
    example.building.enabled = true;
    example.building.collect = true;
    example.building.upgrade = true;
    example.resources.allowDiamonds = true;
    example.schedule.seasonChest = true;
    example.resources.diamondThreshold = 456;
    saveAutomationSettings("a", example, { revision: before.revision });
    const baseline = loadAutomationSettings("a");
    const writes = () =>
      requests.filter(
        (r) =>
          r.method === "POST" && new URL(r.url).pathname === "/api/settings",
      ).length;
    const initial = writes();
    await page.setViewportSize({ width: 1440, height: 950 });
    await page.locator("#tabs [data-tab=automation]").click();
    const center = page.locator("#automation-root");
    const free = center.getByRole("button", { name: "只领免费奖励" });
    await free.click();
    const preview = center.getByRole("button", { name: /预览变更/ });
    const dialog = center.getByRole("dialog", {
      name: "计划变更预览",
      exact: true,
    });
    await dialog.waitFor({ state: "visible" });
    await dialog
      .locator(".plan-review-group[open]")
      .getByText("自动升级建筑", { exact: true })
      .waitFor();
    assert.equal(writes(), initial);
    await dialog.getByText("返回修改").click();
    await page.screenshot({
      path: path.join(output, "automation-desktop.png"),
    });
    await center.getByRole("button", { name: "查看详情 每日免费赠礼" }).click();
    await center.getByText("执行条件", { exact: true }).waitFor();
    await page.screenshot({ path: path.join(output, "automation-detail.png") });
    await center.getByRole("button", { name: "关闭详情" }).click();
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 880 });
      for (const name of ["automation", "settings"]) {
        const button = page.locator(`#tabs [data-tab="${name}"]`);
        assert(
          (await button.innerText()).trim().length > 0,
          "手机顶部入口文字不能为空",
        );
      }
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        `${width}px 自动化中心不能横向溢出`,
      );
      if (width === 390)
        await page.screenshot({
          path: path.join(output, "automation-mobile.png"),
        });
    }
    assert.deepEqual(loadAutomationSettings("a"), baseline);
    await preview.click();
    await page.screenshot({
      path: path.join(output, "automation-review.png"),
      animations: "disabled",
    });
    await dialog.getByText("仅保存计划", { exact: true }).click();
    await center
      .getByRole("status")
      .filter({ hasText: "配置已保存。未改变挂机状态。" })
      .waitFor();
    const after = loadAutomationSettings("a");
    assert.equal(writes(), initial + 1);
    assert.equal(after.revision, baseline.revision + 1);
    assert.equal(after.settings.dailies.claimGift, true);
    assert.equal(after.settings.dailies.claimDailyChest, true);
    assert.equal(after.settings.dailies.claimWeeklyChest, true);
    assert.equal(after.settings.dailies.claimTasks, true);
    assert.equal(after.settings.schedule.seasonChest, false);
    assert.equal(after.settings.resources.allowDiamonds, false);
    assert.equal(after.settings.resources.diamondThreshold, 456);
    assert.equal(after.settings.building.upgrade, false);
    assert.equal(after.settings.loop.world, false);
    assert.equal(app.sessions.get("a").loop.running, false);
    assert.deepEqual(loadAutomationSettings("b"), other);
    await page.getByRole("button", { name: "总览", exact: true }).click();
    await page.locator(".report-row").first().waitFor();
    await page.getByRole("button", { name: "未检查 4" }).waitFor();
    await page.screenshot({
      path: path.join(output, "report-home.png"),
      animations: "disabled",
    });
    await page.locator("#tabs [data-tab=account]").click();
  });

  await test("没有账号时显示添加账号入口，且不加载登录设置表单", async () => {
    saveStore({ version: 1, activeId: null, accounts: [] });
    requests.length = 0;
    await page.reload();
    await page.locator('#tabs [data-tab="account"]').click();
    await page.locator("#accounts .account-empty").waitFor();
    assert.equal(
      await page
        .locator('#accounts [data-account-action="login-settings"]')
        .count(),
      0,
    );
    assert.equal(
      await page.locator("#account-login-dialog").isVisible(),
      false,
    );
    assert.equal(
      requests.filter((row) => row.url.includes("/api/login-settings")).length,
      0,
    );
    assert.equal(
      requests.filter((row) =>
        /\/ui\/chunks\/(home|daily-tasks|login-settings)-/.test(row.url),
      ).length,
      0,
    );
    assert.equal(await page.locator("#login-settings-save").count(), 0);
  });
  assert.equal(connections, 0);
  assert.deepEqual(errors, []);
  console.log(
    `React 客户端浏览器测试 ${passed}/${passed} 通过；截图：${output}`,
  );
} finally {
  await browser?.close();
  app.server.closeAllConnections();
  await app.close();
  fs.rmSync(directory, { recursive: true, force: true });
}
