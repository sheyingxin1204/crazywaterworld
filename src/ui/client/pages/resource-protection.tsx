import { useState } from "react";
import { buildResourceProtection } from "../../../resource-protection-model.mjs";
import {
  type Choice,
  field,
  type Snapshot,
  type Task,
} from "../contracts/plan";
import { formatGameTime } from "../lib/time";
export function ResourceProtection({
  source,
  tasks,
  choices,
  identity,
  stale,
  onLocate,
}: {
  source: Snapshot;
  tasks: Task[];
  choices: Choice;
  identity: string;
  stale: boolean;
  onLocate: (key: string) => void;
}) {
  const [all, setAll] = useState(false);
  const groups = buildResourceProtection({
    settings: source.settings,
    controls: tasks,
    choices,
    usage: source.usage,
    pendingUsage: source.pendingUsage,
  });
  return (
    <>
      <p className="resource-identity">{identity}</p>
      <p className="dim resource-context">
        版本 {source.revision} ·{" "}
        {Object.entries(choices).some(
          ([key, value]) => value !== field(source.settings, key),
        )
          ? "含未保存草稿"
          : "已保存配置"}
        {source.readAt && (
          <> · 读取于 {formatGameTime(source.readAt)}（北京时间）</>
        )}
      </p>
      {stale && (
        <p role="alert">
          配置版本或保存状态已变化，以下为草稿基准的参考。请先核对并重新读取。
        </p>
      )}
      <p className="resource-scope-note">
        查看与定位不会执行任务；具体消耗以原任务条件和游戏回读为准。
      </p>
      <label className="resource-filter">
        <input
          type="checkbox"
          checked={all}
          onChange={(event) => setAll(event.target.checked)}
        />
        含未选关联入口
      </label>
      <div className="resource-groups">
        {groups.map((group) => (
          <details
            key={group.id}
            className="resource-group"
            data-resource-kind={group.id}
            open={group.id === "diamonds"}
          >
            <summary>
              <strong>{group.title}</strong>
              <span>
                已选 {group.items.filter((item) => item.selected).length} 个入口
              </span>
            </summary>
            <p className="resource-policy">{group.status}</p>
            {group.id === "diamonds" && (
              <dl className="resource-key-limits">
                {group.parameters
                  .filter((parameter) =>
                    [
                      "resources.diamondDailyLimit",
                      "resources.diamondThreshold",
                    ].includes(parameter.key),
                  )
                  .map((parameter) => (
                    <div key={parameter.key}>
                      <dt>{parameter.label}</dt>
                      <dd>{parameter.value}</dd>
                    </div>
                  ))}
              </dl>
            )}
            <p>{group.note}</p>
            <p className="resource-usage">{group.usage}</p>
            {group.parameters.length > 0 && (
              <details className="resource-parameters">
                <summary>查看原限制与参数（{group.parameters.length}）</summary>
                <dl>
                  {group.parameters.map((parameter) => (
                    <div key={parameter.key}>
                      <dt>{parameter.label}</dt>
                      <dd>
                        {parameter.value}
                        <button
                          type="button"
                          className="plan-plain"
                          onClick={() => onLocate(parameter.key)}
                        >
                          定位原参数
                        </button>
                      </dd>
                    </div>
                  ))}
                </dl>
              </details>
            )}
            <h4>关联入口</h4>
            {group.items.filter((item) => all || item.selected).length ===
              0 && (
              <p className="dim">
                当前没有已选关联入口，可勾选“含未选关联入口”查看。
              </p>
            )}
            {group.items
              .filter((item) => all || item.selected)
              .map((item) => (
                <div
                  className="resource-task"
                  key={item.key}
                  data-resource-task={item.key}
                >
                  <div>
                    <strong>{item.label}</strong>
                    <span>{item.selected ? "已选" : "未选"}</span>
                    <p>{item.note}</p>
                    {item.progress && (
                      <p className="resource-observation">
                        原任务最近记录：{item.progress}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    className="plan-plain"
                    onClick={() => onLocate(item.key)}
                  >
                    查看原设置
                  </button>
                </div>
              ))}
          </details>
        ))}
      </div>
    </>
  );
}
