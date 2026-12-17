import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { Button } from "./button"
import { Card, CardAction, CardHeader, CardTitle, CardContent } from "./card"
import { Input } from "./input"
import { Switch } from "./switch"
import { HelpTip } from "./help-tip"
import { Badge } from "./badge"
import { DialogFooter, DialogHeader, DialogTitle } from "./dialog"
import { Backpack, Gem, Gift, LayoutGrid, MessageCircle, Music2, Plus, QrCode, Shirt, Smartphone, Sprout, X } from "lucide-react"

function Panel({title, help, titleAfter, children}: {title: string; help?: string; titleAfter?: React.ReactNode; children: React.ReactNode}) {
  return <Card><CardHeader><CardTitle className="title-with-help">{title}{help && <HelpTip title={title}>{help}</HelpTip>}</CardTitle>{titleAfter && <CardAction className="row-span-1 self-center max-md:col-span-2 max-md:col-start-1 max-md:row-start-2 max-md:justify-self-start">{titleAfter}</CardAction>}</CardHeader><CardContent>{children}</CardContent></Card>
}

export function giftCodesPage() {
  return renderToStaticMarkup(<div className="grid gap-3">
    <Panel title="礼包兑换">
      <div className="bar"><Button variant="outline" size="sm" id="gift-select-all">全选</Button><Button variant="outline" size="sm" id="gift-select-none">清空</Button><span id="gift-selected-count" className="dim" /></div>
      <div id="gift-account-list" className="gift-account-list" role="group" aria-label="兑换账号" />
    </Panel>
    <div className="bar gift-redeem-actions"><span id="gift-target-summary" /><Button id="gift-code-start" aria-haspopup="dialog" aria-controls="gift-redeem-dialog" disabled>开始兑换</Button><span id="gift-code-state" role="status" aria-live="polite" /></div>
    <Panel title="共享礼包码库">
      <div className="bar gift-library-toolbar">
        <Button type="button" variant="outline" size="sm" id="gift-load-initial">载入未兑换码</Button>
        <Button type="button" variant="outline" size="sm" id="gift-batch-add" aria-haspopup="dialog" aria-controls="gift-batch-dialog">批量新增</Button>
        <Button type="button" variant="outline" size="sm" id="gift-channel-show" aria-haspopup="dialog" aria-controls="gift-channel-list-dialog">渠道列表</Button>
        <label><input id="gift-show-processed" type="checkbox" /> 显示已处理</label>
      </div>
      <p id="gift-code-initial-note" className="dim" role="status" />
      <div className="gift-library-table"><table><thead><tr><th scope="col">礼包码</th><th scope="col">可用状态</th><th scope="col">到期日期（北京时间）</th></tr></thead><tbody id="gift-code-library-rows" /></table></div>
    </Panel>
    <Panel title="兑换记录">
      <div className="bar gift-record-toolbar">
        <label htmlFor="gift-record-account">查看账号</label><select id="gift-record-account" />
        <label htmlFor="gift-record-status">状态</label><select id="gift-record-status" defaultValue="exclude-invalid">
          <option value="exclude-invalid">排除失效/不可用</option><option value="all">全部状态</option><option value="invalid">失效/不可用</option>
          <option value="retryable">可手动重试</option><option value="success">兑换成功</option><option value="used">已兑换</option><option value="rejected">服务器拒绝</option>
          <option value="unknown">待确认</option><option value="skipped">未发送</option><option value="queued">待兑换</option><option value="sending">兑换中</option>
        </select><Button id="gift-record-export" variant="outline" disabled>导出 CSV</Button>
      </div>
      <p id="gift-record-notice" className="dim" role="status" aria-live="polite" />
      <div className="overflow-auto table-stack"><table><thead><tr>{['礼包码','状态','结果','时间','操作'].map(title=><th scope="col" key={title}>{title}</th>)}</tr></thead><tbody id="gift-code-history" /></table></div>
      <div className="bar gift-record-pagination"><label htmlFor="gift-page-size">每页</label><select id="gift-page-size" defaultValue="10">{[10,20,50,100].map(size=><option key={size} value={size}>{size} 条</option>)}</select><Button variant="outline" id="gift-prev" disabled>上一页</Button><span id="gift-page" role="status" /><Button variant="outline" id="gift-next" disabled>下一页</Button></div>
    </Panel>
    <dialog id="gift-channel-list-dialog" aria-labelledby="gift-channels-title">
      <div className="gift-channel-list-heading">
        <DialogTitle id="gift-channels-title">渠道列表</DialogTitle>
        <Button type="button" size="sm" id="gift-channel-add" aria-haspopup="dialog" aria-controls="gift-channel-dialog"><Plus aria-hidden="true" />新增</Button>
        <Button type="button" variant="ghost" size="icon" id="gift-channel-close" aria-label="关闭渠道列表"><X aria-hidden="true" /></Button>
      </div>
      <div className="gift-channel-table">
        <table aria-labelledby="gift-channels-title">
          <thead><tr><th scope="col">渠道名称</th><th scope="col">最近一次同步</th><th scope="col">操作</th></tr></thead>
          <tbody id="gift-channel-list" />
        </table>
      </div>
      <div id="gift-channel-errors" className="dim" />
      <div id="gift-channel-status" className="dim" role="status" />
    </dialog>
    <dialog id="gift-channel-dialog" aria-labelledby="gift-channel-title">
      <DialogHeader><DialogTitle id="gift-channel-title">添加渠道</DialogTitle></DialogHeader>
      <div className="gift-batch-fields">
        <label htmlFor="gift-channel-name">渠道名称</label><Input id="gift-channel-name" maxLength={80} />
        <label htmlFor="gift-channel-url">渠道网址</label><Input id="gift-channel-url" type="url" maxLength={4096} placeholder="https://…" />
        <label htmlFor="gift-channel-mode">匹配内容</label>
        <select id="gift-channel-mode">
          <option value="text">网页正文</option><option value="raw">原始响应</option>
        </select>
        <label id="gift-channel-json-label" htmlFor="gift-channel-json" hidden>JSON 数组字段（选填）</label>
        <Input id="gift-channel-json" maxLength={128} placeholder="留空匹配完整响应" hidden />
        <label htmlFor="gift-channel-pattern">提取正则</label>
        <textarea id="gift-channel-pattern" rows={4} maxLength={2000} spellCheck={false} aria-describedby="gift-channel-hint" />
        <small id="gift-channel-hint" className="dim">直接填写表达式，默认全局、多行、Unicode 匹配。优先取名为 code 的捕获组，其次取第一组，无捕获组时取整段匹配。</small>
        <div><Button id="gift-channel-preview" type="button" size="sm" variant="outline">预览提取</Button></div>
        <output id="gift-channel-result" aria-live="polite" />
      </div>
      <DialogFooter><Button id="gift-channel-save" type="button">保存渠道</Button><Button id="gift-channel-cancel" type="button" variant="outline">取消</Button></DialogFooter>
    </dialog>
    <dialog id="gift-redeem-dialog" aria-labelledby="gift-redeem-title">
      <DialogHeader><DialogTitle id="gift-redeem-title">确认批量兑换</DialogTitle></DialogHeader>
      <div className="gift-confirm-body"><p id="gift-redeem-summary" /><div id="gift-redeem-accounts" />
        <details><summary>查看可能提交的礼包码</summary><div id="gift-redeem-codes" /></details>
        <p className="dim">确认后向所选账号提交兑换队列，未连接的角色可能重新登录游戏。实际待兑换条目会按提交时的账号记录与码库核对。</p>
        <p id="gift-redeem-notice" role="status" aria-live="polite" />
      </div>
      <DialogFooter><Button id="gift-redeem-confirm" type="button" disabled>确认提交兑换</Button><Button id="gift-redeem-cancel" type="button" variant="outline">返回修改</Button></DialogFooter>
    </dialog>
    <dialog id="gift-batch-dialog" aria-labelledby="gift-batch-title">
      <DialogHeader><DialogTitle id="gift-batch-title">批量新增礼包码</DialogTitle></DialogHeader>
      <div className="gift-batch-fields"><label htmlFor="gift-batch-input">礼包码</label><textarea id="gift-batch-input" rows={8} maxLength={65536} placeholder="每行一个礼包码" />
        <label htmlFor="gift-batch-expiry">到期日期（选填，北京时间）</label><Input id="gift-batch-expiry" type="date" />
        <p id="gift-batch-error" role="status" aria-live="polite" /></div>
      <DialogFooter><Button id="gift-batch-save" type="button">保存</Button><Button id="gift-batch-cancel" type="button" variant="outline">取消</Button></DialogFooter>
    </dialog>
  </div>)
}

