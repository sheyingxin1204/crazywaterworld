import { useEffect, useRef, useState } from "react";
import { Button } from "../../button";
import { Card, CardContent, CardHeader, CardTitle } from "../../card";
import {
  type DevelopmentRecovery,
  parseDevelopmentRecovery,
} from "../contracts/development-recovery";
import { isRecord } from "../contracts/login-settings";
import { createAccountRequest } from "../lib/api";

export function RecoveryStatus({ account }: { account: string }) {
  const [value, setValue] = useState<DevelopmentRecovery | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [actionSuccess, setActionSuccess] = useState("");
  const actionController = useRef<AbortController | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: abort the previous account's request on account change.
  useEffect(() => () => actionController.current?.abort(), [account]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision triggers an explicit status refresh.
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    createAccountRequest(account)("/api/development-plans/recovery", {
      signal: controller.signal,
    })
      .then((data) => {
        if (!controller.signal.aborted)
          setValue(parseDevelopmentRecovery(data, account));
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [account, revision]);
  async function perform(kind: "cancel" | "restore" | "stop") {
    const choice =
      kind === "cancel"
        ? value?.cancel
        : kind === "restore"
          ? value?.restore
          : value?.stop;
    if (!choice || confirmation !== choice.token || busy || loading || failed)
      return;
    const controller = new AbortController();
    actionController.current = controller;
    setBusy(true);
    setActionError("");
    setActionSuccess("");
    try {
      const response = await createAccountRequest(account)(
        kind === "cancel"
          ? "/api/development-plans/discard-unapplied"
          : kind === "restore"
            ? "/api/development-plans/restore-configuration"
            : "/api/development-plans/stop",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            transactionId: choice.transactionId,
            token: choice.token,
            confirm: true,
            ...(kind === "restore" && "restoreId" in choice
              ? { restoreId: choice.restoreId }
              : {}),
          }),
        },
      );
      if (
        !isRecord(response) ||
        response.schemaVersion !== 1 ||
        response.accountId !== account ||
        response[
          kind === "cancel"
            ? "cancelled"
            : kind === "restore"
              ? "restored"
              : "stopped"
        ] !== true ||
        typeof response[
          kind === "cancel"
            ? "alreadyCancelled"
            : kind === "restore"
              ? "alreadyRestored"
              : "alreadyStopped"
        ] !== "boolean" ||
        (kind === "stop" && typeof response.awaitingConfirmation !== "boolean")
      )
        throw new Error("invalid response");
      if (!controller.signal.aborted) {
        setConfirmation(null);
        setActionSuccess(
          kind === "cancel"
            ? "未应用的方案已丢弃，设置和游戏没有更改。"
            : kind === "restore"
              ? "原配置已恢复；游戏内已发生的操作不会撤销。"
              : response.awaitingConfirmation
                ? "已停止后续步骤；已发送的结果仍需核对。"
                : "已停止后续步骤，可按提示恢复原配置。",
        );
        setRevision((current) => current + 1);
      }
    } catch {
      if (!controller.signal.aborted)
        setActionError(
          kind === "cancel"
            ? "未能确认丢弃结果，请重新查看状态或重试。"
            : kind === "restore"
              ? "未能确认恢复结果，请重新查看状态或重试。"
              : "未能确认停止结果，请重新查看状态或重试。",
        );
    } finally {
      if (actionController.current === controller)
        actionController.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  if (!failed && (!value || value.state === "none") && !actionSuccess)
    return null;
  if (!failed && value?.state === "none" && actionSuccess)
    return (
      <Card>
        <CardContent>
          <p role="status">{actionSuccess}</p>
        </CardContent>
      </Card>
    );
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>发展方案状态需核对</h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {actionSuccess && <p role="status">{actionSuccess}</p>}
        <p role="status">
          {failed ? "方案状态暂时无法读取，请稍后重试。" : value?.message}
        </p>
        {failed && value?.pending && (
          <p>以下为上次读取的记录，当前状态可能已变化。</p>
        )}
        {value?.state === "review" &&
          !value.cancel &&
          !value.restore &&
          !value.stop && (
            <p>请在相关账号的高级配置和游戏内核对；本页不会修改配置。</p>
          )}
        {value?.role === "unknown" && value.restore && (
          <p>当前角色未确认；恢复只作用于本账号的本地配置。</p>
        )}
        {value?.role === "unknown" && value.state === "pending" && (
          <p>当前角色尚未确认，以下为本账号保存的记录。</p>
        )}
        {value?.pending && (
          <>
            <p>
              {value.pending.hero}：{value.pending.from} → {value.pending.to}{" "}
              级，涉及 {value.pending.experience} 英雄经验。
            </p>
            <p>请在游戏的英雄页面核对当前等级；本页不会自动判定或恢复方案。</p>
          </>
        )}
        {value?.stop &&
          !failed &&
          (confirmation === value.stop.token ? (
            <div>
              <p>
                确认停止后续培养步骤？已发送的操作仍需核对，原配置不会自动恢复。
              </p>
              <Button
                type="button"
                disabled={busy || loading}
                style={{ color: "var(--primary-foreground)" }}
                onClick={() => void perform("stop")}
              >
                {busy ? "正在停止…" : "确认停止"}
              </Button>{" "}
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setConfirmation(null)}
              >
                返回
              </Button>
            </div>
          ) : (
            <Button
              type="button"
              variant="outline"
              disabled={busy || loading}
              onClick={() => setConfirmation(value.stop?.token ?? null)}
            >
              停止后续步骤
            </Button>
          ))}
        {value?.cancel &&
          !failed &&
          (confirmation === value.cancel.token ? (
            <div>
              <p>确认丢弃这份尚未应用的方案？不会修改设置或游戏。</p>
              <Button
                type="button"
                disabled={busy || loading}
                style={{ color: "var(--primary-foreground)" }}
                onClick={() => void perform("cancel")}
              >
                {busy ? "正在丢弃…" : "确认丢弃"}
              </Button>{" "}
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setConfirmation(null)}
              >
                返回
              </Button>
            </div>
          ) : (
            <Button
              type="button"
              variant="outline"
              disabled={busy || loading}
              onClick={() => setConfirmation(value.cancel?.token ?? null)}
            >
              丢弃未应用方案
            </Button>
          ))}
        {value?.restore &&
          !failed &&
          (confirmation === value.restore.token ? (
            <div>
              <p>确认恢复方案应用前的本地配置？已发生的游戏操作不会撤销。</p>
              {value.restore.voidDraft && (
                <p>尚未授权的预算草稿将作废，需要时请重新生成。</p>
              )}
              <Button
                type="button"
                disabled={busy || loading}
                style={{ color: "var(--primary-foreground)" }}
                onClick={() => void perform("restore")}
              >
                {busy ? "正在恢复…" : "确认恢复"}
              </Button>{" "}
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setConfirmation(null)}
              >
                返回
              </Button>
            </div>
          ) : (
            <Button
              type="button"
              variant="outline"
              disabled={busy || loading}
              onClick={() => setConfirmation(value.restore?.token ?? null)}
            >
              恢复原配置
            </Button>
          ))}
        {actionError && <p role="alert">{actionError}</p>}
        <Button
          type="button"
          variant="outline"
          disabled={loading || busy}
          onClick={() => {
            setActionSuccess("");
            setRevision((current) => current + 1);
          }}
        >
          {loading ? "正在查看…" : "重新查看状态"}
        </Button>
      </CardContent>
    </Card>
  );
}
