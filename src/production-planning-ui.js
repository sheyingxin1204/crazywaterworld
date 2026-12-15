let productionPlanOwner = null;
let productionPlanVersion = 0;
let productionPlanBusy = false;
let productionPlanContext = null;

bindConsoleSlice('productionPlan', { productionPlanOwner, productionPlanBusy, productionPlanContext }, state => {
  productionPlanOwner = state.productionPlanOwner;
  productionPlanBusy = state.productionPlanBusy;
  productionPlanContext = state.productionPlanContext;
});

function resetProductionPlan() {
  productionPlanVersion++;
  setConsoleValue('productionPlan', 'productionPlanOwner', null);
  setConsoleValue('productionPlan', 'productionPlanBusy', false);
  setConsoleValue('productionPlan','productionPlanContext',null);
  clear($('production-plan-result'));$('production-plan-result').dataset.pending='false';
  $('production-plan-stale').hidden=true;
  $('production-plan-status').textContent = '';
}

function productionPlanTime(value) {
  if (!Number.isFinite(value)) return '时间待定';
  return new Date(value * 1000).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  });
}

function productionPlanDuration(value) {
  if (!Number.isFinite(value)) return '待确认';
  const seconds = Math.max(0, Math.ceil(value));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  return (hours ? hours + '小时' : '') + (minutes ? minutes + '分' : '') + seconds % 60 + '秒';
}

function productionPlanSummary(data) {
  const orders = data.orders || [];
  const note = text => el('p', 'production-plan-summary', text);
  if (orders.length && orders.every(order => order.skipped)) return note('本次需求均已跳过，请检查下方的工厂条件。');
  if (data.status === 'optimal' && Array.isArray(data.orders) && !orders.length) return note('当前没有需要备料的需求。');
  if (Number.isFinite(data.completionAt)) {
    const subject = ['feasible-orders', 'feasible-demands'].includes(data.scope) ? '参与排产的需求' : '全部需求';
    if (data.upperBound === 0) return note(subject + '现在即可备齐。');
    const summary = note('');
    summary.appendChild(el('span', null, subject + '预计备齐'));
    summary.appendChild(el('strong', null, productionPlanTime(data.completionAt)));
    if (Number.isFinite(data.upperBound)) summary.appendChild(el('span', 'dim', '约需 ' + productionPlanDuration(data.upperBound)));
    return summary;
  }
  if (data.missingReads?.length) {
    const reasons = data.missingReads.map(reason => reason.replace(/^[a-zA-Z]\w*(?: · |$)/, '')).filter(Boolean);
    const summary = note('生产数据还不完整，暂时无法预计备齐时间。');
    for (const reason of new Set(reasons)) summary.appendChild(el('span', null, reason));
    return summary;
  }
  if (data.status === 'infeasible') return note('按当前条件，无法备齐所有需求。');
  return note('暂时无法预计全部需求的备齐时间。');
}

