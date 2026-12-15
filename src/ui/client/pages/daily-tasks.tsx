import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useStore } from "zustand";
import { Badge } from "../../badge";
import { Button } from "../../button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../../card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../table";
import {
  type DailyTask,
  dailyCounts,
  dailyReached,
  dailyStatus,
  parseDailyOutcome,
  parseDailyTasks,
} from "../contracts/daily-tasks";
import { createAccountRequest } from "../lib/api";
import { type ConsoleState, getConsoleStore } from "../lib/console-store";
import { formatGameTime } from "../lib/time";

// A submitted action can outlive this view. Wait for it before rereading the same account.
const pending = new Map<string, Promise<string>>();

function connectionHint(state: ConsoleState) {
  const id = state.currentAccountId;
  if (!id) return "请先选择账号";
  const status = state.accountsById[id]?.status;
  if (status?.paused) return "账号已暂停，请先恢复托管";
  if (status?.reconnecting) return "账号正在重连";
  if (status?.loginBlocked || state.disconnected.has(id))
    return "请先连接当前账号";
  return "";
}

function TaskList({ account }: { account: string }) {
  const [filter, setFilter] = useState("全部");
  const [tasks, setTasks] = useState<DailyTask[] | null>(null);
  const [busy, setBusy] = useState(true);
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [order, setOrder] = useState("original");
  const [readAt, setReadAt] = useState<number>();
  const [today, setToday] = useState(() =>
    formatGameTime(Date.now()).slice(0, 10),
  );
  const restoreScroll = useRef<number | undefined>(undefined);
  const staleDay = !!readAt && formatGameTime(readAt).slice(0, 10) !== today;
  useEffect(() => {
    const timer = setInterval(
      () => setToday(formatGameTime(Date.now()).slice(0, 10)),
      60000,
    );
    return () => clearInterval(timer);
  }, []);
  useLayoutEffect(() => {
    if (busy || restoreScroll.current === undefined) return;
    const position = restoreScroll.current;
    restoreScroll.current = undefined;
    const frame = requestAnimationFrame(() => {
      const state = getConsoleStore().getState();
      if (state.currentAccountId === account && state.view.page === "dailies")
        window.scrollTo(0, position);
    });
    return () => cancelAnimationFrame(frame);
  }, [account, busy]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: Manual refresh and settled writes both require a fresh survey.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function read() {
      try {
        await pending.get(account)?.catch(() => {});
        signal.throwIfAborted();
        const data = await createAccountRequest(account)("/api/dailies", {
          signal,
        });
        if (!signal.aborted) {
          setTasks(parseDailyTasks(data));
          setReadAt(Date.now());
          setToday(formatGameTime(Date.now()).slice(0, 10));
        }
      } catch (err) {
        if (!signal.aborted) {
          setError(
            (tasks
              ? "本次读取失败，以下保留上次进度，只读显示。"
              : "日常进度读取失败，请重试。") +
              (err instanceof Error ? err.message : ""),
          );
        }
      } finally {
        if (!signal.aborted) setBusy(false);
      }
    }
    void read();
    return () => controller.abort();
  }, [account, revision]);

  function refresh() {
    restoreScroll.current = window.scrollY;
    setBusy(true);
    setError("");
    setRevision((n) => n + 1);
  }

  async function execute(task: DailyTask) {
    const action = task.action;
    const state = getConsoleStore().getState();
    if (
      !action ||
      busy ||
      error ||
      staleDay ||
      pending.has(account) ||
      state.view.page !== "dailies" ||
      state.currentAccountId !== account ||
      connectionHint(state)
    )
      return;
    if (
      action.ruby &&
      !window.confirm(`花费 ${action.ruby} 钻石完成「${task.title}」？`)
    )
      return;
    setBusy(true);
    setError("");
    setNotice(`正在处理「${task.title}」…`);
    const job = createAccountRequest(account)("/api/dailies/single", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        confirm: true,
        token: action.token,
        paid: action.ruby > 0,
      }),
    }).then(parseDailyOutcome);
    pending.set(account, job);
    try {
      setNotice(await job);
    } catch (err) {
      setNotice(
        `本次结果待确认，先核对最新进度，不会自动重试。「${task.title}」${err instanceof Error ? err.message : ""}`,
      );
    } finally {
      pending.delete(account);
      refresh();
    }
  }

  const filtered =
    tasks?.filter((t) => {
      if (filter === "可操作") return !!t.action;
      if (filter === "已领取") return t.rewardClaimed;
      if (filter === "待完成")
        return !t.rewardClaimed && t.progress < t.targetProgress;
      if (filter === "达标未领")
        return !t.rewardClaimed && t.progress >= t.targetProgress;
      return true;
    }) ?? [];
  const counts = dailyCounts(tasks ?? []);
  const priority = (task: DailyTask) => {
    if (order === "claimed") return task.rewardClaimed ? 0 : 1;
    if (order === "progress")
      return !dailyReached(task) ? 0 : task.rewardClaimed ? 2 : 1;
    return dailyReached(task) && !task.rewardClaimed && task.action
      ? 0
      : !task.rewardClaimed && task.action
        ? 1
        : !dailyReached(task)
          ? 2
          : task.rewardClaimed
            ? 4
            : 3;
  };
  const displayed =
    order === "original"
      ? filtered
      : filtered
          .map((task, index) => ({ task, index }))
          .sort(
            (a, b) => priority(a.task) - priority(b.task) || a.index - b.index,
          )
          .map(({ task }) => task);
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{staleDay ? "上次日常快照" : "今日进度"}</h2>
        </CardTitle>
        {tasks && (
          <CardDescription>
            <span className="block">
              已达标 {counts.reached} / {tasks.length}
            </span>
            <span className="block">
              奖励已领 {counts.claimed} 项 · 达标未领 {counts.unclaimed} 项 ·
              可领奖 {counts.claimable} 项
            </span>
          </CardDescription>
        )}
        <CardAction>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => {
              setNotice("");
              refresh();
            }}
          >
            刷新进度
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        {readAt && (
          <p className="daily-read-at dim">
            读取于 {formatGameTime(readAt)}（北京时间）
          </p>
        )}
        {staleDay && (
          <p role="alert">
            上次日常记录已跨日，以下为旧快照。请刷新今日进度后再操作。
          </p>
        )}
        {tasks && tasks.length > 0 && (
          <progress
            className="daily-meter"
            aria-label="今日达标进度"
            value={counts.reached}
            max={tasks.length}
          />
        )}
        <p role="status" className="dim mb-2 empty:hidden">
          {notice || (busy ? "正在读取任务进度…" : "")}
        </p>
        {error && <p role="alert">{error}</p>}
        {tasks?.length === 0 && <p className="dim">当前账号暂无日常任务</p>}
        {tasks && tasks.length > 0 && (
          <div className="table-stack">
            <div className="daily-filters">
              {["全部", "可操作", "待完成", "达标未领", "已领取"].map(
                (name) => (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={name === filter}
                    onClick={() => setFilter(name)}
                  >
                    {name}
                  </button>
                ),
              )}
            </div>
            <div className="daily-sort">
              <label>
                任务排序
                <select
                  aria-label="任务排序"
                  value={order}
                  onChange={(event) => setOrder(event.target.value)}
                >
                  <option value="original">原始顺序</option>
                  <option value="rewards">领奖优先</option>
                  <option value="progress">进行中优先</option>
                  <option value="claimed">已领奖优先</option>
                </select>
              </label>
              {order !== "original" && (
                <button type="button" onClick={() => setOrder("original")}>
                  恢复原顺序
                </button>
              )}
            </div>
            {!filtered.length && <p role="status">此分类暂无任务</p>}
            <Table aria-label="日常任务进度" aria-busy={busy}>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">任务</TableHead>
                  <TableHead scope="col">进度</TableHead>
                  <TableHead scope="col">状态</TableHead>
                  <TableHead scope="col">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {displayed.map((task) => (
                  <TableRow key={task.id}>
                    <TableCell>
                      <span className="font-medium">{task.title}</span>
                      {task.detail && (
                        <p className="daily-reason">{task.detail}</p>
                      )}
                      {task.condition && (
                        <details className="daily-condition">
                          <summary>查看条件与消耗</summary>
                          <p>{task.condition}</p>
                        </details>
                      )}
                    </TableCell>
                    <TableCell
                      data-label="进度"
                      className="whitespace-nowrap tabular-nums"
                    >
                      {task.progress} / {task.targetProgress}
                    </TableCell>
                    <TableCell data-label="状态">
                      <Badge
                        data-daily-state={dailyStatus(task)}
                        variant={task.action ? "secondary" : "outline"}
                      >
                        {dailyStatus(task)}
                      </Badge>
                    </TableCell>
                    <TableCell data-label="操作">
                      {task.action && (
                        <div className="daily-actions">
                          <p className="daily-action-cost">
                            {task.costs.length
                              ? task.costs.join(" · ")
                              : dailyReached(task)
                                ? "领取达标奖励"
                                : "具体消耗见条件"}
                          </p>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy || !!error || staleDay}
                            onClick={() => void execute(task)}
                          >
                            {task.action.label}
                          </Button>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
function DailyTasksPage() {
  const store = getConsoleStore();
  const active = useStore(store, (state) => state.view.page === "dailies");
  const account = useStore(store, (state) => state.currentAccountId);
  const hint = useStore(store, connectionHint);
  if (!active) return null;
  if (hint || !account)
    return (
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>日常任务</h2>
          </CardTitle>
          <CardDescription>{hint}</CardDescription>
        </CardHeader>
      </Card>
    );
  return <TaskList key={account} account={account} />;
}

export function mountDailyTasks(host: HTMLElement) {
  createRoot(host).render(<DailyTasksPage />);
}