export function overviewPage() {
  return renderToStaticMarkup(<div className="grid gap-3">
    <Panel title="运行概览" help="按功能分别查看当前进度与当前条件。这里只读展示；开关与参数在对应挂机配置中设置。">
      <p id="overview-task-context" className="dim">等待读取当前角色</p>
      <div className="bar overview-task-filter"><Input id="overview-task-search" type="search" aria-label="查找运行状态" placeholder="功能名称、旧名或状态" /><label htmlFor="overview-task-filter">显示</label><select id="overview-task-filter" defaultValue="enabled"><option value="enabled">已选动作与异常</option><option value="issues">只看受限 / 需核对</option><option value="all">含未开启</option></select><Button id="overview-task-clear" variant="outline" hidden>清空筛选</Button><Button id="overview-task-refresh" variant="outline">重新读取</Button></div>
      <div className="bar overview-group-tools"><Button id="overview-task-expand" size="sm" variant="outline">展开全部</Button><Button id="overview-task-collapse" size="sm" variant="outline">收起全部</Button><small className="dim">这里只读展示，查看设置和日志不会触发任务。</small></div>
      <p id="overview-task-summary" className="dim" role="status">等待读取运行状态</p>
      <div id="overview-task-groups" />
    </Panel>
    <Panel title="世界概览" help="点击城池可查看攻守队列、驻防和可用操作。地图刷新间隔可设为 5–300 秒。" titleAfter={<div className="world-refresh-controls"><Button id="world-map-auto-refresh" size="sm" variant="outline" aria-pressed="true">自动刷新：开</Button><label className="world-refresh-setting">每<input id="world-map-refresh-seconds" aria-label="世界概览刷新秒数" type="number" min="5" max="300" step="1" defaultValue="10" />秒</label></div>}>
      <div id="world-map-fleets" className="fleet-summary" aria-label="我的舰队" />
      <p id="world-fleet-speed-feedback" className="dim" role="status" hidden />
      <details className="world-map-stats"><summary>城战与货轮详情</summary><div id="world-map-wars" /><div id="world-map-treasures" /></details>
      <details className="world-map-stats"><summary>汽油用量</summary><div id="world-map-resources" /></details>
      <div className="bar world-map-toolbar"><Button id="world-map-refresh" variant="outline" size="sm">刷新地图</Button><Button id="world-map-pan" variant="outline" size="sm" aria-pressed="false">移动地图</Button><Button id="world-map-reset" variant="outline" size="sm">全图</Button><Button id="world-map-home" variant="outline" size="sm">定位舰队</Button><label htmlFor="world-map-zoom">缩放</label><input id="world-map-zoom" type="range" min="1" max="8" step="0.25" defaultValue="1" /><span id="world-map-time" role="status">尚未读取</span></div>
      <div id="world-map-layers" className="bar" />
      <div className="world-map-layout"><div className="world-map-stage">
        <div id="world-map-scroll" className="world-map-scroll"><svg id="world-map" role="group" aria-label="世界地图" /></div>
        <dialog id="world-map-detail" className="world-map-detail" aria-labelledby="world-map-target-name" hidden>
          <div className="world-map-detail-heading"><strong id="world-map-target-name" /><Button id="world-map-detail-close" variant="ghost" size="sm" aria-label="关闭地图详情"><X aria-hidden="true" size={16} /></Button></div>
          <div id="world-map-target-facts" />
          <div id="world-map-city-actions" className="world-city-actions" hidden />
        </dialog>
      </div><div id="world-map-legend" className="world-map-legend" /><div id="world-map-state-legend" className="world-map-state-legend" /><p className="world-map-help"><span className="for-mouse">点击城池查看详情 · 拖动平移 · Ctrl+滚轮缩放</span><span className="for-touch">轻点城池查看详情 · 点「移动地图」后可单指拖动</span></p></div>
      <p id="world-map-notes" className="dim" />
    </Panel>
    <Panel title="资源田概览" help="点击卡片查看该类已占田，点「占领」或「换田」查看候选地块。要换田，先在新地块所在行点「替换」，再选择已有地块。" titleAfter={<div className="bar"><a className="inline-link" href="#config-group-resourceFields">资源田配置</a><Button id="resource-fields-refresh" variant="outline" size="sm" disabled>刷新资源田</Button></div>}>
      <section id="resource-fields-overview" aria-label="资源田概览">
        <div className="resource-fields-toolbar"><span id="resource-fields-capacity">连接账号后读取资源田</span><span id="resource-fields-automatic" className="dim" /></div>
        <p id="resource-fields-feedback" className="resource-fields-feedback" role="status" hidden />
        <div id="resource-fields-summary" className="resource-fields-summary" />
      </section>
      <dialog id="resource-fields-action-dialog" aria-labelledby="resource-fields-action-title">
        <DialogHeader className="flex-row items-center justify-between">
          <div className="resource-fields-dialog-heading">
            <DialogTitle id="resource-fields-action-title">管理资源田</DialogTitle>
            <span id="resource-fields-owned-hint" className="dim" hidden />
            <span id="resource-fields-candidate-count" className="dim" hidden />
            <span id="resource-fields-candidate-fuel" className="dim" hidden />
          </div>
          <Button id="resource-fields-dialog-close" variant="outline" size="sm" aria-label="关闭资源田弹窗">关闭</Button>
        </DialogHeader>
        <div id="resource-fields-manager">
          <section id="resource-fields-owned" aria-labelledby="resource-fields-action-title" hidden>
            <div className="resource-fields-table-scroll" role="region" aria-label="已占资源田表格" tabIndex={0}><table className="resource-fields-table resource-fields-owned-table"><thead><tr><th scope="col">地块</th><th scope="col">等级</th><th scope="col">有效时产</th><th scope="col">操作</th></tr></thead><tbody id="resource-fields-owned-table" /></table></div>
          </section>
          <section id="resource-fields-targets" aria-labelledby="resource-fields-action-title">
            <div className="resource-fields-table-scroll" role="region" aria-label="可占资源田表格" tabIndex={0}><table className="resource-fields-table resource-fields-candidate-table"><thead><tr><th scope="col">田地 / 等级</th><th scope="col">基础时产</th><th scope="col">推荐战力</th><th scope="col">操作</th></tr></thead><tbody id="resource-fields-candidates" /></table></div>
          </section>
        </div>
        <div id="resource-fields-action-body" hidden />
        <DialogFooter><Button id="resource-fields-action-back" variant="outline" hidden>返回选田</Button><Button id="resource-fields-action-confirm" disabled hidden>确认派遣</Button></DialogFooter>
      </dialog>
    </Panel>
    <Panel title="硅矿概览" help="空矿位的详情浮层可选择舰队采集；自己的采矿舰队首奖后可撤回。单次派遣与撤回不会改变自动配置。自动刷新仅影响此概览；鼠标悬停、键盘聚焦或手机轻触矿位查看详情。奖励由服务器自动发放，倒计时结束后需同步确认。" titleAfter={<div className="bar"><a className="inline-link" href="#config-group-silicon">硅矿配置</a><Button id="silicon-refresh" variant="outline" size="sm" disabled>刷新硅矿</Button></div>}>
      <section id="silicon-overview" aria-label="硅矿概览">
        <div className="silicon-toolbar"><span id="silicon-status" className="dim" role="status">连接账号后读取硅矿</span><div className="world-refresh-controls"><Button id="silicon-auto-refresh" size="sm" variant="outline" aria-pressed="true">自动刷新：开</Button><label className="world-refresh-setting">每<input id="silicon-refresh-seconds" aria-label="硅矿自动刷新秒数" type="number" min="5" max="300" step="1" defaultValue="30" />秒</label></div></div>
        <p id="silicon-feedback" className="silicon-feedback" role="status" hidden />
        <div id="silicon-summary" className="silicon-summary" />
        <div id="silicon-fleets" className="silicon-fleets" aria-label="硅矿舰队状态" />
        <div id="silicon-mines" className="silicon-mines" />
        <p id="silicon-notes" className="dim" />
      </section>
      <aside id="silicon-slot-popover" role="dialog" aria-label="矿位详情" hidden />
      <dialog id="silicon-action-dialog" aria-labelledby="silicon-action-title">
        <DialogHeader><DialogTitle id="silicon-action-title">硅矿快捷操作</DialogTitle></DialogHeader>
        <div id="silicon-action-body" />
        <DialogFooter><Button id="silicon-action-confirm" disabled>确认操作</Button><Button id="silicon-action-cancel" variant="outline">取消</Button></DialogFooter>
      </dialog>
    </Panel>
  </div>)
}

