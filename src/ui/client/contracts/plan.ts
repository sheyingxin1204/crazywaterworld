import { activityAutomationSettingFields } from "../../../activity-automation.mjs";
import { concreteActions, type HomeControl } from "./home";
import { isRecord } from "./login-settings";

export type Task = HomeControl & {
  fields?: string[];
  help?: string;
  configTarget?: string;
  progress?: string;
  condition?: string;
  observation?: { state?: string; text?: string; checkedAt?: number | null };
};
export const freeTasks: Record<string, string> = {
  "dailies.claimTasks": "只领取已完成的普通每日任务奖励，不代做任务。",
  "dailies.claimDailyChest": "每日活跃度达到档位后领取，不使用钥匙。",
  "dailies.claimWeeklyChest": "本周活跃度达到档位后领取。",
  "dailies.claimGift": "每天检查一次免费赠礼，已领取就跳过。",
};
const costs: Record<string, string> = {
  "schedule.seasonChest": "每箱消耗 3 把赛季钥匙",
  "schedule.ticketRecruit": "使用招募券",
  "schedule.shop": "购买商品，需核对货币和限额",
  "gold.enabled": "付费点金，涉及钻石",
  "building.upgrade": "升级会消耗建筑材料",
  "building.build": "建造会消耗材料",
  "factory.produce": "生产会扣除配方原料",
  "treasure.enabled": "检查舰队、汽油、维修和加速设置",
  "resources.allowDiamonds": "开放其他任务使用钻石的权限",
  "schedule.mail": "领取邮件附件，范围以邮件规则为准",
};
export function cost(task: Task) {
  if (Object.hasOwn(freeTasks, task.key)) return "仅领奖";
  if (Object.hasOwn(costs, task.key)) return costs[task.key];
  if (task.group === "总控制" || /^分组控制/.test(task.observation?.text ?? ""))
    return "影响子任务";
  return "消耗待核对";
}
export function taskName(t: Task) {
  return t.key === "building.collect" ? "自动领取产出" : t.label;
}
export function status(t: Task) {
  if (t.observation?.state === "pending") return "待确认";
  if (!t.enabled) return "已关闭";
  if (
    t.blockedBy?.length ||
    t.configurationNote ||
    t.observation?.state === "error"
  )
    return "需处理";
  if (t.observation?.state === "ok") return "最近成功";
  if (t.observation?.state === "waiting" || t.observation?.checkedAt)
    return "等待中";
  return "未检查";
}
export function reason(t: Task) {
  if (t.observation?.state === "pending")
    return t.observation.text || "上次操作结果待确认，请先核对。";
  if (t.blockedBy?.length) return `受限于${t.blockedBy.join("、")}`;
  return (
    t.configurationNote || t.observation?.text || t.condition || "暂无执行记录"
  );
}
export function blockedTarget(task: Task, controls: Task[]) {
  return (
    task.gates?.find((k) => controls.some((c) => c.key === k && !c.enabled)) ??
    task.key
  );
}
export function category(t: Task) {
  if (
    Object.hasOwn(freeTasks, t.key) ||
    t.key === "schedule.mail" ||
    t.key === "dailies.enabled"
  )
    return "每日福利";
  if (t.group === "总控制") return "总开关";
  if (t.group === "活动") return "活动";
  if (t.group === "基地" || t.group === "采集") return "基地经营";
  if (t.group === "任务与领奖" || t.group === "日常行动") return "日常与奖励";
  return t.group || "其他";
}

export interface Snapshot {
  mappedTasks: string[];
  names: Record<string, string>;
  settings: Record<string, unknown>;
  revision: number;
  baseRevision: string;
  usage?: unknown;
  pendingUsage?: unknown;
  readAt?: number;
  issue?: string;
}
export function snapshot(value: unknown): Snapshot {
  if (
    !isRecord(value) ||
    !isRecord(value.settings) ||
    !isRecord(value.settings.dailies) ||
    !isRecord(value.settings.schedule) ||
    typeof value.revision !== "number" ||
    !Number.isSafeInteger(value.revision) ||
    typeof value.baseRevision !== "string"
  )
    throw Error("配置格式异常，请前往高级配置核对");
  if (isRecord(value.recovery) && value.recovery.required)
    throw Error("配置需要恢复，请先打开高级配置");
  return {
    names: Object.fromEntries(
      Array.isArray(value.tasks)
        ? value.tasks
            .filter(
              (t) =>
                isRecord(t) &&
                typeof t.key === "string" &&
                typeof t.label === "string",
            )
            .map((t) => [`schedule.${t.key}`, t.label])
        : [],
    ),
    mappedTasks:
      isRecord(value.rules) && Array.isArray(value.rules.mappedTasks)
        ? value.rules.mappedTasks.filter((k) => typeof k === "string")
        : [],
    settings: value.settings,
    revision: value.revision,
    baseRevision: value.baseRevision,
    usage: value.usage,
    pendingUsage: value.pendingUsage,
    readAt: Date.now(),
    issue:
      isRecord(value.compatibility) &&
      typeof value.compatibility.error === "string"
        ? value.compatibility.error
        : undefined,
  };
}
export type Choice = Record<string, boolean>;
export function field(settings: unknown, key: string): unknown {
  return key
    .split(".")
    .reduce<unknown>(
      (obj, k) => (isRecord(obj) && Object.hasOwn(obj, k) ? obj[k] : undefined),
      settings,
    );
}
export function applyChoices(source: Snapshot, choices: Choice) {
  const settings = structuredClone(source.settings);
  for (const [key, value] of Object.entries(choices)) {
    const [group, name, ...rest] = key.split(".");
    const section = settings[group];
    if (
      rest.length ||
      !Object.hasOwn(settings, group) ||
      !isRecord(section) ||
      !Object.hasOwn(section, name) ||
      typeof section[name] !== "boolean" ||
      typeof value !== "boolean"
    )
      throw Error("配置已变化，请重新读取");
    section[name] = value;
  }
  return {
    revision: source.revision,
    baseRevision: source.baseRevision,
    settings,
  };
}

