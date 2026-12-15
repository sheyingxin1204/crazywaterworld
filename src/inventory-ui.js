const inventoryNames = new Intl.Collator('zh-CN-u-co-pinyin', { numeric: true });
const inventoryFamilyByType = new Map();
for (const [family, types] of Object.entries({
  production: ['基础资源', '原料', '加工品', '农产品'],
  growth: ['阵型图纸', '专武经验', '装备材料', '宠物基因', '英雄万能碎片', '藏品万能碎片', '英雄碎片', '藏品碎片', '万能芯片', '万能核芯', '芯片', '核芯'],
  supplies: ['随机包', '自选包', '徽章随机包', '徽章自选包', '徽章定制包', '芯片宝箱', '补给随机包', '补给定制包', '补给材料'],
  appearance: ['限时头像框', '头像框', '限时聊天框', '聊天框', '限时称号', '称号', '英雄皮肤', '玩家头像', '舰队皮肤', '建筑皮肤', '行军特效', '连杀特效'],
})) {
  for (const type of types) inventoryFamilyByType.set(type, family);
}
const inventoryTabList = $('inventory-tabs');
const inventoryTabs = [...inventoryTabList.querySelectorAll('[role=tab]')];
const narrowInventory = window.matchMedia('(max-width:768px)');
let inventoryData = null, inventoryOwner = null, inventoryFamily = null, inventoryReadAt = null;
let inventoryDetail = null;
bindConsoleSlice('inventory', { inventoryData, inventoryOwner, inventoryFamily, inventoryReadAt }, state => {
  inventoryData = state.inventoryData;
  inventoryOwner = state.inventoryOwner;
  inventoryFamily = state.inventoryFamily;
  inventoryReadAt = state.inventoryReadAt;
});

function resetInventory() {
  closeInventoryDetail(false);
  patchConsoleSlice('inventory', { inventoryData: null, inventoryOwner: current, inventoryFamily: null, inventoryReadAt: null });
  $('inventory-query').value = '';
  $('inventory-sort').value = 'scarcity';
  $('inventory-query-clear').hidden = true;
  showInventoryFamily(null);
  clear($('world-stock'));
  clear($('inventory-match-count'));
}

function renderInventory(stock) {
  if (inventoryOwner !== current) resetInventory();
  if(!Array.isArray(stock)){inventoryReadFailed();return;}
  if (JSON.stringify(inventoryData) !== JSON.stringify(stock)) {
    setConsoleValue('inventory', 'inventoryData', stock);
    showInventoryFamily(inventoryFamily, true);
  }
  setConsoleValue('inventory','inventoryReadAt',Date.now());
  paintInventoryDetail();
  $('inventory-status').textContent = '本次读取 ' + stock.length + ' 种 · 更新于 '
    + new Date().toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai' });
}

function familyOfStock(entry) {
  return inventoryFamilyByType.get(entry.category) || 'general';
}

function showInventoryFamily(requested, keepPosition = false) {
  const counts = new Map();
  for (const entry of inventoryData || []) {
    const family = familyOfStock(entry);
    counts.set(family, (counts.get(family) || 0) + 1);
  }
  const active = requested || inventoryTabs.find(tab => counts.has(tab.dataset.family))?.dataset.family || 'production';
  const revealSelection = !keepPosition || active !== inventoryFamily;
  if ((requested || inventoryData?.length) && active !== inventoryFamily) setConsoleValue('inventory', 'inventoryFamily', active);
  for (const tab of inventoryTabs) {
    const family = tab.dataset.family, selected = family === active;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    tab.querySelector('[data-stock-count]').textContent = inventoryData
      ? String(family === 'all' ? inventoryData.length : counts.get(family) || 0) : '';
    if (selected) {
      if (narrowInventory.matches && revealSelection) revealHorizontalTab(tab);
      $('inventory-panel').setAttribute('aria-labelledby', tab.id);
      const label = (family === 'all' ? '搜索全部库存' : '搜索' + tab.querySelector('span').textContent)+'（名称、编号或来源）';
      $('inventory-query').placeholder = '搜索名称、编号或来源';
      $('inventory-query').setAttribute('aria-label', label);
    }
  }
  const select = $('inventory-category'), previous = keepPosition ? select.value : '';
  const entries = (inventoryData || []).filter(entry => active === 'all' || familyOfStock(entry) === active);
  const types = [...new Set(entries.map(entry => entry.category || '其他'))].sort(inventoryNames.compare);
  select.options.length = 1;
  for (const type of types) select.add(new Option(type, type));
  if(previous && !types.includes(previous))select.add(new Option(previous+'（本次无条目）',previous));
  select.hidden = types.length <= 1 && !previous;
  select.value = previous;
  paintInventory(keepPosition && previous === select.value);
}