export function activitiesPage() {
  return renderToStaticMarkup(<div className="grid gap-3">
    <div className="activity-toolbar"><div className="activity-filters" role="group" aria-label="筛选活动"><Button id="activities-filter-all" type="button" variant="outline" size="sm" aria-pressed="true">全部活动</Button><Button id="activities-filter-active" type="button" variant="outline" size="sm" aria-pressed="false">开放中</Button></div><Button id="activities-refresh" className="ml-auto" variant="outline" size="sm">刷新活动</Button></div>
    <div id="activities-status" className="dim" role="status" />
    <div className="activity-shell">
      <div className="activity-selector"><select id="activity-mobile-select" className="config-select activity-mobile-select" aria-label="选择活动"><option value="">正在读取活动</option></select><div id="activity-tabs" className="activity-tabs" role="tablist" aria-label="选择活动" /></div>
      <section id="activity-panel" role="tabpanel" tabIndex={0} hidden>
        <Card><CardHeader><div className="activity-heading"><CardTitle id="activity-title" /><span id="activity-state" className="activity-lifecycle" /><span id="activity-kind" /></div><p id="activity-end" className="dim" /></CardHeader>
          <CardContent className="activity-content">
            <div id="activity-pirates" hidden><div id="pirate-board-view" className="pirate-board" aria-live="polite" /></div>
            <div id="activity-detail"><div id="activities-list" className="activity-body" /><div id="activities-order" /></div>
          </CardContent>
        </Card>
      </section>
    </div>
    <template id="ui-event-switch"><Switch className="p-0" /></template>
  </div>)
}

