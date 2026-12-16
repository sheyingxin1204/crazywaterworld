// 建筑/生产条件与单次道具加速。复用基地快照、原轮询和原加速接口。
let productionSpeedScope=null,productionConditionKey='';
const productionIdentity=()=>{const seen=consoleStore.getState().accountsById[current]?.lastSeen;return JSON.stringify([String(seen?.worldId??''),String(seen?.playerId??'')]);};
const productionSpeedAttempts=new Set();
let productionAttemptStorageFailed=false;
try{const saved=JSON.parse(sessionStorage.getItem('cw-production-attempts-v1')||'[]');if(Array.isArray(saved))for(const key of saved)if(typeof key==='string')productionSpeedAttempts.add(key);}catch{}
function productionSaveAttempts(){try{sessionStorage.setItem('cw-production-attempts-v1',JSON.stringify([...productionSpeedAttempts]));}catch{productionAttemptStorageFailed=true;}}
const productionNow=()=> (Date.now()+orderClockOffset)/1000;
function productionAttemptKey(account,identity,target){return JSON.stringify([account,identity,target.kind,target.buildingId,target.index??null,target.productId,target.finishTime]);}
function productionWasAttempted(account,identity,target){
 const candidate=JSON.parse(productionAttemptKey(account,identity,target)),who=JSON.parse(identity);
 for(const stored of productionSpeedAttempts){try{const prior=JSON.parse(stored),person=JSON.parse(prior[1]);if(!Array.isArray(prior)||prior.length!==7||!Array.isArray(person)||person.length!==2)continue;if(prior[0]===account&&prior.slice(2).every((value,index)=>value===candidate[index+2])&&who.every((value,index)=>!value||!person[index]||value===person[index]))return true;}catch{}}
 return false;
}
function productionTarget(data,target){
 if(target.kind==='farm'){const facility=data?.farms?.find(row=>row.plot===target.buildingId);return facility?.productId?{facility,productId:facility.productId,finishTime:facility.ripeTime,name:facility.displayName||facility.plot,position:null}:null;}
 const facility=data?.factories?.find(row=>row.buildingId===target.buildingId);if(!facility||facility.queueKnown===false||!Array.isArray(facility.jobs))return null;
 const jobs=facility.jobs.filter(row=>row.index===target.index);if(jobs.length!==1)return null;const job=jobs[0];return {facility,productId:job.productId,finishTime:job.finishTime,name:facility.displayName||facility.buildingId,position:facility.jobs.indexOf(job)+1};
}
function productionSpeedReason(button){
 if(button.dataset.speedOwner!==current)return '角色已变化';
 if(window.cwConsoleVersion?.isStale?.())return '页面已过期';
 const cached=$('base-summary').baseProductionSnapshot;if(cached?.account!==current||cached.stale||cached.identity!==productionIdentity())return '等待同步';
 let target;try{target=JSON.parse(button.dataset.productionTarget);}catch{return '目标待同步';}
 const latest=productionTarget(cached.data,target);if(!latest||latest.productId!==target.productId||latest.finishTime!==target.finishTime)return '目标已变化';
 if(productionWasAttempted(current,cached.identity,target))return '已提交，待核对';
 if(snapshot.syncingProduction)return '等待生产同步';
 return '';
}
function productionUpdateButtons(){const now=productionNow();for(const button of document.querySelectorAll('[data-production-speed-until]'))updateProductionSpeedButton(button,now);}
function productionQuoteError(scope){
 if(scope.account!==current||scope.identity!==productionIdentity())return '角色或区服已变化，请重新查看。';
 if(scope.insideBase&&!$('base-production-dialog').open)return '生产详情已关闭，请重新选择目标。';
 const reason=productionSpeedReason(scope.trigger);if(reason)return reason+'，请回读后重新选择。';
 if(snapshot.paused||disconnected.has(current))return '账号当前不可操作，请先核对连接状态。';
 const cached=$('base-summary').baseProductionSnapshot,latest=productionTarget(cached?.data,scope.target);
 if(!latest||latest.name!==scope.name||latest.position!==scope.position)return '目标位置已变化，请重新选择。';
 if(cached.data.accelerators!==scope.stock)return '加速器库存已变化，请重新查看用量。';
 if(!(scope.target.finishTime>productionNow()))return '已到预计完成时间，请先回读游戏状态。';
 if(pendingProductionSpeeds.has(scope.key))return '这个目标已有加速请求在途，请等待核对。';
 return '';
}
function syncProductionSpeed(){
 const scope=productionSpeedScope;if(!scope)return;
 if(scope.account!==current||consoleStore.getState().view.page!=='manual'||scope.identity!==productionIdentity()||scope.insideBase&&!$('base-production-dialog').open){closeProductionSpeed(false);return;}
 const button=$('production-speed-confirm'),notice=$('production-speed-notice');
 if(scope.running){notice.textContent='正在处理本次加速并回读。关闭窗口不会取消已提交操作。';button.disabled=true;return;}
 if(scope.finished){$('production-speed-actual').textContent=scope.outcome?.received&&scope.outcome.result?.confirmed===true?(Number.isSafeInteger(scope.outcome.result.useNum)?scope.outcome.result.useNum+' 个':'未提供'):'结果待核对';button.hidden=true;$('production-speed-cancel').textContent='返回';const outcome=scope.outcome,result=outcome?.result;
  notice.textContent=outcome?.received&&result?.confirmed===true?'已收到加速确认：'+(result.label||'确认用量见原运行日志')+'。'+($('base-summary').baseProductionSnapshot?.stale?'回读失败，请重新读取生产状态。':'已重新读取生产状态。'):outcome?.sent===false?'本次没有提交，请重新核对目标。':'加速结果仍须核对：'+(result?.label||outcome?.message||'未取得明确结果')+'。已尝试回读，本窗口不重复提交。';
  if(productionAttemptStorageFailed)notice.textContent+=' 浏览器未能保留本次提交标记，刷新前请先在游戏中核对。';return;
 }
 scope.invalid ||= productionQuoteError(scope);
 const remaining=Math.max(0,Math.ceil(scope.target.finishTime-productionNow())),use=Math.min(scope.cap,Math.ceil(remaining/60),scope.stock);scope.use=use;
 $('production-speed-remaining').textContent=productionPlanDuration(remaining);$('production-speed-use').textContent=use+' 个';button.textContent='确认最多用 '+use+' 个';button.disabled=!!scope.invalid||!use;
 notice.textContent=scope.invalid||'只执行上方目标，本次用量不会超过确认上限。库存不在此锁定，实际用量由原接口再核对。';
}
function closeProductionSpeed(restore=true){
 const scope=productionSpeedScope;productionSpeedScope=null;if($('production-speed-dialog').open)$('production-speed-dialog').close();
 if(!restore||!scope||scope.account!==current||consoleStore.getState().view.page!=='manual')return;
 requestAnimationFrame(()=>{if(scope.account!==current||scope.identity!==productionIdentity()||consoleStore.getState().view.page!=='manual')return;
  const candidates=[scope.trigger,...document.querySelectorAll('[data-speed-key]')].filter(node=>node?.dataset.speedKey===scope.key&&node.isConnected&&!node.disabled&&node.getClientRects().length);
  const inside=scope.insideBase&&$('base-production-dialog').open,refresh=$('production-state-refresh'),target=candidates[0]||(inside?$('base-production-close'):refresh.disabled?$('production-condition-read'):refresh);target?.focus({preventScroll:true});if(!candidates.length&&!inside)target?.scrollIntoView({block:'center'});
 });
}
function openProductionSpeedConfirm(target,stock,label,trigger,run){
 if($('production-speed-dialog').open)return;
 const cached=$('base-summary').baseProductionSnapshot,latest=productionTarget(cached?.data,target),reason=productionSpeedReason(trigger);
 if(reason||!latest||!Number.isSafeInteger(stock)||stock<=0)return;
 const cap=Math.min(stock,Math.ceil((target.finishTime-productionNow())/60));if(cap<=0)return;
 const account=accounts.find(row=>row.id===current),identityLabel=[account?.label||'当前角色',account?.lastSeen?.worldName||'区服待同步'].join(' · ');
 const targetLabel=latest.name+(latest.name!==target.buildingId?'（'+target.buildingId+'）':'')+(latest.position?' · 格子 '+latest.position:'')+' · '+label;
 productionSpeedScope={account:current,identity:productionIdentity(),target,stock,cap,trigger,run,key:trigger.dataset.speedKey,name:latest.name,position:latest.position,insideBase:!!trigger.closest('#base-production-dialog'),invalid:''};
 $('production-speed-context').textContent=identityLabel+' · '+targetLabel;$('production-speed-footer-scope').textContent=identityLabel+' · '+target.buildingId+(latest.position?' · 格子 '+latest.position:'');
 $('production-speed-target').textContent=targetLabel;$('production-speed-finish').textContent=when(target.finishTime)+'（北京时间）';$('production-speed-stock').textContent=stock+' 个';$('production-speed-cap').textContent=cap+' 个';$('production-speed-actual').textContent='尚未提交';
 $('production-speed-effect').textContent=target.kind==='factory'?'加速上方生产格后，原流程会核对该工厂成品；存在已完成成品时，会领取该工厂的已完成成品。':'加速当前农田；原有收获设置继续按游戏状态处理。';
 $('production-speed-diagnostic').textContent=JSON.stringify(target,null,2);$('production-speed-confirm').hidden=false;$('production-speed-cancel').textContent='返回';syncProductionSpeed();$('production-speed-dialog').showModal();$('production-speed-cancel').focus();
}
$('production-speed-close').onclick=$('production-speed-cancel').onclick=()=>closeProductionSpeed();
$('production-speed-dialog').addEventListener('cancel',event=>{event.preventDefault();closeProductionSpeed();});
$('base-production-dialog').addEventListener('close',()=>{if(productionSpeedScope?.insideBase)closeProductionSpeed(false);});
$('production-speed-confirm').onclick=async()=>{
 const scope=productionSpeedScope;if(!scope||scope.running||scope.finished)return;
 scope.invalid ||= productionQuoteError(scope);syncProductionSpeed();if(scope.invalid||!scope.use)return;
 scope.running=true;syncProductionSpeed();const mark=productionAttemptKey(scope.account,scope.identity,scope.target);productionSpeedAttempts.add(mark);productionSaveAttempts();
 try{scope.outcome=await scope.run(scope.use);if(scope.outcome?.sent===false||scope.outcome?.code==='CLIENT_VERSION_MISMATCH'){productionSpeedAttempts.delete(mark);productionSaveAttempts();}}
 catch(error){scope.outcome={received:false,message:error.message};}
 finally{scope.running=false;scope.finished=true;productionUpdateButtons();if(productionSpeedScope===scope)syncProductionSpeed();}
};
function renderProductionStrategies(){
 const root=clear($('production-strategy-status')),loop=consoleStore.getState().gameByAccount[current]?.loop,controls=loop?.controls??[];
 root.append(el('p','dim','以下为上次读取的已保存策略'+(Number.isSafeInteger(loop?.settingsRevision)?' · 版本 '+loop.settingsRevision:'')+'；选择不代表已经执行，完整参数沿用原设置。'));
 for(const[key,title,children]of [['building.enabled','建筑自动化',['building.collect','building.build','building.upgrade','building.finish','building.supply','building.speedUp']],['factory.enabled','工厂自动化',['factory.gain','factory.produce','factory.cooperateNative','factory.speedUp']],['farm.enabled','农田自动化',[]]]){
  const control=controls.find(row=>row.key===key),row=el('div','production-strategy-row');row.dataset.productionStrategy=key;row.append(el('strong','',title),el('span','',control?control.enabled?'已选择':'未选择':'尚未同步'));
  if(control?.blockedBy?.length)row.append(el('p','dim','受限于：'+control.blockedBy.join('、')));
  if(control?.configurationNote)row.append(el('p','dim',control.configurationNote));
  const selected=controls.filter(item=>children.includes(item.key)&&item.enabled).map(item=>item.key==='building.collect'?'自动领取产出':item.label);
  if(selected.length)row.append(el('p','dim','已选细项：'+selected.join('、')+'。关闭模块会保留这些选择。'));
  if(key==='farm.enabled')row.append(el('p','dim','作物、种子与时段参数见原农田策略；缺少数据时不推断播种条件已满足。'));
  root.append(row);
 }
}
function productionControlsUpdated(){
 const cached=$('base-summary').baseProductionSnapshot;if(cached?.account!==current)return;
 cached.stale=false;cached.identity=productionIdentity();cached.readAt=Date.now();renderProductionStrategies();renderProductionConditions();productionUpdateButtons();syncProductionSpeed();
}
function productionControlsReadFailed(){const cached=$('base-summary').baseProductionSnapshot;if(cached)cached.stale=true;else $('production-condition-read').textContent='读取失败，生产状态尚未确认，请重新读取。';renderProductionConditions();productionUpdateButtons();syncProductionSpeed();}
function resetProductionControls(){closeProductionSpeed(false);productionConditionKey='';clear($('production-condition-body'));$('production-condition-read').textContent=current?'尚未读取当前角色的生产状态。':'请先选择账号。';$('production-state-refresh').disabled=!current||snapshot.paused||disconnected.has(current);}
function renderProductionConditions(){
 const cached=$('base-summary').baseProductionSnapshot,root=$('production-condition-body');if(cached?.account!==current)return;
 const data=cached.data;$('production-condition-read').textContent=(cached.stale?'读取失败，保留 '+when(cached.readAt)+' 的旧快照；道具加速已停用。':'最近读取 '+when(cached.readAt)+'（北京时间）')+' · '+(data.idleRunning===true?'挂机中，后续轮次仍会重新核对条件':data.idleRunning===false?'当前未挂机，计划只作参考':'运行状态未提供');
 $('production-state-refresh').disabled=!current||snapshot.paused||disconnected.has(current);
 const signature=JSON.stringify([current,cached.identity,data.buildings,data.plan,data.notes]);if(signature===productionConditionKey)return;productionConditionKey=signature;
 const open=new Set([...root.querySelectorAll('details[open]')].map(node=>node.dataset.productionCondition)),scroll=root.scrollTop,focused=document.activeElement?.closest('#production-condition-body details')?.dataset.productionCondition,listScroll=new Map([...root.querySelectorAll('details')].map(node=>[node.dataset.productionCondition,node.querySelector('ul,ol')?.scrollTop??0]));clear(root);
 const active=(data.buildings??[]).filter(row=>row.level>0&&(row.building||row.awaitingFinish));
 root.append(el('h3','','已建建筑的施工状态'));
 if(active.length)root.append(table(['建筑','当前等级','施工状态'],active.map(row=>[row.displayName||row.buildingId,'lv'+row.level,row.building?'施工中；完成时间未提供':'待竣工，需游戏确认']),'sea-records'));
 else root.append(el('p','dim',Array.isArray(data.buildings)?'本次快照未列出施工或待竣工的已建建筑；未建空位见原列表。':'建筑状态未提供，不能据此判断已全部完工。'));
 const kinds=new Set(['build','upgrade','finishUpgrade','startProduce','speedUpUpgrade','speedUpProduce','farm','collectProduct','gainFactory']),steps=(data.plan??[]).filter(step=>kinds.has(step.kind));
 const plans=el('details','production-condition-list');plans.dataset.productionCondition='plan';plans.open=open.has('plan');plans.append(el('summary','','本次建筑与生产候选 · '+steps.length+' 项'),el('p','dim','来自原规划结果，未在此执行。实际还受开关、当前游戏条件、原料与预留约束。'));
 if(steps.length){const list=el('ol');for(const step of steps){const item=el('li','',step.label||'原计划未提供动作名称');if(step.costs?.length)item.append(el('small','dim','原计划用料：'+step.costs.map(cost=>(data.stock??[]).find(row=>row.id===cost.id)?.name||cost.id).map((name,index)=>name+' × '+fmt(step.costs[index].num)).join('、')));list.append(item);}plans.append(list);}else plans.append(el('p','dim','本次未列出候选动作，不代表材料、等级或权限均已满足。'));root.append(plans);
 const notes=el('details','production-condition-list');notes.dataset.productionCondition='notes';notes.open=open.has('notes');notes.append(el('summary','','查看本次整体条件记录'),el('p','dim','以下是本次读取的整体说明，可能涉及建筑、生产、订单和贸易，请按原文核对对象与材料。'));
 if(Array.isArray(data.notes)&&data.notes.length){const list=el('ul');for(const text of data.notes)list.append(el('li','',text));notes.append(list);}else notes.append(el('p','dim','本次未提供额外条件说明，不据此认定所有条件均满足。'));root.append(notes);root.scrollTop=scroll;for(const details of root.querySelectorAll('details')){const list=details.querySelector('ul,ol');if(list)list.scrollTop=listScroll.get(details.dataset.productionCondition)??0;if(focused===details.dataset.productionCondition)details.querySelector('summary')?.focus({preventScroll:true});}
}
$('production-state-refresh').onclick=async()=>{const button=$('production-state-refresh');button.disabled=true;try{await refreshManualWorld(true);}finally{button.disabled=!current||snapshot.paused||disconnected.has(current);}};
for(const button of document.querySelectorAll('[data-production-setting]'))button.onclick=()=>{if(current)$('home-root').dispatchEvent(new CustomEvent('home-setting',{detail:{account:current,key:button.dataset.productionSetting}}));};
consoleStore.subscribe((state,previous)=>{
 if(productionSpeedScope&&(state.currentAccountId!==previous.currentAccountId||state.view.page!=='manual'))closeProductionSpeed(false);
 const before=previous.accountsById[previous.currentAccountId]?.lastSeen,after=state.accountsById[state.currentAccountId]?.lastSeen;
 if(state.currentAccountId===previous.currentAccountId&&(String(before?.worldId??'')!==String(after?.worldId??'')||String(before?.playerId??'')!==String(after?.playerId??''))&&$('base-summary').baseProductionSnapshot?.account===current){resetBaseProductionView();clear($('world-factories'));resetInventory();$('production-condition-read').textContent='角色或区服已变化，请重新读取生产状态。';}
 if(state.currentAccountId!==previous.currentAccountId||state.accountsById!==previous.accountsById){$('production-state-refresh').disabled=!current||snapshot.paused||disconnected.has(current);for(const button of document.querySelectorAll('[data-production-setting]'))button.disabled=!current;}
 if(state.currentAccountId!==previous.currentAccountId||state.view.page!==previous.view.page||state.gameByAccount[current]?.loop!==previous.gameByAccount[current]?.loop)renderProductionStrategies();
 if(productionSpeedScope)syncProductionSpeed();
});