const planMaterialViewport = globalThis.matchMedia?.('(max-width:768px)');
planMaterialViewport?.addEventListener('change', () => {
  for (const details of document.querySelectorAll('.plan-material-roots details[open]')) {
    if (details.isConnected && details.open) details.ontoggle?.();
  }
});
function planMaterialIngredients(item, recipe) {
  const batches = Number.isSafeInteger(item.num) && item.num >= 0 && Number.isFinite(recipe.output) && recipe.output > 0
    ? Math.ceil(item.num / recipe.output) : null;
  return (recipe.inputs || []).map(input => {
    const total = batches === null ? null : input.num * batches;
    return { ...input, num: Number.isSafeInteger(input.num) && input.num >= 0 && Number.isSafeInteger(total) ? total : null };
  });
}
function planMaterialNavigator(item, recipes, ancestors) {
  const root = el('div','plan-material-navigator'),bar=el('div','plan-material-nav-bar');
  const back=el('button','config-small-button','返回上一级');back.type='button';
  const crumbs=el('nav','plan-material-crumbs');crumbs.setAttribute('aria-label','原料层级');
  const list=el('div','plan-material-level');list.setAttribute('role','group');
  const note=el('p','dim','按整批配方换算用量，库存和预留需另行核对。');
  const path=[{item,ancestors,scrollTop:0,focusIndex:0,position:null}];
  bar.appendChild(back);root.appendChild(bar);root.appendChild(crumbs);root.appendChild(list);root.appendChild(note);
  let scrollHost=null;
  function getScrollHost() {
    if(scrollHost===window || scrollHost?.isConnected)return scrollHost;
    const dialog=root.closest('dialog[open]');
    if(!dialog)return scrollHost=window;
    for(let parent=root.parentElement;parent&&parent!==dialog;parent=parent.parentElement){
      const overflow=getComputedStyle(parent).overflowY;
      if((overflow==='auto'||overflow==='scroll')&&parent.scrollHeight>parent.clientHeight+1)return scrollHost=parent;
    }
    return scrollHost=dialog;
  }
  function fit(host) {
    const extra=root.offsetHeight-list.offsetHeight;
    const header=host===window&&document.querySelector('body > header'),position=header&&getComputedStyle(header).position;
    const offset=position==='sticky'||position==='fixed'?Math.max(0,header.getBoundingClientRect().bottom):0;
    const room=host===window?innerHeight-offset:host.clientHeight;
    list.style.maxHeight=Math.max(100,Math.min(innerHeight*.46,room-extra-24))+'px';
    return offset;
  }
  function reveal(frame,restore) {
    requestAnimationFrame(()=>{
      if(!root.isConnected || !root.getClientRects().length)return;
      const host=getScrollHost(),offset=fit(host);
      if(host===window){
        const top=restore&&Number.isFinite(frame.position)?frame.position:scrollY+root.getBoundingClientRect().top-offset-12;
        window.scrollTo({top,behavior:'instant'});
      }else{
        const top=restore&&Number.isFinite(frame.position)?frame.position:host.scrollTop+root.getBoundingClientRect().top-host.getBoundingClientRect().top-12;
        host.scrollTo({top,behavior:'instant'});
      }
    });
  }
  function render(restore=false) {
    const frame=path.at(-1),recipe=recipes.get(frame.item.id);
    back.disabled=path.length===1;clear(crumbs);clear(list);
    for(const [index,step]of path.entries()){
      const node=el(index===path.length-1?'span':'button',index===path.length-1?'material-current':'config-small-button',step.item.name||step.item.id);
      if(index===path.length-1)node.setAttribute('aria-current','page');
      else{node.type='button';node.onclick=()=>{path.length=index+1;render(true);};}
      crumbs.appendChild(node);
    }
    list.setAttribute('aria-label',planMaterialText(frame.item)+'的原料');
    const heading=el('p','plan-material-current',planMaterialText(frame.item));list.appendChild(heading);
    const children=planMaterialIngredients(frame.item,recipe),rows=[];
    for(const [index,input]of children.entries()){
      const childRecipe=recipes.get(input.id),cycle=[...frame.ancestors,frame.item.id].includes(input.id);
      const branch=childRecipe?.inputs?.length && childRecipe.output>0 && !cycle;
      const row=el(branch?'button':'div',branch?'plan-material-next':'plan-material-leaf');
      row.appendChild(el('span',null,input.name||input.id));
      row.appendChild(el('strong',null,Number.isSafeInteger(input.num)?'×'+fmt(input.num):'数量待核实'));
      if(branch){
        row.type='button';row.setAttribute('aria-label','展开'+(input.name||input.id)+'的原料');
        row.onclick=()=>{frame.scrollTop=list.scrollTop;frame.focusIndex=index;frame.position=getScrollHost()===window?scrollY:scrollHost.scrollTop;path.push({item:input,ancestors:[...frame.ancestors,frame.item.id],scrollTop:0,focusIndex:0,position:null});render();reveal(path.at(-1),false);back.focus({preventScroll:true});};
      }else row.appendChild(el('small','dim',cycle?'配方循环，停止展开':childRecipe?'未列出下一层原料':'没有可展开的配方'));
      rows.push(row);list.appendChild(row);
    }
    list.scrollTop=frame.scrollTop;
    if(restore){reveal(frame,true);if(rows[frame.focusIndex]?.tagName==='BUTTON')rows[frame.focusIndex].focus({preventScroll:true});}
  }
  back.onclick=()=>{if(path.length>1){path.pop();render(true);}};
  render();
  requestAnimationFrame(()=>{if(root.isConnected&&root.getClientRects().length)fit(getScrollHost());});
  return root;
}
function planMaterialText(item) {
  return (item.name || item.id) + (Number.isSafeInteger(item.num) ? ' ×' + item.num : ' 数量待定');
}