function inventoryKnownAmount(value) { return typeof value==='number' && Number.isFinite(value) && value>=0; }
function inventoryAmount(entry) { return inventoryKnownAmount(entry.num)?fmt(entry.num):'未同步'; }
function inventoryRatio(entry) {
  return inventoryKnownAmount(entry.num) && Number.isSafeInteger(entry.cap) && entry.cap > 0 ? entry.num / entry.cap : Infinity;
}

function inventoryItem(entry, showCategory) {
  const item = el('li', 'inventory-item'), name = el('span', 'inventory-name', entry.name||entry.id);
  const open=el('button','inventory-open'),account=inventoryOwner;open.type='button';open.dataset.inventoryOpen=String(entry.id);item.dataset.inventoryId=String(entry.id);
  open.setAttribute('aria-haspopup','dialog');open.setAttribute('aria-controls','inventory-detail-dialog');
  open.onclick=()=>{if(account===current&&inventoryOwner===current)openInventoryDetail(entry.id,open);};
  const ratio = inventoryRatio(entry);
  const quantity = Number.isFinite(ratio) ? inventoryAmount(entry) + ' / ' + fmt(entry.cap) : inventoryAmount(entry);
  open.setAttribute('aria-label','查看'+(entry.name||entry.id)+'的详情，库存'+quantity);
  const values = el('span', 'inventory-values');
  if (showCategory) values.append(el('span', 'inventory-kind', entry.category || '其他'));
  values.append(el('span', 'inventory-amount', quantity));
  open.append(iconEl(entry.icon, 24, entry.name||entry.id), name, values);item.appendChild(open);
  if (!Number.isFinite(ratio)) return item;
  const low = ratio <= 0.2, mid = ratio <= 0.5;
  const level = low ? '紧缺' : mid ? '偏低' : ratio >= 1 ? '已满' : '充足';
  const label = entry.capKind === 'recovery' ? (ratio >= 1 ? '已达恢复上限' : '自然恢复上限') : level;
  item.dataset.level = low ? 'low' : mid ? 'mid' : 'high';
  const gauge = el('div', 'inventory-gauge'), track = el('div', 'inventory-track');
  track.setAttribute('role', 'meter');
  track.setAttribute('aria-label', entry.name + '库存');
  track.setAttribute('aria-valuemin', '0');
  track.setAttribute('aria-valuemax', String(entry.cap));
  track.setAttribute('aria-valuenow', String(Math.min(entry.cap, entry.num)));
  track.setAttribute('aria-valuetext', label + '，' + quantity);
  const fill = el('span');
  fill.style.width = Math.min(100, ratio * 100) + '%';
  track.append(fill);
  gauge.append(track, el('span', 'inventory-level', label));
  item.append(gauge);
  return item;
}

