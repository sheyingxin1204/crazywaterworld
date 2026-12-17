// 英雄保存计划与单次装备制作。沿用原设置、预览签名和制造接口，不启动挂机。
let craftingFrame=null,craftingScope=null,craftingReadSerial=0;
const craftingLastResult=new Map();
const heroCraftIdentity=()=>{const seen=consoleStore.getState().accountsById[current]?.lastSeen;return JSON.stringify([String(seen?.worldId??''),String(seen?.playerId??'')]);};
const heroCraftOwner=()=>{const account=accounts.find(row=>row.id===current);return [account?.label||'当前角色',account?.lastSeen?.worldName||'区服待同步'].join(' · ');};
const craftingBusy=account=>pendingProgression.has(JSON.stringify([account,'crafting']));
const craftingViewKey=frame=>JSON.stringify([frame.account,frame.identity,frame.data.buildingId]);
const craftNumber=value=>Number.isSafeInteger(value)&&value>=0?value:null;
function craftingRows(costs){return (Array.isArray(costs)?costs:[]).map(cost=>{const need=craftNumber(cost.need),have=craftNumber(cost.have);return {...cost,name:cost.name||(cost.id==='GOLD'?'金币':cost.id)||'未命名材料',need,have,missing:need!==null&&have!==null?Math.max(0,need-have):null,sources:Array.isArray(cost.sources)?cost.sources:[]};});}
function craftingCosts(costs){
 const rows=craftingRows(costs);if(!rows.length)return el('p','dim','材料清单未提供，请重新读取后再核对制造。');const result=table(['材料',{label:'需要',num:true},{label:'读取时库存',num:true},'缺口','来源'],rows.map(row=>[row.name,{text:row.need===null?'未提供':fmt(row.need),num:true},{text:row.have===null?'未提供':fmt(row.have),num:true},row.missing===null?'待核对':row.missing>0?'缺 '+fmt(row.missing):'已备齐',row.sources.join('、')||'未提供']),'sea-records');result.classList.add('crafting-cost-table');return result;
}
function craftSelection(frame){
 const recipes=Array.isArray(frame.data.recipes)?frame.data.recipes:[],key=craftingViewKey(frame);let id=selectedCraftingRecipe.get(key);
 if(id===undefined&&recipes.length){id=String((recipes.find(row=>row.canStart)||recipes[0]).makeId);selectedCraftingRecipe.set(key,id);}return {id,recipe:recipes.find(row=>String(row.makeId)===id),recipes,key};
}
function craftFingerprint(frame,action,id){const data=frame.data,recipe=action==='start'?data.recipes?.find(row=>String(row.makeId)===String(id)):null;return JSON.stringify([data.buildingId,data.state,data.season,action==='collect'?data.job:recipe]);}
function craftBlock(frame,action,id){
 if(!frame||frame.account!==current||frame.identity!==heroCraftIdentity())return '角色或区服已变化，请重新读取。';
 if(typeof frame.data.buildingId!=='string'||!frame.data.buildingId)return '装备厂标识尚未同步，请重新读取。';
 if(frame.failed)return '读取失败，以下为旧快照；请重新读取后再操作。';
 if(window.cwConsoleVersion?.isStale?.())return '当前页面已过期，请刷新后再查看。';
 if(snapshot.paused||disconnected.has(current))return '当前账号不可操作，请先核对连接状态。';
 if(action==='start'){const recipe=frame.data.recipes?.find(row=>String(row.makeId)===String(id)),rows=craftingRows(recipe?.costs);
  if(frame.data.state!=='idle')return frame.data.reason||'装备厂当前未空闲。';
  if(!recipe||!recipe.canStart||!recipe.previewKey)return recipe?.reason||'配方暂不可用，请重新读取。';
  if(!rows.length||rows.some(row=>!row.id||row.need===null||row.have===null||row.missing>0))return '本次制造材料未完整核实，请重新读取。';
 }else if(action==='collect'&&(frame.data.state!=='ready'||!frame.data.job?.previewKey))return frame.data.reason||'当前成品尚未确认，请重新读取。';
 return '';
}
function craftingActionButton(action,label,id,frame){const button=smallButton(label);button.dataset.craftingAction=action;button.dataset.craftingRecipe=id??'';button.dataset.craftingFocus=action;button.setAttribute('aria-label',label);button.onclick=()=>{if(!button.disabled&&frame.account===current&&frame.identity===heroCraftIdentity()&&craftingFrame?.account===current&&craftFingerprint(frame,action,id)===craftFingerprint(craftingFrame,action,id))openCraftingDetail(action,id,button);};return button;}
function updateCraftingButtons(){
 const box=$('crafting-view');for(const button of box.querySelectorAll('[data-crafting-action]')){const reason=craftBlock(craftingFrame,button.dataset.craftingAction,button.dataset.craftingRecipe);button.disabled=!!reason||craftingBusy(current);button.title=reason||'单次操作前核对角色、目标和材料';}
 $('crafting-refresh').disabled=!current||snapshot.paused||disconnected.has(current)||craftingBusy(current);
}
function renderCrafting(box,data,account){
 const frame=craftingFrame,labels={locked:'尚未开放',unbuilt:'待建',building:'建造中',idle:'空闲',making:'制作中',ready:'成品待领'};
 const heading=el('div','crafting-summary');heading.append(el('strong','','单次装备制作 · '+(data.buildingId||'装备厂标识未提供')),el('span','',labels[data.state]||'状态未确认'));box.append(heading);
 box.append(el('p','dim','本页单次制作。多厂自动锻造见原设置；单次操作不改变挂机与自动策略。'));
 if(data.reason)box.append(el('p','crafting-reason',data.reason));
 if(['locked','unbuilt','building'].includes(data.state)){
  if(data.requiredLevel)box.append(el('p','dim','开放等级 '+data.requiredLevel));
  if(data.buildFinishTime)box.append(el('p','dim','预计建造完成 '+when(data.buildFinishTime)+'（北京时间）；以回读状态为准'));else if(data.state==='building')box.append(el('p','dim','建造完成时间未提供，请以刷新状态为准'));
  if(data.buildCosts?.length)box.append(craftingCosts(data.buildCosts));
  if(data.state==='unbuilt'){const link=el('a','inline-link','查看建筑与空位建造设置');link.href='#config-group-building';box.append(link);}return;
 }
 if(data.job){const job=data.job,detail=el('div','crafting-job');detail.append(el('strong','',job.equipName&&job.equipName!=='待出炉'?job.equipName:job.name||'制作目标未提供'));if(job.star!==null&&job.star!==undefined)detail.append(el('span','dim','已提供星级 '+fmt(job.star)+' 星'));detail.append(el('p','dim',job.finishTime?'预计完成 '+when(job.finishTime)+'（北京时间）；成品状态以回读为准':'完成时间未提供'));box.append(detail);
  if(data.state==='ready')box.append(craftingActionButton('collect','领取成品',null,frame));
 }
 const choiceState=craftSelection(frame);if(!choiceState.recipes.length){box.append(el('p','dim','当前没有可查看的制作配方。'));return;}
 const bar=el('div','crafting-recipe-bar'),label=el('label','','制作配方'),select=el('select');select.id='crafting-recipe-select';label.htmlFor=select.id;select.dataset.craftingFocus='recipe';
 if(choiceState.id&&!choiceState.recipe){const missing=el('option','','上次所选配方暂未返回，已保留选择');missing.value=choiceState.id;select.append(missing);}
 for(const recipe of choiceState.recipes){const option=el('option','',recipe.name+(!craftBlock(frame,'start',recipe.makeId)?' · 可制造':''));option.value=String(recipe.makeId);select.append(option);}select.value=choiceState.id||'';
 select.onchange=()=>{if(frame.account!==current||frame.identity!==heroCraftIdentity())return;selectedCraftingRecipe.set(choiceState.key,select.value);drawCraftingView(craftingFrame);};bar.append(label,select);box.append(bar);
 const recipe=choiceState.recipe;if(!recipe){box.append(el('p','dim','上次所选配方暂不可用，请选其他配方或重新读取。'));return;}
 const rows=craftingRows(recipe.costs),missing=rows.filter(row=>row.missing>0).length,unknown=rows.filter(row=>row.missing===null).length;
 box.append(el('p','',recipe.name+' · '+(recipe.type||'类型未提供')+' · 基础工时 '+(craftNumber(recipe.seconds)!==null?fmt(recipe.seconds/60)+' 分钟':'未提供')),
  el('p','dim',!rows.length?'材料清单未提供，请重新读取。':unknown?'有 '+unknown+' 种材料未完整提供，不能据此判断已备齐':missing?'还缺 '+missing+' 种材料':'本次已提供的材料已备齐'));
 const inspect=smallButton(missing?'查看缺少的 '+missing+' 种材料':'查看配方材料');inspect.classList.add('crafting-materials-trigger');inspect.setAttribute('aria-haspopup','dialog');inspect.dataset.craftingFocus='materials';inspect.onclick=()=>{if(frame.account===current&&frame.identity===heroCraftIdentity())openCraftingDetail('view',recipe.makeId,inspect);};const actions=el('div','crafting-actions');actions.append(inspect);if(data.state==='idle'){const action=craftingActionButton('start','预览制作 1 件',recipe.makeId,frame);action.setAttribute('aria-label','预览制作 1 件：'+recipe.name);actions.append(action);}box.append(actions);
 const inline=el('div','crafting-materials-inline');inline.append(craftingCosts(recipe.costs));box.append(inline);if(recipe.reason)box.append(el('p','crafting-reason',recipe.reason));
 const rules=el('details','crafting-rules');rules.append(el('summary','','单次制作与自动锻造的区别'),el('p','dim','本页使用普通材料单次制作；万能补足由自动锻造单独设置。产物和星级按游戏规则及领取结果确认。'));box.append(rules);
}
function drawCraftingView(frame){
 if(!frame||frame.account!==current)return;const box=$('crafting-view'),focus=box.contains(document.activeElement)?document.activeElement.dataset.craftingFocus:null,scroll=box.querySelector('.crafting-materials-inline')?.scrollTop??0;
 clear(box);renderCrafting(box,frame.data,frame.account);const materials=box.querySelector('.crafting-materials-inline');if(materials)materials.scrollTop=scroll;updateCraftingButtons();
 if(focus)[...box.querySelectorAll('[data-crafting-focus]')].find(node=>node.dataset.craftingFocus===focus&&!node.disabled)?.focus({preventScroll:true});
}
function heroEquipmentReadSuccess(id,box,data,account){
 const readAt=Date.now();delete box.dataset.readFailed;box.querySelector('.hero-craft-read-error')?.remove();
 if(id==='hero-plan'){
  $('hero-plan-read').textContent=heroCraftOwner()+' · 已保存版本 '+(data.revision??'未提供')+' · 读取于 '+when(readAt)+'（北京时间）';
  const signature=JSON.stringify([data.settings?.heroes,data.settings?.loop?.heroes,data.settings?.forge,data.catalog?.heroes,data.catalog?.forgeBuildings,data.catalog?.forgeRecipes,data.recovery,data.compatibility]);
  if(box.progressSnapshot!==signature){const scroll=box.querySelector('.hero-plan-targets')?.scrollTop??0,expanded=box.querySelector('.hero-forge-plan')?.open;clear(box);renderHeroPlan(box,data,account);const list=box.querySelector('.hero-plan-targets');if(list)list.scrollTop=scroll;const forge=box.querySelector('.hero-forge-plan');if(forge&&expanded!==undefined)forge.open=expanded;box.progressSnapshot=signature;}return;
 }
 const prior=craftingFrame,signature=JSON.stringify({...data,serverNow:undefined});craftingFrame={account,identity:heroCraftIdentity(),data,readAt,serial:++craftingReadSerial,failed:false};
 $('crafting-read-state').textContent=heroCraftOwner()+' · 读取于 '+when(readAt)+'（北京时间）';
 if(box.progressSnapshot!==signature||prior?.failed){drawCraftingView(craftingFrame);box.progressSnapshot=signature;}else updateCraftingButtons();syncCraftingDetail();
}
function heroEquipmentReadFailed(id,box){
 if(id==='crafting'){if(craftingFrame?.account===current)craftingFrame.failed=true;$('crafting-read-state').textContent=craftingFrame?'读取失败，保留 '+when(craftingFrame.readAt)+' 的旧快照。请重新读取后再操作。':'读取失败，装备厂状态尚未确认。';updateCraftingButtons();syncCraftingDetail();}
 else $('hero-plan-read').textContent=box.progressSnapshot?'读取失败，以下保留上次读取的已保存策略；请重新读取核对。':'读取失败，当前保存计划尚未确认，请重新读取。';
 box.dataset.readFailed='true';if(!box.progressSnapshot)box.textContent='读取失败，请重新读取；原设置入口仍可使用。';
}
function heroEquipmentReadReset(id){
 if(id==='crafting'){craftingFrame=null;closeCraftingDetail(false);$('crafting-read-state').textContent=current?'请连接后读取装备厂状态。':'请先选择账号。';}
 else $('hero-plan-read').textContent=current?'等待读取已保存策略。':'请先选择账号。';
}
function renderHeroPlan(box,data,account){
 const heroes=data.settings?.heroes;if(!heroes){box.append(el('p','dim','未提供可读取的养成配置，请到原设置核对。'));return;}
 box.append(el('p','dim','以下是已保存的养成选择，实际执行仍需挂机、总控和游戏资源条件满足。'));
 const switches=el('div','order-state-tags');for(const[label,value]of [['养成总开关',heroes.enabled],['加入挂机',data.settings?.loop?.heroes]])switches.append(chip(value===true?'ready':'unknown',label+(value===true?'已开启':value===false?'已关闭':'未提供')));box.append(switches);
 if(heroes.enabled!==true||data.settings?.loop?.heroes!==true)box.append(el('p','dim','组合开关尚未全部开启；关闭养成会保留目标与单项选择。'));
 const names=new Map((data.catalog?.heroes??[]).map(row=>[String(row.value),row.label])),ids=Array.isArray(heroes.heroIds)?heroes.heroIds:[];
 if(ids.length){box.append(el('strong','','指定英雄 · 保留保存顺序'));const list=el('ol','hero-plan-targets');for(const id of ids)list.append(el('li','',names.get(String(id))||String(id)));box.append(list);if(!names.size)box.append(el('p','dim','英雄目录暂未提供，以上按已保存的标识显示。'));}
 else box.append(el('p','','未指定英雄，暂停培养。'));
 box.append(el('p','dim','万能碎片：'+(heroes.universal===true?'允许用于升星':heroes.universal===false?'禁止用于升星':'权限未提供')+' · 保留英雄经验：'+(craftNumber(heroes.keepExp)!==null?fmt(heroes.keepExp):'未提供')));
 const controls=el('div','hero-plan-controls');for(const[key,label]of [['heroes.enabled','调整养成设置'],['schedule.freeRecruit','免费与券招募设置'],['appointments.enabled','任命设置']]){const button=smallButton(label);button.onclick=()=>{if(account===current)$('home-root').dispatchEvent(new CustomEvent('home-setting',{detail:{account,key}}));};controls.append(button);}box.append(controls);
 const forge=data.settings?.forge;if(forge){const section=el('details','hero-forge-plan');section.append(el('summary','','已保存的自动锻造选择'));
  const factoryNames=new Map((data.catalog?.forgeBuildings??[]).map(row=>[String(row.value),row.label])),selected=Array.isArray(forge.buildingIds)?forge.buildingIds:[];
  section.append(el('p','', '普通自动锻造：'+(forge.enabled===true?'已选':forge.enabled===false?'未选':'未提供')),
   el('p','dim',selected.length?'已选工厂：'+selected.map(id=>factoryNames.get(String(id))||String(id)).join('、'):'尚未选择自动锻造工厂。'),
   el('p','dim','游戏原生自动锻造的保存选择：'+(forge.nativeAuto===true?'已选':forge.nativeAuto===false?'未选':'未提供')+'。保存选择不代表游戏开关已同步。'),
   el('p','dim','军备竞赛装备打造由活动独立设置。停止工具挂机不会关闭游戏内已开启的原生自动锻造。'));
  const settings=smallButton('查看多厂自动锻造设置');settings.onclick=()=>{if(account===current)$('home-root').dispatchEvent(new CustomEvent('home-setting',{detail:{account,key:'forge.enabled'}}));};section.append(settings);box.append(section);
 }
}
function openCraftingDetail(action,id,trigger){
 if($('crafting-detail-dialog').open||!craftingFrame||craftingFrame.account!==current)return;
 const frame=craftingFrame,recipe=frame.data.recipes?.find(row=>String(row.makeId)===String(id));if(action!=='collect'&&!recipe)return;
 craftingScope={account:current,identity:frame.identity,frame,action,id,trigger,fingerprint:craftFingerprint(frame,action==='view'?'start':action,id),invalid:'',phase:'preview'};
 const job=frame.data.job,name=action==='collect'?(job?.equipName&&job.equipName!=='待出炉'?job.equipName:job?.name||'本批装备'):recipe.name;
 $('crafting-detail-title').textContent=action==='start'?'确认单次制作':action==='collect'?'领取成品':'配方材料';
 $('crafting-detail-context').textContent=heroCraftOwner()+' · '+frame.data.buildingId;$('crafting-detail-target').textContent=(action==='collect'?'成品：':'配方：')+name;$('crafting-detail-footer-scope').textContent=heroCraftOwner()+' · '+frame.data.buildingId;
 const body=clear($('crafting-detail-body'));body.append(el('p','dim','本窗口为 '+when(frame.readAt)+'（北京时间）的快照；库存未在此占用，提交时沿用原校验。'));
 if(action==='collect'){body.append(el('p','','领取当前装备厂已完成的一件成品，不开启新制作。'));if(job?.star!==null&&job?.star!==undefined)body.append(el('p','dim','已提供星级 '+fmt(job.star)+' 星'));}
 else{body.append(el('p','', '配方类型：'+(recipe.type||'未提供')), el('p','dim','本次只按下列普通材料清单制作一件，不使用万能补足，也不修改自动锻造设置。产物与星级按游戏规则及领取结果确认。'),craftingCosts(recipe.costs));}
 const last=craftingLastResult.get(craftingViewKey(frame));if(last?.unclear&&action!=='view')body.prepend(el('p','crafting-prior-result',action==='collect'?'上次请求结果仍需核对。本次只核对并领取当前显示的成品，不开启新制作。':'上次请求结果仍需核对。请先看本角色日志或游戏；再次确认会发起新的一次制作，可能多做一件。'));
 const log=smallButton('核对本角色日志');log.onclick=()=>{if(craftingScope?.account===current)$('home-root').dispatchEvent(new Event('role-journal'));};body.append(log);
 const confirm=$('crafting-detail-confirm');confirm.hidden=action!=='start';confirm.textContent=action==='start'?'确认制作 1 件':'确认领取这件';$('crafting-detail-cancel').textContent='返回';syncCraftingDetail();$('crafting-detail-dialog').showModal();$('crafting-detail-cancel').focus();if(action==='collect')void executeCraftingCommand(craftingScope);
}
function syncCraftingDetail(){
 const scope=craftingScope;if(!scope)return;if(scope.account!==current||scope.identity!==heroCraftIdentity()||consoleStore.getState().view.page!=='heroes'){closeCraftingDetail(false);return;}
 const confirm=$('crafting-detail-confirm'),notice=$('crafting-detail-notice');
 if(scope.phase==='checking'){notice.textContent='正在重新读取并核对目标、材料和预览。此时返回会取消尚未提交的操作。';confirm.disabled=true;return;}
 if(scope.phase==='posting'){notice.textContent='正在提交并回读结果。关闭窗口不会取消已发出的操作。';confirm.disabled=true;return;}
 if(scope.phase==='finished'){confirm.hidden=true;$('crafting-detail-title').textContent='单次装备请求反馈';notice.textContent=scope.outcome?.received?(scope.outcome.result?.label||'已收到请求响应')+'。'+(craftingFrame?.failed?'回读失败，请返回后重新读取核对。':'已重新读取装备厂状态。'):'请求结果仍需核对：'+(scope.outcome?.message||'未取得明确响应')+'。已尝试回读，本窗口不重复提交。';return;}
 if(scope.action==='view'){notice.textContent=craftingFrame?.failed?'读取失败，本窗口保留打开时材料快照。':craftFingerprint(craftingFrame,'start',scope.id)!==scope.fingerprint?'最新读取已变化，本窗口保留打开时材料，请返回后重新查看。':'只读配方快照；返回后可查看最新读取结果。';return;}
 scope.invalid ||= craftBlock(craftingFrame,scope.action,scope.id);
 if(!scope.invalid&&craftFingerprint(craftingFrame,scope.action,scope.id)!==scope.fingerprint)scope.invalid='装备厂、配方或库存已变化，请返回后重新查看。';
 notice.textContent=scope.invalid||'确认前将再读取一次核对。这里只执行本次单件操作，不启动挂机。';confirm.disabled=!!scope.invalid||craftingBusy(current);
}
function closeCraftingDetail(restore=true){
 const scope=craftingScope;craftingScope=null;if($('crafting-detail-dialog').open)$('crafting-detail-dialog').close();if(!restore||!scope||scope.account!==current||consoleStore.getState().view.page!=='heroes')return;
 requestAnimationFrame(()=>{if(scope.account!==current||scope.identity!==heroCraftIdentity()||consoleStore.getState().view.page!=='heroes')return;const candidates=[scope.trigger,...$('crafting-view').querySelectorAll('[data-crafting-focus]')];const target=candidates.find(node=>node?.isConnected&&!node.disabled&&node.getClientRects().length&&(node===scope.trigger||node.dataset.craftingFocus===(scope.action==='view'?'materials':scope.action)))||$('crafting-recipe-select')||($('crafting-refresh').disabled?$('crafting-read-state'):$('crafting-refresh'));target?.focus({preventScroll:true});if(!scope.trigger?.isConnected)target?.scrollIntoView({block:'center'});});
}
$('crafting-refresh').onclick=()=>refreshProgression();
$('crafting-detail-close').onclick=$('crafting-detail-cancel').onclick=()=>closeCraftingDetail();$('crafting-detail-dialog').addEventListener('cancel',event=>{event.preventDefault();closeCraftingDetail();});
async function executeCraftingCommand(scope){
 if(!scope||scope.action==='view'||scope.phase!=='preview'||scope.invalid)return;
 scope.invalid=craftBlock(craftingFrame,scope.action,scope.id);if(scope.invalid){syncCraftingDetail();return;}
 const key=JSON.stringify([scope.account,'crafting']);if(pendingProgression.has(key))return;pendingProgression.add(key);scope.phase='checking';updateCraftingButtons();syncCraftingDetail();const before=craftingFrame.serial;
 try{
  await refreshProgression('crafting');
  if(craftingScope!==scope||scope.account!==current||scope.identity!==heroCraftIdentity()||consoleStore.getState().view.page!=='heroes')return;
  const reason=craftBlock(craftingFrame,scope.action,scope.id);if(reason||craftingFrame.serial<=before||craftFingerprint(craftingFrame,scope.action,scope.id)!==scope.fingerprint){scope.invalid=reason||'装备厂、配方或库存已变化，请返回后重新预览。';scope.phase='preview';return;}
  const data=craftingFrame.data,recipe=data.recipes?.find(row=>String(row.makeId)===String(scope.id));const payload=scope.action==='start'?{buildingId:data.buildingId,makeId:recipe.makeId,previewKey:recipe.previewKey}:{buildingId:data.buildingId,previewKey:data.job.previewKey};
  scope.phase='posting';syncCraftingDetail();
  try{const result=await call('/api/equipment/crafting/'+(scope.action==='start'?'start':'collect'),{method:'POST',body:JSON.stringify({...payload,confirm:true})});scope.outcome={received:true,result};}
  catch(error){scope.outcome={received:false,message:error.message};if(scope.account===current)reportError(error);}
  craftingLastResult.set(craftingViewKey(scope.frame),{unclear:!scope.outcome.received,label:scope.outcome.result?.label||scope.outcome.message});
  if(scope.account===current&&scope.identity===heroCraftIdentity()&&consoleStore.getState().view.page==='heroes')await refreshProgression('crafting');scope.phase='finished';
 }finally{pendingProgression.delete(key);updateCraftingButtons();if(craftingScope===scope)syncCraftingDetail();}
}
$('crafting-detail-confirm').onclick=()=>executeCraftingCommand(craftingScope);
consoleStore.subscribe((state,previous)=>{
 const changed=state.currentAccountId!==previous.currentAccountId,old=previous.accountsById[previous.currentAccountId]?.lastSeen,now=state.accountsById[state.currentAccountId]?.lastSeen;
 if(craftingScope&&(changed||state.view.page!=='heroes'))closeCraftingDetail(false);
 if(!changed&&(String(old?.worldId??'')!==String(now?.worldId??'')||String(old?.playerId??'')!==String(now?.playerId??''))){for(const id of ['hero-plan','crafting']){viewVersions.set(id,(viewVersions.get(id)||0)+1);const box=$(id+'-view');clear(box);delete box.progressSnapshot;box.removeAttribute('aria-busy');heroEquipmentReadReset(id);}if(state.view.page==='heroes')$('crafting-read-state').textContent='角色或区服已变化，请重新读取本页。';}
 if(changed){craftingFrame=null;closeCraftingDetail(false);}updateCraftingButtons();if(craftingScope)syncCraftingDetail();
});