export function manualPage() {
  return renderToStaticMarkup(<div className="grid gap-3">
    <nav aria-label="基地分区" id="base-links" className="daily-filters">
      <button type="button" data-base-jump="world-factory-section">生产队列</button>
      <button type="button" data-base-jump="world-farm-section">农田</button>
      <button type="button" data-base-jump="world-slot-section">建筑空位</button>
      <button type="button" data-base-jump="production-conditions">施工与条件</button>
      <button type="button" data-base-jump="world-orders">居民订单</button>
      <button type="button" data-base-jump="production-plan-refresh">智能排产</button>
      <button type="button" data-base-jump="growth-overview">养成与收藏</button>
    </nav>
    <div id="base-summary" className="base-summary" role="group" aria-label="筛选工厂与农田" />
    <p id="base-production-note" className="dim" />
    <p id="base-production-empty" className="dim" role="status" hidden />
    <dialog id="base-production-dialog" aria-labelledby="base-production-title">
      <div className="account-dialog-heading"><DialogHeader><DialogTitle id="base-production-title">生产详情</DialogTitle><p id="base-production-scope" className="dim" /><p id="base-production-time" className="dim" /></DialogHeader><Button id="base-production-close" type="button" size="icon-sm" variant="ghost" aria-label="关闭生产详情"><X aria-hidden="true" /></Button></div>
      <div id="base-production-body" />
      <DialogFooter><Button id="base-production-settings" type="button" variant="outline">调整自动策略</Button><Button id="base-production-plan" type="button" variant="outline">查看排产入口</Button></DialogFooter>
    </dialog>
    <div id="world-view" className="dim" role="status" aria-label="海面" />
    <div id="world-factories" />
    <div id="production-conditions"><Panel title="建筑与生产条件" help="只读显示原状态与原规划候选，缺少的时间和条件不作推算。" titleAfter={<Button id="production-state-refresh" variant="outline">重新读取生产状态</Button>}>
      <p id="production-condition-read" className="dim" tabIndex={-1}>尚未读取当前角色的生产状态。</p><div className="production-policy"><p>本页手动加速使用背包加速器，每个缩短 1 分钟，确认后单次执行。</p><p>自动道具加速沿用建筑、工厂、农田各自的原开关和限制。广告加速使用独立设置，不属于本页道具按钮。</p></div>
      <div id="production-strategy-status" aria-label="已保存的建筑与生产策略" /><div className="production-policy-links"><Button data-production-setting="building.enabled" variant="outline">调整建筑策略</Button><Button data-production-setting="factory.enabled" variant="outline">调整工厂策略</Button><Button data-production-setting="farm.enabled" variant="outline">调整农田策略</Button><Button data-production-setting="schedule.adSpeedUpProduce" variant="outline">广告加速设置</Button></div><div id="production-condition-body" />
    </Panel></div>
    <dialog id="production-speed-dialog" aria-labelledby="production-speed-title" aria-describedby="production-speed-context production-speed-notice">
      <div className="production-speed-heading"><div><h2 id="production-speed-title">确认使用加速器</h2><p id="production-speed-context" /></div><Button id="production-speed-close" variant="ghost" size="icon" aria-label="关闭加速确认"><X aria-hidden="true" /></Button><p id="production-speed-notice" role="status" /></div>
      <div className="production-speed-body"><dl className="production-speed-facts">{[['target','加速对象'],['finish','原预计完成时间'],['remaining','当前预计剩余'],['stock','确认时背包加速器'],['cap','本次确认上限'],['use','当前最多使用'],['actual','本次实际使用']].map(([key,label])=><div key={key}><dt>{label}</dt><dd id={'production-speed-'+key} /></div>)}</dl><p>本次使用道具加速，不花钻石，不走广告入口；不改变挂机和自动策略。</p><p id="production-speed-effect" /><details><summary>查看目标标识</summary><pre id="production-speed-diagnostic" /></details></div>
      <div className="production-speed-footer"><p id="production-speed-footer-scope" /><div><Button id="production-speed-cancel" variant="outline">返回</Button><Button id="production-speed-confirm">确认</Button></div></div>
    </dialog>
    <div id="growth-overview" />
    <div className="world-orders-panel"><Panel title="居民订单" help="提交前核对当前角色、订单和材料。库存、预留、可用量与缺口见材料明细；未提供的数量不当作零。" titleAfter={<Button id="resident-orders-refresh" variant="outline">刷新订单数据</Button>}>
      <p id="resident-orders-read" className="dim" role="status">读取当前角色后显示订单与材料。</p><div id="world-orders" />
    </Panel></div>
    <dialog id="resident-order-dialog" aria-labelledby="resident-order-title" aria-describedby="resident-order-context resident-order-notice">
      <div className="resident-dialog-heading"><div><h2 id="resident-order-title">居民订单材料</h2><p id="resident-order-context" /></div><Button id="resident-order-close" variant="ghost" size="icon" aria-label="关闭订单材料"><X aria-hidden="true" /></Button><p id="resident-order-notice" role="status" /></div>
      <div id="resident-order-body" />
      <div className="resident-dialog-footer"><p id="resident-order-footer-scope" /><div><Button id="resident-order-cancel" variant="outline">返回</Button><Button id="resident-order-confirm" hidden>确认提交这单</Button></div></div>
    </dialog>
    <Panel title="贸易港与随机事件" help="保留原有自动策略和最近检查记录，查看不会交货或处理事件。"><div id="resident-trade-summary" /></Panel>
    <Panel title="智能排产规划" help="按需求优先级估算备齐时间。点击带箭头的产物可逐层查看原料，数量按从头制作所需的整批用量计算。计划仅供查看。">
      <div className="bar"><Button id="production-plan-refresh" variant="outline">生成计划</Button><span id="production-plan-status" className="dim" role="status">连接账号后可生成计划</span></div>
      <p id="production-plan-stale" className="warn" role="status" hidden />
      <div id="production-plan-result" aria-live="polite" />
    </Panel>
  </div>)
}

