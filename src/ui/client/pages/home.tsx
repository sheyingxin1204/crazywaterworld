import {
  Check,
  ChevronDown,
  Circle,
  CircleCheck,
  RefreshCw,
} from "lucide-react";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { useStore } from "zustand";
import { type DailyTask, parseDailyTasks } from "../contracts/daily-tasks";
import { createAccountRequest } from "../lib/api";
import { getConsoleStore } from "../lib/console-store";
import { navigate } from "../lib/navigation";
import { Report } from "./report";
import "./home.css";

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

function Dashboard({ account }: { account: string }) {
  const store = getConsoleStore();
  const player = useStore(store, (s) => s.accountsById[account]);
  const game = useStore(store, (s) => s.gameByAccount[account]);
  const offline = useStore(store, (s) => s.disconnected.has(account));
  const status = player?.status ?? {};
  const connected =
    !!status.connected && !offline && !status.paused && !status.loginBlocked;
  return (
    <>
      {account ? (
        <div className="harbor-summary">
          <Report
            account={account}
            controls={game?.loop?.controls}
            running={Boolean(player?.status?.looping)}
            connected={connected}
            recovery={game?.loop?.settingsRecovery?.required}
          />
          <DailySummary
            key={connected ? "online" : "offline"}
            account={account}
            connected={connected}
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
  const active = useStore(
    store,
    (state) => state.view.page === "overview" && !state.view.area,
  );
  const id = useStore(store, (state) => state.currentAccountId);
  return active ? <Dashboard key={id} account={id ?? ""} /> : null;
}

export function mountHome(host: HTMLElement) {
  createRoot(host).render(<Home />);
}
