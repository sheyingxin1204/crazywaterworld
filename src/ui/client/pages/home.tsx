import {
  ArrowRight,
  Check,
  ChevronDown,
  Circle,
  CircleCheck,
  FileText,
  Link2,
  Monitor,
  RefreshCw,
} from "lucide-react";
import { useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { useStore } from "zustand";
import { type DailyTask, parseDailyTasks } from "../contracts/daily-tasks";
import { type HomeControl, homePlan } from "../contracts/home";
import { createAccountRequest } from "../lib/api";
import { getConsoleStore } from "../lib/console-store";
import "./home.css";

const byId = (id: string) => document.getElementById(id);
function headerSlot(id: string) {
  const slot = byId(id);
  if (!slot) throw new Error("首页布局已更新，请刷新页面");
  return slot;
}
const linksSlot = headerSlot("home-links");
const nameSlot = headerSlot("home-name");
const profileSlot = headerSlot("home-profile");
function navigate(target: string) {
  document
    .querySelector<HTMLButtonElement>(
      `#tabs [data-tab="${target}"], [data-resource-tab="${target}"]`,
    )
    ?.click();
}

function HomeLinks() {
  return (
    <>
      <button
        className="harbor-daily"
        type="button"
        onClick={() => navigate("dailies")}
      >
        日常任务
      </button>
      <button
        className="harbor-heroes"
        type="button"
        onClick={() => navigate("heroes")}
      >
        英雄
      </button>
      <button
        className="harbor-map"
        type="button"
        onClick={() =>
          byId("world-map-fleets")?.scrollIntoView({ block: "start" })
        }
      >
        世界地图
      </button>
      <button className="harbor-more" type="button" popoverTarget="home-menu">
        更多
        <ChevronDown aria-hidden="true" />
      </button>
      <div id="home-menu" popover="auto">
        <button
          type="button"
          className="home-choice menu-map"
          onClick={() => {
            byId("home-menu")?.hidePopover();
            byId("world-map-fleets")?.scrollIntoView({ block: "start" });
          }}
        >
          世界地图
        </button>
        {[
          ["heroes", "英雄"],
          ["manual", "基地"],
          ["stages", "挑战"],
          ["lineups", "阵容"],
          ["guild", "联盟"],
          ["inventory", "仓库"],
          ["giftcodes", "礼包兑换"],
          ["activities", "活动"],
          ["account", "账号管理"],
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`home-choice menu-${id}`}
            onClick={() => {
              byId("home-menu")?.hidePopover();
              navigate(id);
            }}
          >
            {label}
          </button>
        ))}
      </div>
    </>
  );
}

function taskIcon(title: string) {
  if (/邮件|信件|收件/.test(title)) return "parcel";
  if (/农田|种植|收获|粮食/.test(title)) return "wheat";
  if (/生产|制造|工厂|建造|升级/.test(title)) return "toolbox";
  if (/金币|领取|奖励|购买|消费/.test(title)) return "coins";
  return "map";
}