export function inventoryPage() {
  const families = [
    ["production", "生产物资", Sprout], ["growth", "养成材料", Gem], ["supplies", "礼包补给", Gift],
    ["appearance", "外观装扮", Shirt], ["general", "通用道具", Backpack], ["all", "全部物品", LayoutGrid],
  ] as const
  return renderToStaticMarkup(<Card className="gap-3 py-4 max-md:gap-3">
    <CardHeader><CardTitle>库存物品</CardTitle><CardAction><Button id="inventory-refresh" variant="outline" size="sm">刷新库存</Button></CardAction>
      <span id="inventory-status" className="dim" role="status">尚未读取</span>
    </CardHeader>
    <CardContent className="inventory-browser">
      <div id="inventory-tabs" role="tablist" aria-label="仓库分类">
        {families.map(([key, label, Icon]) => <button key={key} id={'inventory-tab-' + key} type="button" role="tab"
          data-family={key} aria-selected={key === 'production'} aria-controls="inventory-panel" tabIndex={key === 'production' ? 0 : -1}>
          <Icon aria-hidden="true" /><span>{label}</span><small data-stock-count="" /></button>)}
      </div>
      <section id="inventory-panel" role="tabpanel" aria-labelledby="inventory-tab-production">
        <div className="inventory-toolbar">
          <Input id="inventory-query" type="search" aria-label="搜索生产物资" placeholder="搜索生产物资" />
          <Button id="inventory-query-clear" type="button" size="sm" variant="outline" hidden>清空搜索</Button>
          <select id="inventory-category" aria-label="物品细类" hidden><option value="">全部细类</option></select>
          <select id="inventory-sort" aria-label="库存排序">
            <option value="scarcity">紧缺优先</option><option value="quantity">数量多到少</option><option value="name">名称拼音</option>
          </select>
        </div>
        <p className="dim inventory-help">按名称、编号或来源查找物品，选择物品可查看详情。</p>
        <div id="inventory-match-count" className="dim" role="status" />
        <div id="world-stock" role="region" aria-label="库存物品" tabIndex={0} />
      </section>
    </CardContent>
    <dialog id="inventory-detail-dialog" aria-labelledby="inventory-detail-title">
      <div className="account-dialog-heading"><DialogHeader><DialogTitle id="inventory-detail-title">物品详情</DialogTitle><p id="inventory-detail-scope" className="dim" /><p id="inventory-detail-time" className="dim" /><p id="inventory-detail-notice" className="warn" role="status" hidden /></DialogHeader><Button id="inventory-detail-close" type="button" variant="ghost" size="icon-sm" aria-label="关闭物品详情"><X aria-hidden="true" /></Button></div>
      <div id="inventory-detail-body" />
      <DialogFooter><Button id="inventory-detail-related" type="button" variant="outline" hidden>查看关联需求</Button><Button id="inventory-detail-back" type="button">返回仓库</Button></DialogFooter>
    </dialog>
  </Card>)
}

export function heroesPage() {
  return renderToStaticMarkup(<div className="heroes-workspace">
    <section className="heroes-crafting"><Panel title="装备制造" titleAfter={<Button id="crafting-refresh" variant="outline">刷新本页</Button>}><p id="crafting-read-state" className="dim" tabIndex={-1}>读取当前角色的装备厂状态。</p><div id="crafting-view" className="progression-view" aria-live="polite" /></Panel></section>
    <aside className="heroes-plan"><Panel title="当前养成计划"><p id="hero-plan-read" className="dim">读取已保存的养成策略。</p><div id="hero-plan-view" className="progression-view" aria-live="polite" /></Panel></aside>
    <dialog id="crafting-detail-dialog" aria-labelledby="crafting-detail-title" aria-describedby="crafting-detail-context crafting-detail-notice"><div className="crafting-dialog-heading"><div><h2 id="crafting-detail-title">配方材料</h2><p id="crafting-detail-context" /><p id="crafting-detail-target" /></div><Button id="crafting-detail-close" variant="ghost" size="icon" aria-label="关闭装备材料"><X aria-hidden="true" /></Button><p id="crafting-detail-notice" role="status" /></div><div id="crafting-detail-body" /><div className="crafting-dialog-footer"><p id="crafting-detail-footer-scope" /><div><Button id="crafting-detail-cancel" variant="outline">返回</Button><Button id="crafting-detail-confirm" hidden>确认</Button></div></div></dialog>
  </div>)
}

export function lineupsPage() {
  return renderToStaticMarkup(<div className="grid gap-3">
    <Panel title="我的阵容" help="管理已保存的自定义阵容，点击查看或在弹窗中编辑。主线和试炼可在各自入口选择阵容，挑战结束后自动还原到挑战前的搭配。">
      <div id="saved-lineup-view" className="progression-view" />
    </Panel>
  </div>)
}

