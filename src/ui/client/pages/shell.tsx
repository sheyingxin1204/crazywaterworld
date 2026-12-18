import {
  Anchor,
  ArrowRight,
  Boxes,
  CalendarDays,
  ChevronDown,
  CircleUserRound,
  Compass,
  Factory,
  Gift,
  Handshake,
  Layers,
  Link2,
  ListChecks,
  Map as MapIcon,
  Monitor,
  Settings2,
  Shield,
  Swords,
  UsersRound,
} from "lucide-react";
import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { useStore } from "zustand";
import type { HomeControl } from "../contracts/home";
import { getConsoleStore } from "../lib/console-store";
import { navigate, openOverview } from "../lib/navigation";
import "./shell.css";
import "./sections.css";

const pages = {
  automation: [
    "自动化中心",
    Settings2,
    "保留已有计划，预览差异后再决定是否保存。",
  ],
  settings: [
    "高级配置",
    Settings2,
    "按角色自动保存，切换分组可查看各项执行条件。",
  ],
  manual: ["基地", Factory, "查看生产队列、居民订单与材料需求。"],
  inventory: ["仓库", Boxes, "按物资分类查找库存和获取途径。"],
  heroes: ["英雄与装备", Shield, "查看装备制造需求，管理养成计划与出战阵容。"],
  lineups: ["我的阵容", UsersRound, "管理阵型、英雄站位和海兽搭配。"],
  dailies: ["日常任务", ListChecks, "查看今日进度，按需执行单项任务。"],
  activities: [
    "活动中心",
    CalendarDays,
    "按开放时间查看活动、奖励与专属设置。",
  ],
  stages: ["挑战", Swords, "手动挑战与挂机配置独立，选择阵容后开始。"],
  account: [
    "账号管理",
    CircleUserRound,
    "每张卡片单独控制对应角色，不会切换其他账号。",
  ],
  "account-profile": [
    "账号资料",
    CircleUserRound,
    "查看已读取资料；更新仅复用已有连接，不改配置、阵容或运行状态。",
  ],
  guild: ["联盟", Handshake, "查看联盟求助、互助进度与科技等级。"],
  giftcodes: ["礼包兑换", Gift, "选择兑换账号，管理礼包码与兑换记录。"],
  "world-map-fleets": ["世界地图", MapIcon, "查看舰队、城池与海上资源。"],
  "resource-fields-overview": [
    "资源田",
    Layers,
    "查看占领情况、候选地块与产出。",
  ],
  "silicon-overview": ["硅矿", Anchor, "查看矿位与采集舰队。"],
  "overview-task-groups": [
    "运行概览",
    Compass,
    "查看已开启的任务、执行条件和运行结果。",
  ],
} as const;
type Page = keyof typeof pages;

const world: Page[] = [
  "world-map-fleets",
  "resource-fields-overview",
  "silicon-overview",
];
const groups: Page[][] = [
  ["manual", "inventory"],
  ["heroes", "lineups"],
  world,
  ["stages", "activities", "giftcodes"],
];
const more: Page[] = [
  "stages",
  "lineups",
  "activities",
  "guild",
  "inventory",
  "giftcodes",
  "resource-fields-overview",
  "silicon-overview",
  "overview-task-groups",
  "account-profile",
  "account",
];
const currentPage = (key: string) =>
  Object.hasOwn(pages, key) ? (key as Page) : undefined;