function paintInventory(keepPosition = false) {
  if (!inventoryData) return;
  const root = $('world-stock'), category = $('inventory-category').value, sort = $('inventory-sort').value;
  const query = $('inventory-query').value.normalize('NFKC').trim().toLocaleLowerCase();
  const words=query.split(/\s+/u).filter(Boolean);
  $('inventory-query-clear').hidden=!query;
  const matches = inventoryData.filter(entry => (inventoryFamily === 'all' || familyOfStock(entry) === inventoryFamily)
    && (!category || (entry.category || '其他') === category)
    && words.every(word=>[entry.name,entry.id,entry.category,...(Array.isArray(entry.sources)?entry.sources:[])].join(' ').normalize('NFKC').toLocaleLowerCase().includes(word)));
  matches.sort((a, b) => {
    if (sort === 'scarcity') {
      const left = inventoryRatio(a), right = inventoryRatio(b);
      if (left !== right) return left - right;
    }
    if(sort!=='name'){
      const knownA=inventoryKnownAmount(a.num),knownB=inventoryKnownAmount(b.num);
      if(knownA!==knownB)return knownA?-1:1;
      if(knownA&&a.num!==b.num)return b.num-a.num;
    }
    return inventoryNames.compare(a.name||a.id, b.name||b.id) || inventoryNames.compare(a.id, b.id);
  });

  const top = keepPosition ? root.scrollTop : 0;
  const focused=keepPosition&&root.contains(document.activeElement)?document.activeElement?.dataset.inventoryOpen:null;
  if (matches.length) {
    const grid = el('ul', 'inventory-grid');
    for (const entry of matches) grid.append(inventoryItem(entry, !category));
    root.replaceChildren(grid);
  } else {
    root.replaceChildren(el('p', 'dim inventory-empty', query||category ? '本次没有匹配的物品，可尝试名称、编号或来源，或调整细类。' : inventoryData.length ? '本次没有返回这类物品。' : '本次未返回库存物品，请刷新核对。'));
  }
  root.scrollTop = top;
  if(focused){const button=[...root.querySelectorAll('[data-inventory-open]')].find(node=>node.dataset.inventoryOpen===focused);(button||root).focus({preventScroll:true});}
  $('inventory-match-count').textContent = query || category ? '匹配 ' + matches.length + ' 种' : '';
}

function orientInventoryTabs() {
  inventoryTabList.setAttribute('aria-orientation', narrowInventory.matches ? 'horizontal' : 'vertical');
  if (narrowInventory.matches) revealHorizontalTab(inventoryTabList.querySelector('[aria-selected=true]'));
}
orientInventoryTabs();
new ResizeObserver(orientInventoryTabs).observe(inventoryTabList);
inventoryTabs.forEach((tab, index) => {
  tab.onclick = () => showInventoryFamily(tab.dataset.family,inventoryFamily===tab.dataset.family);
  tab.onkeydown = event => {
    const offsets = { ArrowLeft: -1, ArrowRight: 1, Home: -index, End: inventoryTabs.length - 1 - index };
    if (!narrowInventory.matches) Object.assign(offsets, { ArrowUp: -1, ArrowDown: 1 });
    if (!Object.hasOwn(offsets, event.key)) return;
    event.preventDefault();
    const next = inventoryTabs[(index + offsets[event.key] + inventoryTabs.length) % inventoryTabs.length];
    next.focus({ preventScroll: narrowInventory.matches });
    next.click();
  };
});
$('inventory-query').oninput = () => paintInventory();
$('inventory-category').onchange = () => paintInventory();
$('inventory-sort').onchange = () => paintInventory();

