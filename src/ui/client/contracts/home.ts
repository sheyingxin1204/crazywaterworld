export interface HomeControl {
  key: string;
  label: string;
  enabled: boolean;
  blockedBy?: string[];
  configurationNote?: string;
  group?: string;
  gates?: string[];
  observation?: { state?: string; text?: string };
}

function issueText(item: HomeControl) {
  const reasons = item.blockedBy ?? [];
  if (
    reasons.length === 2 &&
    reasons.includes("基地执行总开关") &&
    reasons.includes("建筑总开关")
  )
    return "基地和建筑总开关未开启";
  if (reasons.length) {
    const reason = reasons.join("、");
    return reasons.every((name) => name.endsWith("总开关"))
      ? `${reason}未开启`
      : reason;
  }
  if (item.configurationNote) return item.configurationNote;
  if (["pending", "error", "waiting"].includes(item.observation?.state ?? ""))
    return item.observation?.text || "等待确认";
  return "";
}

export function homePlan(controls: HomeControl[]) {
  const disabled = new Set(
    controls.filter((c) => !c.enabled).map((c) => c.key),
  );
  const selected = controls.filter(
    (item) =>
      item.enabled &&
      item.group !== "总控制" &&
      !/^(控制项|分组控制)/.test(item.observation?.text ?? ""),
  );
  const issues = selected.flatMap((item) => {
    const problem = issueText(item);
    if (!problem) return [];
    return [
      {
        blocked: !!item.blockedBy?.length,
        key: item.key,
        target: item.gates?.find((key) => disabled.has(key)) ?? item.key,
        name: item.key === "building.collect" ? "自动领取产出" : item.label,
        problem,
      },
    ];
  });
  return {
    total: selected.length,
    ready: selected.length - issues.length,
    issues,
  };
}