function openPage(key: Page) {
  if (world.includes(key) || key === "overview-task-groups") {
    openOverview(key);
  } else navigate(key);
}
function MenuLink({ id, current }: { id: Page; current?: Page }) {
  const [title, Icon] = pages[id];
  return (
    <button
      type="button"
      className={`home-choice menu-${id}`}
      aria-current={current === id ? "page" : undefined}
      onClick={() => {
        byId("home-menu")?.hidePopover();
        openPage(id);
      }}
    >
      <Icon aria-hidden="true" />
      {id === "lineups" ? "阵容" : id === "heroes" ? "英雄" : title}
    </button>
  );
}
// 菜单读取原按钮的动作和禁用状态，迟到点击也不能把停止变成启动。
function AccountStopShortcuts({ account }: { account: string }) {
  const [commands, setCommands] = useState({
    supported: false,
    loop: false,
    disconnect: false,
  });
  useLayoutEffect(() => {
    const loop = byId("loop-toggle"),
      disconnect = byId("account-pause");
    if (
      !(loop instanceof HTMLButtonElement) ||
      !(disconnect instanceof HTMLButtonElement)
    )
      return;
    const update = () => {
      const next = {
        supported:
          loop.dataset.controlAction !== undefined &&
          disconnect.dataset.controlAction !== undefined,
        loop:
          loop.dataset.controlOwner === account &&
          loop.dataset.controlAction === "stop" &&
          !loop.disabled,
        disconnect:
          disconnect.dataset.controlOwner === account &&
          disconnect.dataset.controlAction === "disconnect" &&
          !disconnect.disabled,
      };
      setCommands((previous) =>
        previous.supported === next.supported &&
        previous.loop === next.loop &&
        previous.disconnect === next.disconnect
          ? previous
          : next,
      );
    };
    const observer = new MutationObserver(update);
    for (const button of [loop, disconnect])
      observer.observe(button, {
        attributes: true,
        attributeFilter: [
          "disabled",
          "data-control-owner",
          "data-control-action",
        ],
      });
    update();
    return () => observer.disconnect();
  }, [account]);
  const run = (id: string, action: "stop" | "disconnect") => {
    const button = byId(id);
    if (
      getConsoleStore().getState().currentAccountId !== account ||
      !(button instanceof HTMLButtonElement) ||
      button.disabled ||
      button.dataset.controlOwner !== account ||
      button.dataset.controlAction !== action
    )
      return;
    byId("profile-menu")?.hidePopover();
    if (action === "disconnect" && window.cwConsoleVersion?.isStale()) {
      byId("console-version-open")?.click();
      const actions = byId("console-version-account");
      if (actions instanceof HTMLDetailsElement) actions.open = true;
      byId("console-version-disconnect")?.click();
    } else button.click();
  };
  if (!commands.supported) return null;
  return (
    <div className="profile-stop-actions">
      <button
        id="profile-pause-loop"
        type="button"
        className="home-choice"
        disabled={!commands.loop}
        onClick={() => run("loop-toggle", "stop")}
      >
        暂停挂机（保持连接）
      </button>
      <button
        id="profile-disconnect"
        type="button"
        className="home-choice"
        disabled={!commands.disconnect}
        onClick={() => run("account-pause", "disconnect")}
      >
        停止并断开当前账号
      </button>
    </div>
  );
}
function HarborLinks({
  current,
  account,
  identity,
}: {
  current?: Page;
  account: string;
  identity: string;
}) {
  useLayoutEffect(() => {
    // 原生按钮继续使用原监听器，只调整到与导航文字一致的位置。
    const moved: { node: HTMLElement; parent: Node; next: ChildNode | null }[] =
      [];
    for (const [slotId, selector] of [
      ["nav-manual-slot", '#tabs [data-tab="manual"]'],
      ["nav-utility-slot", "#logs-open"],
      ["nav-utility-slot", "#console-quick-open"],
      ["nav-account-slot", '#tabs [data-tab="account"]'],
    ]) {
      const slot = byId(slotId),
        node = document.querySelector<HTMLElement>(selector);
      if (slot && node?.parentNode) {
        moved.push({ node, parent: node.parentNode, next: node.nextSibling });
        slot.appendChild(node);
      }
    }
    return () => {
      for (const { node, parent, next } of moved.reverse())
        parent.insertBefore(node, next?.parentNode === parent ? next : null);
    };
  }, []);
  const inWorld = current && world.includes(current);
  const inHeroes = current === "heroes" || current === "lineups";
  const inMore =
    current &&
    more.includes(current) &&
    !inWorld &&
    !inHeroes &&
    current !== "account" &&
    current !== "inventory";
  return (
    <>
      <button
        type="button"
        className="harbor-daily"
        aria-current={current === "dailies" ? "page" : undefined}
        onClick={() => openPage("dailies")}
      >
        日常任务
      </button>
      <span id="nav-manual-slot" className="header-native-slot" />
      <button
        type="button"
        className="harbor-heroes"
        aria-current={inHeroes ? "page" : undefined}
        onClick={() => openPage("heroes")}
      >
        英雄
      </button>
      <button
        type="button"
        className="harbor-map"
        aria-current={inWorld ? "page" : undefined}
        onClick={() => openPage("world-map-fleets")}
      >
        世界地图
      </button>
      <button
        type="button"
        className="harbor-more"
        data-selected={inMore || undefined}
        popoverTarget="home-menu"
      >
        更多
        <ChevronDown aria-hidden="true" />
      </button>
      <div id="home-menu" popover="auto">
        <MenuLink id="manual" current={current} />
        <MenuLink id="heroes" current={current} />
        <MenuLink id="world-map-fleets" current={current} />
        {more.map((id) => (
          <MenuLink key={id} id={id} current={current} />
        ))}
      </div>
      <span id="nav-utility-slot" className="header-native-slot" />
      <span id="nav-account-slot" className="header-native-slot" />
      <button
        type="button"
        className="profile-menu-trigger"
        aria-label="账号快捷菜单"
        popoverTarget="profile-menu"
      >
        <ChevronDown aria-hidden="true" />
      </button>
      <div id="profile-menu" popover="auto">
        {account && <p className="profile-current">{identity}</p>}
        <button
          type="button"
          className="home-choice"
          onClick={() => {
            byId("profile-menu")?.hidePopover();
            navigate("account-profile");
          }}
        >
          账号资料
        </button>
        <button
          type="button"
          className="home-choice"
          onClick={() => {
            byId("profile-menu")?.hidePopover();
            navigate("account");
          }}
        >
          账号管理
        </button>
        <button
          type="button"
          className="home-choice"
          onClick={() => {
            byId("profile-menu")?.hidePopover();
            navigate("account");
            byId("account-add")?.click();
          }}
        >
          添加账号
        </button>
        {account && (
          <button
            type="button"
            className="home-choice"
            onClick={() => {
              byId("profile-menu")?.hidePopover();
              navigate("account");
              getConsoleStore()
                .getState()
                .actions.setView({ loginSettingsAccountId: account });
            }}
          >
            登录设置
          </button>
        )}
        {account && <AccountStopShortcuts account={account} />}
      </div>
    </>
  );
}