function DailySummary({
  account,
  connected,
}: {
  account: string;
  connected: boolean;
}) {
  const [tasks, setTasks] = useState<DailyTask[]>();
  const [failed, setFailed] = useState(false);
  const [revision, reload] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Refresh is explicitly requested by the user.
  useEffect(() => {
    if (!connected) return;
    const controller = new AbortController();
    const { signal } = controller;
    setTasks(undefined);
    setFailed(false);
    createAccountRequest(account)("/api/dailies", { signal })
      .then(parseDailyTasks)
      .then(
        (data) => {
          if (!signal.aborted) setTasks(data);
        },
        () => {
          if (!signal.aborted) setFailed(true);
        },
      );
    return () => controller.abort();
  }, [account, connected, revision]);
  const done = (t: DailyTask) =>
    t.rewardClaimed || t.progress >= t.targetProgress;
  const count = tasks?.filter(done).length ?? 0;
  const total = tasks?.length ?? 0;
  const percent = total ? (count / total) * 100 : 0;
  return (
    <section className="harbor-dailies" aria-label="今日任务">
      <div className="harbor-heading">
        <h2>今日任务</h2>
        <button
          className="harbor-link"
          type="button"
          aria-label="查看全部日常任务"
          onClick={() => navigate("dailies")}
        >
          {total ? `${count} / ${total}` : "查看任务"}
          <ChevronDown aria-hidden="true" />
        </button>
      </div>
      {total > 0 && (
        <div className="daily-track" title="今日任务完成比例">
          <progress aria-label="今日完成进度" max={total} value={count} />
          {["wood", "teal", "gold"].map((image, i) => {
            const Mark = percent >= [25, 50, 100][i] ? CircleCheck : Circle;
            return (
              <span className={`milestone ${image}`} key={image}>
                <Mark aria-hidden="true" />
              </span>
            );
          })}
        </div>
      )}
      {tasks?.slice(0, 3).map((task) => (
        <div className="daily-row" key={task.id}>
          <span
            className={`task-art ${taskIcon(task.title)}`}
            aria-hidden="true"
          />
          <span>{task.title}</span>
          {done(task) ? (
            <span className="harbor-chip">
              <Check aria-hidden="true" />
              已完成
            </span>
          ) : (
            <span>
              {task.progress} / {task.targetProgress}
            </span>
          )}
        </div>
      ))}
      {!total && (
        <div className="harbor-note" role="status">
          {!connected
            ? "连接角色后查看今日进度"
            : failed
              ? "暂时无法读取任务进度"
              : tasks
                ? "今日暂无任务"
                : "正在读取今日任务…"}
          {connected && (failed || tasks) && (
            <button
              type="button"
              className="harbor-link"
              onClick={() => reload((n) => n + 1)}
            >
              <RefreshCw aria-hidden="true" />
              重新读取
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function Plan({
  account,
  controls,
  recovery,
}: {
  account: string;
  controls?: HomeControl[];
  recovery?: boolean;
}) {
  const { total, ready, issues } = homePlan(controls ?? []);
  const issue = issues.find((entry) => entry.blocked) ?? issues[0];
  const title = recovery
    ? "配置需要恢复"
    : !controls
      ? "正在读取计划…"
      : (issue?.name ?? (total ? "计划已就绪" : "还没有选择任务"));
  const message = recovery
    ? "请先检查当前账号的配置"
    : !controls
      ? ""
      : (issue?.problem ??
        (total ? "可在运行概览查看各项进度" : "请先选择挂机任务"));
  function settings(target?: string) {
    if (!target || recovery) return navigate("settings");
    byId("home-root")?.dispatchEvent(
      new CustomEvent("home-setting", {
        detail: { account, key: target },
      }),
    );
  }
  return (
    <section className="harbor-plan" aria-label="挂机计划">
      <div className="harbor-heading">
        <h2>挂机计划</h2>
        {controls && (
          <>
            <span className="harbor-chip">已选 {total} 项</span>
            {!recovery && (
              <span className="harbor-totals">
                {ready} 项就绪　·　{issues.length} 项
                {issues.every((entry) => entry.blocked) ? "受限" : "待处理"}
              </span>
            )}
          </>
        )}
      </div>
      <div className="plan-focus" data-attention={!!issue || recovery}>
        <span className="building-art" aria-hidden="true" />
        <div>
          <strong>{title}</strong>
          <p>{message}</p>
        </div>
        <button
          type="button"
          className="harbor-link"
          onClick={() => settings(issue?.target)}
        >
          {issue || !total || recovery ? "去设置" : "编辑计划"}
          <ArrowRight aria-hidden="true" />
        </button>
      </div>
      <div className="plan-links">
        <button
          className="harbor-link"
          type="button"
          onClick={() => byId("logs-open")?.click()}
        >
          <FileText aria-hidden="true" />
          查看运行日志
        </button>
      </div>
      {issues.length > 1 && !recovery && (
        <details className="plan-issues">
          <summary>其他待处理任务（{issues.length - 1}）</summary>
          {issues
            .filter((entry) => entry !== issue)
            .map((entry) => (
              <div key={entry.key}>
                <span>
                  <strong>{entry.name}</strong>　{entry.problem}
                </span>
                <button
                  type="button"
                  className="harbor-link"
                  onClick={() => settings(entry.target)}
                >
                  去设置
                </button>
              </div>
            ))}
        </details>
      )}
    </section>
  );
}

function Dashboard({ account }: { account: string }) {
  const store = getConsoleStore();
  const player = useStore(store, (s) => s.accountsById[account]);
  const game = useStore(store, (s) => s.gameByAccount[account]);
  const offline = useStore(store, (s) => s.disconnected.has(account));
  const status = player?.status ?? {};
  const role = game?.overview?.player ?? player?.lastSeen;
  const connected =
    !!status.connected && !offline && !status.paused && !status.loginBlocked;
  const resume =
    !!status.paused || (!!status.loginBlocked && !status.reconnecting);
  const running = !!status.looping || !!status.reconnecting;
  const mode = !account
    ? "empty"
    : resume
      ? "resume"
      : running
        ? "running"
        : connected
          ? "online"
          : "offline";
  useLayoutEffect(() => {
    document.body.dataset.home = mode;
    return () => {
      delete document.body.dataset.home;
    };
  }, [mode]);

  return (
    <>
      {createPortal(<HomeLinks />, linksSlot)}
      {createPortal(
        role?.nickname || player?.label || player?.title || "欢迎登船",
        nameSlot,
      )}
      {createPortal(
        account ? (
          <>
            <div className="role-meta">
              {role?.worldName || player?.loginWorldName || "区服待同步"}
              <span>等级 {role?.level ?? "—"}</span>
            </div>
            <div className="role-tags">
              <span className="harbor-chip" data-dim={!connected}>
                <Link2 aria-hidden="true" />
                {connected
                  ? "已连接"
                  : status.reconnecting
                    ? "重连中"
                    : status.state === "CONNECTING"
                      ? "连接中"
                      : "未连接"}
              </span>
              <span className="harbor-chip" data-dim={!running}>
                <Monitor aria-hidden="true" />
                {status.loopStopping
                  ? "暂停中"
                  : status.paused
                    ? "已暂停"
                    : status.loginBlocked
                      ? "异地登录"
                      : status.looping
                        ? "挂机中"
                        : "未挂机"}
              </span>
            </div>
          </>
        ) : (
          <div className="empty-actions">
            <button
              className="join"
              type="button"
              onClick={() => {
                navigate("account");
                byId("account-add")?.click();
              }}
            >
              添加账号
            </button>
            <button
              className="harbor-link"
              type="button"
              onClick={() => {
                navigate("account");
                byId("import-accounts")?.click();
              }}
            >
              导入备份
            </button>
          </div>
        ),
        profileSlot,
      )}
      {account ? (
        <div className="harbor-summary">
          <DailySummary
            key={connected ? "online" : "offline"}
            account={account}
            connected={connected}
          />
          <Plan
            account={account}
            controls={game?.loop?.controls}
            recovery={game?.loop?.settingsRecovery?.required}
          />
        </div>
      ) : (
        <div className="harbor-welcome">
          <h2>添加第一个游戏账号</h2>
          <p>
            选择微信扫码或其他登录方式，确认角色后即可设置挂机计划。新账号默认不挂机。
          </p>
        </div>
      )}
    </>
  );
}

function Home() {
  const store = getConsoleStore();
  const active = useStore(store, (state) => state.view.page === "overview");
  const id = useStore(store, (state) => state.currentAccountId);
  return active ? <Dashboard key={id} account={id ?? ""} /> : null;
}

export function mountHome(host: HTMLElement) {
  createRoot(host).render(<Home />);
}
