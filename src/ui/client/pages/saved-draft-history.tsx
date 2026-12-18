import { useEffect, useRef, useState } from "react";
import { Button } from "../../button";
import { Card, CardContent, CardHeader, CardTitle } from "../../card";
import {
  parseSavedDevelopmentDraft,
  parseSavedDraftHistory,
  type SavedDraftSummary,
} from "../contracts/development-plan";
import { isRecord } from "../contracts/login-settings";
import { ApiError, createAccountRequest } from "../lib/api";
import { formatGameTime } from "../lib/time";
import styles from "./account-profile.module.css";

export function SavedDraftHistory({
  account,
  roleKey,
  refresh,
  clock,
  onChanged,
}: {
  account: string;
  roleKey: string;
  refresh: number;
  clock: number;
  onChanged: () => void;
}) {
  const [records, setRecords] = useState<SavedDraftSummary[]>([]);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<Record<string, unknown> | null>(null);
  const [detailError, setDetailError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const deletion = useRef<AbortController | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh after an explicit save or deletion
  useEffect(() => {
    const controller = new AbortController();
    const query = roleKey ? `?${new URLSearchParams({ role: roleKey })}` : "";
    createAccountRequest(account)(`/api/development-plans/history${query}`, {
      signal: controller.signal,
    })
      .then((value) => {
        const parsed = parseSavedDraftHistory(value, account, roleKey);
        if (!controller.signal.aborted) {
          setRecords(parsed);
          setError("");
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setRecords([]);
          setError("保存记录暂时无法读取，请稍后重试。");
        }
      });
    return () => controller.abort();
  }, [account, roleKey, refresh]);
  const row = records.find((item) => item.id === selected);
  useEffect(() => {
    setDetail(null);
    setDetailError("");
    setConfirming(false);
    if (!row) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ id: row.id });
    createAccountRequest(account)(
      `/api/development-plans/saved-detail?${query}`,
      { signal: controller.signal },
    )
      .then((value) => {
        const parsed = parseSavedDevelopmentDraft(value, account, row.roleKey);
        if (!parsed || parsed.id !== row.id || parsed.instance !== row.instance)
          throw new Error("记录已变化");
        if (!controller.signal.aborted) setDetail(parsed);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setDetailError("记录已变化或暂时无法读取，请重新查看。");
      });
    return () => controller.abort();
  }, [account, row]);
  useEffect(() => () => deletion.current?.abort(), []);
  const remove = async () => {
    if (!row || !confirming || deletion.current) return;
    const controller = new AbortController();
    deletion.current = controller;
    setBusy(true);
    setDetailError("");
    try {
      const result = await createAccountRequest(account)(
        "/api/development-plans/delete",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            id: row.id,
            instance: row.instance,
            confirm: true,
          }),
        },
      );
      if (controller.signal.aborted) return;
      if (
        !isRecord(result) ||
        result.schemaVersion !== 1 ||
        typeof result.removed !== "boolean"
      )
        throw new Error("删除结果无法确认");
      setSelected(null);
      setConfirming(false);
      onChanged();
    } catch (cause) {
      if (!controller.signal.aborted) {
        setDetailError(
          cause instanceof ApiError && cause.status < 500
            ? cause.message
            : "删除结果未确认，请重新查看记录。",
        );
        setConfirming(false);
      }
    } finally {
      if (deletion.current === controller) {
        deletion.current = null;
        setBusy(false);
      }
    }
  };
  if (!records.length && !error) return null;
  const plan = isRecord(detail?.preview) ? detail.preview : null;
  const team =
    isRecord(plan?.team) && Array.isArray(plan.team.heroes)
      ? plan.team.heroes.filter(isRecord)
      : [];
  const budget = isRecord(plan?.budget) ? plan.budget : null;
  const config = isRecord(plan?.configuration) ? plan.configuration : null;
  const binding = isRecord(config?.lineup) ? config.lineup : null;
  const names = new Map(
    team.map((hero) => [
      hero.heroId,
      typeof hero.name === "string" ? hero.name : "未知英雄",
    ]),
  );
  const targets = new Map<string, { from: number; to: number; exp: number }>();
  if (Array.isArray(plan?.steps))
    for (const step of plan.steps.filter(isRecord)) {
      if (
        typeof step.heroId !== "string" ||
        typeof step.from !== "number" ||
        typeof step.to !== "number" ||
        typeof step.exp !== "number"
      )
        continue;
      const target = targets.get(step.heroId);
      if (target) {
        target.to = step.to;
        target.exp += step.exp;
      } else
        targets.set(step.heroId, {
          from: step.from,
          to: step.to,
          exp: step.exp,
        });
    }
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>预览记录</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className={styles.advice}>
        {error && (
          <div>
            <p role="alert">{error}</p>
            <Button type="button" variant="outline" onClick={onChanged}>
              重新查看记录
            </Button>
          </div>
        )}
        {records.length > 0 && (
          <details className={styles.adviceCandidate}>
            <summary>查看已保存预览（{records.length}）</summary>
            {!roleKey && (
              <p>当前角色尚未核对，以下记录属于此账号，请连接后确认角色。</p>
            )}
            {records.map((item) => (
              <details
                key={item.id}
                open={selected === item.id}
                className={styles.adviceNotes}
                onToggle={(event) => {
                  const open = event.currentTarget.open;
                  setSelected((current) =>
                    open ? item.id : current === item.id ? null : current,
                  );
                }}
              >
                <summary>
                  {item.label} · {formatGameTime(item.savedAt) || "时间未知"} ·{" "}
                  {item.expired || item.expiresAt <= clock
                    ? "已过期"
                    : "待核对"}
                </summary>
                {selected === item.id && (
                  <div>
                    {detailError && (
                      <div>
                        <p role="alert">{detailError}</p>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => {
                            setSelected(null);
                            onChanged();
                          }}
                        >
                          重新查看记录
                        </Button>
                      </div>
                    )}
                    {!detail && !detailError && <p>正在查看保存的预览…</p>}
                    {detail && !detailError && (
                      <>
                        {typeof plan?.growthPriorityReason === "string" && (
                          <p>{plan.growthPriorityReason}</p>
                        )}
                        <p>
                          队伍：
                          {team
                            .map((hero) =>
                              typeof hero.name === "string"
                                ? hero.name
                                : "未知英雄",
                            )
                            .join("、")}
                        </p>
                        <p>
                          预计使用 {String(budget?.estimatedExp ?? "未知")}{" "}
                          英雄经验，至少保留 {String(budget?.reserve ?? "未知")}
                          。
                        </p>
                        {[...targets].map(([id, target]) => (
                          <p key={id}>
                            {names.get(id) ?? id}：{target.from} 级 →{" "}
                            {target.to} 级，预计 {target.exp} 英雄经验。
                          </p>
                        ))}
                        {config?.state === "mapped" && binding && (
                          <p>
                            主线阵容绑定计划：{String(binding.previous)} →{" "}
                            {String(binding.name)}；{String(binding.pet)}。
                          </p>
                        )}
                        {config?.state === "blocked" &&
                          typeof config.message === "string" && (
                            <p>阵容绑定待核对：{config.message}</p>
                          )}
                        {isRecord(plan?.manual) && (
                          <p>
                            保存时的后续手动参考：{String(plan.manual.title)}{" "}
                            {String(plan.manual.reason)}{" "}
                            此项不会随等级方案自动执行。
                          </p>
                        )}
                        <p>
                          仅为保存时的参考，未应用或启动；使用前需要重新核对。
                        </p>
                        {confirming ? (
                          <div className={styles.actions}>
                            <span>确认删除这条预览？</span>
                            <Button
                              type="button"
                              disabled={busy}
                              onClick={() => void remove()}
                            >
                              {busy ? "正在删除…" : "确认删除"}
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              disabled={busy}
                              onClick={() => setConfirming(false)}
                            >
                              取消
                            </Button>
                          </div>
                        ) : (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => setConfirming(true)}
                          >
                            删除这条预览
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                )}
              </details>
            ))}
          </details>
        )}
      </CardContent>
    </Card>
  );
}
