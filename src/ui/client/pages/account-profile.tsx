import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { useStore } from "zustand";
import { Badge } from "../../badge";
import { Button } from "../../button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../../card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../table";
import { RecoveryStatus } from "../components/development-recovery-status";
import {
  type AccountProfile,
  type ProfileGroup,
  type ProfileGroupId,
  type ProfileStatus,
  parseAccountProfile,
  profileGroups,
  profileStatus,
  profileStatusNames,
  profileTaskRunning,
} from "../contracts/account-profile";
import {
  parseDevelopmentPlanPreview,
  parseSavedDevelopmentDraft,
} from "../contracts/development-plan";
import { isRecord } from "../contracts/login-settings";
import { ApiError, createAccountRequest } from "../lib/api";
import { type ConsoleState, getConsoleStore } from "../lib/console-store";
import {
  lineupComparisonText,
  lineupOccupancyUnknown,
} from "../lib/lineup-comparison";
import { readLineupLocks, writeLineupLocks } from "../lib/lineup-locks";
import { formatGameTime } from "../lib/time";
import styles from "./account-profile.module.css";
import { SavedDraftHistory } from "./saved-draft-history";

const titles: Record<ProfileGroupId, string> = {
  identity: "角色信息",
  heroes: "英雄",
  lineup: "当前主线阵容",
  pets: "海兽",
  equipment: "装备",
  badges: "徽章",
  base: "基地",
  fleets: "舰队",
  collections: "藏品",
  museum: "博物馆",
  activities: "周期活动",
  guild: "联盟",
  rewards: "日常奖励",
  inventory: "库存",
  progression: "主线与已知进度",
};
const sourceNames = {
  session: "已有会话观察",
  game: "游戏纯读响应",
  mixed: "会话观察与游戏纯读响应",
};
const show = (value: unknown): string =>
  typeof value === "string" && value !== ""
    ? value
    : typeof value === "number" && Number.isFinite(value)
      ? String(value)
      : "未知";
const time = (value: unknown) =>
  typeof value === "number" ? formatGameTime(value) || "未知" : "未知";
const gameSeconds = (value: unknown) => {
  if (value === "0") return "无";
  if (typeof value !== "string" || !/^\d{1,12}$/.test(value)) return "未知";
  return formatGameTime(Number(value) * 1000) || "未知";
};
const record = (value: unknown): Record<string, unknown> =>
  isRecord(value) ? value : {};
const rows = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter(isRecord) : [];
const scalars = (value: unknown) =>
  Array.isArray(value) ? value.map(show).join("、") || "无" : "未知";
const fleetState = (value: unknown) => {
  const labels: Record<number, string> = {
    1: "空闲",
    2: "行军中",
    3: "战斗中",
    4: "维修中",
    5: "等待中",
  };
  return typeof value === "number" ? labels[value] || `状态 ${value}` : "未知";
};
const activityName = (value: unknown) => {
  const names: Record<number, string> = {
    1: "勇士战令",
    2: "累计充值",
    3: "英雄升星",
    4: "幸运转盘",
    5: "不差钱商人",
    6: "芯片活动",
    7: "周翻牌",
  };
  return typeof value === "number"
    ? names[value] || `周期活动 ${value}`
    : "未知活动";
};
const documentVisible = () => !document.hidden;
function subscribeVisibility(listener: () => void) {
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
}

// Only public connection/identity hints participate; never credentials, drafts or busy/loop counters.
// A changed hint remounts the view and rereads CACHE, not the game. The server verifies the full lineage.
function scopeKey(state: ConsoleState) {
  const id = state.currentAccountId;
  const account = id ? state.accountsById[id] : undefined;
  const status = account?.status;
  return JSON.stringify([
    id,
    !!account,
    status?.connected,
    status?.paused,
    status?.loginBlocked,
    status?.reconnecting,
    id ? state.disconnected.has(id) : false,
    account?.loginWorldName,
    account?.lastSeen?.playerId,
    account?.lastSeen?.worldId,
    account?.lastSeen?.bornWorldId,
  ]);
}

function useProfile(account: string, scope: string) {
  const [model, setModel] = useState<AccountProfile | null>(null);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");
  const [unverified, setUnverified] = useState(false);
  const [clock, setClock] = useState(Date.now);
  const commands = useRef<{
    cache(): void;
    refresh(groups: ProfileGroupId[]): void;
  } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const request = createAccountRequest(account);
    let poll: ReturnType<typeof setTimeout> | undefined;
    let fetching = false;
    const current = () =>
      !signal.aborted &&
      documentVisible() &&
      getConsoleStore().getState().view.page === "account-profile" &&
      scopeKey(getConsoleStore().getState()) === scope;
    async function read(path: string, options: RequestInit = {}) {
      if (!current() || fetching) return;
      clearTimeout(poll);
      fetching = true;
      setPending(true);
      setError("");
      try {
        const value = parseAccountProfile(
          await request(path, { ...options, signal }),
          account,
        );
        if (!current()) return;
        setModel(value);
        setClock(Date.now());
        setUnverified(false);
        if (profileTaskRunning(value.task) && value.taskId) {
          const taskId = value.taskId;
          poll = setTimeout(() => {
            void read(
              `/api/account-profile/refresh-status?taskId=${encodeURIComponent(taskId)}`,
            );
          }, 800);
        }
      } catch (error) {
        if (!current()) return;
        setUnverified(true);
        setError(
          `${error instanceof Error ? error.message : "资料读取失败"}。不会自动重新发送更新请求；如刚提交读取，后台任务可能仍在进行，请重新查看缓存核对。`,
        );
      } finally {
        fetching = false;
        if (current()) setPending(false);
      }
    }
    commands.current = {
      cache: () => {
        void read("/api/account-profile");
      },
      refresh: (groups) => {
        void read("/api/account-profile/refresh", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ groups }),
        });
      },
    };
    void read("/api/account-profile");
    return () => {
      controller.abort();
      clearTimeout(poll);
      commands.current = null;
    };
  }, [account, scope]);
  // A local, one-shot clock only changes expiry/cooldown labels; it never starts a network read.
  useEffect(() => {
    const deadlines = [
      model?.nextRefreshAt,
      ...profileGroups.map((id) => model?.snapshot?.groups[id].expiresAt),
    ].filter(
      (value): value is number => typeof value === "number" && value > clock,
    );
    if (!deadlines.length) return;
    const timer = setTimeout(
      () => setClock(Date.now()),
      Math.max(1, Math.min(...deadlines) - Date.now() + 10),
    );
    return () => clearTimeout(timer);
  }, [model, clock]);
  return { model, pending, error, unverified, clock, commands };
}

