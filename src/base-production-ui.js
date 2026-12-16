// 基地设施筛选和只读详情。沿用现有生产队列、配方、库存及策略入口。
let baseProductionOwner = null, baseProductionFilter = 'all';
bindConsoleSlice('baseProduction', { baseProductionOwner, baseProductionFilter }, state => {
  baseProductionOwner = state.baseProductionOwner;
  baseProductionFilter = state.baseProductionFilter;
});
const baseProductionFilters = [['all','全部设施'],['ready','预计可收取'],['making','生产中'],['idle','空闲'],['waiting','排队或施工'],['needs','缺少条件'],['unknown','待同步']];
let baseDetailTarget = null, baseDetailTrigger = null, baseDetailSignature = '';

function baseMaterialShortage(factory, recipes, stock) {
  const inventory = new Map((stock || []).map(item => [item.id, item]));
  return (factory.plannedJobs || []).some(job => (recipes.get(job.productId)?.inputs || []).some(input => {
    const owned = inventory.get(input.id)?.num;
    return Number.isSafeInteger(input.num) && input.num > 0 && Number.isSafeInteger(owned) && owned >= 0 && owned < input.num;
  }));
}
function baseFacilityStates(kind, facility, recipes, stock) {
  const states = new Set(), now = (Date.now() + orderClockOffset) / 1000;
  if (kind === 'factory') {
    if (facility.queueKnown === false || !Array.isArray(facility.jobs)) states.add('unknown');
    else if (!facility.jobs.length) states.add('idle');
    else for (const job of facility.jobs) {
      states.add(job.finishTime > now ? 'making' : job.finishTime > 0 ? 'ready' : 'waiting');
      if (!job.productId) states.add('unknown');
    }
    if (baseMaterialShortage(facility, recipes, stock)) states.add('needs');
    if ((facility.plannedJobs || []).some(job=>!job.productId || !recipes.has(job.productId))) states.add('unknown');
  } else {
    if (facility.productId && facility.ripeTime > 0) states.add(facility.ripeTime > now ? 'making' : 'ready');
    else if (facility.productId) states.add('unknown');
    else if (facility.state === 'idle') states.add('idle');
    else if (facility.state === 'building') states.add('waiting');
    else if (facility.state === 'unbuilt') states.add('needs');
    else states.add('unknown');
  }
  return [...states];
}
function applyBaseProductionFilter() {
  const root = $('world-factories');
  for (const row of root.querySelectorAll('[data-base-states]')) {
    const matches = baseProductionFilter === 'all' || row.dataset.baseStates.split(' ').includes(baseProductionFilter);
    row.hidden = !matches || row.dataset.baseDetailExpanded === 'false';
  }
  for (const button of $('base-summary').querySelectorAll('[data-base-filter]')) {
    button.setAttribute('aria-pressed', String(button.dataset.baseFilter === baseProductionFilter));
  }
  for (const button of root.querySelectorAll('[data-factory-bulk]')) button.refreshFactoryFilter?.();
  const matched = root.querySelectorAll('[data-base-facility]').length && [...root.querySelectorAll('[data-base-facility]')].some(row => !row.hidden);
  const empty = $('base-production-empty');
  empty.hidden = !!matched;
  empty.textContent = baseProductionFilter === 'all' ? '暂无已同步的工厂或农田。' : '没有符合当前筛选的工厂或农田，可切换到「全部设施」。';
}
function updateBaseProductionStates() {
  const cached=$('base-summary').baseProductionSnapshot;
  if(!cached || cached.account!==current)return;
  const {data,recipes}=cached,states=new Map();
  for(const factory of data.factories || [])states.set('factory:'+factory.buildingId,baseFacilityStates('factory',factory,recipes,data.stock));
  for(const farm of data.farms || [])states.set('farm:'+farm.plot,baseFacilityStates('farm',farm,recipes,data.stock));
  for(const row of $('world-factories').querySelectorAll('[data-base-states]')) {
    const value=states.get(row.dataset.baseFacility || row.dataset.baseParent);
    if(value)row.dataset.baseStates=value.join(' ');
  }
  for(const button of $('base-summary').querySelectorAll('[data-base-filter]')) {
    const key=button.dataset.baseFilter,count=key==='all'?states.size:[...states.values()].filter(value=>value.includes(key)).length;
    button.querySelector('strong').textContent=String(count);
  }
  applyBaseProductionFilter();
  const status=$('base-production-body').querySelector('[data-base-facility-status]');
  const selected=baseDetailTarget&&states.get(baseDetailTarget.kind+':'+baseDetailTarget.id);
  if(status&&selected)status.textContent='等级 '+status.dataset.level+' · '+baseProductionFilters.filter(([key])=>selected.includes(key)).map(([,label])=>label).join('、');
}
function renderBaseProductionSummary(data, recipes) {
  if (baseProductionOwner !== current) {
    patchConsoleSlice('baseProduction', { baseProductionOwner: current, baseProductionFilter: 'all' });
    closeBaseProductionDetail(false);
  }
  const facilities = [...(data.factories || []).map(item => ['factory',item]), ...(data.farms || []).map(item => ['farm',item])];
  const counts = new Map(baseProductionFilters.map(([key]) => [key, 0]));
  counts.set('all', facilities.length);
  for (const [kind, facility] of facilities) for (const state of baseFacilityStates(kind, facility, recipes, data.stock)) counts.set(state, counts.get(state) + 1);
  const summary = clear($('base-summary'));
  summary.baseProductionSnapshot={account:current,data,recipes};
  for (const [key, label] of baseProductionFilters) {
    const button = el('button','base-state-filter');button.type = 'button';button.dataset.baseFilter = key;
    button.append(el('span',null,label),el('strong',null,String(counts.get(key))));
    button.onclick = () => {setConsoleValue('baseProduction','baseProductionFilter',key);applyBaseProductionFilter();};
    summary.appendChild(button);
  }
  $('base-production-note').textContent = '工厂 '+(data.factories?.length ?? '待同步')+' · 农田 '+(data.farms?.length ?? '待同步')+' · 居民订单 '+(data.orders?.length ?? '待同步')+'。按设施统计，同一设施可匹配多个状态。收取时间为预计，完成结果以游戏回读为准。';
  applyBaseProductionFilter();
  if (baseDetailTarget) paintBaseProductionDetail(data);
  productionControlsUpdated();
}
function resetBaseProductionView() {
  resetProductionControls();
  patchConsoleSlice('baseProduction', { baseProductionOwner: null, baseProductionFilter: 'all' });
  closeBaseProductionDetail(false);
  clear($('base-summary'));$('base-summary').baseProductionSnapshot=null;$('base-production-note').textContent='';$('base-production-empty').hidden=true;
}
function baseProductionReadFailed() {
  productionControlsReadFailed();
  if(!baseDetailTarget || baseDetailTarget.account!==current || !$('base-production-dialog').open)return;
  const data=$('base-summary').baseProductionSnapshot?.data;
  $('base-production-time').textContent='刷新失败，仍显示上次快照'+(Number.isFinite(data?.serverNow)?'（'+when(data.serverNow)+'）':'')+'。请先核对控制台连接。';
}
function baseMaterialSources(input, stock) {
  const source = el('details','base-material-sources');
  source.appendChild(el('summary',null,input.name || input.id));
  const sources = stock?.sources?.filter(value => typeof value === 'string' && value.trim()) || [];
  source.appendChild(el('p','dim',sources.length ? '已知来源：'+sources.join('、') : '该物品的来源尚未同步。可展开产物配方或查看排产入口。'));
  return source;
}
function baseMaterialDetails(facility, kind, data, recipes) {
  const section=el('section','base-material-details');section.appendChild(el('h3',null,'原料与库存'));
  section.appendChild(el('p','dim','按每批配方核对当前库存；预留量和可用量未提供，库存不代表可全部使用。已投产的用料不会在此再次扣除。'));
  const products=kind==='factory' ? [...(facility.jobs || []),...(facility.plannedJobs || [])] : [{productId:facility.productId,name:facility.productName}];
  const unique=new Map(products.filter(job=>job.productId).map(job=>[job.productId,job]));
  const inventory=new Map((data.stock || []).map(item=>[item.id,item]));
  if (!unique.size) section.appendChild(el('p','dim','当前没有已同步的产物，选择产物后才能查看配方。'));
  for (const [id, job] of unique) {
    const recipe=recipes.get(id),group=el('div','base-product-materials');
    group.appendChild(el('h4',null,job.name || job.productName || id));
    if (!recipe?.inputs?.length) group.appendChild(el('p','dim','原料配方未提供，暂不能核对用量。'));
    else {
      const rows=recipe.inputs.map(input=>{
        const item=inventory.get(input.id),known=Number.isSafeInteger(item?.num)&&item.num>=0,quantity=Number.isSafeInteger(input.num)&&input.num>0;
        return [baseMaterialSources(input,item),quantity?fmt(input.num):'未同步',known?fmt(item.num):'未同步',known&&quantity?fmt(Math.max(0,input.num-item.num)):'未核实'];
      });
      const materials=table(['原料与来源','每批用量','当前库存','按库存仍缺'],rows,'sea-records');
      materials.classList.add('base-material-table');group.appendChild(materials);
      group.appendChild(planMaterialList([{id,name:job.name || job.productName || id,num:recipe.output || 1}],recipes));
    }
    section.appendChild(group);
  }
  return section;
}
function paintBaseProductionDetail(data) {
  const target=baseDetailTarget,dialog=$('base-production-dialog');
  if(!target || target.account!==current || !dialog.open) return;
  const facility=(target.kind==='factory'?data.factories:data.farms)?.find(item=>(target.kind==='factory'?item.buildingId:item.plot)===target.id);
  if(!facility){closeBaseProductionDetail(false);return;}
  const name=facility.displayName || target.id,recipes=new Map((data.recipes || []).map(recipe=>[recipe.productId,recipe]));
  $('base-production-title').textContent=name+' · 生产详情';
  const account=accounts.find(row=>row.id===target.account);
  $('base-production-scope').textContent=(account?.label || account?.lastSeen?.nickname || account?.title || '当前账号')+' · '+(account?.lastSeen?.worldName || account?.loginWorldName || '区服待同步');
  $('base-production-time').textContent='数据快照 '+(Number.isFinite(data.serverNow)?when(data.serverNow):'时间未提供')+' · 预计时间依据服务器时钟，完成结果需回读确认';
  const relatedPlan=(data.plan??[]).filter(step=>step.body?.buildingId===target.id);
  const signature=JSON.stringify([facility,data.stock,data.recipes,relatedPlan]);
  if(signature===baseDetailSignature) return;
  baseDetailSignature=signature;
  const body=$('base-production-body'),top=body.scrollTop;clear(body);
  const states=baseFacilityStates(target.kind,facility,recipes,data.stock),labels=baseProductionFilters.filter(([key])=>states.includes(key)).map(([,label])=>label);
  const status=el('p','base-production-status','等级 '+(facility.level ?? '待同步')+' · '+labels.join('、'));
  status.dataset.baseFacilityStatus='';status.dataset.level=String(facility.level ?? '待同步');body.appendChild(status);
  body.appendChild(el('p','dim','设置来源：高级配置 → 基地 → '+(target.kind==='factory'?'工厂':'农田')+'；调整自动策略不会立即执行。'));
  if(target.kind==='factory') {
    body.appendChild(el('p','dim','游戏原生自动生产：'+(facility.autoEnabled==null?'未同步':facility.autoEnabled?'已开启':'未开启')+(facility.auto?' · '+facility.auto:'')));
    const knownCapacity=Number.isSafeInteger(facility.capacity)&&facility.capacity>0;body.appendChild(el('p','dim','游戏队列：'+(Array.isArray(facility.jobs)&&facility.queueKnown!==false?facility.jobs.length:'未同步')+' / '+(knownCapacity?facility.capacity:'容量未提供')+(knownCapacity&&facility.jobs?.length>=facility.capacity?'，队列已满，新任务需等待空位':'')));
    body.append(factoryProductionQueue(facility,recipes,data.accelerators),factoryPlannedProduction(facility,recipes));
    if(states.includes('needs')) body.appendChild(el('p','base-production-condition','计划中的部分产物按一批配方对照当前库存仍有缺口。上游产出与预留尚需核对，可到排产入口查看。'));
    if(states.includes('unknown')) body.appendChild(el('p','base-production-condition','队列、产物或配方未完整同步，不能据此判断条件已满足或已完成。'));
  } else {
    body.appendChild(el('p',null,facility.productName || facility.productId || '尚未播种'));
    if(facility.productId && facility.ripeTime>0) body.appendChild(worldProductionTimer(facility.ripeTime,'预计已成熟，等待游戏确认','生长中 · 剩余 '));
    if(facility.state==='idle'&&!facility.productId)body.appendChild(el('p','base-production-condition','当前未播种。自动播种还需满足原作物、种子与地块设置；本次条件记录见施工与条件。'));
    if(facility.status)body.appendChild(el('p','dim','游戏状态：'+facility.status));
    if(facility.state==='unbuilt')body.appendChild(el('p','base-production-condition','农田尚未建成，需先核对建筑条件。'));
    if(facility.state==='building')body.appendChild(el('p','dim','当前仍在施工，播种条件尚未满足。'));
  }
  const plan=el('section','base-facility-plan');plan.append(el('h3','','本次对应规划'),el('p','dim','按真实设施标识匹配原规划候选；列出不代表已执行，仍受原开关和游戏条件约束。'));
  if(relatedPlan.length){const list=el('ul');for(const step of relatedPlan)list.append(el('li','',step.label||'原规划未提供动作名称'));plan.append(list);}else plan.append(el('p','dim','本次未列出该设施的候选动作，逐设施原因未提供。'));
  const reasons=smallButton('查看本次整体条件');reasons.onclick=()=>{if(target.account!==current)return;closeBaseProductionDetail(false);$('production-conditions').scrollIntoView({block:'start'});$('production-state-refresh').focus({preventScroll:true});};plan.append(reasons);body.append(plan);
  body.appendChild(baseMaterialDetails(facility,target.kind,data,recipes));
  body.scrollTop=top;
}
function openBaseProductionDetail(kind, facility, data, trigger) {
  const account=current;
  if(!account) return;
  baseDetailTarget={account,kind,id:kind==='factory'?facility.buildingId:facility.plot};
  baseDetailTrigger=trigger;baseDetailSignature='';
  $('base-production-dialog').showModal();$('base-production-body').scrollTop=0;
  paintBaseProductionDetail(data);$('base-production-close').focus();
}
function closeBaseProductionDetail(restoreFocus=true) {
  const target=baseDetailTarget,trigger=baseDetailTrigger;
  baseDetailTarget=null;baseDetailTrigger=null;baseDetailSignature='';
  if($('base-production-dialog').open)$('base-production-dialog').close();
  if(!restoreFocus || !target || target.account!==current)return;
  const fallback=[...$('world-factories').querySelectorAll('[data-base-detail]')].find(button=>button.dataset.baseDetail===target.kind+':'+target.id);
  const focus=trigger?.isConnected&&trigger.getClientRects().length?trigger:fallback?.getClientRects().length?fallback:$('base-summary').querySelector('[aria-pressed=true]');
  focus?.focus({preventScroll:true});
}
$('base-production-close').onclick=()=>closeBaseProductionDetail();
$('base-production-dialog').oncancel=event=>{event.preventDefault();closeBaseProductionDetail();};
$('base-production-dialog').onclose=()=>{if(!$('base-production-dialog').open&&baseDetailTarget)closeBaseProductionDetail();};
$('base-production-settings').onclick=()=>{
  const target=baseDetailTarget;if(!target || target.account!==current)return;
  closeBaseProductionDetail(false);
  $('home-root').dispatchEvent(new CustomEvent('home-setting',{detail:{account:target.account,key:target.kind==='factory'?'factory.enabled':'farm.enabled'}}));
};
$('base-production-plan').onclick=()=>{
  if(!baseDetailTarget || baseDetailTarget.account!==current)return;
  closeBaseProductionDetail(false);
  $('production-plan-refresh').scrollIntoView({block:'center'});$('production-plan-refresh').focus({preventScroll:true});
};
consoleStore.subscribe((state,previous)=>{
  if(baseDetailTarget && (state.currentAccountId!==previous.currentAccountId || !state.accountsById[baseDetailTarget.account] || state.accountsById[baseDetailTarget.account].status?.paused))closeBaseProductionDetail(false);
});