const pageArt: Partial<Record<Page, string>> = {
  settings: "toolbox",
  automation: "teal",
  dailies: "teal",
  manual: "building",
  inventory: "wood",
  account: "lighthouse",
  "account-profile": "lighthouse",
  activities: "gold",
  giftcodes: "parcel",
  guild: "coins",
  "world-map-fleets": "map",
  "resource-fields-overview": "wheat",
};
const shortcuts: Partial<Record<Page, [string, string]>> = {
  manual: ["building", "建筑配置"],
  heroes: ["heroes", "养成设置"],
  lineups: ["progression", "阵容绑定"],
  stages: ["progression", "挑战配置"],
  inventory: ["resources", "资源设置"],
};
const quickGroups: Partial<Record<Page, [string, string][]>> = {
  manual: [
    ["factory", "工厂"],
    ["farm", "农田"],
    ["gather", "采集"],
    ["resident", "居民订单"],
    ["cargo", "贸易港"],
    ["events", "随机事件"],
    ["pet", "海兽"],
    ["museum", "博物馆"],
  ],
  heroes: [
    ["hero-recruit", "英雄招募"],
    ["appointments", "英雄任命"],
    ["forge", "装备锻造"],
    ["antique", "藏品养成"],
    ["antique-recruit", "藏品招募"],
  ],
  stages: [
    ["pirate-hunt", "海盗"],
    ["worldBoss", "世界 Boss"],
    ["fleet-dispatch", "舰队调度"],
    ["arena", "竞技场"],
    ["league", "积分赛"],
  ],
  "world-map-fleets": [
    ["cityWar", "联盟城战"],
    ["treasure", "万吨巨轮"],
    ["radar", "联盟情报"],
    ["fleet-dispatch", "舰队调度"],
  ],
  guild: [
    ["alliance", "联盟配置"],
    ["guildFort", "工事捐赠"],
    ["cityWar", "联盟城战"],
    ["radar", "联盟情报"],
  ],
  activities: [
    ["daily-weekly", "周期活动"],
    ["weekly-activities", "军备竞赛"],
    ["river-series", "限时联动"],
  ],
  dailies: [
    ["rewards", "任务与领奖"],
    ["daily-actions", "日常行动"],
    ["ad-rewards", "广告奖励"],
    ["gold", "每日点金"],
  ],
};
function PageTitle({ current, account }: { current: Page; account: string }) {
  const [title, Icon, description] = pages[current];
  const art = pageArt[current];
  const shortcut = shortcuts[current];
  const related = groups.find((list) => list.includes(current));
  return (
    <>
      <div className="island-title">
        {art ? (
          <span aria-hidden="true" className={`island-art art-${art}`} />
        ) : (
          <Icon aria-hidden="true" className="island-emblem" />
        )}
        <div>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
        {current === "automation" && (
          <button
            type="button"
            className="center-advanced"
            onClick={() => navigate("settings")}
          >
            高级配置
            <ArrowRight aria-hidden="true" />
          </button>
        )}
        {current === "settings" && account && (
          <button
            className="preview-jump"
            type="button"
            onClick={() => {
              const preview = byId("config-preview-scope");
              preview?.scrollIntoView({ block: "center" });
              preview?.focus({ preventScroll: true });
            }}
          >
            执行预览
            <ChevronDown aria-hidden="true" />
          </button>
        )}
        {account && (related || shortcut) && (
          <nav className="island-related" aria-label="相关页面">
            {related?.map((page) => (
              <button
                type="button"
                key={page}
                aria-current={page === current ? "page" : undefined}
                onClick={() => openPage(page)}
              >
                {pages[page][0]}
              </button>
            ))}
            {shortcut && (
              <a
                className="island-config-link"
                href={`#config-group-${shortcut[0]}`}
              >
                {shortcut[1]}
                <ArrowRight aria-hidden="true" />
              </a>
            )}
            {(current === "manual" || current === "heroes") &&
              quickGroups[current]?.map(([key, label]) => (
                <a
                  className="island-config-link"
                  href={`#config-group-${key}`}
                  key={key}
                >
                  {label}
                </a>
              ))}
          </nav>
        )}
      </div>
      {account &&
        current !== "manual" &&
        current !== "heroes" &&
        quickGroups[current] && (
          <nav className="playbook" aria-label="自动化设置快捷入口">
            <span>自动化设置</span>
            {quickGroups[current]?.map(([key, label]) => (
              <a href={`#config-group-${key}`} key={key}>
                {label}
              </a>
            ))}
          </nav>
        )}
      {!account && current !== "account" && (
        <button
          className="island-empty"
          type="button"
          onClick={() => navigate("account")}
        >
          请先添加或导入账号
          <ArrowRight aria-hidden="true" />
        </button>
      )}
    </>
  );
}

