import { isRecord } from "../contracts/login-settings";

// A comparison only describes heroes, positions and formation; it cannot predict battle results.
export function lineupComparisonText(value: unknown): string {
  if (
    !isRecord(value) ||
    value.state !== "available" ||
    !Array.isArray(value.added) ||
    !Array.isArray(value.removed) ||
    !Array.isArray(value.moved) ||
    typeof value.formationChanged !== "boolean"
  )
    return "当前阵容信息不完整，暂时无法对比。";
  const names = (items: unknown[]) =>
    items
      .map((item) =>
        isRecord(item) && typeof item.name === "string" && item.name
          ? item.name
          : "未知英雄",
      )
      .join("、");
  const changes = [
    value.added.length ? `上阵：${names(value.added)}` : "",
    value.removed.length ? `下阵：${names(value.removed)}` : "",
    value.moved.length ? `调整站位：${names(value.moved)}` : "",
    value.formationChanged ? "更换阵型" : "",
  ].filter(Boolean);
  return changes.length
    ? `相比当前阵容，${changes.join("；")}。海兽未纳入对比。`
    : "英雄、站位和阵型与当前相同；海兽未纳入对比。";
}

// Missing occupancy is a decision-relevant limitation, not a known free hero.
export function lineupOccupancyUnknown(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.some(
      (warning) =>
        typeof warning === "string" &&
        (warning.includes("舰队") ||
          warning.includes("远征船") ||
          warning.includes("博物馆")),
    )
  );
}
