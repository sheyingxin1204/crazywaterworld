import { ChevronRight, LockKeyhole, Search, ShieldCheck } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useStore } from "zustand";
import { buildResourceProtection } from "../../../resource-protection-model.mjs";
import { concreteActions } from "../contracts/home";
import { isRecord } from "../contracts/login-settings";
import {
  applyChoices,
  type Choice,
  category,
  choicesMatch,
  cost,
  describePlanChanges,
  field,
  freeTasks,
  planSelected,
  reason,
  rewardPlan,
  type Snapshot,
  snapshot,
  status,
  type Task,
  taskName,
} from "../contracts/plan";
import { createAccountRequest } from "../lib/api";
import { getConsoleStore } from "../lib/console-store";
import { navigate } from "../lib/navigation";
import { formatGameTime } from "../lib/time";
import { PlanReview } from "./plan-review";
import { ResourceProtection } from "./resource-protection";
import "./automation.css";

function busy(data: unknown, account: string) {
  return (
    isRecord(data) &&
    data.owner === account &&
    (data.saving ||
      data.busy ||
      data.loading ||
      data.recoveryBlocked ||
      data.saveError ||
      JSON.stringify(data.draft) !== JSON.stringify(data.baseline))
  );
}
function Center({ account, active }: { account: string; active: boolean }) {
  const store = getConsoleStore();
  const player = useStore(store, (s) => s.accountsById[account]);
  const loop = useStore(store, (s) => s.gameByAccount[account]?.loop);
  const editor = useStore(store, (s) => s.slices.configuration);
  const tasks: Task[] = loop?.controls ?? [];
  const [source, setSource] = useState<Snapshot>();
  const [changes, edit] = useState<Choice>({});
  const [query, search] = useState("");
  const [group, select] = useState("每日福利");
  const [filter, setFilter] = useState("全部");
  const [detail, inspect] = useState<string>();
  const [message, notify] = useState("");
  const [saving, setSaving] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const lock = useRef(false);
  const preview = useRef<HTMLDialogElement>(null);
  const resources = useRef<HTMLDialogElement>(null);
  const [resourcesOpen, setResourcesOpen] = useState(false);
  const [reload, requestRead] = useState(0);
  const [mode, setMode] = useState<"mine" | "free" | "custom">("mine");
  const [reviewOpen, setReviewOpen] = useState(false);
  const [pendingMode, setPendingMode] = useState<
    "mine" | "free" | "custom" | "reload"
  >();
  const [latest, setLatest] = useState<Snapshot>();
  const [checking, setChecking] = useState(false);
  const readLock = useRef(false);
  const swap = useRef<HTMLDialogElement>(null);
  const taskDialog = useRef<HTMLDialogElement>(null);
  const detailOpener = useRef<HTMLButtonElement | null>(null);
  const [summaryOpen, setSummaryOpen] = useState(
    () => !window.matchMedia("(max-width:768px)").matches,
  );
  const hasDetail = tasks.some((task) => task.key === detail);
  const diff = Object.entries(changes).filter(
    ([key, v]) => field(source?.settings, key) !== v,
  );
  const dirty = diff.length > 0;
  const running = Boolean(player?.status?.looping || loop?.running);
  const stale =
    !!source &&
    loop?.settingsRevision != null &&
    source.revision !== loop.settingsRevision;
  const conflict =
    !!busy(editor, account) || !!loop?.settingsRecovery?.required;
  // biome-ignore lint/correctness/useExhaustiveDependencies: explicit reload after conflict
  useEffect(() => {
    if (!active || saving || dirty || uncertain) return;
    const abort = new AbortController();
    createAccountRequest(account)("/api/settings", { signal: abort.signal })
      .then(snapshot)
      .then((s) => {
        if (!abort.signal.aborted) setSource(s);
      })
      .catch((e) => {
        if (!abort.signal.aborted) {
          setSource(undefined);
          notify(e.message);
        }
      });
    return () => abort.abort();
  }, [
    account,
    active,
    reload,
    saving,
    dirty,
    uncertain,
    loop?.settingsRevision,
  ]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  useEffect(() => {
    if (!active) {
      preview.current?.close();
      setReviewOpen(false);
      setPendingMode(undefined);
      inspect(undefined);
      setResourcesOpen(false);
    }
  }, [active]);
  useLayoutEffect(() => {
    if (!active || !resourcesOpen) return;
    const dialog = resources.current;
    if (!dialog) return;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("h3")?.focus();
    return () => dialog.close();
  }, [active, resourcesOpen]);
  useLayoutEffect(() => {
    if (!active) return;
    const media = window.matchMedia("(max-width:768px)");
    const changed = () => setSummaryOpen(!media.matches);
    changed();
    media.addEventListener("change", changed);
    return () => media.removeEventListener("change", changed);
  }, [active]);
  useLayoutEffect(() => {
    if (!active || !reviewOpen) return;
    const dialog = preview.current;
    if (!dialog) return;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("h3")?.focus();
    return () => dialog.close();
  }, [active, reviewOpen]);
  useLayoutEffect(() => {
    if (!active || !pendingMode) return;
    const dialog = swap.current;
    if (!dialog) return;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("h3")?.focus();
    return () => dialog.close();
  }, [active, pendingMode]);
  useLayoutEffect(() => {
    if (!active || !detail || !hasDetail) return;
    const dialog = taskDialog.current;
    if (!dialog) return;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("h3")?.focus();
    return () => dialog.close();
  }, [active, detail, hasDetail]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: The export callback reads exactly this active account snapshot and its choices.
  useLayoutEffect(() => {
    if (!active || !source) return;
    const host = document.getElementById("automation-root");
    const exportPlan = (event: Event) => {
      const detail = (event as CustomEvent<{ handled: boolean }>).detail;
      if (!detail || store.getState().currentAccountId !== account) return;
      detail.handled = true;
      downloadDraft();
    };
    host?.addEventListener("export-plan-draft", exportPlan);
    return () => host?.removeEventListener("export-plan-draft", exportPlan);
  }, [active, account, source, changes]);
  if (!active) return null;
  const current = tasks.find((t) => t.key === detail);
  const enabled = (key: string) =>
    changes[key] ?? field(source?.settings, key) === true;
  const selected = (task: Task) => planSelected(source, changes, task);
  const actions = concreteActions(tasks),
    actionKeys = new Set(actions.map((task) => task.key));
  const gates = tasks.filter((task) => !actionKeys.has(task.key));
  const identity =
    (player?.label || player?.title || "当前角色") +
    " · " +
    (player?.lastSeen?.worldName || player?.loginWorldName || "区服待同步");
  const linked = (t: Task) =>
    tasks.filter((a) => a.gates?.includes(t.key) && selected(a));
  const matches = (t: Task) =>
    (query.trim()
      ? [taskName(t), t.label, t.group, t.key, t.help]
          .join(" ")
          .toLowerCase()
          .includes(query.trim().toLowerCase())
      : group === "全部任务" ||
        category(t) === group ||
        (group === "总开关" && !actionKeys.has(t.key))) &&
    (filter === "全部" ||
      (filter === "已选" && selected(t)) ||
      (filter === "需核对消耗" &&
        selected(t) &&
        !Object.hasOwn(freeTasks, t.key)) ||
      (filter === "需处理" && status(t) === "需处理"));
  const list = (group === "总开关" && !query ? [] : actions).filter(matches);
  const listedGates = gates.filter(
    (task) => (query.trim() || group === "总开关") && matches(task),
  );
  const relatedGateKeys = new Set(list.flatMap((task) => task.gates ?? []));
  const visibleGates = listedGates.length
    ? listedGates
    : gates.filter((task) => relatedGateKeys.has(task.key));
  function applyMode(next: "mine" | "free" | "custom" | "reload") {
    if (
      lock.current ||
      readLock.current ||
      store.getState().currentAccountId !== account
    )
      return;
    if (next === "free") {
      if (!source) return;
      try {
        edit(rewardPlan(source, tasks));
        setMode("free");
        setLatest(undefined);
        setUncertain(false);
        select("每日福利");
        search("");
        setFilter("全部");
        inspect(undefined);
        notify(
          "仅勾选普通每日任务奖励、每日和每周活跃宝箱、免费赠礼。变更尚未保存。",
        );
        setReviewOpen(true);
      } catch (error) {
        notify(error instanceof Error ? error.message : "请先核对现有配置");
      }
    } else {
      edit({});
      setMode(next === "custom" ? "custom" : "mine");
      setUncertain(false);
      setLatest(undefined);
      notify("");
      setSource(undefined);
      requestRead((value) => value + 1);
    }
  }
  function chooseMode(next: "mine" | "free" | "custom" | "reload") {
    if (dirty) {
      setPendingMode(next);
      return;
    }
    applyMode(next);
  }
  function openDetail(task: Task, opener: HTMLButtonElement) {
    detailOpener.current = opener;
    inspect(task.key);
  }
  function closeDetail() {
    inspect(undefined);
    const state = store.getState();
    if (state.currentAccountId !== account || state.view.page !== "automation")
      return;
    const target = detailOpener.current?.isConnected
      ? detailOpener.current
      : document.querySelector<HTMLSelectElement>(
          '#automation-root [aria-label="筛选任务"]',
        );
    target?.focus({ preventScroll: true });
  }

  function downloadDraft() {
    if (!source) return;
    try {
      const format = JSON.parse(
        document
          .querySelector('meta[name="cw-settings-format"]')
          ?.getAttribute("content") || "null",
      );
      if (
        !isRecord(format) ||
        typeof format.format !== "string" ||
        !Number.isSafeInteger(format.version)
      )
        throw Error("本页缺少配置格式信息，请先保留改动列表。");
      const blob = new Blob(
          [
            JSON.stringify(
              { ...format, settings: applyChoices(source, changes).settings },
              null,
              2,
            ),
          ],
          { type: "application/json;charset=utf-8" },
        ),
        url = URL.createObjectURL(blob),
        link = document.createElement("a");
      link.href = url;
      link.download = "疯狂水世界-计划草稿.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify("已下载本页计划草稿，包含未保存开关选择；未发送到服务器。");
    } catch (error) {
      notify(error instanceof Error ? error.message : "草稿导出失败");
    }
  }
  async function readSaved(wanted: Choice = changes) {
    if (readLock.current) return;
    readLock.current = true;
    setChecking(true);
    try {
      const fresh = snapshot(
        await createAccountRequest(account)("/api/settings", {}),
      );
      if (choicesMatch(fresh, wanted)) {
        setSource(fresh);
        edit({});
        setLatest(undefined);
        setUncertain(false);
        setMode("mine");
        notify(
          "已回读确认：所选开关与当前保存值一致，未重复提交。其他参数以最新保存配置为准。",
        );
        setReviewOpen(false);
      } else {
        setLatest(fresh);
        setUncertain(true);
        notify(
          "已回读当前保存值，草稿尚未全部匹配。请重新比较，未自动重试保存。",
        );
      }
    } catch (error) {
      setUncertain(true);
      notify(
        (error instanceof Error ? error.message : "回读失败") +
          "。草稿已保留，请下载后核对，未重复保存。",
      );
    } finally {
      readLock.current = false;
      setChecking(false);
    }
  }
  function rebase() {
    if (!latest) return;
    try {
      const next =
        mode === "free"
          ? rewardPlan(latest, tasks)
          : Object.fromEntries(
              Object.entries(changes).filter(
                ([key, value]) => field(latest.settings, key) !== value,
              ),
            );
      applyChoices(latest, next);
      setSource(latest);
      edit(next);
      setLatest(undefined);
      setUncertain(false);
      notify("已按最新保存值重建草稿，请再次核对后决定保存。");
    } catch (error) {
      notify(
        error instanceof Error
          ? error.message
          : "无法重新比较，请先核对高级配置",
      );
    }
  }
  function change(t: Task) {
    const next = !selected(t);
    if (!source || lock.current || saving || checking || uncertain) return;
    const patch = { ...changes };
    for (const k of t.fields ?? [t.key]) patch[k] = next;
    // 提示关联总开关，但单项编辑不代替用户开启其他任务。
    edit(patch);
    setMode("custom");
    notify(
      Object.keys(patch).some((k) => patch[k] !== field(source.settings, k))
        ? "草稿尚未保存。请核对受影响的任务。"
        : "已恢复原设置。",
    );
  }
  async function save() {
    const state = store.getState();
    if (
      lock.current ||
      checking ||
      !source ||
      !dirty ||
      uncertain ||
      state.currentAccountId !== account ||
      state.view.page !== "automation" ||
      busy(state.slices.configuration, account) ||
      stale ||
      conflict
    )
      return;
    if (
      !!(
        state.accountsById[account]?.status?.looping ||
        state.gameByAccount[account]?.loop?.running
      ) !== running
    )
      return;
    lock.current = true;
    setSaving(true);
    try {
      const payload = applyChoices(source, changes);
      const result = snapshot(
        await createAccountRequest(account)("/api/settings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }),
      );
      setSource(result);
      edit({});
      setMode("mine");
      setLatest(undefined);
      setUncertain(false);
      setReviewOpen(false);
      notify("配置已保存。未改变挂机状态。");
      if (store.getState().currentAccountId === account)
        document
          .getElementById("automation-root")
          ?.dispatchEvent(new Event("plan-saved"));
    } catch (e) {
      setUncertain(true);
      notify(
        (e instanceof Error ? e.message : "保存结果未知") +
          "。草稿已保留，正在核对保存值。",
      );
      if (!window.cwConsoleVersion?.isStale()) await readSaved(changes);
      else
        notify(
          "当前页面已过期，草稿仍保留。请下载本页计划草稿并刷新，未自动重试保存。",
        );
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }
  const groups = [
    "全部任务",
    "每日福利",
    ...new Set(actions.map(category).filter((g) => g !== "每日福利")),
    "总开关",
  ];
  const byKey = new Map(tasks.map((t) => [t.key, t]));
  const canEdit = (task: Task) =>
    !!source &&
    (task.fields ?? [task.key]).every(
      (key) =>
        key.split(".").length === 2 &&
        typeof field(source.settings, key) === "boolean",
    );
  function advanced(t: Task) {
    const target = t.key;
    if (
      t.group === "活动" &&
      !t.configTarget &&
      !t.gates?.length &&
      !source?.names[t.key]
    ) {
      navigate("activities");
      return;
    }
    document
      .getElementById("home-root")
      ?.dispatchEvent(
        new CustomEvent("home-setting", { detail: { account, key: target } }),
      );
  }
  const explain = conflict
    ? "高级配置存在未保存、恢复或同步中的内容。请先处理，原草稿会保留。"
    : stale
      ? "保存版本已变化，请先核对改动并重新读取。"
      : source?.issue
        ? source.issue + "。请先在高级配置核对。"
        : message;
  const denied =
    saving ||
    checking ||
    uncertain ||
    conflict ||
    stale ||
    !!source?.issue ||
    !source ||
    !tasks.length;
  const diamondPermission =
    changes["resources.allowDiamonds"] ??
    field(source?.settings, "resources.allowDiamonds");
  const summary = source
    ? describePlanChanges(source, changes, tasks)
    : undefined;
  const costGroups = source
    ? buildResourceProtection({
        settings: source.settings,
        controls: tasks,
        choices: changes,
      })
    : [];
  const detailParameters = current
    ? [
        ...new Map(
          costGroups
            .flatMap((group) =>
              group.items.some((item) => item.key === current.key)
                ? group.parameters
                : [],
            )
            .filter((parameter) => {
              const roots = (current.fields ?? [current.key]).map(
                (key) => key.split(".")[0],
              );
              return (
                parameter.key === current.key ||
                roots.some(
                  (root) =>
                    root !== "schedule" && parameter.key.startsWith(root + "."),
                ) ||
                parameter.key.startsWith("resources.")
              );
            })
            .map((parameter) => [parameter.key, parameter]),
        ).values(),
      ]
    : [];

  return (
    <div className="planner" data-plan-draft-ready={!!source}>
      <fieldset className="plan-schemes">
        <legend className="sr-only">托管方案</legend>
        {(
          [
            ["mine", "我的配置", "沿用当前已保存配置，原样保留。"],
            [
              "free",
              "只领免费奖励",
              "仅领取四类已核实奖励，先看将关闭哪些项目。",
            ],
            ["custom", "自己挑选", "从当前已保存配置复制草稿，逐项选择。"],
          ] as const
        ).map(([key, title, description]) => (
          <button
            type="button"
            key={key}
            className="plan-scheme"
            aria-pressed={mode === key}
            disabled={key === "mine" ? saving || checking : denied}
            onClick={() => chooseMode(key)}
          >
            <strong>{title}</strong>
            <span>{description}</span>
          </button>
        ))}
      </fieldset>
      <div className="plan-bar">
        <label>
          <Search size={17} />
          <input
            type="search"
            placeholder="搜索全部任务"
            aria-label="搜索全部任务"
            value={query}
            onChange={(event) => search(event.target.value)}
          />
        </label>
        <button
          type="button"
          className="plan-plain"
          disabled={!source}
          onClick={() => setResourcesOpen(true)}
        >
          查看资源保护
        </button>
        <button
          type="button"
          className="plan-plain"
          disabled={saving || checking}
          onClick={() => chooseMode("reload")}
        >
          重新读取
        </button>
        {(uncertain || stale) && (
          <button
            type="button"
            className="plan-plain"
            disabled={saving || checking}
            onClick={() => void readSaved()}
          >
            核对保存结果
          </button>
        )}
        {dirty && (
          <button type="button" className="plan-plain" onClick={downloadDraft}>
            下载本页计划草稿
          </button>
        )}
      </div>
      <p className="plan-identity">
        {identity} · {source ? "已保存版本 " + source.revision : "读取中"} ·{" "}
        {mode === "free"
          ? "免费领奖草稿"
          : mode === "custom"
            ? "自选草稿"
            : "我的配置"}{" "}
        · {running ? "正在挂机，保存影响后续轮次" : "未挂机，保存不启动"}
      </p>
      {mode === "free" && (
        <details className="plan-free-scope" open>
          <summary>免费领奖候选与排除范围</summary>
          <p>
            候选：普通每日任务奖励、每日活跃宝箱、每周活跃宝箱、每日免费赠礼。
          </p>
          <p>
            排除：任务代做、广告、邮件附件、钥匙开箱、用券招募、购买及费用未核实项目。原预算、名单和顺序保留；停用模块的细项未来重新开启时仍须核对。
          </p>
        </details>
      )}

      {explain && (
        <p role="status" className="plan-notice">
          {explain}
        </p>
      )}
      <div className="plan-layout">
        <nav aria-label="任务分类">
          {groups.map((g) => (
            <button
              type="button"
              key={g}
              aria-pressed={!query && g === group}
              onClick={() => {
                select(g);
                search("");
                inspect(undefined);
                setFilter("全部");
              }}
            >
              {g}
              <small>
                {
                  (g === "总开关" ? gates : actions).filter(
                    (t) =>
                      (g === "总开关" ||
                        g === "全部任务" ||
                        category(t) === g) &&
                      selected(t),
                  ).length
                }
              </small>
            </button>
          ))}
        </nav>
        <section className="plan-list">
          <div className="plan-toolbar">
            <h3>{query ? "搜索结果" : group}</h3>
            <small>
              {group === "总开关" && !query ? (
                <>
                  总控已选 {visibleGates.filter(selected).length} /{" "}
                  {visibleGates.length}
                </>
              ) : (
                <>
                  具体动作已选 {list.filter(selected).length} / {list.length}
                </>
              )}
            </small>
            <select
              aria-label="筛选任务"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              {["全部", "已选", "需处理", "需核对消耗"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </div>
          {visibleGates.length > 0 && (
            <details className="plan-gate-list" open>
              <summary>分组总控（不计入具体动作数量）</summary>
              {visibleGates.map((task) => (
                <div
                  className="plan-gate"
                  key={task.key}
                  data-plan-gate={task.key}
                >
                  <button
                    type="button"
                    onClick={(event) => openDetail(task, event.currentTarget)}
                  >
                    {task.label}
                  </button>
                  {canEdit(task) && (
                    <button
                      type="button"
                      role="switch"
                      aria-label={taskName(task)}
                      aria-checked={selected(task)}
                      className="choice-button"
                      disabled={denied}
                      onClick={() => change(task)}
                    >
                      {selected(task) ? "已选" : "未选"}
                    </button>
                  )}
                </div>
              ))}
            </details>
          )}
          {!source || !tasks.length ? (
            <p>{message || "正在读取当前角色的计划…"}</p>
          ) : !list.length && !visibleGates.length ? (
            <p>没有匹配的任务。可以清空搜索或切换筛选。</p>
          ) : (
            list.map((t) => (
              <div
                className="plan-item"
                data-open={t.key === detail}
                key={t.key}
                data-plan-task={t.key}
              >
                <button
                  type="button"
                  className="plan-name"
                  onClick={(event) => openDetail(t, event.currentTarget)}
                >
                  <span
                    aria-hidden="true"
                    className={`item-art art-${t.key.includes("mail") ? "parcel" : t.key.includes("Chest") ? "teal" : t.key.includes("Gift") ? "gold" : t.key.includes("building") ? "building" : t.key.includes("farm") ? "wheat" : "map"}`}
                  />
                  <strong>{taskName(t)}</strong>
                  <span>{freeTasks[t.key] || t.help || cost(t)}</span>
                  {selected(t) && t.gates?.some((k) => !enabled(k)) && (
                    <em>上级开关未开启</em>
                  )}
                </button>
                {canEdit(t) ? (
                  <button
                    type="button"
                    role="switch"
                    aria-label={taskName(t)}
                    aria-checked={selected(t)}
                    className="choice-button"
                    disabled={denied}
                    onClick={() => change(t)}
                  >
                    {selected(t) ? "已选" : "未选"}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="plan-plain"
                    onClick={() => advanced(t)}
                  >
                    去设置
                  </button>
                )}
                <button
                  type="button"
                  aria-label={`查看详情 ${t.label}`}
                  className="plan-icon"
                  onClick={(event) => openDetail(t, event.currentTarget)}
                >
                  <ChevronRight />
                </button>
              </div>
            ))
          )}
        </section>
        <aside className="plan-side plan-summary">
          <details
            open={summaryOpen}
            onToggle={(event) => setSummaryOpen(event.currentTarget.open)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setSummaryOpen(false);
            }}
          >
            <summary>当前计划摘要 · 已选动作 {summary?.enabled ?? 0}</summary>
            <div className="plan-summary-body">
              <p>{identity}</p>
              <p>
                新增动作 {summary?.opened.length ?? 0} · 停用动作{" "}
                {summary?.closed.length ?? 0} · 总控/权限变化{" "}
                {summary?.gates.length ?? 0}
              </p>
              <h3>
                <ShieldCheck />
                资源保护
              </h3>
              <p>
                <LockKeyhole size={15} /> 钻石权限 ·{" "}
                {diamondPermission === true
                  ? "已允许"
                  : diamondPermission === false
                    ? "已关闭"
                    : "未能确认"}
              </p>
              <p>
                费用与副作用未核实的项目不标为免费。新方案草稿仅在确认后保存，高级配置沿用原自动保存。
              </p>
              <button
                type="button"
                className="plan-plain"
                onClick={() => {
                  select("全部任务");
                  search("");
                  setFilter("需核对消耗");
                }}
              >
                查看需核对项
              </button>
            </div>
          </details>
          <div className="plan-save">
            <p>
              {running ? "正在挂机，保存影响后续轮次" : "仅保存，不启动挂机"}
            </p>
            <button
              type="button"
              className="plan-primary"
              disabled={!source || saving || checking}
              onClick={() => setReviewOpen(true)}
            >
              预览变更（{diff.length}）
            </button>
          </div>
        </aside>
      </div>
      <dialog
        ref={resources}
        aria-labelledby="resource-protection-title"
        className="resource-dialog"
        onClose={() => setResourcesOpen(false)}
      >
        <div className="resource-dialog-heading">
          <h3 id="resource-protection-title" tabIndex={-1}>
            资源保护
          </h3>
        </div>
        <div className="resource-dialog-body">
          {source && (
            <ResourceProtection
              source={source}
              tasks={tasks}
              choices={changes}
              identity={
                (player?.label || player?.title || "当前角色") +
                " · " +
                (player?.lastSeen?.worldName ||
                  player?.loginWorldName ||
                  "区服待同步")
              }
              stale={stale || conflict || uncertain}
              onLocate={(key) => {
                setResourcesOpen(false);
                resources.current?.close();
                const task = tasks.find((item) => item.key === key);
                if (
                  task?.group === "活动" &&
                  !task.configTarget &&
                  !task.gates?.length &&
                  !source?.names[task.key]
                )
                  advanced(task);
                else
                  document.getElementById("home-root")?.dispatchEvent(
                    new CustomEvent("home-setting", {
                      detail: { account, key },
                    }),
                  );
              }}
            />
          )}
        </div>
        <footer>
          <button
            type="button"
            className="plan-plain"
            onClick={() => resources.current?.close()}
          >
            返回自动化中心
          </button>
        </footer>
      </dialog>
      <dialog
        ref={preview}
        aria-label="计划变更预览"
        className="plan-dialog"
        onClose={() => setReviewOpen(false)}
        onCancel={(event) => {
          if (saving || checking) event.preventDefault();
        }}
      >
        <div className="plan-dialog-heading">
          <h3 tabIndex={-1}>计划变更预览</h3>
          <p>
            {identity} · 草稿基准版本 {source?.revision} ·{" "}
            {running ? "正在挂机" : "未挂机"}
          </p>
        </div>
        <div className="plan-dialog-body">
          {source && (
            <PlanReview
              source={source}
              changes={changes}
              tasks={tasks}
              running={running}
              explain={explain}
              latest={latest}
              onRebase={rebase}
              freeMode={mode === "free"}
            />
          )}
        </div>
        <div className="plan-review-footer">
          {uncertain && (
            <button
              type="button"
              className="plan-plain"
              disabled={saving || checking}
              onClick={() => void readSaved()}
            >
              重新核对保存值
            </button>
          )}
          <button
            type="button"
            className="plan-plain"
            disabled={saving || checking}
            onClick={() => preview.current?.close()}
          >
            返回修改
          </button>
          {dirty && (
            <button
              type="button"
              className="plan-plain"
              onClick={downloadDraft}
            >
              下载草稿
            </button>
          )}
          <button
            type="button"
            className="plan-primary"
            disabled={denied || !dirty}
            onClick={() => void save()}
          >
            {checking
              ? "核对保存值…"
              : saving
                ? "保存中…"
                : running
                  ? "确认并更新运行计划"
                  : "仅保存计划"}
          </button>
        </div>
      </dialog>
      <dialog
        ref={swap}
        aria-label="替换本页草稿"
        className="plan-swap-dialog"
        onClose={() => setPendingMode(undefined)}
      >
        <h3 tabIndex={-1}>替换本页草稿？</h3>
        <p>{identity}</p>
        <p>
          此操作会放弃本页未保存的选择，已保存配置和高级编辑器草稿保持原样。
        </p>
        <div className="plan-toolbar">
          <button
            type="button"
            className="plan-plain"
            onClick={() => swap.current?.close()}
          >
            保留当前草稿
          </button>
          <button
            type="button"
            className="plan-primary"
            onClick={() => {
              const next = pendingMode;
              swap.current?.close();
              setPendingMode(undefined);
              if (next) applyMode(next);
            }}
          >
            确认替换草稿
          </button>
        </div>
      </dialog>
      <dialog
        ref={taskDialog}
        aria-label="任务配置详情"
        className="plan-task-dialog"
        onClose={closeDetail}
      >
        <div className="plan-dialog-heading">
          <h3 tabIndex={-1}>{current ? taskName(current) : "任务详情"}</h3>
          <p>
            {identity} · {dirty ? "本页草稿尚未保存" : "按已保存配置"}
          </p>
        </div>
        <div className="plan-dialog-body">
          {current && (
            <>
              {(stale || conflict || uncertain) && (
                <p role="status" className="plan-notice">
                  {explain}
                </p>
              )}
              <section>
                <h4>最近保存状态与主要原因</h4>
                <p>
                  {status(current)} · {reason(current)}
                </p>
                <p>
                  {current.observation?.checkedAt
                    ? "最近检查 " +
                      formatGameTime(current.observation.checkedAt * 1000)
                    : "尚无可靠检查时间"}
                </p>
                <h4>执行条件</h4>
                <p>
                  当前草稿 · {selected(current) ? "已勾选" : "未勾选"}
                  {!running ? " · 未运行" : ""}
                </p>
                {(current.gates ?? []).map((key) => (
                  <div className="plan-detail-gate" key={key}>
                    <span>
                      {byKey.get(key)?.label ?? key} ·{" "}
                      {enabled(key) ? "已选" : "未选"}
                    </span>
                    <button
                      type="button"
                      className="plan-plain"
                      onClick={() => {
                        closeDetail();
                        document.getElementById("home-root")?.dispatchEvent(
                          new CustomEvent("home-setting", {
                            detail: { account, key },
                          }),
                        );
                      }}
                    >
                      定位条件
                    </button>
                  </div>
                ))}
                {canEdit(current) && (
                  <button
                    type="button"
                    role="switch"
                    aria-label={taskName(current)}
                    aria-checked={selected(current)}
                    className="choice-button"
                    disabled={denied}
                    onClick={() => change(current)}
                  >
                    {selected(current) ? "草稿已选" : "草稿未选"}
                  </button>
                )}
              </section>
              <section>
                <h4>会消耗什么</h4>
                <p>{cost(current)}</p>
                <p className="dim">
                  可能关联资源：
                  {costGroups
                    .filter(
                      (group) =>
                        group.id !== "unknown" &&
                        group.items.some((item) => item.key === current.key),
                    )
                    .map((group) => group.title)
                    .join("、") || "当前目录尚未分类"}
                  。费用报价和资格仍须游戏回读。
                </p>
                <button
                  type="button"
                  className="plan-plain"
                  onClick={() => {
                    if (store.getState().currentAccountId === account)
                      document
                        .getElementById("home-root")
                        ?.dispatchEvent(new Event("role-journal"));
                  }}
                >
                  查看本角色日志
                </button>
                <p>
                  {current.help ||
                    freeTasks[current.key] ||
                    "资格、费用和剩余次数仍须由游戏回读核对。"}
                </p>
                {detailParameters.length > 0 && (
                  <dl className="plan-detail-parameters">
                    {detailParameters.map((parameter) => (
                      <div key={parameter.key}>
                        <dt>{parameter.label}</dt>
                        <dd>{parameter.value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                {linked(current).length > 0 && (
                  <p>
                    关联已选项目：{linked(current).map(taskName).join("、")}。
                  </p>
                )}
              </section>
            </>
          )}
        </div>
        <div className="plan-review-footer">
          <button
            type="button"
            className="plan-plain"
            aria-label="关闭详情"
            onClick={closeDetail}
          >
            返回任务目录
          </button>
          <button
            type="button"
            className="plan-primary"
            disabled={!current}
            onClick={() => {
              if (current) {
                closeDetail();
                advanced(current);
              }
            }}
          >
            查看原设置
          </button>
        </div>
      </dialog>
    </div>
  );
}
function Automation() {
  const store = getConsoleStore();
  const id = useStore(store, (s) => s.currentAccountId);
  const active = useStore(store, (s) => s.view.page === "automation");
  const [visited, setVisited] = useState<string[]>([]);
  const ids = useStore(store, (s) => s.accountIds);
  useEffect(() => {
    if (active && id)
      setVisited((old) => (old.includes(id) ? old : [...old, id]));
  }, [active, id]);
  return (
    <>
      {visited
        .filter((k) => ids.includes(k))
        .map((k) => (
          <Center key={k} account={k} active={active && id === k} />
        ))}
    </>
  );
}
export function mountCenter(host: HTMLElement) {
  createRoot(host).render(<Automation />);
}