const byId = (id: string) => document.getElementById(id);
function headerSlot(id: string) {
  const slot = byId(id);
  if (!slot) throw new Error("首页布局已更新，请刷新页面");
  return slot;
}
const linksSlot = headerSlot("home-links");
const nameSlot = headerSlot("home-name");
const profileSlot = headerSlot("home-profile");

function GrowthOverview({
  account,
  controls,
}: {
  account: string;
  controls: HomeControl[];
}) {
  const groups = [
    ["pet", "海兽培育室", "pet.enabled", "领取、培育与材料权限"],
    ["museum", "博物馆探宝", "museum.runEnabled", "人气奖励、展区与探险"],
    ["antique", "藏品养成", "antique.enabled", "品质、目标与万能碎片"],
  ];
  return (
    <section className="growth-overview" aria-label="养成与收藏">
      {groups.map(([id, title, key, description]) => {
        const control = controls.find((item) => item.key === key);
        const state = control
          ? control.enabled
            ? "总开关已开启"
            : "总开关已关闭"
          : "正在读取配置";
        return (
          <article className="growth-card" key={id}>
            <div className="growth-heading">
              <h3>{title}</h3>
              <span>{state}</span>
            </div>
            <p>
              {control?.enabled && control.blockedBy?.length
                ? "需开启" + control.blockedBy.join("、")
                : description}
            </p>
            <button
              type="button"
              disabled={!control}
              aria-label={"查看" + title + "设置"}
              onClick={() => {
                byId("home-root")?.dispatchEvent(
                  new CustomEvent("home-setting", { detail: { account, key } }),
                );
              }}
            >
              查看设置
            </button>
          </article>
        );
      })}
    </section>
  );
}

