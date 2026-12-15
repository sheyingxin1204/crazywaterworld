import {
  ArrowRight,
  ChevronRight,
  Info,
  LockKeyhole,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useStore } from "zustand";
import { isRecord } from "../contracts/login-settings";
import {
  applyChoices,
  blockedTarget,
  type Choice,
  category,
  cost,
  field,
  freeTasks,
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
  const [preset, setPreset] = useState(false);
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
  if (!active) return null;
  const current = tasks.find((t) => t.key === detail);
  const enabled = (key: string) =>
    changes[key] ?? field(source?.settings, key) === true;
  const selected = (t: Task) => {
    const keys = t.fields ?? [t.key];
    return keys.every((k) => typeof field(source?.settings, k) === "boolean")
      ? keys.every(enabled)
      : t.enabled;
  };
  const linked = (t: Task) =>
    tasks.filter((a) => a.gates?.includes(t.key) && selected(a));
  const list = tasks.filter(
    (t) =>
      (query.trim()
        ? [taskName(t), t.label, t.group, t.key, t.help]
            .join(" ")
            .toLowerCase()
            .includes(query.trim().toLowerCase())
        : group === "全部任务" || category(t) === group) &&
      (filter === "全部" ||
        (filter === "已选" && selected(t)) ||
        (filter === "需核对消耗" &&
          selected(t) &&
          !Object.hasOwn(freeTasks, t.key)) ||
        (filter === "需处理" && status(t) === "需处理")),
  );
  function discard() {
    if (
      dirty &&
      !window.confirm("放弃自动化中心尚未保存的改动？高级配置不会被修改。")
    )
      return;
    edit({});
    setPreset(false);
    setUncertain(false);
    notify("");
    setSource(undefined);
    requestRead((n) => n + 1);
  }
  function chooseFree() {
    if (!source || saving) return;
    if (
      dirty &&
      !window.confirm(
        "用免费领奖方案替换本页未保存的草稿？已保存配置不会改变。",
      )
    )
      return;
    try {
      edit(rewardPlan(source, tasks));
      setPreset(true);
      select("每日福利");
      search("");
      setFilter("全部");
      inspect(undefined);
      notify(
        "仅勾选普通每日任务奖励、每日和每周活跃宝箱、免费赠礼。变更尚未保存。",
      );
    } catch (e) {
      notify(e instanceof Error ? e.message : "请先核对现有配置");
    }
  }
  function change(t: Task) {
    const next = !selected(t);
    if (!source || saving || uncertain) return;
    const patch = { ...changes };
    for (const k of t.fields ?? [t.key]) patch[k] = next;
    // 提示关联总开关，但单项编辑不代替用户开启其他任务。
    edit(patch);
    inspect(t.key);
    setPreset(false);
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
      setPreset(false);
      notify("配置已保存。未改变挂机状态。");
      if (store.getState().currentAccountId === account)
        document
          .getElementById("automation-root")
          ?.dispatchEvent(new Event("plan-saved"));
    } catch (e) {
      setUncertain(true);
      notify(
        (e instanceof Error ? e.message : "保存结果未知") +
          "。草稿已保留，请核对高级配置或重新读取，未自动重试。",
      );
    } finally {
      preview.current?.close();
      lock.current = false;
      setSaving(false);
    }
  }
  const groups = [
    "全部任务",
    "每日福利",
    ...new Set(tasks.map(category).filter((g) => g !== "每日福利")),
  ];
  const byKey = new Map(tasks.map((t) => [t.key, t]));
  const canEdit = (t: Task) =>
    !!source &&
    (t.fields ?? [t.key]).every(
      (k) => typeof field(source.settings, k) === "boolean",
    ) &&
    (Object.hasOwn(freeTasks, t.key) ||
      t.key === "dailies.enabled" ||
      selected(t) ||
      Object.hasOwn(changes, t.key));
  function advanced(t: Task) {
    const target = t.gates?.find((k) => !enabled(k)) ?? blockedTarget(t, tasks);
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
      : message;
  const denied =
    saving || uncertain || conflict || stale || !source || !tasks.length;
  const diamondPermission =
    changes["resources.allowDiamonds"] ??
    field(source?.settings, "resources.allowDiamonds");
  const impacted = tasks.filter(
    (t) =>
      selected(t) &&
      t.gates?.some(
        (k) => changes[k] === true && field(source?.settings, k) !== true,
      ),
  );
  return (
    <div className="planner">
      <div className="plan-bar">
        <button
          type="button"
          className="plan-plain"
          aria-pressed={!preset}
          disabled={saving}
          onClick={discard}
        >
          我的配置
        </button>
        <button
          type="button"
          className="plan-plain"
          aria-pressed={preset}
          disabled={denied}
          onClick={chooseFree}
        >
          只领免费奖励
        </button>
        <label>
          <Search size={17} />
          <input
            type="search"
            placeholder="搜索全部任务"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="plan-plain"
          disabled={saving}
          onClick={discard}
        >
          重新读取
        </button>
      </div>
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
                  tasks.filter(
                    (t) =>
                      (g === "全部任务" || category(t) === g) && selected(t),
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
              列表中已选 {list.filter(selected).length} / {list.length}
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
          {!source || !tasks.length ? (
            <p>{message || "正在读取当前角色的计划…"}</p>
          ) : !list.length ? (
            <p>没有匹配的任务。可以清空搜索或切换筛选。</p>
          ) : (
            list.map((t) => (
              <div
                className="plan-item"
                data-open={t.key === detail}
                key={t.key}
              >
                <button
                  type="button"
                  className="plan-name"
                  onClick={() => inspect(t.key)}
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
                  onClick={() => inspect(t.key)}
                >
                  <ChevronRight />
                </button>
              </div>
            ))
          )}
        </section>
        <aside className="plan-side">
          {current ? (
            <>
              <button
                className="plan-icon"
                type="button"
                aria-label="关闭详情"
                onClick={() => inspect(undefined)}
              >
                <X />
              </button>
              <h3>{taskName(current)}</h3>
              <small>当前已保存状态 · {status(current)}</small>
              <p>{reason(current)}</p>
              <h4>会消耗什么</h4>
              <p>{cost(current)}</p>
              <h4>执行条件</h4>
              <p>
                当前草稿 · {selected(current) ? "已勾选" : "未勾选"}
                {!running ? " · 未运行" : ""}
              </p>
              {current.gates?.map((k) => (
                <p key={k}>
                  {byKey.get(k)?.label ?? k} · {enabled(k) ? "已选" : "未选"}
                </p>
              ))}
              <p>
                {current.help ||
                  freeTasks[current.key] ||
                  "执行前还会检查游戏状态和可用次数。"}
              </p>
              {linked(current).length > 0 && (
                <p>关联项目：{linked(current).map(taskName).join("、")}</p>
              )}
              <button
                type="button"
                className="plan-plain"
                onClick={() => advanced(current)}
              >
                查看原设置 <ArrowRight size={16} />
              </button>
            </>
          ) : null}
          <h3>
            <ShieldCheck />
            资源保护
          </h3>
          <p>
            <LockKeyhole size={15} /> 钻石权限 ·{" "}
            {source
              ? diamondPermission === true
                ? "已允许"
                : diamondPermission === false
                  ? "已关闭"
                  : "未能确认"
              : "读取中"}
          </p>
          <p>道具与材料按任务规则扣除。未核实的消耗不会标成免费。</p>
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
            onClick={() => {
              select("全部任务");
              search("");
              setFilter("需核对消耗");
              inspect(undefined);
            }}
          >
            查看需核对项
          </button>
          <button
            type="button"
            className="plan-plain"
            onClick={() => {
              document.getElementById("home-root")?.dispatchEvent(
                new CustomEvent("home-setting", {
                  detail: { account, key: "resources.allowDiamonds" },
                }),
              );
            }}
          >
            钻石与加速设置
          </button>
          <div className="plan-save">
            <p>
              {running
                ? "正在挂机，保存会影响后续轮次"
                : "仅保存，不会启动挂机"}
            </p>
            <button
              type="button"
              className="plan-primary"
              disabled={!source || saving}
              onClick={() => {
                preview.current?.showModal();
                preview.current?.scrollTo(0, 0);
              }}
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
      <dialog ref={preview} aria-label="计划变更预览" className="plan-dialog">
        <h3 tabIndex={-1}>计划变更预览</h3>
        <p>
          将开启 {diff.filter(([, v]) => v).length} 项 · 将关闭{" "}
          {diff.filter(([, v]) => !v).length} 项
        </p>
        <p>
          {player?.title} · {player?.lastSeen?.worldName} · 版本{" "}
          {source?.revision}
        </p>
        <p className="plan-notice">
          <Info size={18} />
          {running
            ? "当前正在挂机。保存会影响后续轮次，不会暂停运行。"
            : "保存后仍保持原运行状态。"}
          不执行领取或派遣。
        </p>
        {explain && <p>{explain}</p>}
        {impacted.length > 0 && (
          <p>总开关关联：{impacted.map(taskName).join("、")}</p>
        )}
        {!diff.length && <p>与当前已保存配置一致，无需重复保存。</p>}
        {diff.map(([k, v]) => (
          <div className="change-row" key={k}>
            <span>
              {byKey.get(k)?.label ??
                tasks.find((t) => t.fields?.includes(k))?.label ??
                source?.names[k] ??
                k}
            </span>
            <b>{v ? "关闭 → 开启" : "开启 → 关闭"}</b>
          </div>
        ))}
        <div className="plan-toolbar">
          <button
            type="button"
            className="plan-plain"
            disabled={saving}
            onClick={() => preview.current?.close()}
          >
            返回修改
          </button>
          <button
            type="button"
            className="plan-primary"
            disabled={denied || !dirty}
            onClick={() => void save()}
          >
            {saving ? "保存中…" : running ? "确认并更新运行计划" : "仅保存计划"}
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