function Facts({ values }: { values: [string, string][] }) {
  return (
    <dl className={styles.meta}>
      {values.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd className={styles.code}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

interface DataRow {
  key: string;
  cells: string[];
}
function DataTable({
  title,
  headings,
  data,
  searchAfter = -1,
}: {
  title: string;
  headings: string[];
  data: DataRow[];
  searchAfter?: number;
}) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const showSearch = data.length > searchAfter;
  const activeQuery = showSearch ? query : "";
  const filtered = data.filter((row) =>
    row.cells.some((cell) =>
      cell.toLocaleLowerCase().includes(activeQuery.toLocaleLowerCase().trim()),
    ),
  );
  const pageCount = Math.max(1, Math.ceil(filtered.length / 20));
  const current = Math.min(page, pageCount - 1);
  return (
    <>
      {showSearch ? (
        <label className={styles.filter}>
          {title}筛选
          <input
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(0);
            }}
            placeholder="按名称或编号筛选"
          />
        </label>
      ) : (
        <h4>{title}</h4>
      )}
      <p>
        {data.length} 项记录{activeQuery ? `，匹配 ${filtered.length} 项` : ""}
      </p>
      {filtered.length ? (
        <div
          className={`${styles.table}${headings.length > 3 ? " table-stack" : ""}`}
        >
          <Table>
            <TableHeader>
              <TableRow>
                {headings.map((label) => (
                  <TableHead key={label}>{label}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.slice(current * 20, current * 20 + 20).map((row) => (
                <TableRow key={row.key}>
                  {row.cells.map((value, index) => (
                    <TableCell
                      key={headings[index]}
                      data-label={headings[index]}
                    >
                      {value}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <p>
          {data.length
            ? "没有匹配的记录"
            : "本次响应未返回记录，不据此推断是否解锁。"}
        </p>
      )}
      {pageCount > 1 && (
        <div className={styles.pager}>
          <Button
            type="button"
            variant="outline"
            disabled={current === 0}
            onClick={() => setPage(current - 1)}
          >
            上一页
          </Button>
          <span>
            {current + 1} / {pageCount} 页
          </span>
          <Button
            type="button"
            variant="outline"
            disabled={current + 1 === pageCount}
            onClick={() => setPage(current + 1)}
          >
            下一页
          </Button>
        </div>
      )}
    </>
  );
}

function summary(
  id: ProfileGroupId,
  data: Record<string, unknown> | null | undefined,
) {
  if (!data) return "尚无可展示的资料";
  if (id === "identity")
    return `${show(data.nickname)} · 等级 ${show(data.level)}`;
  if (id === "heroes") return `${show(data.count)} 名已返回英雄`;
  if (id === "lineup")
    return `${rows(record(data.formation).heroPositions).length} 名已上阵英雄 · 阵型 ${show(record(data.formation).presetId)}`;
  if (id === "pets") return `${show(data.count)} 只已返回海兽`;
  if (id === "equipment") return `${show(data.count)} 件已返回装备`;
  if (id === "badges") return `${show(data.count)} 件已返回徽章`;
  if (id === "base") return `${show(data.count)} 座已返回建筑`;
  if (id === "fleets") return `${show(data.count)} 支已返回舰队`;
  if (id === "collections") return `${show(data.count)} 件已返回藏品`;
  if (id === "museum") return `${rows(data.stages).length} 个探险关卡`;
  if (id === "activities")
    return `${rows(data.activities).length} 条周期活动记录`;
  if (id === "guild")
    return data.membership === "not_joined"
      ? "尚未加入联盟"
      : `${show(data.name)} · ${data.techStatus === "fresh" ? `${rows(data.technologies).length} 项已读取科技` : "科技尚未读取"}`;
  if (id === "rewards") return `${rows(data.tasks).length} 项日常任务`;
  if (id === "inventory")
    return `${rows(data.resources).length} 项资源 · ${rows(data.items).length} 种物品`;
  return `主线阶段记录 ${show(record(data.mainline).stage)} · ${rows(data.trials).length} 项已知试炼`;
}

function GroupDetails({
  id,
  data,
  equipment,
}: {
  id: ProfileGroupId;
  data: Record<string, unknown>;
  equipment: ProfileGroup | undefined;
}) {
  if (id === "identity")
    return (
      <>
        <Facts
          values={[
            ["昵称", show(data.nickname)],
            ["角色 UID", show(data.playerId)],
            ["当前区服 ID", show(data.worldId)],
            ["出生区服 ID", show(data.bornWorldId)],
            ["登录选择区服 ID", show(data.loginWorldId)],
            ["等级", show(data.level)],
            ["战力", show(data.power)],
            ["VIP 等级", show(data.vipLevel)],
          ]}
        />
        <p>
          来自已有会话的角色观察，不新发登录请求。原采集时间：
          {time(data.observedAt)}；时间未知或过期时不能作为实时角色状态。
        </p>
      </>
    );
  if (id === "heroes") {
    const equipmentNames = new Map(
      rows(equipment?.data?.items).map((item) => [
        show(item.uid),
        show(item.name),
      ]),
    );
    const describeEquipment = (value: unknown) => {
      if (!Array.isArray(value)) return "未知";
      if (!value.length) return "无";
      return value
        .map((uid) => {
          const id = show(uid),
            name = equipmentNames.get(id);
          return name && name !== "未知" ? `${name}（${id}）` : id;
        })
        .join("、");
    };
    return (
      <>
        <p>
          装备名称参考装备资料，英雄与装备分别读取。装备资料时间：
          {time(equipment?.readAt)}。
        </p>
        <DataTable
          title="英雄"
          headings={[
            "英雄 / 编号",
            "等级 / 星级",
            "战力",
            "技能等级",
            "品质 / 职业 / 阵营",
            "皮肤 ID",
            "穿戴装备（名称 / UID）",
            "徽章 UID",
          ]}
          data={rows(data.heroes).map((hero) => ({
            key: show(hero.heroId),
            cells: [
              `${show(hero.name)} · ${show(hero.heroId)}`,
              `${show(hero.level)} / ${show(hero.star)}`,
              show(hero.power),
              scalars(hero.skillLevels),
              `${show(hero.quality)} / ${show(hero.career)} / ${show(hero.faction)}`,
              show(hero.skinId),
              describeEquipment(hero.equipmentUids),
              scalars(hero.badgeUids),
            ],
          }))}
        />
      </>
    );
  }
  if (id === "lineup") {
    const formation = record(data.formation);
    return (
      <>
        <Facts
          values={[
            ["阵型 ID", show(formation.presetId)],
            [
              "海兽 UID",
              formation.petUid === "0" ? "未携带" : show(formation.petUid),
            ],
            ["已解锁阵型 ID", scalars(data.unlockedPresetIds)],
            ["容量参考（配置推导）", show(data.capacity)],
            ["容量依据的角色采集时间", time(data.capacityBasisAt)],
          ]}
        />
        <p>
          只展示当前主线布阵，不切换、不恢复任何阵容。容量参考依赖配置和原主线观察，不是本次回读确认的实时上限。
        </p>
        <DataTable
          title="阵容"
          headings={["英雄编号", "位置 X", "位置 Y"]}
          data={rows(formation.heroPositions).map((slot) => ({
            key: show(slot.heroId),
            cells: [
              show(slot.heroId),
              show(record(slot.pos).x),
              show(record(slot.pos).y),
            ],
          }))}
        />
      </>
    );
  }
  if (id === "pets")
    return (
      <DataTable
        title="海兽"
        headings={["海兽 / 编号", "UID", "等级 / 星级", "品质"]}
        data={rows(data.pets).map((pet) => ({
          key: show(pet.uid),
          cells: [
            `${show(pet.name)} · ${show(pet.petId)}`,
            show(pet.uid),
            `${show(pet.level)} / ${show(pet.star)}`,
            show(pet.quality),
          ],
        }))}
      />
    );
  if (id === "equipment")
    return (
      <>
        <p>装备实例来自游戏读取，穿戴归属需在英雄装备页核对。</p>
        <DataTable
          title="装备"
          headings={["装备 / 编号", "UID", "类型 / 品质", "等级 / 星级"]}
          data={rows(data.items).map((item) => ({
            key: show(item.uid),
            cells: [
              `${show(item.name)} · ${show(item.equipId)}`,
              show(item.uid),
              `${show(item.type)} / ${show(item.qualityIndex)}`,
              `${show(item.level)} / ${show(item.star)}`,
            ],
          }))}
        />
      </>
    );
  if (id === "badges")
    return (
      <DataTable
        title="徽章"
        headings={["徽章编号", "UID", "等级 / 星级", "当前经验"]}
        data={rows(data.badges).map((badge) => ({
          key: show(badge.uid),
          cells: [
            show(badge.badgeId),
            show(badge.uid),
            `${show(badge.level)} / ${show(badge.star)}`,
            show(badge.exp),
          ],
        }))}
      />
    );
  if (id === "base")
    return (
      <>
        <p>展示游戏返回的建筑、生产队列和农田状态。未返回的状态显示为未知。</p>
        <DataTable
          title="建筑"
          headings={[
            "建筑编号",
            "等级",
            "施工结束时间",
            "农田作物",
            "生产队列 / 待收种类",
          ]}
          data={rows(data.buildings).map((building) => {
            const factory = record(building.factory);
            return {
              key: show(building.buildingId),
              cells: [
                show(building.buildingId),
                show(building.level),
                gameSeconds(building.buildFinishTime),
                show(record(building.farm).productId),
                `${Array.isArray(factory.queue) ? factory.queue.length : "未知"} / ${Array.isArray(factory.finished) ? factory.finished.length : "未知"}`,
              ],
            };
          })}
        />
        <p>
          {data.orders === null
            ? "居民订单未返回"
            : `已返回 ${rows(data.orders).length} 份居民订单`}
        </p>
        <DataTable
          title="居民订单材料"
          headings={["订单位置", "居民编号", "材料编号", "需求数量"]}
          data={rows(data.orders).flatMap((order, orderIndex) =>
            rows(order.requirements).map((item, itemIndex) => ({
              key: `${orderIndex}-${itemIndex}`,
              cells: [
                show(order.index),
                show(order.workerId),
                show(item.itemId),
                show(item.quantity),
              ],
            })),
          )}
        />
        <DataTable
          title="舰队编队"
          headings={["舰队编号", "阵型", "英雄编号和站位", "海兽 UID"]}
          data={rows(data.buildings)
            .filter((building) => building.formation !== null)
            .map((building) => {
              const formation = record(building.formation);
              return {
                key: show(building.buildingId),
                cells: [
                  show(building.buildingId),
                  show(formation.presetId),
                  Array.isArray(formation.heroes)
                    ? rows(formation.heroes)
                        .map(
                          (hero) =>
                            `${show(hero.heroId)} (${show(hero.x)}, ${show(hero.y)})`,
                        )
                        .join("、") || "无"
                    : "未知",
                  formation.petUid === "0" ? "未携带" : show(formation.petUid),
                ],
              };
            })}
        />
        <DataTable
          title="生产队列"
          headings={["建筑", "队列位置", "产物", "预计完成时间"]}
          data={rows(data.buildings).flatMap((building) =>
            rows(record(building.factory).queue).map((job, index) => ({
              key: `${show(building.buildingId)}-${index}`,
              cells: [
                show(building.buildingId),
                show(job.index),
                show(job.productId),
                gameSeconds(job.finishTime),
              ],
            })),
          )}
        />
      </>
    );
  if (id === "fleets")
    return (
      <>
        <p>
          状态和位置来自游戏读取，占用提示来自工具记录。派遣前仍会重新核对。
        </p>
        <DataTable
          title="舰队"
          headings={[
            "舰队编号",
            "状态",
            "当前位置 / 目标",
            "自动作战",
            "工具占用",
            "耐久 / 上限",
            "战力",
          ]}
          data={rows(data.fleets).map((fleet) => ({
            key: show(fleet.buildingId),
            cells: [
              show(fleet.buildingId),
              fleet.state === 1 &&
              fleet.currentGrid !== null &&
              fleet.currentGrid !== "0"
                ? "驻守在外"
                : fleetState(fleet.state),
              `${show(fleet.currentGrid)} / ${show(fleet.targetGrid)}`,
              fleet.autoFight === true
                ? "开启"
                : fleet.autoFight === false
                  ? "关闭"
                  : "未知",
              fleet.toolOccupancy === null
                ? "未核实"
                : [
                    typeof record(fleet.toolOccupancy).reason === "string"
                      ? record(fleet.toolOccupancy).reason
                      : "",
                    ...(Array.isArray(record(fleet.toolOccupancy).reserved)
                      ? (record(fleet.toolOccupancy).reserved as unknown[]).map(
                          show,
                        )
                      : []),
                  ]
                    .filter(Boolean)
                    .join("、") || "暂无占用记录",
              `${show(fleet.durability)} / ${show(fleet.maxDurability)}`,
              show(fleet.power),
            ],
          }))}
        />
      </>
    );
  if (id === "collections")
    return (
      <>
        <Facts values={[["藏品大师等级", show(data.masterLevel)]]} />
        <DataTable
          title="藏品"
          headings={["藏品 / 编号", "星级"]}
          data={rows(data.antiques).map((item) => ({
            key: show(item.id),
            cells: [`${show(item.name)} · ${show(item.id)}`, show(item.star)],
          }))}
        />
        <DataTable
          title="藏品套装"
          headings={["套装编号", "等级"]}
          data={rows(data.suits).map((item) => ({
            key: show(item.id),
            cells: [show(item.id), show(item.level)],
          }))}
        />
      </>
    );
  if (id === "museum")
    return (
      <>
        <Facts
          values={[
            ["当前人气", show(data.popularity)],
            ["历史最高人气", show(data.topPopularity)],
            ["未领取收益", show(data.uncollectedRevenue)],
            ["收益上次结算时间", gameSeconds(data.revenueLastSettleTime)],
          ]}
        />
        <p>
          {data.exhibitions === null
            ? "展区资料未返回"
            : `已返回 ${rows(data.exhibitions).length} 个展区`}
        </p>
        <DataTable
          title="博物馆展柜"
          headings={["展区", "展柜", "等级", "开放状态", "展品编号", "人气"]}
          data={rows(data.exhibitions).flatMap((exhibition) =>
            rows(exhibition.cases).map((item) => ({
              key: `${show(exhibition.exhibitionId)}-${show(item.caseIndex)}`,
              cells: [
                show(exhibition.exhibitionId),
                show(item.caseIndex),
                show(item.level),
                item.unlocked === true
                  ? "已开放"
                  : item.unlocked === false
                    ? "未开放"
                    : "未知",
                item.antiqueId === "" ? "未展示" : show(item.antiqueId),
                show(item.popularity),
              ],
            })),
          )}
        />
        <p>探险结束时间来自游戏记录，到时仍需核对结算结果。</p>
        <DataTable
          title="博物馆探险"
          headings={["关卡", "进度", "探险英雄", "结束时间"]}
          data={rows(data.stages).map((stage) => ({
            key: show(stage.stageId),
            cells: [
              show(stage.stageId),
              show(stage.progress),
              stage.expedition === null
                ? "未返回探险"
                : scalars(record(stage.expedition).heroIds),
              gameSeconds(record(stage.expedition).endTime),
            ],
          }))}
        />
      </>
    );
  if (id === "activities")
    return (
      <>
        <p>
          这里只展示游戏返回的周期活动记录，活动内容和可领取奖励请查看活动中心。
        </p>
        <p>
          幸运转盘次数奖励：
          {data.lotteryStatus === "fresh"
            ? `读取时本期已抽 ${show(record(data.lottery).times)} 次，已领取至 ${show(record(data.lottery).claimedStage)} 档`
            : data.lotteryStatus === "inactive"
              ? "当前没有可确认的开放期次"
              : "进度暂未确认，请重新读取"}
          。
        </p>
        <p>
          勇士战令：
          {data.battlePassStatus === "fresh"
            ? `读取时本期积分 ${show(record(data.battlePass).score)}，付费战令${record(data.battlePass).activePay === true ? "已激活" : record(data.battlePass).activePay === false ? "未激活" : "状态未知"}`
            : data.battlePassStatus === "inactive"
              ? "当前没有可确认的开放期次"
              : "进度暂未确认，请重新读取"}
          。
        </p>
        {data.battlePassStatus === "fresh" && (
          <>
            <p>
              {record(data.battlePass).tasks === null
                ? "战令任务列表未返回"
                : `已返回 ${rows(record(data.battlePass).tasks).length} 项战令任务`}
            </p>
            <DataTable
              title="战令任务"
              headings={["任务编号", "进度", "领取状态"]}
              data={rows(record(data.battlePass).tasks).map((task) => ({
                key: show(task.taskId),
                cells: [
                  show(task.taskId),
                  show(task.progress),
                  task.claimed === true
                    ? "已领取"
                    : task.claimed === false
                      ? "未领取"
                      : "未知",
                ],
              }))}
            />
            <p>
              {record(data.battlePass).rewards === null
                ? "战令奖励列表未返回"
                : `已返回 ${rows(record(data.battlePass).rewards).length} 档奖励记录`}
            </p>
            <DataTable
              title="战令奖励"
              headings={["档位", "免费奖励", "付费奖励"]}
              data={rows(record(data.battlePass).rewards).map((item) => ({
                key: show(item.stage),
                cells: [
                  show(item.stage),
                  item.freeClaimed === true
                    ? "已领取"
                    : item.freeClaimed === false
                      ? "未领取"
                      : "未知",
                  item.paidClaimed === true
                    ? "已领取"
                    : item.paidClaimed === false
                      ? "未领取"
                      : "未知",
                ],
              }))}
            />
          </>
        )}
        <p>
          英雄升星活动：
          {data.heroStarStatus === "fresh"
            ? `读取时已领取至 ${show(record(data.heroStar).claimedStage)} 档`
            : data.heroStarStatus === "inactive"
              ? "当前没有可确认的开放期次"
              : "进度暂未确认，请重新读取"}
          。
        </p>
        {data.heroStarStatus === "fresh" && (
          <>
            <p>
              {record(data.heroStar).next === null
                ? "下一档条件未确认或没有更多档位。"
                : `下一档：第 ${show(record(record(data.heroStar).next).stage)} 档。`}
              以下星级为读取时的参考，实际领取状态请再次核对。
            </p>
            {record(data.heroStar).heroes === null ? (
              <p>本期英雄资料尚未确认。</p>
            ) : (
              rows(record(data.heroStar).heroes).map((hero, index) => {
                const next = record(record(data.heroStar).next);
                const stars = Array.isArray(next.stars) ? next.stars : [];
                const current =
                  hero.owned === false
                    ? "未拥有"
                    : hero.star === null
                      ? "星级未知"
                      : `当前 ${show(hero.star)} 星`;
                return (
                  <p key={show(hero.id)}>
                    {show(hero.name)}：{current}
                    {stars[index] === undefined
                      ? ""
                      : `，下一档需 ${show(stars[index])} 星`}
                  </p>
                );
              })
            )}
          </>
        )}
        <p>
          不差钱商人：
          {data.weekOrderStatus === "fresh"
            ? `读取时已领取奖励档位 ${scalars(record(data.weekOrder).rewards)}，最终奖励${record(data.weekOrder).finalClaimed === true ? "已领取" : record(data.weekOrder).finalClaimed === false ? "未领取" : "状态未知"}`
            : data.weekOrderStatus === "inactive"
              ? "当前没有可确认的开放期次"
              : "进度暂未确认，请重新读取"}
          。
        </p>
        {data.weekOrderStatus === "fresh" && (
          <>
            <p>
              {record(data.weekOrder).materials === null
                ? "订单材料未返回"
                : "以下为读取时的订单材料需求。"}
            </p>
            <DataTable
              title="商人订单材料"
              headings={["材料编号", "需求数量"]}
              data={rows(record(data.weekOrder).materials).map(
                (item, index) => ({
                  key: `${show(item.id)}-${index}`,
                  cells: [show(item.id), show(item.quantity)],
                }),
              )}
            />
          </>
        )}
        <DataTable
          title="周期活动"
          headings={["活动", "期次", "开始时间", "结束时间"]}
          data={rows(data.activities).map((activity, index) => ({
            key: String(index),
            cells: [
              activityName(activity.type),
              show(activity.period),
              gameSeconds(activity.startTime),
              gameSeconds(activity.endTime),
            ],
          }))}
        />
      </>
    );
  if (id === "guild") {
    if (data.membership === "not_joined")
      return <p>当前会话显示尚未加入联盟；未发出联盟查询。</p>;
    const stateText = (value: unknown) =>
      value === "fresh"
        ? "已读取"
        : value === "unsupported"
          ? "当前协议不支持，尚未读取"
          : value === "failed"
            ? "读取失败，可稍后重试"
            : value === "locked"
              ? "角色等级尚未开放"
              : value === "inactive"
                ? "当前活动未开放"
                : "未知";
    const shipType = (value: unknown) =>
      value === 1
        ? "紫船"
        : value === 2
          ? "橙船"
          : value === 3
            ? "红船"
            : `类型 ${show(value)}`;
    const shipState = (value: unknown) =>
      value === 1 ? "准备中" : value === 2 ? "航行中" : `状态 ${show(value)}`;
    const assetText = (value: unknown, empty: string) =>
      value === null
        ? "未知"
        : rows(value)
            .map((item) => `${show(item.name)} × ${show(item.quantity)}`)
            .join("、") || empty;
    const cabinText = (value: unknown) =>
      value === null
        ? "未知"
        : rows(value)
            .map(
              (cabin) =>
                show(cabin.id) +
                "号舱（" +
                (cabin.occupied === true
                  ? "已占"
                  : cabin.occupied === false
                    ? "空位"
                    : "未知") +
                "）：" +
                assetText(cabin.requirements, "无材料记录"),
            )
            .join("；") || "无舱位记录";
    const shipRows = (value: unknown) =>
      rows(value).map((ship) => ({
        key: show(ship.shipId),
        cells: [
          `${shipType(ship.type)} · ${show(ship.shipId)}`,
          shipState(ship.state),
          gameSeconds(ship.preparedEndTime),
          gameSeconds(ship.arrivalTime),
          `${show(ship.occupiedCount)} / ${show(ship.cabinCount)}`,
          cabinText(ship.cabins),
          assetText(ship.rewards, "无奖励记录"),
        ],
      }));
    return (
      <>
        <Facts
          values={[
            ["联盟名称", show(data.name)],
            ["联盟 ID", show(data.guildId)],
            ["联盟等级", show(data.level)],
            ["成员人数", show(data.memberCount)],
            ["我的职级编号", show(data.title)],
            ["服务端福利待核对数", show(data.welfareCount)],
            ["赛季阶段", show(data.stage)],
          ]}
        />
        <p>
          联盟科技：{stateText(data.techStatus)} · 赛季阶段：
          {stateText(data.stageStatus)} · 我的求助：{stateText(data.aidStatus)}{" "}
          · 成员求助：{stateText(data.memberAidStatus)} · 联盟商船：
          {stateText(data.shipStatus)}
        </p>
        <p>
          只展示已返回的资料；未读取不等于没有。福利数不包含工具内待确认的领取结果，查看不会捐赠、领取、升级或派船。
        </p>
        {data.techStatus === "fresh" && (
          <DataTable
            title="联盟科技"
            headings={["科技 / 编号", "等级"]}
            data={rows(data.technologies).map((item) => ({
              key: show(item.id),
              cells: [
                `${show(item.name)} · ${show(item.id)}`,
                show(item.level),
              ],
            }))}
          />
        )}
        {data.aidStatus === "fresh" && (
          <DataTable
            title="我的联盟求助"
            headings={["物品 / 编号", "结束时间", "援助状态"]}
            data={rows(data.myAids).map((item) => ({
              key: show(item.id),
              cells: [
                `${show(item.name)} · ${show(item.itemId)}`,
                gameSeconds(item.endTime),
                item.ready === true
                  ? "已有援助"
                  : item.ready === false
                    ? "尚无援助"
                    : "未知",
              ],
            }))}
          />
        )}
        {data.memberAidStatus === "fresh" && (
          <DataTable
            title="联盟成员求助"
            searchAfter={20}
            headings={["求助人", "物品 / 编号", "结束时间"]}
            data={rows(data.memberAids).map((item) => ({
              key: show(item.id),
              cells: [
                show(item.requester) + (item.isSelf === true ? "（我）" : ""),
                `${show(item.name)} · ${show(item.itemId)}`,
                gameSeconds(item.endTime),
              ],
            }))}
          />
        )}
        {data.shipStatus === "fresh" && (
          <>
            <p>
              商船期次：{show(data.shipPeriod)}
              。舱位和奖励来自服务器返回，不代表已经报名或具备参与条件；本人记录可能包含已到港船只。
            </p>
            <DataTable
              title="联盟商船"
              searchAfter={20}
              headings={[
                "船只",
                "状态",
                "准备结束",
                "到港时间",
                "已占 / 舱位",
                "舱位需求",
                "奖励",
              ]}
              data={shipRows(data.ships)}
            />
            <DataTable
              title="我的商船记录"
              searchAfter={20}
              headings={[
                "船只",
                "状态",
                "准备结束",
                "到港时间",
                "已占 / 舱位",
                "舱位需求",
                "奖励",
              ]}
              data={shipRows(data.ownShips)}
            />
          </>
        )}
      </>
    );
  }
  if (id === "rewards")
    return (
      <>
        <Facts
          values={[
            ["今日活跃度", show(data.dailyActivity)],
            ["本周活跃度", show(data.weeklyActivity)],
            ["已领每日宝箱档位", scalars(data.dailyClaimed)],
            ["已领每周宝箱档位", scalars(data.weeklyClaimed)],
            ["日常重置时间", gameSeconds(data.dailyResetTime)],
          ]}
        />
        <p>奖励是否领取以游戏返回为准，查看资料不会领取奖励。</p>
        <DataTable
          title="日常任务"
          headings={["任务", "进度 / 目标", "奖励状态"]}
          data={rows(data.tasks).map((task) => ({
            key: show(task.id),
            cells: [
              show(task.title),
              `${show(task.progress)} / ${show(task.target)}`,
              task.claimed === true
                ? "已领取"
                : task.claimed === false &&
                    typeof task.progress === "number" &&
                    typeof task.target === "number" &&
                    task.progress >= task.target
                  ? "已达标，未领取"
                  : task.claimed === false
                    ? "未领取"
                    : "未知",
            ],
          }))}
        />
      </>
    );
  if (id === "inventory")
    return (
      <>
        <p className={styles.warning}>
          以下是读取时的实际库存，未扣除待确认消费或材料预留，不等于可用余额。本页不会消费资源。
        </p>
        <DataTable
          title="资源"
          headings={["资源", "编号", "数量"]}
          data={rows(data.resources).map((item) => ({
            key: show(item.res),
            cells: [show(item.name), show(item.res), show(item.quantity)],
          }))}
        />
        <DataTable
          title="物品"
          headings={["物品", "编号", "数量"]}
          data={rows(data.items).map((item) => ({
            key: show(item.itemId),
            cells: [show(item.name), show(item.itemId), show(item.quantity)],
          }))}
        />
      </>
    );
  const mainline = record(data.mainline),
    task = record(data.mainTask);
  return (
    <>
      <Facts
        values={[
          ["主线阶段记录（非实时）", show(mainline.stage)],
          ["主线原采集时间", time(mainline.observedAt)],
          ["主线任务编号", show(task.taskId)],
          ["主线任务进度值", show(task.progress)],
          ["主线任务读取时间", time(task.readAt)],
        ]}
      />
      <p>
        主线阶段来自已有会话观察。这里不展示本地挑战执行记录作为真实通关进度，也不发起挑战。
      </p>
      <p>
        试炼范围：
        {show(record(data.trialsReason).message) === "未知"
          ? "仅探测配置已知、已解锁且支持纯读协议的试炼，不是全部模式清单。"
          : show(record(data.trialsReason).message)}
      </p>
      <DataTable
        title="已知试炼"
        headings={[
          "试炼 / ID",
          "状态 / 原因",
          "已过关卡 ID",
          "已购扫荡次数",
          "扫荡次数",
          "读取时间",
        ]}
        data={rows(data.trials).map((trial) => ({
          key: show(trial.raidId),
          cells: [
            `${show(trial.name)} · ${show(trial.raidId)}`,
            `${trial.status === "fresh" ? "已读取" : (profileStatusNames[trial.status as ProfileStatus] ?? "未知")}${isRecord(trial.reason) ? ` · ${show(trial.reason.message)}` : ""}`,
            show(trial.passedStage),
            show(trial.buySweepTimes),
            show(trial.sweepTimes),
            time(trial.readAt),
          ],
        }))}
      />
      <p>
        “已过关卡
        ID”是协议原始编号，不表示累计通过了多少关；未解锁或不支持的数据保留为未知。
      </p>
    </>
  );
}

function GroupCard({
  id,
  group,
  status,
  running,
  disabled,
  equipment,
  refresh,
}: {
  id: ProfileGroupId;
  group: ProfileGroup | undefined;
  status: ProfileStatus;
  running: boolean;
  disabled: boolean;
  equipment: ProfileGroup | undefined;
  refresh(): void;
}) {
  return (
    <Card data-profile-group={id} data-profile-status={status}>
      <CardHeader>
        <CardTitle>
          <div className={styles.groupHeader}>
            <div className={styles.heading}>
              <h3>{titles[id]}</h3>
              <Badge
                variant={status === "failed" ? "destructive" : "secondary"}
              >
                {status === "pending" && running
                  ? "读取中"
                  : profileStatusNames[status]}
              </Badge>
            </div>
            <Button
              type="button"
              variant="outline"
              data-profile-refresh={id}
              disabled={disabled}
              onClick={refresh}
              aria-label={`重新读取${titles[id]}`}
            >
              重新读取本组
            </Button>
          </div>
        </CardTitle>
        <CardDescription>{summary(id, group?.data)}</CardDescription>
      </CardHeader>
      <CardContent>
        <div className={styles.notes}>
          {group?.reason?.message && <p>{group.reason.message}</p>}
          {status === "failed" && group?.data && (
            <p className={styles.warning}>
              本次读取失败，以下保留上次数据和原采集时间，不作为新结果。
            </p>
          )}
          {status === "stale" && (
            <p>
              资料已过期、来源较旧或当前会话尚未核实；仅供查看，不会自动重新读取。
            </p>
          )}
          {status === "pending" && group?.data && (
            <p>正在核对本组，以下仍是上次资料。</p>
          )}
          <p>
            来源：{group?.source ? sourceNames[group.source.kind] : "尚无来源"}
          </p>
          <p data-profile-read-at={group?.readAt ?? ""}>
            采集时间：{time(group?.readAt)} · 有效至：{time(group?.expiresAt)}
          </p>
        </div>
        <details className={styles.details}>
          <summary>展开{titles[id]}详情</summary>
          <div className={styles.notes}>
            {group?.data ? (
              <GroupDetails id={id} data={group.data} equipment={equipment} />
            ) : (
              <p>
                本组没有可展示的数据。未知不等于 0，也不表示已解锁或可以执行。
              </p>
            )}
            <details className={styles.details} data-profile-protocol-details>
              <summary>查看读取技术详情</summary>
              <Facts
                values={[
                  ["最近尝试", time(group?.attemptedAt)],
                  ["来源请求窗口开始", time(group?.source?.startedAt)],
                  ["来源请求窗口结束", time(group?.source?.finishedAt)],
                  [
                    "纯读消息",
                    group?.source?.requests.join("、") ||
                      "无（尚未读取或只取原会话观察）",
                  ],
                ]}
              />
            </details>
          </div>
        </details>
      </CardContent>
    </Card>
  );
}

function LineupAdvice({
  account,
  snapshotId,
  revision,
  roleKey,
  inventoryFresh,
  roster,
  clock,
  savedRefresh,
  onSaved,
}: {
  account: string;
  snapshotId: string;
  revision: number;
  roleKey: string;
  inventoryFresh: boolean;
  roster: Record<string, unknown>[];
  clock: number;
  savedRefresh: number;
  onSaved: () => void;
}) {
  const [adviceResult, setAdvice] = useState<{
    scope: string;
    value: Record<string, unknown>;
  } | null>(null);
  const [selectedCandidateId, setSelectedCandidateId] = useState<string | null>(
    null,
  );
  const [error, setError] = useState("");
  const [activityClock, setActivityClock] = useState(Date.now);
  const [maxExp, setMaxExp] = useState<number | null>(null);
  const [lockedHeroIds, setLockedHeroIds] = useState<string[]>(() =>
    readLineupLocks(account, roleKey),
  );
  const [lockedDraft, setLockedDraft] = useState<string[]>(() =>
    readLineupLocks(account, roleKey),
  );
  const [draftExp, setDraftExp] = useState("");
  const [limitError, setLimitError] = useState("");
  const [plan, setPlan] = useState<{
    scope: string;
    value: Record<string, unknown>;
  } | null>(null);
  const [planBusy, setPlanBusy] = useState(false);
  const [planError, setPlanError] = useState("");
  const planController = useRef<AbortController | null>(null);
  const planControllerScope = useRef("");
  const [savedDraft, setSavedDraft] = useState<{
    scope: string;
    value: Record<string, unknown>;
  } | null>(null);
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveMessage, setSaveMessage] = useState("");
  const saveController = useRef<AbortController | null>(null);
  const saveControllerScope = useRef("");
  const savedSequence = useRef(0);
  const savedScope = JSON.stringify([account, roleKey]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh saved state after deletion
  useEffect(() => {
    if (!roleKey) return;
    const controller = new AbortController(),
      sequence = ++savedSequence.current;
    const query = new URLSearchParams({ role: roleKey });
    createAccountRequest(account)(`/api/development-plans/saved?${query}`, {
      signal: controller.signal,
    })
      .then((value) => {
        const parsed = parseSavedDevelopmentDraft(value, account, roleKey);
        if (!controller.signal.aborted && savedSequence.current === sequence)
          setSavedDraft(parsed ? { scope: savedScope, value: parsed } : null);
      })
      .catch(() => {
        if (!controller.signal.aborted && savedSequence.current === sequence)
          setSaveMessage("已保存方案暂时无法读取。请稍后重新查看。");
      });
    return () => controller.abort();
  }, [account, roleKey, savedScope, savedRefresh]);
  const liveSettingsRevision = useStore(
    getConsoleStore(),
    (state) => state.gameByAccount[account]?.loop?.settingsRevision,
  );
  const settingsRecovery = useStore(
    getConsoleStore(),
    (state) =>
      state.gameByAccount[account]?.loop?.settingsRecovery?.required === true,
  );
  const adviceScope = JSON.stringify([
    account,
    roleKey,
    snapshotId,
    revision,
    maxExp,
    lockedHeroIds,
    settingsRecovery,
  ]);
  const rawAdvice =
    adviceResult?.scope === adviceScope ? adviceResult.value : null;
  const rawCandidates = rows(rawAdvice?.candidates);
  const rawRevision = record(rawCandidates[0]?.development).settingsRevision;
  const settingsConflict =
    typeof liveSettingsRevision === "number" &&
    typeof rawRevision === "number" &&
    liveSettingsRevision !== rawRevision;
  const advice = settingsConflict ? null : rawAdvice;
  const [adviceReload, setAdviceReload] = useState(0);
  const requestedConflict = useRef("");
  const revisionUnknown =
    rawCandidates.length > 0 &&
    typeof rawRevision !== "number" &&
    typeof liveSettingsRevision === "number";
  const conflictKey =
    settingsConflict || revisionUnknown
      ? JSON.stringify([adviceScope, liveSettingsRevision])
      : "";
  useEffect(() => {
    if (!conflictKey) {
      requestedConflict.current = "";
      return;
    }
    if (requestedConflict.current !== conflictKey) {
      requestedConflict.current = conflictKey;
      setAdviceReload((value) => value + 1);
    }
  }, [conflictKey]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh after a real saved-settings revision conflict
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    const query = new URLSearchParams();
    if (maxExp !== null) query.set("maxExp", String(maxExp));
    for (const id of lockedHeroIds) query.append("lockedHero", id);
    const route = `/api/lineup-advice${query.size ? `?${query}` : ""}`;
    createAccountRequest(account)(route, {
      signal: controller.signal,
    })
      .then((value) => {
        if (controller.signal.aborted) return;
        if (
          !isRecord(value) ||
          value.accountId !== account ||
          value.snapshotId !== snapshotId ||
          value.revision !== revision ||
          typeof value.message !== "string" ||
          !Array.isArray(value.candidates) ||
          !value.candidates.every(
            (item) =>
              isRecord(item) &&
              typeof item.candidateId === "string" &&
              /^[a-f0-9]{64}$/.test(item.candidateId),
          ) ||
          new Set(
            value.candidates.map((item) =>
              isRecord(item) ? item.candidateId : null,
            ),
          ).size !== value.candidates.length ||
          !Array.isArray(value.warnings) ||
          JSON.stringify(value.lockedHeroIds ?? []) !==
            JSON.stringify(lockedHeroIds) ||
          value.candidates.some(
            (item) =>
              !isRecord(item) ||
              !Array.isArray(item.heroes) ||
              lockedHeroIds.some(
                (id) => !rows(item.heroes).some((hero) => hero.heroId === id),
              ),
          )
        ) {
          setError("资料已更新，请重新查看阵容建议。");
          return;
        }
        setAdvice({ scope: adviceScope, value });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError("阵容建议暂时无法读取，请稍后重试。");
      });
    return () => controller.abort();
  }, [
    account,
    snapshotId,
    revision,
    maxExp,
    lockedHeroIds,
    settingsRecovery,
    adviceScope,
    adviceReload,
  ]);
  const adviceExpired =
    typeof advice?.expiresAt === "number" && advice.expiresAt <= clock;
  const candidates = adviceExpired ? [] : rows(advice?.candidates);
  const selected =
    candidates.find(
      (candidate) => candidate.candidateId === selectedCandidateId,
    ) ?? candidates[0];
  const growth = record(selected?.growth ?? advice?.growth);
  const equipmentAdvice = record(selected?.equipmentAdvice);
  const equipmentEnhancement = record(selected?.equipmentEnhancement);
  const starAdvice = record(selected?.stars);
  const starOptions = rows(starAdvice.options);
  const eventDeadlines = starOptions
    .map((option) => record(option.activityHint).expiresAt)
    .filter(
      (value): value is number =>
        typeof value === "number" && Number.isSafeInteger(value),
    );
  const eventDeadline = eventDeadlines.length
    ? Math.min(...eventDeadlines)
    : null;
  useEffect(() => {
    if (eventDeadline === null) return;
    const update = () => setActivityClock(Date.now());
    update();
    const timer = setTimeout(
      update,
      Math.max(0, Math.min(eventDeadline - Date.now() + 1, 2147483647)),
    );
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [eventDeadline]);
  const starActivityHint = (option: Record<string, unknown>) => {
    const hint = record(option.activityHint);
    return typeof hint.stage === "number" &&
      Number.isSafeInteger(hint.stage) &&
      hint.stage > 0 &&
      typeof hint.expiresAt === "number" &&
      Number.isSafeInteger(hint.expiresAt) &&
      hint.expiresAt > Math.max(clock, activityClock)
      ? `这一星可满足本期第 ${hint.stage} 档的已知星级条件；奖励及其他条件仍需核对。`
      : null;
  };
  const activityStarOption = starOptions.find((option) =>
    starActivityHint(option),
  );
  const skillAdvice = record(selected?.skills);
  const skillSteps = rows(skillAdvice.suggestions);
  const skillShortages = rows(skillAdvice.shortages);
  const skillLocks = rows(skillAdvice.locked);
  const skillPendingWarning = Array.isArray(skillAdvice.warnings)
    ? skillAdvice.warnings.find(
        (warning) =>
          typeof warning === "string" &&
          (warning.includes("待确认消费") || warning.includes("状态未知")),
      )
    : null;
  const development = record(selected?.development);
  const candidateId =
    typeof selected?.candidateId === "string" ? selected.candidateId : "";
  const settingsRevision = development.settingsRevision;
  const settingsToken =
    typeof development.settingsToken === "string"
      ? development.settingsToken
      : "";
  const planScope = JSON.stringify([
    account,
    snapshotId,
    revision,
    roleKey,
    candidateId,
    maxExp,
    lockedHeroIds,
    settingsRevision,
    settingsToken,
    inventoryFresh,
    settingsConflict,
    settingsRecovery,
  ]);
  const visiblePlan = plan?.scope === planScope ? plan.value : null;
  const planNames = new Map(
    rows(record(visiblePlan?.team).heroes).map((hero) => [
      hero.heroId,
      show(hero.name),
    ]),
  );
  const planTargets = new Map<
    string,
    { name: string; from: number; to: number; exp: number }
  >();
  for (const step of rows(visiblePlan?.steps)) {
    if (
      typeof step.heroId !== "string" ||
      typeof step.from !== "number" ||
      typeof step.to !== "number" ||
      typeof step.exp !== "number"
    )
      continue;
    const previous = planTargets.get(step.heroId);
    if (previous) {
      previous.to = step.to;
      previous.exp += step.exp;
    } else
      planTargets.set(step.heroId, {
        name: planNames.get(step.heroId) ?? step.heroId,
        from: step.from,
        to: step.to,
        exp: step.exp,
      });
  }
  const previousPlanScope = useRef(planScope);
  useEffect(() => {
    const effectScope = planScope;
    if (previousPlanScope.current !== planScope) {
      previousPlanScope.current = planScope;
      if (planController.current && planControllerScope.current !== planScope) {
        planController.current.abort();
        planController.current = null;
        planControllerScope.current = "";
      }
      if (saveController.current && saveControllerScope.current !== planScope) {
        saveController.current.abort();
        saveController.current = null;
        saveControllerScope.current = "";
      }
      if (!saveController.current) {
        setSaveBusy(false);
        setSaveMessage("");
      }
      setPlan((current) => (current?.scope === planScope ? current : null));
      if (!planController.current) {
        setPlanError("");
        setPlanBusy(false);
      }
    }
    return () => {
      if (planControllerScope.current === effectScope)
        planController.current?.abort();
      if (saveControllerScope.current === effectScope)
        saveController.current?.abort();
    };
  }, [planScope]);
  useEffect(
    () => () => {
      planController.current?.abort();
      saveController.current?.abort();
    },
    [],
  );
  useEffect(() => {
    if (
      (visiblePlan?.state !== "review_only" &&
        visiblePlan?.state !== "manual_only") ||
      typeof visiblePlan.expiresAt !== "number"
    )
      return;
    const expiresAt = visiblePlan.expiresAt;
    const expire = () => {
      if (Date.now() >= expiresAt) {
        setPlan(null);
        setPlanError("方案已过期，请重新生成。");
      }
    };
    const timer = setTimeout(
      expire,
      Math.max(0, Math.min(expiresAt - Date.now() + 1, 2147483647)),
    );
    document.addEventListener("visibilitychange", expire);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", expire);
    };
  }, [visiblePlan]);
  const canPreview =
    inventoryFresh &&
    !settingsRecovery &&
    !settingsConflict &&
    !!roleKey &&
    /^[a-f0-9]{64}$/.test(candidateId) &&
    typeof settingsRevision === "number" &&
    Number.isSafeInteger(settingsRevision) &&
    settingsRevision >= 0 &&
    /^[a-f0-9]{64}$/.test(settingsToken);
  const previewPlan = async () => {
    if (
      !canPreview ||
      typeof settingsRevision !== "number" ||
      (planController.current && !planController.current.signal.aborted)
    )
      return;
    const controller = new AbortController();
    planController.current = controller;
    planControllerScope.current = planScope;
    setPlan(null);
    setPlanError("");
    setPlanBusy(true);
    try {
      const value = await createAccountRequest(account)(
        "/api/development-plans/preview",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            candidateId,
            snapshotId,
            snapshotRevision: revision,
            settingsRevision,
            settingsToken,
            maxExp,
            ...(lockedHeroIds.length ? { lockedHeroIds } : {}),
          }),
        },
      );
      if (controller.signal.aborted) return;
      const validated = parseDevelopmentPlanPreview(value, {
        accountId: account,
        roleKey,
        snapshotId,
        snapshotRevision: revision,
        candidateId,
        settingsRevision,
        settingsToken,
        maxExp,
        lockedHeroIds,
        now: Date.now(),
      });
      setPlan({ scope: planScope, value: validated });
    } catch (error) {
      if (!controller.signal.aborted)
        setPlanError(
          error instanceof ApiError
            ? error.message
            : "方案暂时无法读取，请更新资料后重试。",
        );
    } finally {
      if (planController.current === controller) {
        planController.current = null;
        planControllerScope.current = "";
        setPlanBusy(false);
      }
    }
  };
  const savePlan = async () => {
    if (
      visiblePlan?.state !== "review_only" ||
      typeof visiblePlan.fingerprint !== "string" ||
      typeof visiblePlan.expiresAt !== "number" ||
      visiblePlan.expiresAt <= Date.now() ||
      typeof settingsRevision !== "number" ||
      saveController.current ||
      !canPreview
    )
      return;
    const controller = new AbortController(),
      fingerprint = visiblePlan.fingerprint;
    saveController.current = controller;
    saveControllerScope.current = planScope;
    ++savedSequence.current;
    setSaveBusy(true);
    setSaveMessage("");
    try {
      const value = await createAccountRequest(account)(
        "/api/development-plans/save",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            candidateId,
            snapshotId,
            snapshotRevision: revision,
            settingsRevision,
            settingsToken,
            maxExp,
            ...(lockedHeroIds.length ? { lockedHeroIds } : {}),
            fingerprint,
          }),
        },
      );
      if (controller.signal.aborted) return;
      const parsed = parseSavedDevelopmentDraft(value, account, roleKey);
      if (!parsed || parsed.id !== fingerprint)
        throw new Error("保存结果不匹配");
      setSavedDraft({ scope: savedScope, value: parsed });
      onSaved();
      setSaveMessage("培养预览已保存，尚未应用或启动托管。");
    } catch (error) {
      if (!controller.signal.aborted)
        setSaveMessage(
          error instanceof ApiError && error.status < 500
            ? error.message
            : "保存结果未确认，请重新进入页面查看已保存方案。",
        );
    } finally {
      if (saveController.current === controller) {
        saveController.current = null;
        saveControllerScope.current = "";
        setSaveBusy(false);
      }
    }
  };
  const saved = savedDraft?.scope === savedScope ? savedDraft.value : null;
  const savedPreview = record(saved?.preview);
  const names = new Map(
    rows(selected?.heroes).map((hero) => [hero.heroId, show(hero.name)]),
  );
  const explainValue = (value: unknown): string =>
    typeof value === "boolean"
      ? value
        ? "开启"
        : "关闭"
      : Array.isArray(value)
        ? value.map((id) => names.get(id) ?? show(id)).join("、") || "无"
        : show(value);
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>主线阵容参考</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className={styles.advice}>
        <p>
          {error ||
            (adviceExpired
              ? "建议所依据的资料已过期，请更新资料后重新查看。"
              : advice
                ? show(advice.message)
                : "正在分析已读取资料…")}
        </p>
        {(roster.length > 0 || lockedDraft.length > 0) && (
          <details className={styles.adviceNotes}>
            <summary>
              指定想保留的英雄
              {lockedHeroIds.length
                ? `（已选 ${lockedHeroIds.length} 名）`
                : ""}
            </summary>
            <p>
              选择仅用于本浏览器当前角色，重新推荐后生效；指定英雄需要有空闲位置且未被已知任务占用。
            </p>
            {roster.map((hero) =>
              typeof hero.heroId === "string" && hero.heroId ? (
                <label key={hero.heroId} style={{ display: "block" }}>
                  <input
                    type="checkbox"
                    checked={lockedDraft.includes(hero.heroId)}
                    onChange={(event) => {
                      const id = hero.heroId as string,
                        checked = event.target.checked;
                      setLockedDraft((previous) =>
                        checked
                          ? [...previous, id].sort()
                          : previous.filter((item) => item !== id),
                      );
                    }}
                  />{" "}
                  {show(hero.name)}
                </label>
              ) : null,
            )}
            <Button
              type="button"
              variant="outline"
              disabled={
                lockedDraft.length > 20 ||
                JSON.stringify(lockedDraft) === JSON.stringify(lockedHeroIds)
              }
              onClick={() => {
                setSelectedCandidateId(null);
                setLockedHeroIds([...lockedDraft]);
                writeLineupLocks(account, roleKey, lockedDraft);
              }}
            >
              按所选英雄重新推荐
            </Button>
            {lockedDraft.some(
              (id) => !roster.some((hero) => hero.heroId === id),
            ) && <p>部分已选英雄未出现在当前资料中，可以清除后重新选择。</p>}
            {lockedDraft.length > 0 && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setLockedDraft([])}
              >
                清空勾选
              </Button>
            )}
            {lockedDraft.length > 20 && (
              <p role="alert">最多选择 20 名英雄。</p>
            )}
          </details>
        )}
        {candidates.length > 0 && lineupOccupancyUnknown(advice?.warnings) && (
          <p>部分英雄占用尚未确认，请更新舰队和博物馆资料后再决定。</p>
        )}
        {candidates.map((candidate, index) => (
          <details
            className={styles.adviceCandidate}
            key={show(candidate.candidateId)}
            open={index === 0 || candidate.candidateId === selectedCandidateId}
          >
            <summary>
              {index === 0 ? "首选参考" : "其他参考"} · {show(candidate.label)}
            </summary>
            <p>
              {show(candidate.reason)}。
              {show(candidate.note) === "未知" ? "" : show(candidate.note)}
            </p>
            {isRecord(candidate.ranking) &&
              typeof candidate.ranking.summary === "string" && (
                <p>
                  参考依据：{candidate.ranking.summary}。
                  {typeof candidate.ranking.limitation === "string"
                    ? candidate.ranking.limitation
                    : ""}
                </p>
              )}
            <p>{lineupComparisonText(candidate.comparison)}</p>
            <p>
              阵型：{show(candidate.presetName)} · 已知战力合计：
              {show(candidate.power)}
            </p>
            <ul>
              {rows(candidate.heroes).map((hero) => (
                <li key={show(hero.heroId)}>
                  {show(hero.name)} · {show(hero.level)} 级 · 站位{" "}
                  {show(record(hero.position).x)},{" "}
                  {show(record(hero.position).y)}
                </li>
              ))}
            </ul>
            {candidates.length > 1 &&
              (candidate === selected ? (
                <p>当前查看这套队伍的培养建议</p>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    setSelectedCandidateId(show(candidate.candidateId))
                  }
                >
                  查看这套的培养建议
                </Button>
              ))}
          </details>
        ))}
        {isRecord(advice?.trials) && (
          <details className={styles.adviceNotes}>
            <summary>查看各试炼的阵容参考</summary>
            {advice.trials.state !== "ready" ||
            typeof advice.trials.expiresAt !== "number" ||
            advice.trials.expiresAt <= clock ? (
              <p>更新试炼进度后查看各副本参考。</p>
            ) : (
              <>
                <p>
                  {show(advice.trials.message)}{" "}
                  试炼人数限制、英雄占用及实战效果仍需核对。
                </p>
                {rows(advice.trials.raids).map((raid) => (
                  <section
                    key={show(raid.raidId)}
                    className={styles.adviceCandidate}
                  >
                    <h3>{show(raid.name)}</h3>
                    <p>{show(record(raid.progress).message)}</p>
                    <p>
                      {record(raid.current).state === "known"
                        ? `当前参考：${show(record(raid.current).name)} · ${rows(
                            record(raid.current).heroes,
                          )
                            .map((hero) => show(hero.name))
                            .join("、")}。`
                        : "当前参考队伍尚未确认。"}{" "}
                      {show(record(raid.current).message)}
                    </p>
                    {rows(raid.options).map((option, index) => (
                      <p key={show(option.label)}>
                        通用候选 {index + 1}：{show(option.label)} ·{" "}
                        {rows(option.heroes)
                          .map((hero) => show(hero.name))
                          .join("、")}
                        。{show(option.summary)}。
                      </p>
                    ))}
                  </section>
                ))}
              </>
            )}
          </details>
        )}
        {candidates.length > 0 && (
          <section className={styles.adviceGrowth} aria-label="装备搭配参考">
            <h3>装备搭配参考 · {show(selected?.label)}</h3>
            <p>
              {typeof equipmentAdvice.expiresAt === "number" &&
              equipmentAdvice.expiresAt <= clock
                ? "装备或英雄资料已过期，请更新资料后重新查看。"
                : typeof equipmentAdvice.message === "string"
                  ? equipmentAdvice.message
                  : "更新英雄和装备资料后查看。"}
            </p>
            {typeof equipmentAdvice.expiresAt === "number" &&
              equipmentAdvice.expiresAt > clock && (
                <details className={styles.adviceNotes}>
                  <summary>
                    {rows(equipmentAdvice.suggestions).length > 0
                      ? "查看 " +
                        rows(equipmentAdvice.suggestions).length +
                        " 项候选与依据"
                      : "查看判断依据"}
                  </summary>
                  <p>
                    英雄读取于 {time(equipmentAdvice.heroReadAt)}，装备读取于{" "}
                    {time(equipmentAdvice.equipmentReadAt)}。
                  </p>
                  {rows(equipmentAdvice.suggestions).map((item) => (
                    <p key={show(item.uid)}>
                      {show(item.heroName)} · {show(item.slot)}空位：
                      {show(item.name)}（{show(item.star)} 星 ·{" "}
                      {show(item.level)} 级，编号 {show(item.uid)}）
                    </p>
                  ))}
                  {typeof equipmentAdvice.note === "string" && (
                    <p>{equipmentAdvice.note}</p>
                  )}
                </details>
              )}
          </section>
        )}
        {candidates.length > 0 && equipmentAdvice.state === "ready" && (
          <section className={styles.adviceGrowth} aria-label="装备强化参考">
            <h3>装备强化参考</h3>
            {typeof equipmentEnhancement.expiresAt === "number" &&
            equipmentEnhancement.expiresAt <= clock ? (
              <p>装备或材料资料已过期，请更新后重新查看。</p>
            ) : typeof equipmentEnhancement.expiresAt === "number" &&
              equipmentEnhancement.expiresAt > clock &&
              rows(equipmentEnhancement.suggestions).length > 0 ? (
              <p>
                可核对：
                {show(rows(equipmentEnhancement.suggestions)[0].heroName)}的
                {show(rows(equipmentEnhancement.suggestions)[0].name)}
                提升一级，需要{" "}
                {show(rows(equipmentEnhancement.suggestions)[0].cost)} 精铁。
              </p>
            ) : (
              <p>{show(equipmentEnhancement.message)}</p>
            )}
            {typeof equipmentEnhancement.expiresAt === "number" &&
              equipmentEnhancement.expiresAt > clock && (
                <details className={styles.adviceNotes}>
                  <summary>查看强化费用与依据</summary>
                  <p>
                    {show(equipmentEnhancement.message)} 读取时精铁库存{" "}
                    {show(equipmentEnhancement.inventory)}
                    ，不等于可用余额。库存读取于{" "}
                    {time(equipmentEnhancement.inventoryReadAt)}。
                  </p>
                  {rows(equipmentEnhancement.suggestions).map((item) => (
                    <p key={show(item.uid)}>
                      {show(item.heroName)} · {show(item.name)}：
                      {show(item.from)} → {show(item.to)} 级，需要{" "}
                      {show(item.cost)} 精铁。
                    </p>
                  ))}
                  {rows(equipmentEnhancement.shortages).map((item) => (
                    <p key={show(item.uid)}>
                      {show(item.heroName)} · {show(item.name)}：
                      {show(item.from)} → {show(item.to)} 级，还差{" "}
                      {show(item.missing)} 精铁。
                    </p>
                  ))}
                  {Array.isArray(equipmentEnhancement.warnings) &&
                    equipmentEnhancement.warnings.map((warning) =>
                      typeof warning === "string" ? (
                        <p key={warning}>{warning}</p>
                      ) : null,
                    )}
                  {typeof equipmentEnhancement.note === "string" && (
                    <p>{equipmentEnhancement.note}</p>
                  )}
                </details>
              )}
          </section>
        )}
        {candidates.length > 0 && (
          <section
            className={styles.adviceGrowth}
            aria-label="英雄等级培养估算"
          >
            <h3>优先培养 · {show(selected?.label)}</h3>
            {!inventoryFresh ? (
              <p>更新库存后可估算英雄经验消耗。</p>
            ) : (
              <>
                <p>{show(growth.message)}</p>
                {isRecord(growth.priority) &&
                  typeof growth.priority.reason === "string" && (
                    <p>
                      {growth.priority.reason}{" "}
                      {show(growth.priority.limitation)}
                    </p>
                  )}
                {rows(growth.steps).map((step) => (
                  <p key={show(step.heroId)}>
                    {show(step.name)}：{show(step.from)} 级 → {show(step.to)}{" "}
                    级，预计需要 {show(step.exp)} 英雄经验
                  </p>
                ))}
                {isRecord(growth.shortage) && (
                  <p>
                    下一步：{show(record(growth.shortage).name)} 升至{" "}
                    {show(record(growth.shortage).nextLevel)} 级，
                    {growth.budgetLimited
                      ? "在本次预览上限内"
                      : "在当前保留量下"}
                    还需 {show(record(growth.shortage).needed)} 英雄经验。
                  </p>
                )}
                {(growth.state === "ready" ||
                  growth.state === "waiting_materials") && (
                  <p>
                    可用于本次预览：{show(growth.budget)} 英雄经验，预计消耗{" "}
                    {show(growth.total)}。 读取时的经验保留量：
                    {show(growth.reserve)}
                    。库存和消费可能变化，执行前需重新核对。
                  </p>
                )}
              </>
            )}
            {inventoryFresh && (
              <details className={styles.adviceNotes}>
                <summary>调整这次预览的经验上限</summary>
                <p>
                  只影响本次预估，不修改已有保留量或自动化设置。留空按当前可用经验估算。
                </p>
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    const value = draftExp.trim();
                    if (
                      value &&
                      (!/^(0|[1-9]\d*)$/.test(value) ||
                        !Number.isSafeInteger(Number(value)))
                    ) {
                      setLimitError("请输入安全范围内的非负整数，或留空。");
                      return;
                    }
                    setLimitError("");
                    setMaxExp(value ? Number(value) : null);
                  }}
                >
                  <label>
                    英雄经验使用上限{" "}
                    <input
                      type="text"
                      inputMode="numeric"
                      value={draftExp}
                      onChange={(event) => setDraftExp(event.target.value)}
                    />
                  </label>{" "}
                  <Button type="submit" variant="outline">
                    重新估算
                  </Button>
                  {limitError && <p role="alert">{limitError}</p>}
                </form>
              </details>
            )}
          </section>
        )}
        {inventoryFresh &&
          selected &&
          skillAdvice.state === "waiting" &&
          skillSteps.length === 0 &&
          skillShortages.length === 0 && (
            <p>
              技能参考：{show(skillAdvice.message)}{" "}
              {Array.isArray(skillAdvice.warnings) &&
              skillAdvice.warnings.length > 0
                ? show(skillAdvice.warnings[0])
                : ""}
            </p>
          )}
        {inventoryFresh &&
          (skillSteps.length > 0 ||
            skillShortages.length > 0 ||
            skillLocks.length > 0) && (
            <section className={styles.adviceGrowth} aria-label="技能材料参考">
              <h3>技能材料参考</h3>
              {typeof skillPendingWarning === "string" && (
                <p>{skillPendingWarning}</p>
              )}
              {skillSteps.length > 0 ? (
                <p>
                  可核对：{show(skillSteps[0].name)}「
                  {show(skillSteps[0].skillName)}」{show(skillSteps[0].from)} 级
                  → {show(skillSteps[0].to)} 级， 需要{" "}
                  {show(skillSteps[0].itemName)} {show(skillSteps[0].cost)}。
                </p>
              ) : skillShortages.length > 0 ? (
                <p>
                  {show(skillShortages[0].name)}「
                  {show(skillShortages[0].skillName)}」 升级账面还差{" "}
                  {show(skillShortages[0].itemName)}{" "}
                  {show(skillShortages[0].missing)}。
                </p>
              ) : (
                <p>
                  {show(skillLocks[0].name)}「{show(skillLocks[0].skillName)}」
                  升级需要 {show(skillLocks[0].neededStar)} 星，当前{" "}
                  {show(skillLocks[0].currentStar)} 星。
                </p>
              )}
              <details className={styles.adviceNotes}>
                <summary>查看技能材料与估算说明</summary>
                <p>{show(skillAdvice.message)}</p>
                {skillSteps.map((step) => (
                  <p key={`${show(step.heroId)}:${show(step.slot)}`}>
                    {show(step.name)}「{show(step.skillName)}」：
                    {show(step.from)} → {show(step.to)} 级， 需要{" "}
                    {show(step.itemName)} {show(step.cost)}。
                  </p>
                ))}
                {skillShortages.map((step) => (
                  <p key={`${show(step.heroId)}:${show(step.slot)}`}>
                    {show(step.name)}「{show(step.skillName)}」：账面还差{" "}
                    {show(step.itemName)} {show(step.missing)}。
                  </p>
                ))}
                {skillLocks.map((step) => (
                  <p key={`${show(step.heroId)}:${show(step.slot)}`}>
                    {show(step.name)}「{show(step.skillName)}」：需要{" "}
                    {show(step.neededStar)} 星，当前 {show(step.currentStar)}{" "}
                    星。
                  </p>
                ))}
                <p>{show(skillAdvice.limitation)}</p>
                {Array.isArray(skillAdvice.warnings) &&
                  skillAdvice.warnings
                    .filter((warning) => warning !== skillPendingWarning)
                    .map((warning) => (
                      <p key={show(warning)}>{show(warning)}</p>
                    ))}
              </details>
            </section>
          )}
        {inventoryFresh && starOptions.length > 0 && (
          <section className={styles.adviceGrowth} aria-label="升星碎片参考">
            <h3>升星碎片参考</h3>
            <p>
              {show(starOptions[0].name)}：{show(starOptions[0].from)} →{" "}
              {show(starOptions[0].to)} 星， 需要{" "}
              {show(starOptions[0].itemName)} {show(starOptions[0].cost)}。
              {starOptions[0].status === "covered"
                ? "账面碎片足够。"
                : starOptions[0].status === "shortage"
                  ? `账面还差 ${show(starOptions[0].missing)}。`
                  : show(starOptions[0].reason)}
            </p>
            {activityStarOption && (
              <p>
                {show(activityStarOption.name)}：
                {starActivityHint(activityStarOption)}
              </p>
            )}
            {starOptions[0].status === "shortage" &&
              Array.isArray(starOptions[0].sources) &&
              starOptions[0].sources.length > 0 && (
                <p>
                  可查找：{starOptions[0].sources.map(show).join("、")}
                  ；是否消耗资源请先核对。
                </p>
              )}
            {Array.isArray(starOptions[0].unlocks) &&
              starOptions[0].unlocks.length > 0 && (
                <p>
                  下一星可满足「{starOptions[0].unlocks.map(show).join("、")}
                  」的已知星级门槛；其他升级条件仍需核对。
                </p>
              )}
            <details className={styles.adviceNotes}>
              <summary>查看升星依据和其他队员</summary>
              <p>{show(starAdvice.message)}</p>
              {starOptions.slice(1).map((option) => (
                <p key={show(option.heroId)}>
                  {show(option.name)}：{show(option.from)} → {show(option.to)}{" "}
                  星，需要 {show(option.itemName)} {show(option.cost)}。
                  {option.status === "covered"
                    ? "账面碎片足够。"
                    : option.status === "shortage"
                      ? `账面还差 ${show(option.missing)}。`
                      : show(option.reason)}
                  {Array.isArray(option.unlocks) &&
                    option.unlocks.length > 0 &&
                    ` 下一星可满足「${option.unlocks.map(show).join("、")}」的已知星级门槛。`}
                </p>
              ))}
              <p>{show(starAdvice.limitation)}</p>
              {Array.isArray(starAdvice.warnings) &&
                starAdvice.warnings.map((warning) => (
                  <p key={show(warning)}>{show(warning)}</p>
                ))}
            </details>
          </section>
        )}
        {selected && (
          <section className={styles.adviceGrowth} aria-label="发展方案">
            {saved && (
              <p>
                已保存的培养预览：{show(record(savedPreview.team).label)} · 预计{" "}
                {show(record(savedPreview.budget).estimatedExp)} 英雄经验。
                {saved.expired === true ||
                (typeof savedPreview.expiresAt === "number" &&
                  savedPreview.expiresAt <= clock)
                  ? "资料已过期，使用前需重新生成。"
                  : "尚未应用或启动托管。"}
              </p>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={!canPreview || planBusy}
              onClick={() => void previewPlan()}
            >
              {planBusy ? "正在生成方案…" : "查看培养方案"}
            </Button>
            {!canPreview && (
              <p>
                {settingsRecovery
                  ? "当前配置需要恢复后才能预览。"
                  : settingsConflict
                    ? "配置已变化，正在重新核对。"
                    : "更新账号资料后即可查看可用的方案预览。"}
              </p>
            )}
            {planError && <p role="alert">{planError}</p>}
            {saveMessage && <p role="status">{saveMessage}</p>}
            {visiblePlan && (
              <section aria-label="培养方案预览">
                <h3>培养方案预览</h3>
                {visiblePlan.state === "blocked" ? (
                  <p>{show(visiblePlan.message)}</p>
                ) : visiblePlan.state === "manual_only" ? (
                  <>
                    <p>{show(visiblePlan.message)}</p>
                    <p>下一步：{show(record(visiblePlan.manual).title)}</p>
                    <p>{show(record(visiblePlan.manual).reason)}</p>
                    <p>
                      此项尚未纳入自动托管或可保存的等级预算；如决定培养，请确认材料后在游戏内操作，工具不会自动执行。
                    </p>
                  </>
                ) : (
                  <>
                    {typeof visiblePlan.growthPriorityReason === "string" && (
                      <p>
                        {visiblePlan.growthPriorityReason}{" "}
                        {show(visiblePlan.growthPriorityLimitation)}
                      </p>
                    )}
                    <p>
                      主线队伍：{show(record(visiblePlan.team).label)} ·{" "}
                      {rows(visiblePlan.steps).length} 次等级提升
                    </p>
                    <p>
                      预计使用 {show(record(visiblePlan.budget).estimatedExp)}{" "}
                      英雄经验，至少保留{" "}
                      {show(record(visiblePlan.budget).reserve)}。
                    </p>
                    {[...planTargets.entries()].map(([id, target]) => (
                      <p key={id}>
                        {target.name}：{target.from} 级 → {target.to} 级，预计{" "}
                        {target.exp} 英雄经验。
                      </p>
                    ))}
                    {record(visiblePlan.configuration).state === "mapped" && (
                      <p>
                        主线阵容绑定计划：
                        {show(
                          record(record(visiblePlan.configuration).lineup)
                            .previous,
                        )}{" "}
                        →{" "}
                        {show(
                          record(record(visiblePlan.configuration).lineup).name,
                        )}
                        ；
                        {show(
                          record(record(visiblePlan.configuration).lineup).pet,
                        )}
                        。
                      </p>
                    )}
                    {record(visiblePlan.configuration).state === "blocked" && (
                      <p>
                        阵容绑定待核对：
                        {show(record(visiblePlan.configuration).message)}
                      </p>
                    )}
                    {isRecord(visiblePlan.manual) && (
                      <p>
                        后续手动核对：{show(visiblePlan.manual.title)}{" "}
                        {show(visiblePlan.manual.reason)}{" "}
                        此项不会随等级方案自动执行。
                      </p>
                    )}
                    <p>
                      本方案仅供核对；阵容绑定和托管执行尚未完成，暂不能应用或启动。
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={saveBusy}
                      onClick={() => void savePlan()}
                    >
                      {saveBusy ? "正在保存…" : "保存这份预览"}
                    </Button>
                  </>
                )}
              </section>
            )}
          </section>
        )}
        {selected && (
          <details className={styles.adviceNotes}>
            <summary>查看托管前需要调整什么</summary>
            <p>{show(development.message)}</p>
            {development.state === "review_only" && (
              <>
                <p>{show(record(development.lineup).message)}</p>
                <p>
                  原经验保留量：{show(development.unchangedReserve)}
                  ；本次预览可用：{show(development.budget)}，预计消耗：
                  {show(development.estimatedCost)} 英雄经验。
                </p>
                {rows(development.changes).length ? (
                  <ul>
                    {rows(development.changes).map((change) => (
                      <li key={show(change.path)}>
                        {show(change.label)}：{explainValue(change.before)} →{" "}
                        {explainValue(change.after)}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>英雄养成配置没有需要改变的项目。</p>
                )}
                <p>其他配置保持原样；预览不会更改设置、阵容或启动托管。</p>
                {Array.isArray(development.warnings) &&
                  development.warnings.map((item) => (
                    <p key={show(item)}>{show(item)}</p>
                  ))}
                <p>暂不能应用：</p>
                <ul>
                  {Array.isArray(development.blockers) &&
                    development.blockers.map((item) => (
                      <li key={show(item)}>{show(item)}</li>
                    ))}
                </ul>
              </>
            )}
          </details>
        )}
        <p>仅供参考；占用与消耗需在使用前核对。</p>
        <details className={styles.adviceNotes}>
          <summary>查看数据和使用说明</summary>
          {Array.isArray(advice?.warnings) &&
            advice.warnings.map((warning) => (
              <p key={show(warning)}>{show(warning)}</p>
            ))}
          {inventoryFresh &&
            Array.isArray(growth.warnings) &&
            (growth.warnings as unknown[]).map((warning) => (
              <p key={show(warning)}>{show(warning)}</p>
            ))}
          <p>
            这是只读建议，不会修改阵容或启动挑战。游戏数据分批读取，使用前请核对。
          </p>
        </details>
      </CardContent>
    </Card>
  );
}

// Saved reviews remain visible after a restart, even before the current role is known.
function SavedDraftFallback({
  account,
  roleKey,
  clock,
  refresh,
}: {
  account: string;
  roleKey: string;
  clock: number;
  refresh: number;
}) {
  const [result, setResult] = useState<{
    scope: string;
    draft: Record<string, unknown> | null;
    error?: boolean;
  } | null>(null);
  const scope = JSON.stringify([account, roleKey]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh saved state after deletion
  useEffect(() => {
    const controller = new AbortController();
    const query = roleKey ? `?${new URLSearchParams({ role: roleKey })}` : "";
    createAccountRequest(account)(`/api/development-plans/saved${query}`, {
      signal: controller.signal,
    })
      .then((value) => {
        if (controller.signal.aborted || !isRecord(value)) return;
        const raw = record(record(value.record).preview);
        const role =
          roleKey ||
          (typeof raw.roleKey === "string" &&
          /^[1-9]\d{0,18}@[1-9]\d{0,18}$/.test(raw.roleKey)
            ? raw.roleKey
            : "");
        if (value.record === null) {
          setResult({ scope, draft: null });
          return;
        }
        if (!role) throw new Error("角色未确认");
        setResult({
          scope,
          draft: parseSavedDevelopmentDraft(value, account, role),
        });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setResult({ scope, draft: null, error: true });
      });
    return () => controller.abort();
  }, [account, roleKey, scope, refresh]);
  const saved = result?.scope === scope ? result.draft : null;
  if (result?.scope === scope && result.error)
    return (
      <Card>
        <CardContent>
          <p role="alert">已保存方案暂时无法读取，请稍后重试。</p>
        </CardContent>
      </Card>
    );
  if (!saved) return null;
  const preview = record(saved.preview);
  const expired =
    saved.expired === true ||
    (typeof preview.expiresAt === "number" && preview.expiresAt <= clock);
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>已保存的培养预览</h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <p>
          {show(record(preview.team).label)} · 预计{" "}
          {show(record(preview.budget).estimatedExp)} 英雄经验。
        </p>
        {!roleKey && (
          <p>当前角色尚未核对，连接后再确认这份预览是否属于当前角色。</p>
        )}
        <p>
          {expired
            ? "资料已过期，使用前需重新读取并生成。"
            : "这是已保存的参考，使用前需重新核对资料。"}
        </p>
        <p>尚未应用配置或启动托管。</p>
      </CardContent>
    </Card>
  );
}

function ProfileView({ account, scope }: { account: string; scope: string }) {
  const { model, pending, error, unverified, clock, commands } = useProfile(
    account,
    scope,
  );
  const [savedRefresh, setSavedRefresh] = useState(0);
  const onSavedChanged = () => setSavedRefresh((value) => value + 1);
  const taskRunning = profileTaskRunning(model?.task);
  const cooldown = !!model?.nextRefreshAt && model.nextRefreshAt > clock;
  const reasonCode = model?.reason?.code;
  const available =
    !!model &&
    model.connected &&
    !model.paused &&
    (model.canRefresh || reasonCode === "rate_limited");
  const disabled =
    !available || pending || taskRunning || cooldown || unverified;
  const groups = model?.snapshot?.groups;
  const statuses = profileGroups.map((id) => {
    const status = profileStatus(groups?.[id], clock);
    return unverified && status === "fresh" ? "stale" : status;
  });
  const hasData = profileGroups.filter(
    (id) => groups?.[id].data !== null && groups?.[id].data !== undefined,
  ).length;
  return (
    <div
      className={styles.page}
      data-profile-account={account}
      aria-busy={pending || taskRunning}
    >
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>只读账号资料</h2>
          </CardTitle>
          <CardDescription>
            {model?.account?.label ?? "当前账号"} · 当前已接入{" "}
            {profileGroups.length}
            组，其他资料将逐步补充
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className={styles.notes}>
            <p>
              进入此页查看内存资料和已保存预览。更新资料仅复用已有连接；不会自动登录、改配置、切换阵容、启动托管或消费资源。
            </p>
            <p>
              各组依次读取，不是同一时刻的完整快照。页面关闭或切号会停止本页轮询；已提交的后台只读任务可能继续完成。
            </p>
          </div>
          <Facts
            values={[
              [
                "角色 UID / 当前区服",
                model?.identity
                  ? `${model.identity.playerId} / ${model.identity.worldId}`
                  : "未知",
              ],
              [
                "会话代次 / 游戏配置代次",
                `${show(model?.generation.session)} / ${show(model?.generation.config)}`,
              ],
              ["游戏配置版本", show(model?.config.version)],
              [
                "缓存覆盖时间（非原子）",
                `${time(model?.snapshot?.startedAt)} 至 ${time(model?.snapshot?.finishedAt)}`,
              ],
            ]}
          />
          <div className={styles.actions}>
            <Button
              id="account-profile-refresh"
              type="button"
              disabled={disabled}
              onClick={() => commands.current?.refresh([...profileGroups])}
            >
              更新全部资料
            </Button>
            <Button
              id="account-profile-cache"
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => commands.current?.cache()}
            >
              重新查看缓存
            </Button>
          </div>
          <div className={styles.notes} role="status" aria-live="polite">
            {pending && !model && <p>正在查看资料缓存…</p>}
            {model && (
              <p>
                有资料 {hasData} / {profileGroups.length} 组 · 有效期内{" "}
                {statuses.filter((status) => status === "fresh").length} 组 ·
                失败 {statuses.filter((status) => status === "failed").length}{" "}
                组
              </p>
            )}
            {model?.reason && (reasonCode !== "rate_limited" || cooldown) && (
              <p>{model.reason.message}</p>
            )}
            {cooldown && (
              <p>
                下次可请求时间：{time(model?.nextRefreshAt)}（不会自动更新）
              </p>
            )}
            {model?.task && (
              <p>
                最近读取：
                {model.task.status === "cancelled"
                  ? "已取消"
                  : taskRunning
                    ? "处理中"
                    : "已处理"}{" "}
                {model.task.completed} / {model.task.total} 组
                {model.task.reason ? ` · ${model.task.reason.message}` : ""}
                ；是否成功请查看各组状态。
              </p>
            )}
          </div>
          {taskRunning && model?.task && (
            <progress
              className={styles.meter}
              aria-label="资料读取进度"
              max={model.task.total || 1}
              value={model.task.completed}
            />
          )}
          {error && (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          )}
        </CardContent>
      </Card>
      <RecoveryStatus key={account} account={account} />
      <SavedDraftHistory
        key={JSON.stringify([account, model?.identity?.roleKey ?? ""])}
        account={account}
        roleKey={model?.identity?.roleKey ?? ""}
        refresh={savedRefresh}
        clock={clock}
        onChanged={onSavedChanged}
      />
      {(!model?.snapshot ||
        unverified ||
        taskRunning ||
        profileStatus(groups?.heroes, clock) !== "fresh" ||
        profileStatus(groups?.lineup, clock) !== "fresh") && (
        <SavedDraftFallback
          account={account}
          roleKey={model?.identity?.roleKey ?? ""}
          clock={clock}
          refresh={savedRefresh}
        />
      )}
      {model?.snapshot &&
        !unverified &&
        !taskRunning &&
        (profileStatus(groups?.heroes, clock) === "fresh" &&
        profileStatus(groups?.lineup, clock) === "fresh" ? (
          <LineupAdvice
            key={`${account}:${model.snapshot.id}:${model.snapshot.revision}`}
            account={account}
            snapshotId={model.snapshot.id}
            revision={model.snapshot.revision}
            roleKey={model.snapshot.identity?.roleKey ?? ""}
            inventoryFresh={profileStatus(groups?.inventory, clock) === "fresh"}
            roster={rows(groups?.heroes?.data?.heroes)}
            clock={clock}
            savedRefresh={savedRefresh}
            onSaved={onSavedChanged}
          />
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>
                <h2>主线阵容参考</h2>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p>更新英雄和主线阵容资料后，可以查看基于当前账号的建议。</p>
            </CardContent>
          </Card>
        ))}
      {profileGroups.map((id, index) => (
        <GroupCard
          key={id}
          id={id}
          group={groups?.[id]}
          equipment={groups?.equipment}
          status={statuses[index]}
          running={taskRunning && !!model?.task?.groups.includes(id)}
          disabled={disabled}
          refresh={() => commands.current?.refresh([id])}
        />
      ))}
    </div>
  );
}

function AccountProfilePage() {
  const store = getConsoleStore();
  const visible = useSyncExternalStore(subscribeVisibility, documentVisible);
  const active = useStore(
    store,
    (state) => state.view.page === "account-profile",
  );
  const account = useStore(store, (state) => state.currentAccountId);
  const scope = useStore(store, scopeKey);
  if (!active || !visible) return null;
  if (!account)
    return (
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>账号资料</h2>
          </CardTitle>
          <CardDescription>
            请先选择账号。此页不会自动添加或登录账号。
          </CardDescription>
        </CardHeader>
      </Card>
    );
  return <ProfileView key={scope} account={account} scope={scope} />;
}

export function mountAccountProfile(host: HTMLElement) {
  createRoot(host).render(<AccountProfilePage />);
}