function Shell() {
  const store = getConsoleStore();
  const account = useStore(store, (s) => s.currentAccountId) ?? "";
  const page = useStore(store, (s) => s.view.page);
  const area = useStore(store, (s) => s.view.area);
  const current = currentPage(area ?? page);
  const player = useStore(store, (s) => s.accountsById[account]);
  const game = useStore(store, (s) => s.gameByAccount[account]);
  const offline = useStore(store, (s) => s.disconnected.has(account));
  const status = player?.status ?? {};
  const role = game?.overview?.player ?? player?.lastSeen;
  const connected =
    !!status.connected && !offline && !status.paused && !status.loginBlocked;
  const resume =
    !!status.paused || (!!status.loginBlocked && !status.reconnecting);
  const running = !!status.looping || !!status.reconnecting;
  const mode = !account
    ? "empty"
    : resume
      ? "resume"
      : running
        ? "running"
        : connected
          ? "online"
          : "offline";
  useLayoutEffect(() => {
    document.body.dataset.island = mode;
    const connection = byId("console-connection"),
      target = byId(current ? "console-role-slot" : "home-role-slot");
    if (connection && target && connection.parentElement !== target)
      target.appendChild(connection);
    if (!current) document.body.dataset.home = mode;
    else delete document.body.dataset.home;
    return () => {
      delete document.body.dataset.island;
      delete document.body.dataset.home;
    };
  }, [mode, current]);

  return (
    <>
      {createPortal(
        <HarborLinks
          current={current}
          account={account}
          identity={`${player?.label || role?.nickname || player?.title || "当前角色"} · ${role?.worldName || player?.loginWorldName || "区服待同步"}`}
        />,
        linksSlot,
      )}
      {createPortal(
        role?.nickname || player?.label || player?.title || "欢迎登船",
        nameSlot,
      )}
      {createPortal(
        current && account ? (
          <span className="role-server">
            {role?.worldName || player?.loginWorldName || "区服待同步"}
            {role?.level != null && ` · 等级 ${role.level}`}
          </span>
        ) : account ? (
          <>
            <div className="role-meta">
              {role?.worldName || player?.loginWorldName || "区服待同步"}
              <span>等级 {role?.level ?? "—"}</span>
            </div>
            <div className="role-tags">
              <span className="harbor-chip" data-dim={!connected}>
                <Link2 aria-hidden="true" />
                {connected
                  ? "已连接"
                  : status.reconnecting
                    ? "重连中"
                    : status.state === "CONNECTING"
                      ? "连接中"
                      : "未连接"}
              </span>
              <span className="harbor-chip" data-dim={!running}>
                <Monitor aria-hidden="true" />
                {status.loopStopping
                  ? "暂停中"
                  : status.paused
                    ? "已暂停"
                    : status.loginBlocked
                      ? "异地登录"
                      : status.looping
                        ? "挂机中"
                        : "未挂机"}
              </span>
            </div>
          </>
        ) : (
          <div className="empty-actions">
            <button
              className="join"
              type="button"
              onClick={() => {
                navigate("account");
                byId("account-add")?.click();
              }}
            >
              添加账号
            </button>
            <button
              className="harbor-link"
              type="button"
              onClick={() => {
                navigate("account");
                byId("import-accounts")?.click();
              }}
            >
              导入备份
            </button>
          </div>
        ),
        profileSlot,
      )}

      {current && <PageTitle current={current} account={account} />}
      {current === "manual" &&
        account &&
        byId("growth-overview") &&
        createPortal(
          <GrowthOverview
            account={account}
            controls={game?.loop?.controls ?? []}
          />,
          byId("growth-overview") as HTMLElement,
        )}
    </>
  );
}

export function mountShell(host: HTMLElement) {
  createRoot(host).render(<Shell />);
}
