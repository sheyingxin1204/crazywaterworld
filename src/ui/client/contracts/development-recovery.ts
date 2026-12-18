import { isRecord } from "./login-settings";

export interface DevelopmentRecovery {
  accountId: string;
  state: "none" | "pending" | "review" | "other_role" | "unavailable";
  role: "unknown" | "current" | "other";
  message: string;
  pending: {
    hero: string;
    from: number;
    to: number;
    experience: number;
  } | null;
}

export function parseDevelopmentRecovery(
  value: unknown,
  accountId: string,
): DevelopmentRecovery {
  const fail = (): never => {
    throw new Error("方案状态响应无效");
  };
  if (
    !isRecord(value) ||
    value.schemaVersion !== 1 ||
    value.accountId !== accountId ||
    !["none", "pending", "review", "other_role", "unavailable"].includes(
      String(value.state),
    ) ||
    !["unknown", "current", "other"].includes(String(value.role)) ||
    typeof value.message !== "string" ||
    !value.message ||
    value.message.length > 300
  )
    return fail();
  if (value.state === "pending") {
    if (
      !isRecord(value.pending) ||
      typeof value.pending.hero !== "string" ||
      !value.pending.hero ||
      value.pending.hero.length > 200 ||
      !Number.isSafeInteger(value.pending.from) ||
      (value.pending.from as number) < 1 ||
      !Number.isSafeInteger(value.pending.to) ||
      value.pending.to !== (value.pending.from as number) + 1 ||
      !Number.isSafeInteger(value.pending.experience) ||
      (value.pending.experience as number) < 0 ||
      value.role === "other"
    )
      return fail();
  } else if (value.pending !== null) return fail();
  if ((value.state === "other_role") !== (value.role === "other"))
    return fail();
  return value as unknown as DevelopmentRecovery;
}
