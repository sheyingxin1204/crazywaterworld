import assert from 'node:assert/strict';
import {buildResourceProtection} from '../src/resource-protection-model.mjs';
import {defaultSettings} from '../src/automation-settings.mjs';
import {automationControlView} from '../src/automation-controls.mjs';
const settings=defaultSettings();settings.gold.enabled=true;settings.loop.dailies=true;settings.resources.allowDiamonds=false;settings.resources.diamondDailyLimit=0;settings.schedule.ticketRecruit=true;settings.schedule.seasonChest=true;settings.schedule.vipDailyGift=true;settings.guildFort.dailyLimit=0;settings.cityWar.nativeCommissionLimit=-1;settings.fleetSpeed.fleets[0].march=true;
const controls=automationControlView(settings);controls.find(c=>c.key==='gold.enabled').observation={text:'游戏今日付费累计 3 次（含手动），来源以原记录为准'};
const input={settings,controls,usage:{day:'2026-12-16',counters:{diamonds:12}},pendingUsage:{diamonds:20}};
const before=structuredClone(input),groups=buildResourceProtection(input),kind=id=>groups.find(group=>group.id===id);
assert.equal(groups.length,9);assert.match(kind('diamonds').status,/权限已关闭/);assert.match(kind('diamonds').usage,/已计入 12 钻石/);assert.match(kind('diamonds').usage,/待确认记录 20 钻石/);assert.match(kind('diamonds').usage,/不要.*相加/);assert.match(kind('diamonds').usage,/不等于游戏今日累计/);
assert(kind('diamonds').items.find(item=>item.key==='gold.enabled').selected);assert.match(kind('diamonds').items.find(item=>item.key==='gold.enabled').progress,/含手动/);
assert.match(kind('diamonds').parameters.find(parameter=>parameter.key==='resources.diamondDailyLimit').value,/0 表示禁止自动花钻/);
assert.match(kind('petrol').parameters.find(parameter=>parameter.key==='cityWar.nativeCommissionLimit').value,/-1.*VIP.*不表示无限消费/);
assert.match(kind('materials').parameters.find(parameter=>parameter.key==='guildFort.dailyLimit').value,/0 表示不额外限制/);
assert(kind('diamonds').items.find(item=>item.key==='fleetSpeed.fleets.0.march').selected);assert.match(kind('diamonds').items.find(item=>item.key==='fleetSpeed.fleets.0.march').note,/未参与/);
assert(kind('unknown').items.some(item=>item.key==='schedule.vipDailyGift'&&item.selected));assert(!kind('unknown').items.some(item=>item.key==='dailies.enabled'));assert.match(kind('keys').note,/每箱使用 3 把/);
const draft=buildResourceProtection({...input,choices:{'resources.allowDiamonds':true,'schedule.ticketRecruit':false}});assert.match(draft[0].status,/每日预算为 0/);assert(!draft.find(g=>g.id==='tickets').items.find(item=>item.key==='schedule.ticketRecruit').selected);assert.deepEqual(input,before,'模型只读，不修改配置、目录或账本');
for(const usage of [undefined,{day:'2026-12-16',counters:{diamonds:-1}},{day:'2026-12-16',counters:{diamonds:Number.MAX_SAFE_INTEGER+1}}]){const [group]=buildResourceProtection({settings:{},controls:[],usage});assert.match(group.status,/未能确认/);assert.match(group.usage,/账本未能确认/);assert(!group.usage.includes('已计入 0'));}
const embedded=new Function('return ('+buildResourceProtection.toString()+')')();assert.deepEqual(embedded(input),groups,'原编辑器与 React 资源页使用同一模型');
console.log('资源保护模型通过：9 类入口、只读草稿、零值与负一、逐队加速、未知用量及原记录口径');