// 只关闭会启动动作的开关。保留名单、阵容、预算和数值。舰队独立策略不能由此处覆盖。
export function rewardPlan(source: Snapshot, controls: Task[]) {
  const patch: Choice = {};
  const { settings } = source;
  if (
    !["dailies.enabled", ...Object.keys(freeTasks)].every(
      (k) =>
        typeof field(settings, k) === "boolean" &&
        controls.some((c) => c.key === k),
    )
  )
    throw Error("领奖配置不完整，请重新读取后再选择。");
  const fleets = field(settings, "fleetSpeed.fleets");
  if (Array.isArray(fleets) && fleets.some((f) => f.march || f.repair))
    throw Error("请先在舰队调度中核对并关闭逐队加速，再选择免费方案。");
  const off = (key: string) => {
    if (field(settings, key) === true) patch[key] = false;
  };
  for (const task of controls)
    for (const key of task.fields ?? [task.key]) off(key);
  for (const [section, obj] of Object.entries(settings)) {
    if (!isRecord(obj) || section === "login") continue;
    for (const key of Object.keys(obj)) {
      if (section === "schedule" && source.mappedTasks.includes(key)) continue;
      if (
        ["schedule", "activityAutomation", "loop", "tasks"].includes(section) ||
        key === "enabled" ||
        key === "runEnabled" ||
        key === "allowDiamonds"
      )
        off(`${section}.${key}`);
    }
  }
  for (const key of [
    "arena.claimTask",
    "league.claimTask",
    "resident.rewards",
    "radar.repairIdle",
    "farm.speedUp",
    "merchant.autoSpeedUp",
    "merchant.autoUpgrade",
    "weeklyActivity.autoClaim",
  ])
    off(key);
  for (const key of ["dailies.enabled", ...Object.keys(freeTasks)])
    patch[key] = true;
  return patch;
}

export function planSelected(
  source: Snapshot | undefined,
  choices: Choice,
  task: Task,
) {
  const keys = task.fields ?? [task.key];
  return keys.every((key) => typeof field(source?.settings, key) === "boolean")
    ? keys.every(
        (key) => (choices[key] ?? field(source?.settings, key)) === true,
      )
    : task.enabled;
}
const extraNames: Record<string, string> = {
  ...Object.fromEntries(
    activityAutomationSettingFields.map((item) => [
      item.key,
      item.label + "分组",
    ]),
  ),
  "tasks.main": "主线任务奖励",
  "tasks.branch": "支线任务奖励",
  "tasks.achievements": "成就奖励",
  "farm.speedUp": "农田自动加速",
  "merchant.autoSpeedUp": "使用商会指针",
  "merchant.autoUpgrade": "自动升级商船",
  "weeklyActivity.autoClaim": "军备竞赛自动领奖",
};
export function planFieldName(source: Snapshot, tasks: Task[], key: string) {
  return (
    tasks.find((task) => task.key === key)?.label ||
    tasks.find((task) => task.fields?.includes(key))?.label ||
    source.names[key] ||
    extraNames[key] ||
    "当前目录未命名的设置"
  );
}
export interface PlanChange {
  key: string;
  label: string;
  before: boolean;
  after: boolean;
  fields: string[];
  gate: boolean;
  cost: string;
  kind: "开启" | "关闭" | "调整";
}
export function describePlanChanges(
  source: Snapshot,
  choices: Choice,
  tasks: Task[],
) {
  const fields = Object.entries(choices).filter(
    ([key, value]) => field(source.settings, key) !== value,
  );
  const touched = new Set(fields.map(([key]) => key)),
    claimed = new Set<string>(),
    actions = concreteActions(tasks),
    actionKeys = new Set(actions.map((task) => task.key));
  const rows: PlanChange[] = [];
  for (const task of [
    ...new Map(tasks.map((task) => [task.key, task])).values(),
  ]) {
    const changed = (task.fields ?? [task.key]).filter((key) =>
      touched.has(key),
    );
    if (!changed.length) continue;
    const before = planSelected(source, {}, task),
      after = planSelected(source, choices, task);
    for (const key of changed) claimed.add(key);
    rows.push({
      key: task.key,
      label: taskName(task),
      before,
      after,
      fields: changed,
      gate: !actionKeys.has(task.key),
      cost: cost(task),
      kind: before === after ? "调整" : after ? "开启" : "关闭",
    });
  }
  for (const [key, value] of fields)
    if (!claimed.has(key))
      rows.push({
        key,
        label: planFieldName(source, tasks, key),
        before: field(source.settings, key) === true,
        after: value,
        fields: [key],
        gate: true,
        cost: "分组或权限，执行前仍须核对",
        kind: value ? "开启" : "关闭",
      });
  const retained = actions.filter(
    (task) => !(task.fields ?? [task.key]).some((key) => touched.has(key)),
  );
  return {
    fields,
    rows,
    retained,
    enabled: actions.filter((task) => planSelected(source, choices, task))
      .length,
    opened: rows.filter((row) => !row.gate && row.kind === "开启"),
    closed: rows.filter((row) => !row.gate && row.kind === "关闭"),
    gates: rows.filter((row) => row.gate),
    adjusted: rows.filter((row) => row.kind === "调整"),
  };
}
export function choicesMatch(source: Snapshot, choices: Choice) {
  return Object.entries(choices).every(
    ([key, value]) => field(source.settings, key) === value,
  );
}
