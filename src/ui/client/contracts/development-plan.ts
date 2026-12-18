import { isRecord } from "./login-settings";

interface ExpectedPlan {
  accountId: string;
  roleKey: string;
  snapshotId: string;
  snapshotRevision: number;
  candidateId: string;
  settingsRevision: number;
  settingsToken: string;
  maxExp: number | null;
  lockedHeroIds?: string[];
  now: number;
}
const integer = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const identifier = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 128;
const manualSuggestion = (value: unknown): boolean =>
  isRecord(value) &&
  ["skill", "star"].includes(String(value.kind)) &&
  typeof value.title === "string" &&
  value.title.length > 0 &&
  value.title.length <= 600 &&
  typeof value.reason === "string" &&
  value.reason.length > 0 &&
  value.reason.length <= 600 &&
  Object.keys(value).every((key) => ["kind", "title", "reason"].includes(key));

// A preview is never executable authority. Reject stale/cross-account or
// internally inconsistent summaries before presenting them to the user.
export function parseDevelopmentPlanPreview(
  value: unknown,
  expected: ExpectedPlan,
): Record<string, unknown> {
  const invalid = () => {
    throw new Error("方案预览无效，请重新读取资料。");
  };
  if (
    !isRecord(value) ||
    value.schemaVersion !== 1 ||
    value.accountId !== expected.accountId ||
    value.roleKey !== expected.roleKey ||
    value.snapshotId !== expected.snapshotId ||
    value.snapshotRevision !== expected.snapshotRevision ||
    value.candidateId !== expected.candidateId ||
    value.settingsRevision !== expected.settingsRevision ||
    value.settingsToken !== expected.settingsToken ||
    typeof value.message !== "string"
  )
    return invalid();
  const locked = value.lockedHeroIds ?? [];
  const expectedLocked = expected.lockedHeroIds ?? [];
  if (
    !Array.isArray(locked) ||
    locked.length > 20 ||
    locked.some((id) => !identifier(id)) ||
    new Set(locked).size !== locked.length ||
    locked.some((id, index) => index > 0 && locked[index - 1] >= id) ||
    JSON.stringify(locked) !== JSON.stringify(expectedLocked)
  )
    return invalid();
  if (value.state === "blocked") {
    if (value.requestedMaxExp !== expected.maxExp) return invalid();
    return value;
  }
  if (value.state === "manual_only") {
    if (
      value.requestedMaxExp !== expected.maxExp ||
      !integer(value.expiresAt) ||
      value.expiresAt <= expected.now ||
      !manualSuggestion(value.manual) ||
      "steps" in value ||
      "budget" in value ||
      "configuration" in value ||
      "fingerprint" in value
    )
      return invalid();
    return value;
  }
  if (value.manual !== undefined && !manualSuggestion(value.manual))
    return invalid();
  if (
    value.state !== "review_only" ||
    !isRecord(value.budget) ||
    !isRecord(value.team) ||
    typeof value.team.label !== "string" ||
    !Array.isArray(value.team.heroes) ||
    !value.team.heroes.length ||
    !Array.isArray(value.steps) ||
    !value.steps.length ||
    value.steps.length > 1000 ||
    typeof value.fingerprint !== "string" ||
    !/^[a-f0-9]{64}$/.test(value.fingerprint) ||
    !integer(value.expiresAt) ||
    value.expiresAt <= expected.now
  )
    return invalid();
  if (
    value.recommendationRuleVersion !== undefined &&
    (typeof value.recommendationRuleVersion !== "string" ||
      !/^[a-z0-9-]{1,80}$/.test(value.recommendationRuleVersion))
  )
    return invalid();
  // Older saved reviews do not contain a configuration mapping.
  if (value.configuration !== undefined) {
    const config = value.configuration;
    if (
      !isRecord(config) ||
      typeof config.message !== "string" ||
      "proposedSettings" in config
    )
      return invalid();
    if (config.state === "mapped") {
      if (
        !isRecord(config.lineup) ||
        !["reuse", "create"].includes(String(config.lineup.action)) ||
        typeof config.lineup.name !== "string" ||
        typeof config.lineup.previous !== "string" ||
        typeof config.lineup.pet !== "string" ||
        typeof config.lineup.message !== "string" ||
        typeof config.settingsDigest !== "string" ||
        !/^[a-f0-9]{64}$/.test(config.settingsDigest) ||
        (config.digestFormat !== undefined &&
          config.digestFormat !== "stable-v1")
      )
        return invalid();
    } else if (config.state !== "blocked" || typeof config.code !== "string")
      return invalid();
  }
  const budget = value.budget;
  if (
    budget.requestedMaxExp !== expected.maxExp ||
    !integer(budget.maxExp) ||
    !integer(budget.reserve) ||
    !integer(budget.estimatedExp) ||
    budget.estimatedExp > budget.maxExp ||
    (expected.maxExp !== null && budget.maxExp > expected.maxExp)
  )
    return invalid();
  const heroes = new Map<string, number>();
  const priorities = new Map<string, number>();
  for (const hero of value.team.heroes) {
    if (
      !isRecord(hero) ||
      !identifier(hero.heroId) ||
      typeof hero.name !== "string" ||
      !integer(hero.level) ||
      hero.level < 1 ||
      heroes.has(hero.heroId)
    )
      return invalid();
    heroes.set(hero.heroId, hero.level);
  }
  if (locked.some((id) => !heroes.has(id))) return invalid();
  const teamOrder = [...heroes.keys()];
  let growthOrder = teamOrder;
  if (
    value.growthRuleVersion !== undefined ||
    value.growthOrder !== undefined
  ) {
    if (
      value.growthRuleVersion !== "lowest-level-v1" ||
      typeof value.growthPriorityReason !== "string" ||
      typeof value.growthPriorityLimitation !== "string" ||
      !Array.isArray(value.growthOrder) ||
      value.growthOrder.length !== teamOrder.length ||
      new Set(value.growthOrder).size !== teamOrder.length ||
      value.growthOrder.some((id) => typeof id !== "string" || !heroes.has(id))
    )
      return invalid();
    const expectedOrder = [...teamOrder].sort(
      (a, b) =>
        (heroes.get(a) ?? 0) - (heroes.get(b) ?? 0) ||
        teamOrder.indexOf(a) - teamOrder.indexOf(b),
    );
    if (value.growthOrder.some((id, index) => id !== expectedOrder[index]))
      return invalid();
    growthOrder = value.growthOrder as string[];
  }
  growthOrder.forEach((id, index) => {
    priorities.set(id, index);
  });
  let cost = 0,
    previousPriority = -1;
  for (const step of value.steps) {
    if (
      !isRecord(step) ||
      !identifier(step.heroId) ||
      !integer(step.from) ||
      step.from < 1 ||
      !integer(step.to) ||
      step.to !== step.from + 1 ||
      !integer(step.exp) ||
      heroes.get(step.heroId) !== step.from
    )
      return invalid();
    const priority = priorities.get(step.heroId);
    if (priority === undefined || priority < previousPriority) return invalid();
    previousPriority = priority;
    heroes.set(step.heroId, step.to);
    cost += step.exp;
    if (!Number.isSafeInteger(cost) || cost > budget.maxExp) return invalid();
  }
  if (cost !== budget.estimatedExp) return invalid();
  return value;
}

