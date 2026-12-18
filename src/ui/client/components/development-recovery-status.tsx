import { useEffect, useState } from "react";
import { Button } from "../../button";
import { Card, CardContent, CardHeader, CardTitle } from "../../card";
import {
  type DevelopmentRecovery,
  parseDevelopmentRecovery,
} from "../contracts/development-recovery";
import { createAccountRequest } from "../lib/api";

export function RecoveryStatus({ account }: { account: string }) {
  const [value, setValue] = useState<DevelopmentRecovery | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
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
  if (!failed && (!value || value.state === "none")) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>发展方案状态需核对</h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <p role="status">
          {failed ? "方案状态暂时无法读取，请稍后重试。" : value?.message}
        </p>
        {failed && value?.pending && (
          <p>以下为上次读取的记录，当前状态可能已变化。</p>
        )}
        {value?.state === "review" && (
          <p>请在相关账号的高级配置和游戏内核对；本页不会修改配置。</p>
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
        <Button
          type="button"
          variant="outline"
          disabled={loading}
          onClick={() => setRevision((current) => current + 1)}
        >
          {loading ? "正在查看…" : "重新查看状态"}
        </Button>
      </CardContent>
    </Card>
  );
}
