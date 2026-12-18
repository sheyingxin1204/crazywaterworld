import {
  Check,
  ChevronDown,
  Circle,
  CircleCheck,
  Clock,
  RefreshCw,
} from "lucide-react";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { useStore } from "zustand";
import { RecoveryStatus } from "../components/development-recovery-status";
import {
  type AccountProfile,
  type ProfileGroupId,
  parseAccountProfile,
  profileStatus,
  profileTaskRunning,
} from "../contracts/account-profile";
import {
  type DailyTask,
  dailyCounts,
  dailyReached,
  dailyStatus,
  parseDailyTasks,
} from "../contracts/daily-tasks";
import { isRecord } from "../contracts/login-settings";
import { ApiError, createAccountRequest } from "../lib/api";
import { getConsoleStore } from "../lib/console-store";
import { lineupOccupancyUnknown } from "../lib/lineup-comparison";
import { readLineupLocks, subscribeLineupLocks } from "../lib/lineup-locks";
import { navigate } from "../lib/navigation";
import { formatGameTime } from "../lib/time";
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
  const [readAt, setReadAt] = useState<number>();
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
          if (!signal.aborted) {
            setTasks(data);
            setReadAt(Date.now());
          }
        },
        () => {
          if (!signal.aborted) setFailed(true);
        },
      );
    return () => controller.abort();
  }, [account, connected, revision]);
  const stale =
    !!readAt &&
    formatGameTime(readAt).slice(0, 10) !==
      formatGameTime(Date.now()).slice(0, 10);
  const current = stale ? undefined : tasks;
  const counts = dailyCounts(current ?? []);
  const count = counts.reached;
  const total = current?.length ?? 0;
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
      {current && (
        <p className="daily-snapshot-note">
          已达标 {count} / {total} · 奖励已领 {counts.claimed} 项 · 达标未领{" "}
          {counts.unclaimed} 项
          {readAt && <> · 读取于 {formatGameTime(readAt)}（北京时间）</>}
        </p>
      )}
      {total > 0 && (
        <div className="daily-track" title="今日任务达标比例">
          <progress aria-label="今日达标进度" max={total} value={count} />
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
      {current?.slice(0, 3).map((task) => (
        <div className="daily-row" key={task.id}>
          <span
            className={`task-art ${taskIcon(task.title)}`}
            aria-hidden="true"
          />
          <span>{task.title}</span>
          {dailyReached(task) || task.pending ? (
            <span className="harbor-chip" data-daily-state={dailyStatus(task)}>
              {task.rewardClaimed ? (
                <Check aria-hidden="true" />
              ) : (
                <Clock aria-hidden="true" />
              )}
              {dailyStatus(task)}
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
            : stale
              ? "上次日常记录已跨日，请重新读取今日进度"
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

const automaticProfileAttempts = new Map<string, number>();
const automaticActivityAttempts = new Map<string, number>();
const recommendationGroups: ProfileGroupId[] = [
  "heroes",
  "lineup",
  "inventory",
  "base",
  "museum",
];

function DevelopmentSummary({
  account,
  connected,
}: {
  account: string;
  connected: boolean;
}) {
  const [advice, setAdvice] = useState<Record<string, unknown> | null>(null);
  const [failed, setFailed] = useState(false);
  const [reading, setReading] = useState(false);
  const [visible, setVisible] = useState(() => !document.hidden);
  const [clock, setClock] = useState(Date.now());
  const [locksRevision, setLocksRevision] = useState(0);
  useEffect(
    () =>
      subscribeLineupLocks(account, () =>
        setLocksRevision((value) => value + 1),
      ),
    [account],
  );
  useEffect(() => {
    const changed = () => {
      setVisible(!document.hidden);
      if (!document.hidden) setClock(Date.now());
    };
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a changed preference must restart the read.
  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController(),
      request = createAccountRequest(account);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const drainDeadline = Date.now() + 30000;
    let collisionRecoveries = 0;
    const current = () => {
      const state = getConsoleStore().getState();
      const status = state.accountsById[account]?.status;
      return (
        !controller.signal.aborted &&
        !document.hidden &&
        state.currentAccountId === account &&
        state.view.page === "overview" &&
        !state.view.area &&
        !!status?.connected &&
        !status.paused &&
        !status.loginBlocked &&
        !state.disconnected.has(account)
      );
    };
    async function showAdvice(attempt = 0): Promise<void> {
      // The initial response identifies the cached role; do not prefetch the
      // profile or show the unfiltered result while applying saved preferences.
      const initial = await request("/api/lineup-advice", {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (
        !isRecord(initial) ||
        initial.accountId !== account ||
        !Array.isArray(initial.candidates) ||
        !(initial.roleKey === null || typeof initial.roleKey === "string") ||
        JSON.stringify(initial.lockedHeroIds ?? []) !== "[]"
      )
        throw new Error("建议资料无效");
      const roleKey = initial.roleKey ?? "",
        locked = readLineupLocks(account, roleKey),
        query = new URLSearchParams();
      for (const id of locked) query.append("lockedHero", id);
      const value = locked.length
        ? await request(`/api/lineup-advice?${query}`, {
            signal: controller.signal,
          })
        : initial;
      if (controller.signal.aborted) return;
      const scope = getConsoleStore().getState();
      if (
        document.hidden ||
        scope.currentAccountId !== account ||
        scope.view.page !== "overview" ||
        scope.view.area
      )
        return;
      if (
        !isRecord(value) ||
        value.accountId !== account ||
        !Array.isArray(value.candidates) ||
        value.snapshotId !== initial.snapshotId ||
        value.revision !== initial.revision ||
        value.roleKey !== initial.roleKey ||
        JSON.stringify(value.lockedHeroIds ?? []) !== JSON.stringify(locked) ||
        JSON.stringify(readLineupLocks(account, roleKey)) !==
          JSON.stringify(locked) ||
        value.candidates.some(
          (candidate) =>
            !isRecord(candidate) ||
            !Array.isArray(candidate.heroes) ||
            locked.some(
              (id) =>
                !(candidate.heroes as unknown[]).some(
                  (hero) => isRecord(hero) && hero.heroId === id,
                ),
            ),
        )
      ) {
        if (attempt < 1) return showAdvice(attempt + 1);
        throw new Error("建议资料已变化");
      }
      setAdvice(value);
      setClock(Date.now());
      setReading(false);
    }
    async function readProfile(path: string) {
      const profile = parseAccountProfile(
        await request(path, { signal: controller.signal }),
        account,
      );
      if (controller.signal.aborted) return;
      if (current() && profileTaskRunning(profile.task) && profile.taskId) {
        setReading(true);
        timer = setTimeout(() => {
          void readProfile(
            `/api/account-profile/refresh-status?taskId=${encodeURIComponent(profile.taskId || "")}`,
          ).catch(onError);
        }, 800);
        return;
      }
      if (
        current() &&
        !profile.canRefresh &&
        profile.reason?.code === "rate_limited" &&
        profile.nextRefreshAt &&
        profile.nextRefreshAt > Date.now() &&
        profile.nextRefreshAt <= drainDeadline
      ) {
        setReading(true);
        timer = setTimeout(
          () => {
            void readProfile("/api/account-profile").catch(onError);
          },
          Math.max(1, profile.nextRefreshAt - Date.now() + 20),
        );
        return;
      }
      if (
        current() &&
        !profile.canRefresh &&
        [
          "refresh_running",
          "connection_busy",
          "production_sync",
          "identity_unavailable",
        ].includes(profile.reason?.code || "") &&
        Date.now() < drainDeadline
      ) {
        setReading(true);
        timer = setTimeout(() => {
          void readProfile("/api/account-profile").catch(onError);
        }, 800);
        return;
      }
      if (
        current() &&
        profile.canRefresh &&
        profile.generation.session !== null
      ) {
        const missing = recommendationGroups.filter((id) => {
          const status = profileStatus(
            profile.snapshot?.groups[id],
            Date.now(),
          );
          return (
            status !== "fresh" &&
            status !== "locked" &&
            status !== "unsupported"
          );
        });
        const key = JSON.stringify([
          account,
          profile.generation.session,
          profile.generation.identity,
        ]);
        if (
          missing.length &&
          Date.now() - (automaticProfileAttempts.get(key) ?? 0) >= 60000
        ) {
          automaticProfileAttempts.set(key, Date.now());
          setReading(true);
          let started: AccountProfile;
          try {
            started = parseAccountProfile(
              await request("/api/account-profile/refresh", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ groups: missing }),
                signal: controller.signal,
              }),
              account,
            );
          } catch (error) {
            if (
              error instanceof ApiError &&
              [409, 429].includes(error.status) &&
              !error.fields.revision &&
              !window.cwConsoleVersion?.isStale() &&
              current() &&
              collisionRecoveries < 2
            ) {
              collisionRecoveries++;
              automaticProfileAttempts.delete(key);
              timer = setTimeout(() => {
                void readProfile("/api/account-profile").catch(onError);
              }, 100);
              return;
            }
            throw error;
          }
          if (controller.signal.aborted) return;
          if (current() && profileTaskRunning(started.task) && started.taskId) {
            timer = setTimeout(() => {
              void readProfile(
                `/api/account-profile/refresh-status?taskId=${encodeURIComponent(started.taskId || "")}`,
              ).catch(onError);
            }, 800);
            return;
          }
        }
        const activityStatus = profileStatus(
          profile.snapshot?.groups.activities,
          Date.now(),
        );
        if (
          !missing.length &&
          activityStatus !== "fresh" &&
          activityStatus !== "locked" &&
          activityStatus !== "unsupported" &&
          Date.now() - (automaticActivityAttempts.get(key) ?? 0) >= 60000
        ) {
          // Show core advice first; optional activity reads must not delay it.
          await showAdvice();
          if (!current()) return;
          automaticActivityAttempts.set(key, Date.now());
          try {
            const started = parseAccountProfile(
              await request("/api/account-profile/refresh", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ groups: ["activities"] }),
                signal: controller.signal,
              }),
              account,
            );
            if (
              current() &&
              profileTaskRunning(started.task) &&
              started.taskId
            ) {
              timer = setTimeout(() => {
                void readProfile(
                  `/api/account-profile/refresh-status?taskId=${encodeURIComponent(started.taskId || "")}`,
                ).catch(onError);
              }, 800);
              return;
            }
          } catch {
            // Core advice remains usable if the optional activity refresh fails.
            return;
          }
        }
      }
      await showAdvice();
    }
    function onError() {
      if (!controller.signal.aborted) {
        setAdvice(null);
        setFailed(true);
        setReading(false);
      }
    }
    setAdvice(null);
    setFailed(false);
    setReading(false);
    setClock(Date.now());
    if (connected && current())
      void readProfile("/api/account-profile").catch(onError);
    else void showAdvice().catch(onError);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [account, connected, visible, locksRevision]);
  const expiresAt =
    typeof advice?.expiresAt === "number" ? advice.expiresAt : 0;
  const growthExpiresAt =
    typeof advice?.growthExpiresAt === "number" ? advice.growthExpiresAt : 0;
  const first =
    advice?.candidates &&
    Array.isArray(advice.candidates) &&
    isRecord(advice.candidates[0])
      ? advice.candidates[0]
      : null;
  const options =
    isRecord(first?.stars) && Array.isArray(first.stars.options)
      ? first.stars.options.filter(isRecord)
      : [];
  const eventOption = options.find((option) => {
    const hint = option.activityHint;
    return (
      typeof option.name === "string" &&
      !!option.name &&
      typeof option.to === "number" &&
      Number.isSafeInteger(option.to) &&
      isRecord(hint) &&
      typeof hint.stage === "number" &&
      Number.isSafeInteger(hint.stage) &&
      hint.stage > 0 &&
      typeof hint.expiresAt === "number" &&
      Number.isSafeInteger(hint.expiresAt) &&
      hint.expiresAt > clock
    );
  });
  const eventHint =
    eventOption && isRecord(eventOption.activityHint)
      ? eventOption.activityHint
      : null;
  const eventExpiresAt =
    typeof eventHint?.expiresAt === "number" ? eventHint.expiresAt : 0;
  useEffect(() => {
    const next = [expiresAt, growthExpiresAt, eventExpiresAt]
      .filter((value) => value > clock)
      .sort((a, b) => a - b)[0];
    if (!next) return;
    const timer = setTimeout(
      () => setClock(Date.now()),
      Math.min(next - clock + 1, 2147483647),
    );
    return () => clearTimeout(timer);
  }, [expiresAt, growthExpiresAt, eventExpiresAt, clock]);
  const fresh = advice?.state === "ready" && expiresAt > clock && first;
  const heroes =
    fresh && Array.isArray(first.heroes)
      ? first.heroes
          .filter(isRecord)
          .map((hero) => (typeof hero.name === "string" ? hero.name : ""))
          .filter(Boolean)
      : [];
  const next =
    fresh &&
    growthExpiresAt > clock &&
    isRecord(first.nextStep) &&
    typeof first.nextStep.title === "string" &&
    typeof first.nextStep.reason === "string"
      ? first.nextStep
      : null;
  return (
    <section className="harbor-development" aria-label="账号发展建议">
      <div>
        <h2>你的发展建议</h2>
        <p>
          {fresh && heroes.length
            ? `主线阵容参考：${heroes.join("、")}`
            : failed
              ? "暂时无法读取建议，可在账号资料中重新查看。"
              : reading
                ? "正在读取账号资料并生成建议…"
                : advice?.state === "no_candidate" &&
                    typeof advice.message === "string"
                  ? advice.message
                  : advice
                    ? "更新账号资料后，可以获得阵容和培养建议。"
                    : "正在查看账号资料…"}
        </p>
        {fresh &&
          Array.isArray(advice?.lockedHeroIds) &&
          advice.lockedHeroIds.length > 0 && <p>已保留你指定的英雄。</p>}
        {fresh && lineupOccupancyUnknown(advice?.warnings) && (
          <p>部分英雄占用尚未确认，请更新资料后再决定。</p>
        )}
        {fresh && next ? (
          <>
            <p className="harbor-next-detail">
              下一步参考：{next.title as string}
            </p>
            <p className="harbor-next-detail">{next.reason as string}</p>
          </>
        ) : fresh ? (
          <p>更新库存后，可查看下一步培养参考。</p>
        ) : null}
        {fresh && growthExpiresAt > clock && eventOption && eventHint && (
          <p className="harbor-next-detail">
            活动参考：{eventOption.name as string}升至{" "}
            {eventOption.to as number} 星可满足本期第{" "}
            {eventHint.stage as number} 档的已知星级条件；材料和奖励仍需核对。
          </p>
        )}
        {fresh &&
          (next || (growthExpiresAt > clock && eventOption && eventHint)) && (
            <p>仅供参考，不会自动执行。</p>
          )}
      </div>
      <button
        type="button"
        className="harbor-development-link"
        onClick={() => navigate("account-profile")}
      >
        {fresh
          ? "查看完整建议"
          : advice?.state === "no_candidate" &&
              Array.isArray(advice.lockedHeroIds) &&
              advice.lockedHeroIds.length
            ? "调整英雄选择"
            : "查看账号资料"}
      </button>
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
  const identityKey = JSON.stringify([
    account,
    player?.loginWorldName,
    player?.lastSeen?.playerId,
    player?.lastSeen?.worldId,
    player?.lastSeen?.bornWorldId,
    game?.overview?.player?.playerId,
    game?.overview?.player?.worldId,
    game?.overview?.player?.bornWorldId,
  ]);
  return (
    <>
      {account ? (
        <div className="harbor-summary">
          <Report
            account={account}
            advice={
              <>
                <RecoveryStatus
                  key={identityKey + ":recovery"}
                  account={account}
                />
                <DevelopmentSummary
                  key={identityKey}
                  account={account}
                  connected={connected}
                />
              </>
            }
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
