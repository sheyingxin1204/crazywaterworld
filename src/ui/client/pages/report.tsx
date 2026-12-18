import { ArrowRight, ScrollText } from "lucide-react";
import {
  Fragment,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { concreteActions, selectedActions } from "../contracts/home";
import {
  blockedTarget,
  cost,
  reason,
  status,
  type Task,
  taskName,
} from "../contracts/plan";
import { getConsoleStore } from "../lib/console-store";
import { navigate, openOverview } from "../lib/navigation";
import { formatGameTime } from "../lib/time";
import "./report.css";

const labels = ["全部", "最近成功", "等待中", "需处理", "待确认", "未检查"];
interface ReportView {
  filter: string;
  key: string;
  expanded: boolean;
  scroll: number;
  restoreFocus: boolean;
}
const reportViews = new Map<string, ReportView>();
function taskArt(key: string) {
  if (key.endsWith("claimGift")) return "gold";
  if (key.endsWith("claimTasks")) return "parcel";
  if (key.endsWith("claimWeeklyChest")) return "wood";
  if (key.includes("building")) return "building";
  if (key.includes("farm")) return "wheat";
  if (key.includes("mail")) return "parcel";
  if (key.includes("hero")) return "gold";
  if (key.includes("factory")) return "toolbox";
  return "teal";
}
export function Report({
  account,
  controls,
  running,
  connected,
  recovery,
  advice,
}: {
  account: string;
  controls?: Task[];
  running: boolean;
  connected: boolean;
  recovery?: boolean;
  advice?: ReactNode;
}) {
  const remembered = reportViews.get(account);
  const [filter, show] = useState(remembered?.filter ?? "全部");
  const [key, choose] = useState(remembered?.key ?? "");
  const [expanded, expand] = useState(remembered?.expanded ?? false);
  const [narrow, setNarrow] = useState(
    () => window.matchMedia("(max-width:850px)").matches,
  );
  const root = useRef<HTMLElement>(null);
  const view = useRef({ filter, key, expanded });
  view.current = { filter, key, expanded };
  useLayoutEffect(() => {
    const media = window.matchMedia("(max-width:850px)");
    const changed = () => setNarrow(media.matches);
    media.addEventListener("change", changed);
    const saved = reportViews.get(account);
    const frame = saved
      ? requestAnimationFrame(() => {
          window.scrollTo(0, saved.scroll);
          const button =
            [
              ...(root.current?.querySelectorAll<HTMLButtonElement>(
                ".report-row",
              ) ?? []),
            ].find((node) => node.dataset.reportKey === saved.key) ||
            root.current?.querySelector<HTMLButtonElement>(
              '.report-filters [aria-pressed="true"]',
            );
          if (saved.restoreFocus) button?.focus({ preventScroll: true });
        })
      : undefined;
    const unsubscribe = getConsoleStore().subscribe((state, previous) => {
      if (
        previous.currentAccountId === account &&
        previous.view.page === "overview" &&
        !previous.view.area &&
        (state.currentAccountId !== account ||
          state.view.page !== "overview" ||
          state.view.area)
      )
        reportViews.set(account, {
          ...view.current,
          scroll: window.scrollY,
          restoreFocus: !!root.current?.contains(document.activeElement),
        });
    });
    return () => {
      media.removeEventListener("change", changed);
      unsubscribe();
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [account]);
  const selected = selectedActions(controls ?? []);
  const actions = concreteActions(controls ?? []).filter(
    (t) => t.enabled || t.observation?.state === "pending",
  );
  const rank = ["待确认", "需处理", "等待中", "最近成功", "未检查"];
  const matching = actions
    .filter((t) => filter === "全部" || status(t) === filter)
    .sort((a, b) => rank.indexOf(status(a)) - rank.indexOf(status(b)));
  const task = matching.find((t) => t.key === key) ?? matching[0];
  const visible = expanded ? matching : matching.slice(0, 5);
  if (!expanded && key && task && !visible.includes(task))
    visible[visible.length - 1] = task;
  const pending = actions.filter((t) => status(t) === "待确认").length;
  const time = Math.max(
    0,
    ...actions.map((t) => t.observation?.checkedAt ?? 0),
  );
  const jump = () => {
    if (!task || recovery) return navigate("settings");
    if (status(task) === "待确认") {
      document
        .getElementById("home-root")
        ?.dispatchEvent(new Event("role-journal"));
      return;
    }
    document.getElementById("home-root")?.dispatchEvent(
      new CustomEvent("home-setting", {
        detail: { account, key: blockedTarget(task, controls ?? []) },
      }),
    );
  };
  const detailPanel = (
    <aside
      className="report-detail"
      id="report-detail"
      aria-label="任务原因与设置"
    >
      {narrow && (
        <button
          type="button"
          className="report-collapse"
          onClick={() => {
            choose("");
            root.current
              ?.querySelector<HTMLButtonElement>(
                `.report-row[data-report-key="${CSS.escape(key)}"]`,
              )
              ?.focus({ preventScroll: true });
          }}
        >
          收起任务详情
        </button>
      )}
      <div
        className="report-illustration"
        style={{
          backgroundImage: `var(--art-${taskArt(task?.key ?? "building")})`,
        }}
        aria-hidden="true"
      />
      <h3>
        {task
          ? status(task) === "需处理"
            ? "为什么没执行？"
            : status(task) === "等待中"
              ? "还在等什么？"
              : taskName(task)
          : "下一步做什么？"}
      </h3>
      <p>{task ? reason(task) : "进入自动化中心查看已选任务和资源消耗。"}</p>
      {task && (
        <>
          <div>
            <span>任务</span>
            <b>{taskName(task)}</b>
          </div>
          <div>
            <span>资源</span>
            <b>{cost(task)}</b>
          </div>
          {task.gates?.map((g) => {
            const gate = controls?.find((t) => t.key === g);
            return gate ? (
              <div key={g}>
                <span>{gate.label}</span>
                <b>{gate.enabled ? "已开启" : "已关闭"}</b>
              </div>
            ) : null;
          })}
          {status(task) === "待确认" && <p>先核对游戏内结果，避免重复操作。</p>}
        </>
      )}
      <button
        type="button"
        onClick={task || recovery ? jump : () => navigate("automation")}
      >
        {task && status(task) === "待确认"
          ? "核对本角色日志"
          : task?.blockedBy?.length
            ? "去检查开关"
            : task || recovery
              ? "查看设置"
              : "选择任务"}{" "}
        <ArrowRight size={18} />
      </button>
    </aside>
  );
  return (
    <section ref={root} className="report" aria-label="托管报告">
      {narrow && advice}
      <div className="report-body">
        <div className="report-title">
          <h2>最近运行情况</h2>
          <button type="button" onClick={() => navigate("automation")}>
            管理计划 <ArrowRight size={17} />
          </button>
        </div>
        <p>
          {!connected
            ? "未连接，以下为上次同步的记录"
            : running
              ? "挂机中"
              : "挂机已停止，以下为最近记录"}
          　
          {time > 0 &&
            `最近检查 ${formatGameTime(time * 1000).slice(0, 16)}（北京时间）`}
          <span className="report-plan">
            {" "}
            · 当前计划：已保存配置，已选 {selected.length} 项
          </span>
        </p>

        {pending > 0 && (
          <div className="report-pending" role="status">
            有 {pending} 项结果待确认，请先核对，避免重复操作。
            <button
              type="button"
              onClick={() => {
                show("待确认");
                choose("");
                expand(false);
              }}
            >
              查看待确认
            </button>
          </div>
        )}
        <div className="report-filters">
          {labels.map((label) => {
            const n =
              label === "全部"
                ? actions.length
                : actions.filter((t) => status(t) === label).length;
            return n || filter === label || label === "全部" ? (
              <button
                type="button"
                aria-pressed={label === filter}
                key={label}
                onClick={() => {
                  show(label);
                  choose("");
                  expand(false);
                }}
              >
                {label} {n}
              </button>
            ) : null;
          })}
        </div>
        {recovery && <p role="alert">配置需要恢复，请在高级配置中检查。</p>}
        {!visible.length && (
          <p className="report-blank">
            {!controls
              ? "等待读取配置"
              : !selected.length
                ? "还没有选择执行任务，可以从自动化中心开始。"
                : "此分类暂无任务"}
          </p>
        )}
        {visible.map((t) => (
          <Fragment key={t.key}>
            <button
              type="button"
              className="report-row"
              data-report-key={t.key}
              aria-pressed={narrow ? key === t.key : task?.key === t.key}
              aria-expanded={narrow ? key === t.key : undefined}
              aria-controls={
                narrow && key === t.key ? "report-detail" : undefined
              }
              onClick={() => {
                choose(t.key);
              }}
            >
              <span
                className={`island-art art-${taskArt(t.key)}`}
                aria-hidden="true"
              />
              <b>{taskName(t)}</b>
              <span className="report-summary">
                <strong data-status={status(t)}>{status(t)}</strong>
                <small>{reason(t)}</small>
              </span>
              <ArrowRight size={18} />
            </button>
            {narrow && key === t.key && detailPanel}
          </Fragment>
        ))}
        {matching.length > 5 && (
          <button
            className="report-all"
            type="button"
            onClick={() => expand(!expanded)}
          >
            {expanded ? "收起列表" : `展开其余 ${matching.length - 5} 项`}
          </button>
        )}
        <div className="report-links">
          <button
            type="button"
            onClick={() => openOverview("overview-task-groups")}
          >
            完整运行概览
          </button>
          <button
            type="button"
            onClick={() =>
              document
                .getElementById("home-root")
                ?.dispatchEvent(new Event("role-journal"))
            }
          >
            <ScrollText size={16} />
            本角色日志
          </button>
        </div>
        <p className="report-scope">这里只展示最近结果，不代表全天收益。</p>
      </div>
      {!narrow && (
        <div className="report-side">
          {advice}
          {detailPanel}
        </div>
      )}
    </section>
  );
}
