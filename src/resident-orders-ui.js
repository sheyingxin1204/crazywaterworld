// 居民订单只读材料与单次操作确认；复用原提交、换单接口和待处理集合。
let residentOrdersOwner=null,residentOrdersWorld=null,residentOrdersReadAt=0,residentOrdersStale=true,residentOrderDialog=null;
const residentIdentity=state=>{const seen=state.accountsById[state.currentAccountId]?.lastSeen;return JSON.stringify([String(seen?.worldId??''),String(seen?.playerId??'')]);};
const residentTradeCutoffs=new Map();
const residentQuantity=value=>Number.isSafeInteger(value)&&value>=0?value:null;
function residentMaterialRows(order,world){
 const stock=new Map((world?.stock??[]).map(item=>[item.id,item]));
 const requirements=new Map();
 for(const need of order.requirements??[]){const prior=requirements.get(need.id),amount=residentQuantity(need.num);requirements.set(need.id,{...need,required:prior?prior.required===null||amount===null?null:prior.required+amount:amount});}
 return [...requirements.values()].map(need=>{
  const auto=order.decision?.shortages?.find(item=>item.id===need.id),manual=order.manualDecision?.shortages?.find(item=>item.id===need.id);
  const owned=residentQuantity(auto?.owned)??residentQuantity(manual?.owned)??residentQuantity(stock.get(need.id)?.num),available=residentQuantity(auto?.available);
  return {...need,owned,available,held:owned!==null&&available!==null?Math.max(0,owned-available):null,missing:residentQuantity(auto?.missing),manualAvailable:residentQuantity(manual?.available)};
 });
}
function residentOrderFingerprint(order,world){
 return JSON.stringify([order.index,order.orderKey,order.workerName,order.workerId,order.textId,order.requirements,order.refreshTime,order.refreshPending,order.decision,order.manualDecision,order.manualRefresh,residentMaterialRows(order,world)]);
}
function residentOrderCurrent(scope){
 return scope?.account===current&&residentOrdersOwner===current?residentOrdersWorld?.orders?.find(order=>order.index===scope.order.index&&order.orderKey===scope.order.orderKey):null;
}
function residentOrderInvalid(scope){
 if(!scope||scope.account!==current||residentOrdersOwner!==current)return '角色已变化，请重新查看。';
 if(scope.identity!==residentIdentity(consoleStore.getState()))return '角色或区服已变化，请重新查看。';
 if(window.cwConsoleVersion?.isStale?.())return '当前页面已过期，请保留草稿并刷新。';
 if(residentOrdersStale)return '读取失败，以下为旧快照。请重新读取后再打开操作确认。';
 if(snapshot.paused||disconnected.has(current))return '账号当前不可操作，请先核对连接状态。';
 const latest=residentOrderCurrent(scope);
 if(!latest||residentOrderFingerprint(latest,residentOrdersWorld)!==scope.fingerprint)return '订单或材料评估已变化，请关闭后重新查看。';
 if(pendingResidentOrders.has(scope.account+':'+scope.order.index))return '这份订单已有操作在途，请等待结果核对。';
 if(scope.action==='submit'&&(!latest.orderKey||latest.manualDecision?.status!=='ready'))return latest.manualDecision?.reason||'这份订单尚不能手动提交。';
 if(scope.action==='reroll'&&(!latest.orderKey||!latest.manualRefresh?.allowed))return latest.manualRefresh?.reason||'这份订单尚不能换单。';
 return '';
}
function residentOrdersPaintActions(){
 $('resident-orders-refresh').disabled=!current||snapshot.paused||disconnected.has(current);
 for(const button of $('world-orders').querySelectorAll('[data-resident-order],[data-resident-reroll]')){
  const index=Number(button.dataset.residentOrder??button.dataset.residentReroll),order=residentOrdersWorld?.orders?.find(row=>row.index===index&&String(row.orderKey??'')===button.dataset.residentOrderKey);
  const pending=pendingResidentOrders.has(current+':'+index),ready=button.hasAttribute('data-resident-order')?order?.manualDecision?.status==='ready':order?.manualRefresh?.allowed;
  button.disabled=residentOrdersOwner!==current||residentOrdersStale||!order?.orderKey||!ready||pending||snapshot.paused||disconnected.has(current);
  if(pending)button.textContent=button.hasAttribute('data-resident-order')?'提交中…':'换单中…';
  else button.textContent=button.hasAttribute('data-resident-order')?'提交订单':'换单';
 }
}
function residentOrdersSyncDialog(){
 const scope=residentOrderDialog;if(!scope)return;
 if(scope.account!==current||consoleStore.getState().view.page!=='manual'){closeResidentOrder(false);return;}
 if(scope.running){$('resident-order-notice').textContent='正在处理本次订单请求并回读。关闭此窗口不会取消已提交的操作。';$('resident-order-confirm').disabled=true;return;}
 if(scope.finished){$('resident-order-title').textContent='订单请求反馈';$('resident-order-confirm').hidden=true;$('resident-order-cancel').textContent='返回列表';const outcome=scope.outcome;
  $('resident-order-notice').textContent=outcome?.received?'已收到请求响应。'+(residentOrdersStale?'回读失败，请返回列表重新读取。':'已重新读取，请返回列表核对最新订单。'):outcome?.message?'接口返回错误：'+outcome.message+'。已尝试回读，结果仍须核对。':'请求未取得明确结果，已尝试回读。请返回列表核对，不要重复提交。';return;}
 const invalid=residentOrderInvalid(scope);scope.invalid ||= invalid;
 $('resident-order-notice').textContent=scope.invalid||(scope.action==='view'?'只读材料快照，不占用或锁定库存。':'仅操作当前这一单，不改变自动交付开关。提交前仍由原接口核对。');
 $('resident-order-confirm').disabled=!!scope.invalid;
}
function residentOrdersUpdated(data){
 residentOrdersOwner=current;residentOrdersWorld=data;residentOrdersReadAt=Date.now();residentOrdersStale=false;
 $('resident-orders-read').textContent='最近读取 '+when(residentOrdersReadAt)+'（北京时间）；材料及预留以此快照为准。';
 residentOrdersSyncDialog();renderResidentTradeSummary();
}
function residentOrdersReadFailed(){
 residentOrdersStale=true;$('resident-orders-read').textContent=residentOrdersReadAt?'读取失败，保留 '+when(residentOrdersReadAt)+' 的旧快照；提交与换单已停用。':'读取失败，请重新读取订单数据。';residentOrdersPaintActions();residentOrdersSyncDialog();
}
function resetResidentOrders(){
 residentOrdersOwner=null;residentOrdersWorld=null;residentOrdersReadAt=0;residentOrdersStale=true;closeResidentOrder(false);$('resident-orders-read').textContent=current?'读取当前角色后显示订单与材料。':'请先选择账号。';
}
function closeResidentOrder(restore=true){
 const scope=residentOrderDialog;residentOrderDialog=null;const dialog=$('resident-order-dialog');if(dialog.open)dialog.close();
 if(restore&&scope?.account===current&&consoleStore.getState().view.page==='manual')requestAnimationFrame(()=>{
  if(scope.account!==current||consoleStore.getState().view.page!=='manual')return;
  const attribute=scope.action==='view'?'residentDetails':scope.action==='reroll'?'residentReroll':'residentOrder';
  const target=scope.trigger?.isConnected&&scope.trigger.getClientRects().length?scope.trigger:[...$('world-orders').querySelectorAll('button')].find(node=>node.dataset[attribute]===String(scope.order.index)&&node.dataset.residentOrderKey===String(scope.order.orderKey??''));
  (target&&!target.disabled?target:$('resident-orders-refresh')).focus({preventScroll:true});
 });
}
function residentMaterialFacts(order,world){
 const box=el('div','resident-materials');
 for(const row of residentMaterialRows(order,world)){
  const card=el('section','resident-material'),name=el('h3','',row.name||row.id||'未命名物料');card.dataset.residentMaterial=row.id;card.append(name);
  const facts=el('dl');for(const[label,value]of [['需求',row.required],['库存',row.owned],['自动计划可用',row.available],['预留或占用',row.held],['自动计划缺口',row.missing],['单次评估可用',row.manualAvailable]]){const pair=el('div');pair.append(el('dt','',label),el('dd','',value===null?'未提供':fmt(value)));facts.append(pair);}card.append(facts);box.append(card);
 }
 if(!box.children.length)box.append(el('p','dim','订单需求尚未完整提供。'));
 return box;
}
function openResidentOrder(order,action,trigger,run){
 if(residentOrdersOwner!==current||$('resident-order-dialog').open)return;
 const latest=residentOrdersWorld?.orders?.find(row=>row.index===order.index&&row.orderKey===order.orderKey);if(!latest)return;
 const account=accounts.find(account=>account.id===current),identity=[account?.label||'当前角色',account?.lastSeen?.worldName||'区服未同步'].join(' · ');
 const scope={account:current,identity:residentIdentity(consoleStore.getState()),order:latest,world:residentOrdersWorld,action,trigger,run,fingerprint:residentOrderFingerprint(latest,residentOrdersWorld),invalid:''};residentOrderDialog=scope;
 $('resident-order-title').textContent=action==='submit'?'确认提交居民订单':action==='reroll'?'确认刷新居民订单':'居民订单材料';
 $('resident-order-context').textContent=identity+' · '+(latest.workerName||'未知居民')+' · 订单 #'+latest.index;
 $('resident-order-footer-scope').textContent=identity+' · 本次仅订单 #'+latest.index;
 const body=clear($('resident-order-body'));
 body.append(el('p','dim','材料读取于 '+when(residentOrdersReadAt)+'（北京时间）。库存不等于可用量；未提供的数字不按 0 处理。预留或占用仅按原评估的库存与可用差值显示。'));
 if(action==='reroll')body.append(el('p','resident-action-scope','将放弃下列需求并等待新订单。不使用付费加速，不改变自动换单设置。'));
 else if(action==='submit')body.append(el('p','resident-action-scope','将交付下列需求物料，不替其他订单提交，也不会开启挂机。'));
 body.append(el('p','', '自动计划：'+(latest.decision?.reason||'评估尚未提供')),el('p','', '单次提交：'+(latest.manualDecision?.reason||'评估尚未提供')));
 body.append(residentMaterialFacts(latest,residentOrdersWorld));
 body.append(el('p','dim','自动计划按本轮顺序评估。单次提交使用原独立校验，可能与自动计划不同；此处不承诺库存已锁定。'));
 const recipes=new Map((residentOrdersWorld.recipes??[]).map(recipe=>[recipe.productId,recipe]));
 if(latest.requirements?.length){const sources=el('details','resident-sources');sources.append(el('summary','','查看材料来源与配方'),planMaterialList(latest.requirements,recipes,'resident-order-detail-'+latest.index));body.append(sources);}
 const links=el('div','resident-detail-links'),settings=smallButton('查看自动交付设置'),plan=smallButton('查看排产入口');
 settings.onclick=()=>{if(scope.account!==current)return;closeResidentOrder(false);$('home-root').dispatchEvent(new CustomEvent('home-setting',{detail:{account:scope.account,key:'resident.enabled'}}));};
 plan.onclick=()=>{if(scope.account!==current)return;closeResidentOrder(false);$('production-plan-refresh').scrollIntoView({block:'center'});$('production-plan-refresh').focus({preventScroll:true});};links.append(settings,plan);body.append(links);
 const confirm=$('resident-order-confirm');confirm.hidden=action==='view';confirm.textContent=action==='reroll'?'确认放弃并换单':'确认提交这单';
 $('resident-order-cancel').textContent='返回';residentOrdersSyncDialog();$('resident-order-dialog').showModal();$('resident-order-cancel').focus();
}
$('resident-order-close').onclick=$('resident-order-cancel').onclick=()=>closeResidentOrder();
$('resident-order-dialog').addEventListener('cancel',event=>{event.preventDefault();closeResidentOrder();});
$('resident-order-confirm').onclick=async()=>{
 const scope=residentOrderDialog;if(!scope||scope.action==='view')return;
 const invalid=scope.invalid||residentOrderInvalid(scope);if(invalid){scope.invalid=invalid;residentOrdersSyncDialog();return;}
 if(scope.running||scope.finished)return;
 scope.running=true;residentOrdersSyncDialog();
 try{scope.outcome=await scope.run();}catch(error){scope.outcome={received:false,message:error.message};if(scope.account===current)reportError(error);}
 finally{scope.running=false;scope.finished=true;if(residentOrderDialog===scope)residentOrdersSyncDialog();}
};
$('resident-orders-refresh').onclick=async()=>{const button=$('resident-orders-refresh');button.disabled=true;try{await refreshManualWorld(true);}finally{button.disabled=!current||snapshot.paused||disconnected.has(current);}};
function renderResidentTradeSummary(){
 const root=clear($('resident-trade-summary')),controls=consoleStore.getState().gameByAccount[current]?.loop?.controls??[];
 for(const[key,title]of [['cargo.enabled','贸易港'],['events.enabled','随机事件']]){
  const task=controls.find(task=>task.key===key),row=el('div','resident-trade-row');row.append(el('h3','',title),el('p','',task?task.enabled?'自动策略已选':'自动策略未选':'配置尚未同步'));
  const outdated=residentTradeCutoffs.has(current)&&!(task?.observation?.checkedAt>residentTradeCutoffs.get(current));
  if(outdated)row.append(el('p','dim','切换角色或区服后尚无新的检查记录。'));
  else row.append(el('p','dim',task?.condition||task?.observation?.text||'尚无检查记录。这里只显示已有记录，不代表当前可执行。'));
  if(!outdated&&task?.progress&&task.progress!=='—')row.append(el('p','dim',task.progress));
  if(!outdated&&task?.observation?.checkedAt)row.append(el('small','dim','上次检查 '+when(task.observation.checkedAt)+'（北京时间）'));
  if(!snapshot.connected)row.append(el('small','dim','游戏未连接，当前条件需重新核对'));
  const button=smallButton('调整'+title+'策略'),owner=current;button.disabled=!owner;button.onclick=()=>{if(owner===current)$('home-root').dispatchEvent(new CustomEvent('home-setting',{detail:{account:owner,key}}));};row.append(button);root.append(row);
 }
}
consoleStore.subscribe((state,previous)=>{
 const changed=state.currentAccountId!==previous.currentAccountId;
 if(!changed&&residentOrdersOwner===current&&residentIdentity(state)!==residentIdentity(previous)){residentTradeCutoffs.set(current,Date.now()/1000);resetResidentOrders();clear($('world-orders'));$('resident-orders-read').textContent='角色或区服已变化，请刷新订单数据。';renderResidentTradeSummary();}
 if(residentOrderDialog&&(changed||state.view.page!=='manual'))closeResidentOrder(false);
 else if(residentOrderDialog)residentOrdersSyncDialog();
 if(changed){residentOrdersOwner=null;residentOrdersWorld=null;residentOrdersStale=true;residentOrdersReadAt=0;}
 if(changed||state.view.page!==previous.view.page||state.gameByAccount[current]?.loop!==previous.gameByAccount[current]?.loop){renderResidentTradeSummary();if(state.view.page==='manual')residentOrdersPaintActions();}
});