export function accountPage() {
  return renderToStaticMarkup(<div className="account-page">
    <div className="account-page-heading">
      <div className="account-page-title"><h2 className="text-xl font-semibold">游戏账号</h2><span id="account-count" className="dim" aria-live="polite">正在读取</span></div>
      <div className="account-page-actions">
        <Button id="import-accounts" type="button" variant="outline">导入账号</Button>
        <input id="import-accounts-file" type="file" accept=".json,application/json" aria-label="选择账号备份文件" hidden />
        <Button id="export-accounts" type="button" variant="outline" aria-haspopup="dialog" aria-controls="account-export-dialog">导出账号</Button>
        <Button id="account-add" type="button" aria-haspopup="dialog" aria-controls="account-add-dialog"><Plus aria-hidden="true" />添加账号</Button>
      </div>
    </div>
    <p className="dim">新账号默认不挂机，点击「开始挂机」后才会持续运行；每个账号可通过「登录设置」单独配置自动重连策略。</p>
    <p id="account-add-notice" className="dim" role="status" hidden />
    <p id="account-transfer-notice" className="dim" role="status" aria-live="polite" hidden />
    <div id="accounts" className="account-grid" />

    <dialog id="account-login-dialog" aria-labelledby="account-login-title">
      <div className="account-dialog-heading"><DialogHeader><DialogTitle id="account-login-title" className="leading-snug">登录设置</DialogTitle><p id="account-login-scope" className="dim" /></DialogHeader><Button id="account-login-close" type="button" size="icon-sm" variant="ghost" aria-label="关闭登录设置"><X aria-hidden="true" /></Button></div>
      <div id="login-settings-root" data-account="">
        <p role="status" className="dim">正在载入登录设置…</p>
        <noscript>请启用 JavaScript 后编辑登录设置。</noscript>
      </div>
    </dialog>

    <dialog id="account-export-dialog" aria-labelledby="account-export-title" aria-describedby="account-export-scope">
      <div className="account-dialog-heading"><DialogHeader><DialogTitle id="account-export-title">导出账号</DialogTitle></DialogHeader><Button id="account-export-close" type="button" size="icon-sm" variant="ghost" aria-label="关闭账号导出"><X aria-hidden="true" /></Button></div>
      <div className="account-export-selection">
        <label className="account-export-all"><input id="account-export-all" type="checkbox" />全选账号</label>
        <p id="account-export-scope" className="dim" role="status" aria-live="polite" />
      </div>
      <div className="account-export-body">
      <p className="dim">账号备份用于迁移账号，包含登录凭据。只需回退任务设置时，请使用「高级配置 → 历史配置」中的配置快照。</p>
      <div id="account-export-list" role="group" aria-label="选择要导出的账号" />
      <div className="grid gap-3">
        <Button id="account-export-only" type="button" variant="outline" className="h-auto pointer-coarse:h-auto whitespace-normal justify-start p-4"><span className="grid gap-1 text-left"><strong>仅账号</strong><span className="text-xs font-normal">保存登录凭据、备注和角色资料</span></span></Button>
        <Button id="account-export-settings" type="button" variant="outline" className="h-auto pointer-coarse:h-auto whitespace-normal justify-start p-4"><span className="grid gap-1 text-left"><strong>账号及配置</strong><span className="text-xs font-normal">同时保存每个账号的挂机配置和阵容预设</span></span></Button>
      </div>
      <p className="dim">请妥善保管备份文件。备份和快照都不能回滚游戏资产，也不包含用量账本和运行状态。</p>
      <p id="account-export-error" className="warn" role="alert" hidden />
      </div>
    </dialog>

    <dialog id="account-info-dialog" aria-labelledby="account-info-title">
      <div className="account-dialog-heading"><DialogHeader><DialogTitle id="account-info-title" className="leading-snug">账号详情</DialogTitle></DialogHeader><Button id="account-info-close" type="button" size="icon-sm" variant="ghost" aria-label="关闭账号详情"><X aria-hidden="true" /></Button></div>
      <div className="account-info-toolbar"><p id="account-info-scope" className="dim" /><p id="account-info-notice" className="dim" role="status" aria-live="polite" />
      <div className="bar"><Button id="account-info-refresh" type="button" variant="outline">连接并读取</Button></div></div>
      <div id="account-details">
        <h4>角色概况</h4><div className="who" id="who">等待连接</div>
        <h4>资源</h4><div className="resource-strip" id="res">连接后显示</div>
        <h4>区服</h4>
        <div className="bar"><Button id="load-worlds" variant="outline">加载区服</Button><Input id="world-input" aria-label="区服 ID" placeholder="区服 ID" className="w-32" /><Button id="enter-world" variant="outline">进入该区服</Button><span id="worlds-hint" className="warn" /></div>
        <div id="worlds" />
      </div>
    </dialog>

    <dialog id="account-add-dialog" aria-labelledby="account-add-title" aria-describedby="account-add-step">
      <div className="account-dialog-heading"><DialogHeader><p id="account-add-step" className="dim" role="status">选择登录渠道</p><DialogTitle id="account-add-title" className="leading-snug">添加账号</DialogTitle></DialogHeader><Button id="account-add-close" type="button" size="icon-sm" variant="ghost" aria-label="关闭添加账号"><X aria-hidden="true" /></Button></div>
      <div className="account-add-body">
        <p id="account-add-feedback" className="phone-feedback" role="status" aria-live="polite" aria-atomic="true" />
        <div id="account-add-channels">
          <p className="account-channel-intro dim">选择与你的游戏账号一致的平台。登录时可能使同账号的游戏客户端下线，请先核对登录方式和区服。</p>
          <div className="account-platform-grid">
            <section className="account-platform account-platform-wechat" aria-labelledby="account-platform-wechat">
              <h3 id="account-platform-wechat">微信小游戏</h3>
              <p className="dim">手机扫码无需安装证书。电脑采集会临时使用本机证书和代理，开始前另行确认。</p>
              <div className="account-channel-grid">
                <Button type="button" variant="outline" className="account-channel h-auto pointer-coarse:h-auto items-start justify-start gap-3.5 p-5 has-[>svg]:px-5 whitespace-normal text-left" data-login-channel="wechat-qr"><QrCode className="size-[22px]" aria-hidden="true" /><span><strong>手机微信扫码</strong><span>手机确认授权，再选择区服和角色</span></span></Button>
                <Button type="button" variant="outline" className="account-channel h-auto pointer-coarse:h-auto items-start justify-start gap-3.5 p-5 has-[>svg]:px-5 whitespace-normal text-left" data-login-channel="wechat"><MessageCircle className="size-[22px]" aria-hidden="true" /><span><strong>电脑微信采集</strong><span>已在这台电脑的微信中打开游戏</span></span></Button>
              </div>
            </section>
            <section className="account-platform" aria-labelledby="account-platform-alipay">
              <h3 id="account-platform-alipay">支付宝小游戏</h3>
              <Button type="button" variant="outline" className="account-channel h-auto pointer-coarse:h-auto items-start justify-start gap-3.5 p-5 has-[>svg]:px-5 whitespace-normal text-left" data-login-channel="alipay"><QrCode className="size-[22px]" aria-hidden="true" /><span><strong>支付宝扫码</strong><span>手机支付宝扫一扫，再选择游戏角色</span></span></Button>
            </section>
            <section className="account-platform" aria-labelledby="account-platform-app">
              <h3 id="account-platform-app">益世界 APP</h3>
              <Button type="button" variant="outline" className="account-channel h-auto pointer-coarse:h-auto items-start justify-start gap-3.5 p-5 has-[>svg]:px-5 whitespace-normal text-left" data-login-channel="phone"><Smartphone className="size-[22px]" aria-hidden="true" /><span><strong>账号或短信登录</strong><span>使用 APP 账号密码或绑定手机号</span></span></Button>
            </section>
            <section className="account-platform" aria-labelledby="account-platform-douyin">
              <h3 id="account-platform-douyin">抖音小游戏</h3>
              <p className="dim">需在本机抖音打开游戏。采集会临时使用本机证书和代理，开始前另行确认。</p>
              <Button type="button" variant="outline" className="account-channel h-auto pointer-coarse:h-auto items-start justify-start gap-3.5 p-5 has-[>svg]:px-5 whitespace-normal text-left" data-login-channel="douyin"><Music2 className="size-[22px]" aria-hidden="true" /><span><strong>电脑抖音采集</strong><span>从这台电脑的抖音读取游戏登录信息</span></span></Button>
            </section>
          </div>
        </div>
        <section id="account-add-alipay" hidden>
          <div id="alipay-flow" className="alipay-flow">
            <div className="bar"><Button id="alipay-start" type="button">生成二维码</Button><Button id="alipay-cancel" type="button" variant="outline" hidden>取消</Button></div>
            <img id="alipay-qr" className="alipay-qr" alt="支付宝扫码登录二维码" width="256" height="256" hidden />
            <p id="alipay-hint" className="phone-feedback dim" role="status" aria-live="polite" aria-atomic="true">点击「生成二维码」，然后使用支付宝扫一扫。</p>
            <div id="alipay-roles" hidden />
            <p id="alipay-result" hidden />
            <p id="alipay-expiry" className="dim" />
            <div className="bar"><Button id="alipay-save" type="button" hidden disabled>保存所选角色</Button><Button id="alipay-roles-retry" type="button" variant="outline" hidden>重新读取角色</Button></div>
          </div>
          <p className="dim">本机需安装 Edge 或 Chrome。扫码后会进入游戏，可能让同账号的游戏客户端下线。</p>
        </section>
        <section id="account-add-wechat" hidden>
          <div id="wechat-flow" className="wechat-flow">
            <div className="bar"><Button id="wechat-start" type="button">生成二维码</Button><Button id="wechat-cancel" type="button" variant="outline" hidden>取消</Button></div>
            <img id="wechat-qr" className="wechat-qr" alt="微信扫码登录二维码" width="256" height="256" hidden />
            <p id="wechat-hint" className="phone-feedback dim" role="status" aria-live="polite" aria-atomic="true">点击「生成二维码」，然后使用微信扫一扫。</p>
            <div id="wechat-roles" hidden />
            <p id="wechat-result" hidden />
            <p id="wechat-expiry" className="dim" />
            <div className="bar"><Button id="wechat-save" type="button" hidden disabled>保存所选角色</Button><Button id="wechat-roles-retry" type="button" variant="outline" hidden>重新读取角色</Button></div>
          </div>
          <p className="dim">读取角色会登录游戏，可能让同账号的游戏客户端下线。</p>
        </section>
        <section id="account-add-phone" hidden>
          <p id="phone-step" className="sr-only" role="status">登录验证 → 选择区服和角色 → 保存并切换</p>
          <div className="phone-layout">
            <div id="phone-flow">
              <div id="phone-entry">
                <div className="config-subtabs phone-tabs" role="tablist" aria-label="APP 登录方式">
                  <button type="button" id="phone-password-tab" role="tab" aria-selected="true" aria-controls="phone-password-panel">账号密码</button>
                  <button type="button" id="phone-sms-tab" role="tab" aria-selected="false" aria-controls="phone-sms-panel" tabIndex={-1}>短信验证码</button>
                </div>
                <form id="phone-password-panel" className="phone-form" role="tabpanel" aria-labelledby="phone-password-tab" noValidate>
                  <div className="choice-field"><label htmlFor="phone-account">APP 账号或绑定手机号</label><Input id="phone-account" name="username" placeholder="输入益世界账号或手机号" autoComplete="username" aria-describedby="phone-hint" /></div>
                  <div className="choice-field"><label htmlFor="phone-password">APP 登录密码</label><div className="phone-input-action"><Input id="phone-password" name="password" type="password" placeholder="输入 APP 的登录密码" autoComplete="current-password" aria-describedby="phone-password-help phone-hint" /><Button id="phone-password-toggle" type="button" variant="outline" aria-label="显示密码" aria-pressed="false">显示</Button></div><p id="phone-password-help" className="dim">忘记密码可切换短信验证码，或在游戏 APP 中找回。</p></div>
                  <Button id="phone-login" type="submit">登录并读取角色</Button>
                </form>
                <form id="phone-sms-panel" className="phone-form" role="tabpanel" aria-labelledby="phone-sms-tab" noValidate hidden>
                  <div className="choice-field"><label htmlFor="phone-number">APP 绑定手机号</label><Input id="phone-number" name="tel" type="tel" placeholder="输入 11 位大陆手机号" inputMode="tel" autoComplete="tel-national" aria-describedby="phone-sms-help phone-hint" /></div>
                  <div className="choice-field"><label htmlFor="phone-code">短信验证码</label><div className="phone-input-action"><Input id="phone-code" name="code" placeholder="输入收到的验证码" inputMode="numeric" autoComplete="one-time-code" aria-describedby="phone-sms-help phone-hint" /><Button id="phone-send-code" type="button" variant="outline">获取验证码</Button></div><p id="phone-sms-help" className="dim">先获取验证码，再填写短信中的验证码登录。</p></div>
                  <Button id="phone-sms-login" type="submit">验证并读取角色</Button>
                </form>
              </div>
              <p id="phone-hint" className="phone-feedback" role="status" aria-live="polite" aria-atomic="true" />
              <section id="phone-preview" aria-labelledby="phone-preview-title" hidden>
                <h3 id="phone-preview-title" tabIndex={-1}>选择区服和游戏角色</h3>
                <div id="phone-result" />
                <p id="phone-selection" className="dim" role="status">请选择要使用的角色。</p>
                <p id="phone-expiry" className="dim" />
                <div className="bar"><Button id="phone-save" type="button" disabled>保存所选角色</Button><Button id="phone-roles-retry" type="button" variant="outline" hidden>重试读取失败的账号</Button><Button id="phone-back" type="button" variant="outline">返回修改</Button></div>
              </section>
              <section id="phone-success" aria-labelledby="phone-success-title" hidden>
                <h3 id="phone-success-title" tabIndex={-1}>账号已保存</h3>
                <p id="phone-saved-account" />
                <p id="phone-success-next" className="dim">账号已保存，尚未开始挂机。可先在「挂机配置」设置任务，再点击账号卡片或页头的「开始挂机」。</p>
                <Button id="phone-add-another" type="button" variant="outline">添加其他 APP 账号</Button>
              </section>
            </div>
            <aside className="phone-help" aria-label="APP 登录准备">
              <p id="phone-device-status" className="dim" role="status">正在检查本机设备档案…</p>
              <details id="phone-device-details">
                <summary>高级选项 · 导入设备档案</summary>
                <p className="dim">已有 APP 设备档案可在此导入，用于兼容性排查。</p>
                <p className="dim">档案需包含 di 和 deviceCode，oi 可自动补全。保存后会在后续登录中复用。</p>
                <div className="choice-field"><label htmlFor="phone-device-file">导入设备档案 JSON</label><Input id="phone-device-file" type="file" accept=".json,application/json" /></div>
                <p id="phone-device-path" className="dim" />
                <Button id="phone-device-refresh" type="button" variant="outline" size="sm">重新检查</Button>
              </details>
              <p id="phone-device-hint" className="phone-feedback" role="status" aria-live="polite" />
              <p className="dim">密码和验证码仅用于本次验证。读取角色时会登录游戏，可能让同账号的游戏客户端下线。</p>
            </aside>
          </div>
        </section>
        <section id="account-add-capture" hidden>
          <div className="bar"><Button id="cap-start" type="button" hidden>开始读取微信账号</Button><Button id="cap-douyin" type="button" hidden>开始读取抖音账号</Button><Button id="cap-stop" type="button" variant="outline" hidden>停止读取</Button><Button id="cap-recover" type="button" variant="outline" hidden>恢复上次采集残留</Button></div>
          <p id="cap-hint" className="phone-feedback" role="status" aria-live="polite" />
          <div id="cap-box" />
        </section>
      </div>
      <DialogFooter className="account-add-footer"><Button id="account-add-done" type="button" hidden>完成</Button><Button id="account-add-back" type="button" variant="outline" hidden>返回</Button></DialogFooter>
    </dialog>
  </div>)
}