function planMaterialNode(item, recipes, ancestors, group) {
  const recipe = recipes.get(item.id);
  const branch = recipe?.inputs?.length && recipe.output > 0 && !ancestors.includes(item.id);
  const label = el(branch ? 'summary' : 'span', 'plan-material-label');
  if (item.icon) label.appendChild(iconEl(item.icon, 20, item.name || item.id));
  label.appendChild(el('span', null, planMaterialText(item)));
  const row = el('li');
  if (!branch) {
    row.appendChild(label);
    return row;
  }
  const details = el('details');
  let mode=null;
  if (group) details.name = group;
  details.appendChild(label);
  details.ontoggle = () => {
    if (!details.open) return;
    const next=planMaterialViewport?.matches?'mobile':'tree';
    if(details.children.length>1 && mode===next)return;
    while(details.children.length>1)details.lastElementChild.remove();
    mode=next;
    if(next==='mobile')details.appendChild(planMaterialNavigator(item,recipes,ancestors));
    else{
      const children=el('ul','plan-material-branches');
      for(const input of planMaterialIngredients(item,recipe))children.appendChild(planMaterialNode(input,recipes,[...ancestors,item.id]));
      details.appendChild(children);
    }
  };
  row.appendChild(details);
  return row;
}

function planMaterialList(items, recipes, group) {
  const tree = el('ul', 'plan-material-roots');
  for (const item of items) tree.appendChild(planMaterialNode(item, recipes, [], group));
  return tree;
}

function planDemandRow(order, index, recipes, snapshotTime) {
  const materials = el('div', 'plan-demand-materials');
  materials.appendChild(planMaterialList(order.requirements || [], recipes, 'production-plan-products-' + index));
  if (order.reason) materials.appendChild(el('p', 'plan-demand-reason', order.reason));
  let status;
  if (order.skipped) status = chip('waiting', '已跳过');
  else if (!Number.isFinite(order.completionAt) || order.reason) status = chip('unknown', '时间待定');
  else if (order.completionAt === snapshotTime) status = chip('ready', '现在可备齐');
  else status = el('span', 'plan-demand-eta', productionPlanTime(order.completionAt));
  return [el('strong', null, order.label || order.id), materials, status];
}

