import { ArrowRight, ScrollText } from "lucide-react";
import { useState } from "react";
import { selectedActions } from "../contracts/home";
import {
  blockedTarget,
  cost,
  reason,
  status,
  type Task,
  taskName,
} from "../contracts/plan";
import { navigate, openOverview } from "../lib/navigation";
import { formatGameTime } from "../lib/time";
import "./report.css";

const labels = ["全部", "最近成功", "等待中", "需处理", "待确认", "未检查"];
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
}: {
  account: string;
  controls?: Task[];
  running: boolean;
  connected: boolean;
  recovery?: boolean;
}) {
  const [filter, show] = useState("全部");
  const [key, choose] = useState("");
  const [expanded, expand] = useState(false);
  const selected = selectedActions(controls ?? []);
  const rank = ["待确认", "需处理", "等待中", "最近成功", "未检查"];
  const matching = selected
    .filter((t) => filter === "全部" || status(t) === filter)
    .sort((a, b) => rank.indexOf(status(a)) - rank.indexOf(status(b)));
  const visible = expanded ? matching : matching.slice(0, 5);
  const task = visible.find((t) => t.key === key) ?? visible[0];
  const time = Math.max(
    0,
    ...selected.map((t) => t.observation?.checkedAt ?? 0),
  );
  const jump = () => {
    if (!task || recovery) return navigate("settings");
    document.getElementById("home-root")?.dispatchEvent(
      new CustomEvent("home-setting", {
        detail: { account, key: blockedTarget(task, controls ?? []) },
      }),
    );
  };
  return (
    <section className="report" aria-label="托管报告">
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
          　{time > 0 && `最近检查 ${formatGameTime(time * 1000).slice(5, 16)}`}
        </p>
        <div className="report-filters">
          {labels.map((label) => {
            const n =
              label === "全部"
                ? selected.length
                : selected.filter((t) => status(t) === label).length;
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
          <button
            type="button"
            className="report-row"
            key={t.key}
            aria-pressed={task?.key === t.key}
            onClick={() => {
              choose(t.key);
              if (window.matchMedia("(max-width:850px)").matches)
                document
                  .getElementById("report-detail")
                  ?.scrollIntoView({ block: "nearest" });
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
      </div>
      <aside className="report-detail" id="report-detail">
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
            {status(task) === "待确认" && (
              <p>先核对游戏内结果，避免重复操作。</p>
            )}
          </>
        )}
        <button
          type="button"
          onClick={task || recovery ? jump : () => navigate("automation")}
        >
          {task?.blockedBy?.length
            ? "去检查开关"
            : task || recovery
              ? "查看设置"
              : "选择任务"}{" "}
          <ArrowRight size={18} />
        </button>
      </aside>
    </section>
  );
}