$('inventory-query-clear').onclick=()=>{$('inventory-query').value='';paintInventory();$('inventory-query').focus({preventScroll:true});};
function inventoryWorld(account) { return consoleStore.getState().gameByAccount[account]?.world || null; }
function inventoryReadFailed() {
  $('inventory-status').textContent=inventoryData?'库存读取失败，仍显示上次记录，请刷新核对。':'库存尚未同步，请刷新核对。';
  if(inventoryDetail && inventoryDetail.account===current){
    $('inventory-detail-notice').textContent='刷新失败，仍显示上次快照，当前数量尚待核实。';
    $('inventory-detail-notice').hidden=false;
  }
}
function inventoryRelations(entry,world) {
  const rows=[],seen=new Set(),id=String(entry.id);
  const add=(key,text,target)=>{if(!seen.has(key)){seen.add(key);rows.push({text,target});}};
  for(const order of world?.orders || [])for(const need of order.requirements || [])if(String(need.id)===id){
    add('order:'+order.index,'居民订单 #'+order.index+' · 需求 '+(inventoryKnownAmount(need.num)?fmt(need.num):'待同步'),'world-orders');
  }
  const recipes=new Map((world?.recipes || []).map(recipe=>[String(recipe.productId),recipe]));
  for(const factory of world?.factories || []){
    const name=factory.displayName||factory.buildingId;
    for(const [kind,jobs]of [['游戏队列',factory.jobs],['排产建议',factory.plannedJobs]])for(const job of jobs || []){
      if(String(job.productId)===id)add(factory.buildingId+':'+kind+':product',name+' · '+kind+'中包含此产物','world-factories');
      for(const input of recipes.get(String(job.productId))?.inputs || [])if(String(input.id)===id){
        add(factory.buildingId+':'+String(job.productId)+':input',name+' · 用于'+(job.name||job.productId)+'配方，每批 '+(inventoryKnownAmount(input.num)?fmt(input.num):'用量待同步')+'（'+kind+'）','world-factories');
      }
    }
  }
  for(const farm of world?.farms || []){
    const name=farm.displayName||farm.plot;
    if(String(farm.productId)===id)add('farm:'+farm.plot+':product',name+' · 当前作物包含此产物','world-factories');
    for(const input of recipes.get(String(farm.productId))?.inputs || [])if(String(input.id)===id)add('farm:'+farm.plot+':input',name+' · 用于'+(farm.productName||farm.productId)+'配方，每批 '+(inventoryKnownAmount(input.num)?fmt(input.num):'用量待同步'),'world-factories');
  }
  return rows;
}
function paintInventoryDetail() {
  const state=inventoryDetail,dialog=$('inventory-detail-dialog');
  if(!state || !dialog.open || state.account!==current || inventoryOwner!==current)return;
  const found=inventoryData?.find(item=>String(item.id)===state.id);
  if(found){state.entry=found;state.world=inventoryWorld(state.account);state.at=inventoryReadAt;}
  const entry=state.entry,world=state.world;if(!entry)return;
  const owner=consoleStore.getState().accountsById[state.account];
  $('inventory-detail-title').textContent=entry.name||String(entry.id);
  $('inventory-detail-scope').textContent=(owner?.label||owner?.lastSeen?.nickname||owner?.title||'当前角色')+' · '+(owner?.lastSeen?.worldName||owner?.loginWorldName||'区服待同步')+' · '+(entry.category||'其他');
  const stamp=Number.isFinite(world?.serverNow)?when(world.serverNow):when(state.at);
  $('inventory-detail-time').textContent=(found?'库存快照 ':'上次记录 ')+(stamp||'时间未提供');
  $('inventory-detail-notice').hidden=!!found;
  $('inventory-detail-notice').textContent=found?'':'本次库存没有返回此物品，当前数量待核实，下面保留上次记录。';
  const relations=inventoryRelations(entry,world);
  state.relatedTarget=found?relations[0]?.target:null;
  $('inventory-detail-related').hidden=!state.relatedTarget;
  const signature=JSON.stringify([entry,world?.orders,world?.factories,world?.farms,world?.recipes,!!found]);
  if(signature===state.signature)return;state.signature=signature;
  const body=$('inventory-detail-body'),top=body.scrollTop;clear(body);
  const facts=el('dl','inventory-detail-facts');
  for(const [label,value]of [[found?'库存数量':'上次数量',inventoryAmount(entry)],['容量信息',Number.isSafeInteger(entry.cap)&&entry.cap>0?(entry.capKind==='recovery'?'自然恢复上限 ':'库存上限 ')+fmt(entry.cap):'未提供']]){
    const row=el('div');row.append(el('dt',null,label),el('dd',null,value));facts.appendChild(row);
  }
  body.appendChild(facts);body.appendChild(el('p','dim','库存总数不代表预留后的可用量；紧缺度按已知容量比例显示，实际需求请在原任务中核对。'));
  body.appendChild(el('h3',null,'获取来源'));
  const sources=Array.isArray(entry.sources)?[...new Set(entry.sources.filter(value=>typeof value==='string'&&value.trim()))]:[];
  if(sources.length){const list=el('ul','inventory-detail-list');for(const source of sources)list.appendChild(el('li',null,source));body.appendChild(list);}
  else body.appendChild(el('p','dim','获取来源尚未同步。'));
  body.appendChild(el('h3',null,'基地中的关联需求'));
  if(relations.length){const list=el('ul','inventory-detail-list');for(const relation of relations)list.appendChild(el('li',null,relation.text));body.appendChild(list);body.appendChild(el('p','dim','配方引用包含已投入的游戏队列和待核对的排产建议，不表示仍需从当前库存扣除。'));}
  else body.appendChild(el('p','dim','当前基地快照未列出关联需求，其他用途请在游戏内核对。'));
  const recipe=(world?.recipes || []).find(item=>String(item.productId)===state.id);
  if(recipe?.inputs?.length){body.appendChild(el('h3',null,'产物配方'));body.appendChild(planMaterialList([{id:recipe.productId,name:entry.name||entry.id,num:recipe.output||1}],new Map(world.recipes.map(item=>[item.productId,item]))));}
  body.appendChild(el('p','dim inventory-detail-id','物品编号：'+entry.id));
  body.scrollTop=top;
}
function openInventoryDetail(id,trigger) {
  if(!current || inventoryOwner!==current)return;
  const entry=inventoryData?.find(item=>String(item.id)===String(id));if(!entry)return;
  inventoryDetail={account:current,id:String(id),entry,world:inventoryWorld(current),at:inventoryReadAt,trigger,top:$('world-stock').scrollTop,pageY:scrollY,signature:''};
  $('inventory-detail-dialog').showModal();$('inventory-detail-body').scrollTop=0;
  paintInventoryDetail();$('inventory-detail-close').focus({preventScroll:true});
}
function closeInventoryDetail(restoreFocus=true) {
  const state=inventoryDetail;inventoryDetail=null;
  if($('inventory-detail-dialog').open)$('inventory-detail-dialog').close();
  clear($('inventory-detail-body'));$('inventory-detail-title').textContent='物品详情';$('inventory-detail-scope').textContent='';$('inventory-detail-time').textContent='';$('inventory-detail-notice').hidden=true;$('inventory-detail-related').hidden=true;
  if(!restoreFocus || !state || state.account!==current)return;
  const root=$('world-stock');root.scrollTop=state.top;
  const currentButton=[...root.querySelectorAll('[data-inventory-open]')].find(button=>button.dataset.inventoryOpen===state.id);
  const focus=state.trigger?.isConnected?state.trigger:currentButton||root;
  focus.focus({preventScroll:true});window.scrollTo({top:state.pageY,behavior:'instant'});
}
$('inventory-detail-close').onclick=()=>closeInventoryDetail();
$('inventory-detail-back').onclick=()=>closeInventoryDetail();
$('inventory-detail-dialog').oncancel=event=>{event.preventDefault();closeInventoryDetail();};
$('inventory-detail-dialog').onclose=()=>{if(!$('inventory-detail-dialog').open&&inventoryDetail)closeInventoryDetail();};
$('inventory-detail-related').onclick=()=>{
  const state=inventoryDetail;if(!state || state.account!==current || !state.relatedTarget)return;
  const target=state.relatedTarget;closeInventoryDetail(false);
  activateConsolePage(document.querySelector('#tabs [data-tab="manual"]'));
  requestAnimationFrame(()=>{if(current!==state.account||$('tab-manual').classList.contains('hidden'))return;const node=$(target);if(!node)return;node.tabIndex=-1;node.setAttribute('role','region');node.setAttribute('aria-label',target==='world-orders'?'关联居民订单':'关联生产设施');node.scrollIntoView({block:'center'});node.focus({preventScroll:true});});
};
consoleStore.subscribe((state,previous)=>{
  if(inventoryDetail && (state.currentAccountId!==previous.currentAccountId || !state.accountsById[inventoryDetail.account]))closeInventoryDetail(false);
});
