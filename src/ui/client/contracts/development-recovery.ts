import { isRecord } from "./login-settings";

export interface DevelopmentRecovery {
  accountId: string;
  state: "none" | "pending" | "review" | "other_role" | "unavailable";
  role: "unknown" | "current" | "other";
  message: string;
  cancel?: { transactionId: string; token: string } | null;
  stop?: { transactionId: string; token: string } | null;
  restore?: {
    transactionId: string;
    restoreId: string;
    token: string;
    voidDraft: boolean;
  } | null;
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
  if (
    value.cancel !== undefined &&
    value.cancel !== null &&
    (!isRecord(value.cancel) ||
      value.state !== "review" ||
      value.role === "other" ||
      typeof value.cancel.transactionId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
        value.cancel.transactionId,
      ) ||
      typeof value.cancel.token !== "string" ||
      !/^[a-f0-9]{64}$/.test(value.cancel.token))
  )
    return fail();
  if (
    value.restore !== undefined &&
    value.restore !== null &&
    (!isRecord(value.restore) ||
      value.state !== "review" ||
      value.role === "other" ||
      value.cancel != null ||
      typeof value.restore.transactionId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
        value.restore.transactionId,
      ) ||
      typeof value.restore.restoreId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
        value.restore.restoreId,
      ) ||
      value.restore.restoreId === value.restore.transactionId ||
      typeof value.restore.token !== "string" ||
      !/^[a-f0-9]{64}$/.test(value.restore.token) ||
      typeof value.restore.voidDraft !== "boolean")
  )
    return fail();
  if (
    value.stop !== undefined &&
    value.stop !== null &&
    (!isRecord(value.stop) ||
      !["review", "pending"].includes(String(value.state)) ||
      value.role === "other" ||
      value.cancel != null ||
      value.restore != null ||
      typeof value.stop.transactionId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
        value.stop.transactionId,
      ) ||
      typeof value.stop.token !== "string" ||
      !/^[a-f0-9]{64}$/.test(value.stop.token))
  )
    return fail();
  if ((value.state === "other_role") !== (value.role === "other"))
    return fail();
  return value as unknown as DevelopmentRecovery;
}