function productionInventorySignature(world) {
  return Array.isArray(world?.stock)?JSON.stringify(world.stock.map(item=>[item.id,item.num]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])))):null;
}
function productionPlanWorldUpdated(world) {
  if(productionPlanOwner!==current || !productionPlanContext || productionPlanContext.account!==current)return;
  const signature=productionInventorySignature(world);
  if(signature===null)return;
  const previous=productionPlanContext.inventory;
  if(previous!==null && previous!==signature){
    $('production-plan-stale').textContent='基地库存已变化，当前排产仍是上次快照。请重新生成后再参考时间与缺口。';
    $('production-plan-stale').hidden=false;
  }
}
function productionPlanBasis(data) {
  const details=el('details','production-plan-basis');details.dataset.planGroup='basis';
  details.appendChild(el('summary',null,'评估依据与库存参考'));
  details.appendChild(el('p','dim','生成计划只读取与估算；实际自动生产仍按已保存的工厂、农田策略执行。'));
  const summary=el('div','production-plan-context');
  const orders=data.orders || [],skipped=orders.filter(order=>order.skipped).length;
  summary.appendChild(el('p',null,!Array.isArray(data.orders)||data.status==='incomplete'&&data.missingReads?.length&&!orders.length?'需求清单尚待核实。':'本次需求 '+orders.length+' 项'+(skipped?'，其中 '+skipped+' 项未参与排产':'')+'。'));
  if(data.estimated)summary.appendChild(el('p','warn','当前方案包含估算耗时或容量，备齐时间仅供参考。'));
  if(data.stats?.limitReached)summary.appendChild(el('p','dim','本次计算尚未完成全部方案比较。'));
  if(data.priorityPolicy)summary.appendChild(el('p',null,data.priorityPolicy));
  if(data.priorityBounds?.length){
    const priorities=el('ol','production-plan-priorities');
    for(const tier of data.priorityBounds){
      const time=Number.isFinite(tier.upperBound)&&Number.isFinite(data.snapshotTime)?productionPlanTime(data.snapshotTime+tier.upperBound):'时间待确认';
      priorities.appendChild(el('li',null,(tier.label||'优先级待同步')+' · '+time));
    }
    summary.appendChild(priorities);
  }
  const sources=[...new Set((data.timeline || []).map(job=>job.timingLabel).filter(Boolean))];
  if(sources.length)summary.appendChild(el('p','dim','耗时依据：'+sources.join('、')));
  details.appendChild(summary);
  const cached=$('base-summary').baseProductionSnapshot;
  if(cached?.account===current && Array.isArray(cached.data.stock)){
    details.appendChild(el('h4',null,'库存参考'));
    details.appendChild(el('p','dim','来自基地快照 '+productionPlanTime(cached.data.serverNow)+'（北京时间），不代表已扣除预留的可用量。库存与排产快照分别读取。'));
    const ids=new Set((data.orders || []).flatMap(order=>(order.requirements || []).map(item=>item.id)));
    for(const recipe of data.recipes || [])for(const input of recipe.inputs || [])ids.add(input.id);
    const stock=cached.data.stock.filter(item=>ids.has(item.id));
    if(stock.length)details.appendChild(table(['物品','参考库存'],stock.map(item=>[item.name||item.id,Number.isSafeInteger(item.num)&&item.num>=0?fmt(item.num):'未同步'])));
    else details.appendChild(el('p','dim','相关物品的库存明细尚未同步。'));
  }else details.appendChild(el('p','dim','库存参考尚未同步，可先刷新基地或仓库。'));
  for(const [title,items]of [['已知限制',data.notes],['估算条件',data.assumptions]]){
    const values=[...new Set((items || []).filter(item=>typeof item==='string'&&item.trim()))];
    if(!values.length)continue;
    details.appendChild(el('h4',null,title));const list=el('ul','production-plan-conditions');
    for(const text of values)list.appendChild(el('li',null,text));details.appendChild(list);
  }
  return details;
}
function renderProductionPlan(data) {
  const box=$('production-plan-result'),opened=new Set([...box.querySelectorAll('[data-plan-group]')].filter(node=>node.open).map(node=>node.dataset.planGroup));
  clear(box);$('production-plan-stale').hidden=true;
  const cached=$('base-summary').baseProductionSnapshot;
  setConsoleValue('productionPlan','productionPlanContext',{account:current,snapshotTime:data.snapshotTime,inventory:cached?.account===current?productionInventorySignature(cached.data):null});
  box.appendChild(productionPlanSummary(data));
  const owner=consoleStore.getState().accountsById[current];
  const role=(owner?.label||owner?.lastSeen?.nickname||owner?.title||'当前角色')+' · '+(owner?.lastSeen?.worldName||owner?.loginWorldName||'区服待同步');
  if(Number.isFinite(data.snapshotTime))box.appendChild(el('p','dim production-plan-snapshot',role+' · 计划快照 '+productionPlanTime(data.snapshotTime)+'（北京时间），只供查看，不会授权自动生产。'));
  if(data.status==='best-known')box.appendChild(el('p','warn','已找到参考方案，尚未完成全部方案比较。'));
  else if(data.estimated)box.appendChild(el('p','dim','方案含预计耗时或容量，条件变化后需重新生成。'));
  const timeline = data.timeline || [];
  const recipes = new Map((data.recipes || []).map(recipe => [recipe.productId, recipe]));
  for (const job of timeline) {
    if (!recipes.has(job.itemId) && job.inputs?.length && job.quantity > 0) {
      recipes.set(job.itemId, { output: job.quantity, inputs: job.inputs.map(input => ({
        id: input.itemId, name: input.name, num: input.quantity,
      })) });
    }
  }
  if (data.orders?.length) {
    const rows = data.orders.map((order, index) => planDemandRow(order, index, recipes, data.snapshotTime));
    box.appendChild(table(['需求来源', '所需物品', '预计备齐'], rows, 'plan-demand-table'));
  }
  for (const [title, jobs] of [
    ['建议生产顺序', timeline.filter(job => job.kind !== 'existing')],
    ['游戏内生产队列', timeline.filter(job => job.kind === 'existing')],
  ]) {
    if (!jobs.length) continue;
    const details = el('details');details.dataset.planGroup=title==='建议生产顺序'?'planned':'existing';
    details.appendChild(el('summary', null, title + '（' + jobs.length + ' 批）'));
    const machines=new Map();
    for(const [index,job]of jobs.entries()){
      const key=job.machineId||job.machineName||'unknown-'+index;
      if(!machines.has(key))machines.set(key,[]);machines.get(key).push(job);
    }
    for(const [key,steps]of machines){
      const section=el('section','plan-machine-group');section.dataset.planMachine=key;
      section.appendChild(el('h4',null,(steps[0].machineName||steps[0].machineId||'设施待同步')+' · '+steps.length+' 批'));
      section.appendChild(table(['生产设施','生产物品','开始时间','预计完成'],steps.map(job=>[
        job.machineName||job.machineId||'设施待同步',
        planMaterialList([{id:job.itemId,name:job.productName,num:job.quantity}],recipes),
        productionPlanTime(job.startAt),productionPlanTime(job.finishAt),
      ])));
      details.appendChild(section);
    }
    box.appendChild(details);
  }
  box.appendChild(productionPlanBasis(data));
  for(const details of box.querySelectorAll('[data-plan-group]'))details.open=opened.has(details.dataset.planGroup);
}