// A saved review is informational; it is never accepted as current execution consent.
export function parseSavedDevelopmentDraft(
  value: unknown,
  accountId: string,
  roleKey: string,
): Record<string, unknown> | null {
  const invalid = () => {
    throw new Error("已保存方案无法读取，请重新查看。");
  };
  if (!isRecord(value) || value.schemaVersion !== 1) return invalid();
  if (value.record === null) return null;
  const saved = value.record;
  if (
    !isRecord(saved) ||
    typeof saved.id !== "string" ||
    !/^[a-f0-9]{64}$/.test(saved.id) ||
    typeof saved.instance !== "string" ||
    !/^(?:[a-f0-9]{48}|[a-f0-9]{64})$/.test(saved.instance) ||
    !integer(saved.savedAt) ||
    typeof saved.expired !== "boolean" ||
    !isRecord(saved.preview)
  )
    return invalid();
  const plan = saved.preview;
  if (
    plan.state !== "review_only" ||
    plan.fingerprint !== saved.id ||
    !identifier(plan.snapshotId) ||
    !integer(plan.snapshotRevision) ||
    !integer(plan.settingsRevision) ||
    typeof plan.settingsToken !== "string" ||
    typeof plan.candidateId !== "string" ||
    !isRecord(plan.budget) ||
    !(
      plan.budget.requestedMaxExp === null ||
      integer(plan.budget.requestedMaxExp)
    )
  )
    return invalid();
  parseDevelopmentPlanPreview(plan, {
    accountId,
    roleKey,
    snapshotId: plan.snapshotId,
    snapshotRevision: plan.snapshotRevision,
    candidateId: plan.candidateId,
    settingsRevision: plan.settingsRevision,
    settingsToken: plan.settingsToken,
    maxExp: plan.budget.requestedMaxExp,
    lockedHeroIds:
      plan.lockedHeroIds === undefined
        ? []
        : Array.isArray(plan.lockedHeroIds)
          ? (plan.lockedHeroIds as string[])
          : invalid(),
    now: 0,
  });
  return saved;
}

export interface SavedDraftSummary {
  id: string;
  instance: string;
  accountId: string;
  roleKey: string;
  savedAt: number;
  expiresAt: number;
  expired: boolean;
  label: string;
  estimatedExp: number;
  steps: number;
}

export function parseSavedDraftHistory(
  value: unknown,
  accountId: string,
  roleKey: string,
): SavedDraftSummary[] {
  const invalid = () => {
    throw new Error("已保存记录无法读取，请重新查看。");
  };
  if (
    !isRecord(value) ||
    value.schemaVersion !== 1 ||
    !Array.isArray(value.records) ||
    value.records.length > 50
  )
    return invalid();
  const seen = new Set<string>();
  return value.records.map((item): SavedDraftSummary => {
    if (
      !isRecord(item) ||
      typeof item.id !== "string" ||
      !/^[a-f0-9]{64}$/.test(item.id) ||
      seen.has(item.id) ||
      typeof item.instance !== "string" ||
      !/^(?:[a-f0-9]{48}|[a-f0-9]{64})$/.test(item.instance) ||
      item.accountId !== accountId ||
      typeof item.roleKey !== "string" ||
      !/^[1-9]\d{0,18}@[1-9]\d{0,18}$/.test(item.roleKey) ||
      (roleKey && item.roleKey !== roleKey) ||
      !integer(item.savedAt) ||
      !integer(item.expiresAt) ||
      item.savedAt >= item.expiresAt ||
      typeof item.expired !== "boolean" ||
      typeof item.label !== "string" ||
      !integer(item.estimatedExp) ||
      !integer(item.steps) ||
      item.steps < 1 ||
      item.steps > 1000
    )
      return invalid();
    seen.add(item.id);
    return {
      id: item.id,
      instance: item.instance,
      accountId,
      roleKey: item.roleKey,
      savedAt: item.savedAt,
      expiresAt: item.expiresAt,
      expired: item.expired,
      label: item.label,
      estimatedExp: item.estimatedExp,
      steps: item.steps,
    };
  });
}
