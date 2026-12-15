import { buildResourceProtection } from "../../../resource-protection-model.mjs";
import {
  type Choice,
  describePlanChanges,
  field,
  freeTasks,
  planFieldName,
  planSelected,
  type Snapshot,
  type Task,
} from "../contracts/plan";
export function PlanReview({
  source,
  changes,
  tasks,
  running,
  explain,
  latest,
  onRebase,
  freeMode,
}: {
  source: Snapshot;
  changes: Choice;
  tasks: Task[];
  running: boolean;
  explain: string;
  latest?: Snapshot;
  onRebase: () => void;
  freeMode: boolean;
}) {
  const review = describePlanChanges(source, changes, tasks),
    candidate = source.settings;
  const pending = tasks.filter((task) => task.observation?.state === "pending");
  const risky = review.rows.filter(
    (row) => row.after && (row.gate || !Object.hasOwn(freeTasks, row.key)),
  );
  const impacts = tasks.filter(
    (task) =>
      planSelected(source, changes, task) &&
      task.gates?.some(
        (key) => changes[key] === true && field(source.settings, key) !== true,
      ),
  );
  const diamondChanged =
    changes["resources.allowDiamonds"] === true &&
    field(source.settings, "resources.allowDiamonds") !== true;
  // Model reads the same choices without altering saved parameters or quoting execution costs.
  const resources = buildResourceProtection({
      settings: candidate,
      controls: tasks,
      choices: changes,
    }),
    diamonds = resources.find((group) => group.id === "diamonds");
  return (
    <>
      {freeMode && (
        <section className="plan-free-scope">
          <h4>免费领奖候选</h4>
          <p>
            普通每日任务奖励、每日活跃宝箱、每周活跃宝箱、每日免费赠礼。只领已达标奖励，不代做任务。
          </p>
          <p>
            广告、邮件附件、钥匙开箱、用券招募、购买和未核查项目均未进入此候选；实际领取仍须满足游戏资格。
          </p>
        </section>
      )}
      <p className="plan-notice">
        {running
          ? "保存会影响后续轮次，保持现有挂机开关。"
          : "仅保存配置，挂机启停由你自行操作。"}{" "}
        不执行领奖或派遣，已发送的请求不会被撤销。
      </p>
      {explain && <p role="status">{explain}</p>}
      <p>
        具体动作：新增 {review.opened.length} 项 · 停用 {review.closed.length}{" "}
        项；另有总控或权限变化 {review.gates.length} 项。
      </p>
      <p className="dim">
        本页只修改已列出的开关。数值、名单、优先级和其他参数保持草稿基准的原值。
      </p>
      {latest && (
        <section className="plan-reconcile">
          <h4>已回读版本 {latest.revision}，请重新比较</h4>
          <p>草稿仍按原基准保留。以最新保存值重建预览后，才能再次决定保存。</p>
          {review.fields.map(([key, value]) => (
            <div className="plan-reconcile-row" key={key}>
              <strong>{planFieldName(source, tasks, key)}</strong>
              <span>基准：{field(source.settings, key) ? "开启" : "关闭"}</span>
              <span>
                最新：
                {field(latest.settings, key) === true
                  ? "开启"
                  : field(latest.settings, key) === false
                    ? "关闭"
                    : "未提供"}
              </span>
              <b>草稿：{value ? "开启" : "关闭"}</b>
            </div>
          ))}
          <button type="button" className="plan-plain" onClick={onRebase}>
            基于最新值重建预览
          </button>
        </section>
      )}
      {(risky.length > 0 || pending.length > 0) && (
        <details className="plan-review-risk" open>
          <summary>需核对的影响（{risky.length + pending.length}）</summary>
          {risky.map((row) => (
            <p key={row.key}>
              {row.label}：{row.cost}
            </p>
          ))}
          {impacts.length > 0 && (
            <p>
              总控放开后可能同时生效：
              {impacts.map((task) => task.label).join("、")}。
            </p>
          )}
          {diamondChanged && (
            <>
              <p>自动钻石权限将放开，仍受以下限制及各分项约束：</p>
              {diamonds?.parameters
                .filter((parameter) =>
                  [
                    "resources.diamondDailyLimit",
                    "resources.diamondThreshold",
                  ].includes(parameter.key),
                )
                .map((parameter) => (
                  <p key={parameter.key}>
                    {parameter.label}：{parameter.value}
                  </p>
                ))}
              <p>
                候选已选关联入口：
                {diamonds?.items
                  .filter((item) => item.selected)
                  .map((item) => item.label)
                  .join("、") || "尚未选中已知关联入口"}
                。
              </p>
            </>
          )}
          {pending.length > 0 && (
            <p>
              原有待确认结果：{pending.map((task) => task.label).join("、")}
              。请先核对游戏或日志，保存配置不代表这些请求已经失败。
            </p>
          )}
        </details>
      )}
      {!review.fields.length && <p>与当前已保存配置一致，无需重复保存。</p>}
      {(
        [
          ["开启", "将开启"],
          ["关闭", "将关闭"],
          ["调整", "组合字段同步调整"],
        ] as const
      ).map(([kind, title]) => {
        const rows = review.rows.filter((row) => row.kind === kind);
        return (
          rows.length > 0 && (
            <details className="plan-review-group" open key={kind}>
              <summary>
                {title}（{rows.length}）
              </summary>
              {rows.map((row) => (
                <div className="change-row" key={row.key}>
                  <span>
                    {row.label}
                    {row.gate && <small> · 总控/权限</small>}
                  </span>
                  <b>
                    {row.before === row.after
                      ? "组合字段调整"
                      : row.after
                        ? "关闭 → 开启"
                        : "开启 → 关闭"}
                  </b>
                </div>
              ))}
            </details>
          )
        );
      })}
      <details className="plan-review-group">
        <summary>保持不变的动作（{review.retained.length}）</summary>
        {review.retained.map((task) => (
          <p key={task.key}>
            {task.label} ·{" "}
            {planSelected(source, {}, task) ? "保持已选" : "保持未选"}
          </p>
        ))}
      </details>
      {review.fields.length > 0 && (
        <details className="plan-review-group">
          <summary>全部字段变化（{review.fields.length}）</summary>
          {review.fields.map(([key, value]) => (
            <div className="change-row" key={key}>
              <span>
                {planFieldName(source, tasks, key)}
                <small className="plan-diagnostic">{key}</small>
              </span>
              <b>
                {field(source.settings, key) === true ? "开启" : "关闭"} →{" "}
                {value ? "开启" : "关闭"}
              </b>
            </div>
          ))}
        </details>
      )}
    </>
  );
}