$('production-plan-refresh').onclick = async () => {
  const account = current;
  if (!account || productionPlanBusy || !snapshot.connected || snapshot.paused || disconnected.has(account)) return;
  const version = ++productionPlanVersion;
  setConsoleValue('productionPlan', 'productionPlanOwner', account);
  setConsoleValue('productionPlan', 'productionPlanBusy', true);
  $('production-plan-result').dataset.pending='true';
  $('production-plan-refresh').disabled = true;
  $('production-plan-status').textContent = '正在生成计划…';
  try {
    const data = await call('/api/world/production-plan');
    if (version !== productionPlanVersion || account !== current || !snapshot.connected || disconnected.has(account) || snapshot.paused) return;
    renderProductionPlan(data);
    $('production-plan-status').textContent = Number.isFinite(data.snapshotTime)
      ? '数据更新于 ' + productionPlanTime(data.snapshotTime) + '（北京时间）' : '';
  } catch (error) {
    if (version !== productionPlanVersion || account !== current) return;
    $('production-plan-status').textContent = Number.isFinite(productionPlanContext?.snapshotTime)?'生成失败，仍显示上次计划，请重试':'生成失败，请重试';
    reportError(error);
  } finally {
    if (version === productionPlanVersion) {
      setConsoleValue('productionPlan', 'productionPlanBusy', false);
      $('production-plan-result').dataset.pending='false';
      $('production-plan-refresh').disabled = !snapshot.connected || snapshot.paused || disconnected.has(current);
    }
  }
};