// Client-rendered page; its bundle is loaded when the tab is first opened.

export function guildPage() {
  return renderToStaticMarkup(<div className="grid gap-3">
    <Card>
      <CardHeader>
        <CardTitle>联盟求助与单次互助</CardTitle>
        <p className="dim guild-page-intro">领取已有援助会增加库存；赠送会扣除物料。下方单次任务与「联盟配置」中的常驻策略独立，保存预设不会启动。</p>
        <CardAction className="row-span-1 self-center"><Button id="guild-refresh" variant="outline" size="sm">刷新求助</Button></CardAction>
      </CardHeader>
      <CardContent><div id="guild-aid-view" className="progression-view" /></CardContent>
    </Card>
    <Card className="gap-3 max-md:gap-3">
      <CardHeader>
        <CardTitle className="title-with-help">联盟科技<HelpTip title="联盟科技">等级上限随赛季阶段开放。选择一项科技可设置目标等级，确认费用后逐级升级。</HelpTip></CardTitle>
        <CardAction className="row-span-1 self-center"><Button id="guild-tech-refresh" variant="outline" size="sm">刷新科技</Button></CardAction>
      </CardHeader>
      <CardContent><div id="guild-tech-view" aria-live="polite" /></CardContent>
    </Card>
  </div>)
}
