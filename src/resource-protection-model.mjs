/** @typedef {{key:string,label:string,selected:boolean,note:string,progress?:string}} ResourceItem */
/** @typedef {{key:string,label:string,value:string}} ResourceParameter */
/** @typedef {{id:string,title:string,note:string,status:string,items:ResourceItem[],parameters:ResourceParameter[],usage:string}} ResourceGroup */
/**
 * Shared read-only classification for the plan and the original editor's permission confirmation.
 * Names classify known entry points; they do not assert a quoted cost or that a module will execute.
 * @param {{settings:unknown,controls?:{key:string,label:string,fields?:string[],enabled?:boolean,gates?:string[],group?:string,observation?:{text?:string}}[],choices?:Record<string,boolean>,usage?:unknown,pendingUsage?:unknown}} input
 * @returns {ResourceGroup[]}
 */
export function buildResourceProtection(input) {
  const own=(value,key)=>value!==null&&typeof value==='object'&&Object.hasOwn(value,key);
  const read=key=>own(input.choices,key)?input.choices[key]:key.split('.').reduce((value,part)=>own(value,part)?value[part]:undefined,input.settings);
  const number=value=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
  const fmt=value=>new Intl.NumberFormat('zh-CN').format(value);
  const controls=new Map((input.controls||[]).map(control=>[control.key,control]));
  const selected=key=>{const control=controls.get(key),fields=control?.fields||[key];return fields.every(path=>typeof read(path)==='boolean')?fields.every(path=>read(path)===true):control?.enabled===true;};
  const definitions=[
    {id:'diamonds',title:'钻石',note:'权限、保留量与预算共同约束自动消费。已选模块仍须核对分项；手动操作沿用各页确认。',keys:['gold.enabled','trials.paid','schedule.shop','treasure.enabled','silicon.enabled','schedule.merchantTrade','schedule.weekOrderSubmit','guildShip.enabled','heroRaid.enabled'],fields:[
      ['resources.allowDiamonds','自动钻石消耗总开关',''],['resources.diamondDailyLimit','每日自动钻石预算','钻石','0 表示禁止自动花钻石'],['resources.diamondThreshold','钻石保留量','钻石','0 表示不额外保留钻石'],['gold.times','付费点金目标','次/天','0 表示不自动付费点金'],['trials.dailyDiamondBudget','试炼每日钻石预算','钻石','0 表示禁止本项花钻'],['trials.maxSingleCost','试炼单次费用上限','钻石','0 表示不允许单次花钻'],['treasure.dailyDiamondLimit','巨轮去程加速预算','钻石','0 表示禁止该项花钻'],['treasure.returnDailyDiamondLimit','巨轮回程加速预算','钻石','0 表示禁止该项花钻']]},
    {id:'accelerators',title:'加速器、指南与商会指针',note:'这些道具分别消耗，不能合并成一个数量。普通加速器共用保留量，指南和指针各自受原限制控制。',keys:['building.speedUp','factory.speedUp','farm.enabled','museum.enabled','schedule.merchantTrade'],fields:[
      ['resources.keepAccelerators','普通加速器保留量','个','0 表示不保留加速器'],['farm.speedUp','农田自动加速',''],['museum.useGuide','允许使用探险指南',''],['museum.dailyGuideLimit','每日指南上限','本','0 表示不使用指南'],['merchant.autoSpeedUp','允许使用商会指针',''],['merchant.dailyPointerLimit','每日指针上限','根','0 表示不使用指针'],['merchant.keepPointers','指针保留量','根','0 表示不保留指针']]},
    {id:'tickets',title:'招募券、转盘币与活动代币',note:'零钻石不等于零消耗。招募券、周转盘币和活动道具按原活动规则分别使用，不自动补券。',keys:['schedule.ticketRecruit','schedule.weekLotterySpin','schedule.compassSpin','heroRaid.enabled'],fields:[['schedule.ticketRecruit','使用英雄招募券',''],['schedule.weekLotterySpin','使用周转盘币','']]},
    {id:'keys',title:'钥匙与赛季宝箱',note:'赛季宝箱每箱使用 3 把赛季钥匙；潜水开箱是另一项设置。钥匙不足时不能把操作当成免费领取。',keys:['schedule.seasonChest','gather.enabled'],fields:[['schedule.seasonChest','赛季宝箱用钥匙开启',''],['gather.keyOpen','允许潜水钥匙开箱','']]},
    {id:'materials',title:'材料、金币与养成资源',note:'建造、生产、交货、养成、探宝和捐赠可能使用不同材料或货币。此处展示已有保留和授权，库存及订单占用仍须游戏回读。',keys:['building.build','building.upgrade','building.supply','factory.produce','farm.enabled','resident.enabled','cargo.enabled','events.enabled','heroes.enabled','antique.enabled','forge.enabled','pet.enabled','museum.runEnabled','alliance.enabled','guildFort.enabled','guildShip.enabled','schedule.weekOrderSubmit','schedule.merchantTrade','radar.enabled','gather.upgradeFishing','gather.upgradeDiving','gather.upgradeSalvage'],fields:[
      ['heroes.keepExp','英雄经验保留量','经验','0 表示不保留英雄经验'],['heroes.universal','英雄升星允许万能碎片',''],['antique.universal','藏品升星允许万能碎片',''],['pet.universal','培育允许万能基因',''],['forge.universal','锻造允许万能材料',''],['forge.universalReserve','万能锻造材料保留量','每种','0 表示不额外保留'],['alliance.stockReserve','自动互助赠送后保留','件','0 表示不额外设置本项保留量'],['guildFort.reserve','工事捐赠后保留','件','0 表示不额外设置本项保留量'],['guildFort.dailyLimit','每日工事捐赠上限','次','0 表示不额外限制，仍遵守游戏上限']]},
    {id:'petrol',title:'汽油与舰队出征',note:'出征及普通维修按原任务核对实际汽油、完整报价与舰队状态。原接口没有可展示的统一汽油日限。',keys:['treasure.enabled','worldBoss.enabled','pirateHunt.enabled','cityWar.enabled','radar.enabled','radar.repairIdle','silicon.enabled','resourceFields.enabled'],fields:[['cityWar.autoRepair','城战耐久不足时普通维修',''],['cityWar.nativeCommissionLimit','城战原生委任次数','次','0 表示立即关闭原生委任','-1 表示等待服务器 VIP 额度用尽后接管，不表示无限消费']]},
    {id:'purchases',title:'购买与付费补齐',note:'折扣店、走商、补料和升级分别核对货币、筛选与上限。购买权限不代表物品免费，也不会替你开启对应模块。',keys:['schedule.shop','schedule.merchantTrade','schedule.weekOrderSubmit','guildShip.enabled'],fields:[['merchant.autoBuyPointers','允许购买缺少的指针',''],['merchant.pointerDailyDiamondLimit','买指针每日钻石预算','钻石','0 表示禁止该项花钻'],['merchant.autoUpgrade','允许自动升级商船',''],['merchant.upgradeDailyDiamondLimit','商船升级每日钻石预算','钻石','0 表示禁止该项花钻'],['weekOrder.allowDiamonds','周订单允许花钻补齐','']]},
    {id:'ads',title:'广告与免广告次数',note:'广告或免广告权益按角色资格、剩余次数与等待规则判断，和无条件领奖分开。这里不估算剩余次数。',keys:['trials.ads','schedule.compassAdGift','schedule.heroAdRecruit','schedule.antiqueAdRecruit','schedule.adShop','schedule.afkAd','schedule.adSpeedUpProduce','schedule.adSpeedUpBuilding','schedule.adSpeedUpMuseum'],fields:[]},
  ];
  const matched=new Set(definitions.flatMap(group=>group.keys));
  /** @type {ResourceGroup[]} */
  const groups=definitions.map(definition=>{
    const items=definition.keys.filter(key=>controls.has(key)||typeof read(key)==='boolean').map(key=>{
      const control=controls.get(key),on=selected(key);
      const gates=(control?.gates||[]).filter(gate=>read(gate)!==true).map(gate=>controls.get(gate)?.label||'上级开关');
      return {key,label:control?.label||'当前目录未提供名称的已保存项目',selected:on,
        note:!control?'当前目录暂未提供此项目，保留原设置；请在原页面核对。':gates.length?'还需核对'+gates.join('、'):'模块或分项的选择状态；具体消耗须核对原设置。',progress:control?.observation?.text};
    });
    const parameters=definition.fields.filter(([key])=>read(key)!==undefined).map(([key,label,unit,zero,negativeOne])=>{
      const value=read(key);
      const text=typeof value==='boolean'?(value?'已选':'未选'):typeof value==='number'&&Number.isSafeInteger(value)?fmt(value)+(unit?' '+unit:'')+(value===0&&zero?' · '+zero:value===-1&&negativeOne?' · '+negativeOne:''):'未能确认';
      return {key,label,value:text};
    });
    let status='无统一总权限；按各项规则判断';
    if(definition.id==='diamonds')status=read('resources.allowDiamonds')===false?'自动钻石权限已关闭':read('resources.allowDiamonds')===true?(read('resources.diamondDailyLimit')===0?'权限已选，但每日预算为 0':'自动钻石权限已允许，仍受各项限制'):'钻石权限未能确认';
    let usage='原接口未提供这一类资源的统一用量；未提供不代表零消耗。';
    if(definition.id==='diamonds'){
      const usageData=input.usage,counters=own(usageData,'counters')?usageData.counters:null;
      const valid=counters&&typeof counters==='object'&&!Array.isArray(counters)&&Object.values(counters).every(number);
      const day=own(usageData,'day')&&typeof usageData.day==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(usageData.day)?usageData.day:null;
      usage=valid&&day?'本工具账本 '+day+' 已计入 '+fmt(counters.diamonds??0)+' 钻石。':'本工具钻石账本未能确认。';
      const pending=input.pendingUsage;
      if(pending&&typeof pending==='object'&&!Array.isArray(pending)&&Object.values(pending).every(number))usage+='待确认记录 '+fmt(pending.diamonds??0)+' 钻石，可能含跨日；不要和今日已计入数相加。';
      else usage+='待确认用量未提供。';
      usage+=' 账本不等于游戏今日累计或手动消费。';
    }
    return {id:definition.id,title:definition.title,note:definition.note,status,items,parameters,usage};
  });
  const diamondGroup=groups.find(group=>group.id==='diamonds');
  const fleets=read('fleetSpeed.fleets');
  if(diamondGroup&&Array.isArray(fleets))fleets.forEach((fleet,index)=>{
    for(const mode of ['repair','march']){
      const key='fleetSpeed.fleets.'+index+'.'+mode,description=mode==='repair'?'维修':'派遣';
      const enabled=read(key);if(typeof enabled!=='boolean')continue;
      const fleetIds=read('cityWar.fleetIds');
      const participates=read('cityWar.enabled')===true&&Array.isArray(fleetIds)&&fleetIds.includes(fleet.id);
      diamondGroup.items.push({key,label:'舰队 '+(index+1)+' · '+description+'独立加速',selected:enabled,note:participates?'本队已参与城战；仍须核对钻石权限、时长和预算。':'城战未开启或本队未参与，保留已选参数。'});
      const budgetKey=key+'DailyDiamonds',budget=read(budgetKey);
      if(number(budget))diamondGroup.parameters.push({key:budgetKey,label:'舰队 '+(index+1)+' · '+description+'日预算',value:fmt(budget)+' 钻石'+(budget===0?' · 0 表示禁止该项花钻':'')});
    }
  });
  const verifiedFree=new Set(['dailies.claimTasks','dailies.claimDailyChest','dailies.claimWeeklyChest','dailies.claimGift']);
  const unknown=(input.controls||[]).filter(control=>control.group!=='总控制'&&!matched.has(control.key)&&!verifiedFree.has(control.key)&&!/^loop\./.test(control.key)&&control.key!=='resources.allowDiamonds'&&!/^(控制项|分组控制)/.test(control.observation?.text||''));
  const items=[...new Map(unknown.map(control=>[control.key,{key:control.key,label:control.label,selected:selected(control.key),note:'费用或副作用尚未完整分类，请核对原任务说明；不归入免费方案。'}])).values()];
  groups.push({id:'unknown',title:'其他待核对项目',note:'包括尚未完成费用核实的入口，不能因此判断它们一定收费或一定免费。',status:'费用与副作用待核对',items,parameters:[],usage:'没有可确认的统一用量。'});
  return groups;
}
