// 只读运行概览：沿用原轮询、原设置定位与本角色日志，不创建游戏动作或额外定时器。
let overviewLoopData=null,overviewLoopOwner=null,overviewRenderKey='';
let overviewReadAt=0,overviewReadError=false,overviewRenderSequence=0;
const overviewViews=new Map();
const overviewActive=state=>state.view.page==='overview'&&state.view.area==='overview-task-groups';
const overviewIsGate=task=>task.group==='总控制'||/^(控制项|分组控制)/.test(task.observation?.text??'');
const overviewIssue=task=>task.observation?.state==='pending'||task.enabled&&(task.blockedBy?.length||task.observation?.state==='error');
function compactOverviewText(text){
 return String(text||'—').replaceAll('本次连接尚无检查结果','待检查').replaceAll('尚未同步当前条件','待同步')
  .replaceAll('当前没有可读取的万吨货轮','暂无万吨货轮').replaceAll('当前不在服务器','未到')
  .replaceAll('受总控限制：','受限：').replaceAll('当前没有新的联盟福利礼包','暂无联盟福利礼包');
}
function overviewView(owner,leaving=false){
 const root=$('overview-task-groups');
 const old=overviewViews.get(owner)??{};
 const view={...old,query:$('overview-task-search').value,mode:$('overview-task-filter').value,
  opened:new Set([...root.querySelectorAll('details[open][data-overview-focus]')].map(node=>node.dataset.overviewFocus)),
  scroll:leaving||overviewActive(consoleStore.getState())?window.scrollY:old.scroll??0,focus:document.activeElement?.closest('#overview-task-groups [data-overview-focus]')?.dataset.overviewFocus??old.focus};
 overviewViews.set(owner,view);return view;
}
function overviewSetting(key,owner){
 if(owner!==current)return;
 $('home-root').dispatchEvent(new CustomEvent('home-setting',{detail:{account:owner,key}}));
}
function overviewButton(label,token,run){
 const button=smallButton(label);button.type='button';button.dataset.overviewFocus=token;button.onclick=run;return button;
}
function overviewReadFailed(){
 overviewReadError=true;overviewRenderKey='';
 if(overviewLoopOwner===current&&overviewLoopData)renderAutomationOverview(overviewLoopData);
 else $('overview-task-summary').textContent='读取失败，当前运行状态尚未确认。可重新读取。';
}
function renderAutomationOverview(data){
 const owner=current,root=$('overview-task-groups');
 const sameOwner=overviewLoopOwner===owner;
 if(data!==overviewLoopData||!sameOwner){overviewReadAt=Date.now();overviewReadError=false;}
 const previous=sameOwner?overviewView(owner):overviewViews.get(owner)??{opened:new Set()};
 if(!sameOwner){$('overview-task-search').value=previous.query??'';$('overview-task-filter').value=previous.mode??'enabled';}
 overviewLoopData=data;overviewLoopOwner=owner;
 const query=$('overview-task-search').value.trim().normalize('NFKC').toLowerCase(),mode=$('overview-task-filter').value;
 const controls=[...new Map((Array.isArray(data.controls)?data.controls:[]).map(task=>[task.key,task])).values()];
 const tasks=controls.filter(task=>!overviewIsGate(task)),gates=controls.filter(overviewIsGate);
 const account=accounts.find(account=>account.id===owner),identity=[account?.label||'当前角色',account?.lastSeen?.worldName].filter(Boolean).join(' · ');
 $('overview-task-context').textContent=identity+' · '+(overviewReadError?'读取失败，以下为旧快照':snapshot.connected?'游戏已连接':'游戏未连接，记录仅供回看')+(overviewReadAt?' · 最近成功读取 '+when(overviewReadAt)+'（北京时间）':'');
 $('overview-task-clear').hidden=!query&&mode==='enabled';
 const selected=tasks.filter(task=>(mode==='all'||mode==='enabled'&&(task.enabled||overviewIssue(task))||mode==='issues'&&overviewIssue(task))&&overviewMatches(task,query));
 $('overview-task-summary').textContent=(overviewReadError?'运行状态待核对':data.running?'挂机中':'未挂机')+' · 已选动作 '+tasks.filter(task=>task.enabled).length+' / '+tasks.length+' · 受限或需核对 '+tasks.filter(overviewIssue).length+((query||mode!=='enabled')?' · 筛出动作 '+selected.length:'');
 const renderKey=JSON.stringify([owner,query,mode,data.running,snapshot.connected,overviewReadError,controls,data.fleetMaintenance]);
 if(renderKey===overviewRenderKey)return;overviewRenderKey=renderKey;
 const filterKey=JSON.stringify([owner,query,mode]),previousGroups=sameOwner&&root.filterKey===filterKey?new Set([...root.querySelectorAll('.overview-task-group')].map(node=>node.dataset.group)):new Set();
 const savedFocus=document.activeElement?.closest('#overview-task-groups [data-overview-focus]')?.dataset.overviewFocus;
 const expanded=key=>previousGroups.has(key)?previous.opened?.has('group:'+key):previous.opened?.has('group:'+key)||!!query||mode==='issues';
 root.filterKey=filterKey;clear(root);
 if(!Array.isArray(data.controls)){$('overview-task-summary').textContent='任务目录未同步，请重新读取。';return;}
 const scope=gates.filter(task=>task.group==='总控制'&&(!query||overviewMatches(task,query)||selected.some(row=>row.gates?.includes(task.key))));
 const sectionFor=(group,title)=>{const section=el('details','overview-task-group');section.dataset.group=group;section.dataset.overviewFocus='group:'+group;section.open=!!expanded(group);const summary=el('summary','',title);summary.dataset.overviewFocus='group:'+group;section.append(summary);root.append(section);return section;};
 if(scope.length){const section=sectionFor('运行范围与权限','运行范围与权限 · '+scope.length+' 项总控（不计入动作）');section.append(overviewGateList(scope,owner));}
 for(const group of [...new Set(selected.map(task=>task.group||'其他'))]){
  const items=selected.filter(task=>(task.group||'其他')===group),section=sectionFor(group,group+' · '+items.length+' 项动作 · 受限或需核对 '+items.filter(overviewIssue).length);
  const local=gates.filter(task=>task.group===group||task.group!=='总控制'&&items.some(row=>row.gates?.includes(task.key)));
  if(local.length)section.append(overviewGateList(local,owner));
  const rows=items.map(task=>{
   const title=el('div','overview-task-name',task.key==='building.collect'?'自动领取产出':task.label);
   if(task.key==='building.collect')title.append(el('small','dim','原名：收取建筑产出'));
   const condition=el('div','overview-task-condition');
   const state=task.observation?.state;
   const status=state==='pending'?'结果待确认':!task.enabled?'未选择':task.blockedBy?.length?'受总控限制':state==='error'?'最近失败':state==='waiting'?'等待中':state==='ok'?'最近成功':'尚未检查';
   condition.append(el('strong','',status),el('span','',compactOverviewText(task.condition||task.observation?.text||task.configurationNote||'待同步')));
   if(task.blockedBy?.length&&!task.blockedBy.every(label=>String(task.condition??'').includes(label)))condition.append(el('span','overview-blocked','受限于：'+task.blockedBy.join('、')));
   if(overviewReadError||!snapshot.connected)condition.append(el('small','dim','上次记录，当前条件需重新核对'));
   const progress=el('div','overview-task-progress');const record=el('details','overview-progress-full');record.dataset.overviewFocus='progress:'+task.key;record.open=previous.opened?.has(record.dataset.overviewFocus)??false;
   record.append(el('summary','',compactOverviewText(task.progress||task.observation?.text||'没有检查记录')),el('p','',compactOverviewText(task.progress||task.observation?.text||'没有检查记录')));
   progress.append(record,el('small','dim',task.observation?.checkedAt?'检查于 '+when(task.observation.checkedAt)+'（北京时间）':'检查时间未提供'));
   const actions=el('div','overview-row-actions'),setting=overviewButton('查看设置','setting:'+task.key,()=>overviewSetting(task.key,owner));
   setting.setAttribute('aria-label',task.label+'，查看设置');
   const journal=overviewButton('角色日志','journal:'+task.key,()=>{if(owner===current)$('home-root').dispatchEvent(new Event('role-journal'));});journal.setAttribute('aria-label',task.label+'，查看本角色日志');
   actions.append(setting,journal);return [title,task.enabled?'已选择':'未选择',condition,progress,actions];
  });
  const box=table(['任务','已选','运行条件','最近进度','操作'],rows);box.classList.add('overview-status-table');box.querySelectorAll('tbody tr').forEach((row,index)=>row.dataset.overviewKey=items[index].key);section.append(box);
 }
 // “全部”中单独可查没有已选子动作的总控，不把它们伪装成任务。
 const otherGates=gates.filter(task=>task.group!=='总控制'&&!selected.some(row=>row.group===task.group||row.gates?.includes(task.key))&&(mode==='all'||mode==='enabled'&&task.enabled||mode==='issues'&&overviewIssue(task))&&overviewMatches(task,query));
 if(otherGates.length){const section=sectionFor('其他分组总控','其他分组总控 · '+otherGates.length+' 项（不计入动作）');section.append(overviewGateList(otherGates,owner));}
 const maintenance=data.fleetMaintenance,repairRows=(maintenance?.rows??[]).filter(row=>(!query||('战后维修 '+row.name+' '+row.source+' '+row.condition).normalize('NFKC').toLowerCase().includes(query))&&(mode!=='issues'||['waiting','unknown'].includes(row.state)));
 const maintenanceShown=maintenance&&(mode==='all'||maintenance.enabled)&&(repairRows.length||(!query||'战后维修'.includes(query))&&maintenance.reason);
 if(maintenanceShown){
  const section=sectionFor('fleet-maintenance','战后维修 · '+repairRows.length+' 队');
  section.append(el('p','dim','沿用城战/巨轮所选舰队和自动维修参数；重复选择按调度优先级取参数。此处只读，不另计为计划动作。'));
  if(maintenance.reason)section.append(el('p','dim',maintenance.reason));
  if(maintenance.checkedAt)section.append(el('p','dim','维修检查于 '+when(maintenance.checkedAt)+'（北京时间）'));
  if(repairRows.length)section.append(table(['舰队与来源','耐久','当前条件'],repairRows.map(row=>[row.name+' · '+row.source,(row.durability??'未同步')+'/'+(row.maxDura??'未同步'),maintenance.enabled?row.condition:'监控未运行；'+row.condition]),'table-stack'));
  const actions=el('div','overview-gate-actions');actions.append(overviewButton('城战维修设置','repair:cityWar',()=>overviewSetting('cityWar.autoRepair',owner)),overviewButton('巨轮维修设置','repair:treasure',()=>overviewSetting('treasure.autoRepair',owner)));section.append(actions);
 }
 if(!selected.length&&!scope.length&&!otherGates.length&&!maintenanceShown){const empty=el('div','overview-empty');empty.append(el('p','','没有符合当前筛选的项目。'),overviewButton('清空筛选','empty-clear',overviewReset));root.append(empty);}
 const sequence=++overviewRenderSequence;
 if(savedFocus)requestAnimationFrame(()=>{if(sequence!==overviewRenderSequence||owner!==current||!overviewActive(consoleStore.getState()))return;const target=[...root.querySelectorAll('[data-overview-focus]')].find(node=>node.dataset.overviewFocus===savedFocus&&node.matches('button,summary'));(target||$('overview-task-search')).focus({preventScroll:true});});
}
function overviewMatches(task,query){
 return !query||[task.label,task.key==='building.collect'?'自动领取产出 收取建筑产出':'',task.configLabel,task.key,task.group,task.help,task.progress,task.condition,task.observation?.text,...task.blockedBy??[]].filter(Boolean).join(' ').normalize('NFKC').toLowerCase().includes(query);
}
function overviewGateList(gates,owner){
 const box=el('div','overview-gates');box.append(el('p','dim','总控不计入动作；关闭后保留已选细项。'));
 for(const gate of gates){const row=el('div','overview-gate');row.dataset.overviewGate=gate.key;row.append(el('strong','',gate.label),el('span','',gate.enabled?'已开启':'已关闭'));if(gate.blockedBy?.length)row.append(el('span','overview-blocked','受限于：'+gate.blockedBy.join('、')));if(gate.configurationNote)row.append(el('span','dim',gate.configurationNote));row.append(overviewButton('定位总控','gate:'+gate.key,()=>overviewSetting(gate.key,owner)));box.append(row);}
 return box;
}
function overviewReset(){
 $('overview-task-search').value='';$('overview-task-filter').value='enabled';if(overviewLoopOwner===current&&overviewLoopData)renderAutomationOverview(overviewLoopData);$('overview-task-search').focus();
}
$('overview-task-search').oninput=()=>{if(overviewLoopOwner===current&&overviewLoopData)renderAutomationOverview(overviewLoopData);};
$('overview-task-filter').onchange=$('overview-task-search').oninput;
$('overview-task-clear').onclick=overviewReset;
for(const [id,open]of [['overview-task-expand',true],['overview-task-collapse',false]])$(id).onclick=()=>{for(const section of $('overview-task-groups').querySelectorAll('.overview-task-group'))section.open=open;if(overviewLoopOwner===current)overviewView(current);};
$('overview-task-refresh').onclick=async()=>{const button=$('overview-task-refresh');button.disabled=true;try{await refreshLoop();}finally{button.disabled=false;}};
consoleStore.subscribe((state,previous)=>{
 const was=overviewActive(previous),active=overviewActive(state),changed=state.currentAccountId!==previous.currentAccountId;
 if(was&&(changed||!active)&&overviewLoopOwner===previous.currentAccountId)overviewView(previous.currentAccountId,true);
 if(changed){overviewLoopData=null;overviewLoopOwner=null;overviewReadAt=0;overviewReadError=false;overviewRenderKey='';clear($('overview-task-groups'));const saved=overviewViews.get(state.currentAccountId);$('overview-task-search').value=saved?.query??'';$('overview-task-filter').value=saved?.mode??'enabled';$('overview-task-context').textContent=state.currentAccountId?'正在读取当前角色':'请先添加账号';$('overview-task-summary').textContent=state.currentAccountId?'正在读取运行状态':'请选择账号';}
 if(active&&(!was||changed)){const saved=overviewViews.get(state.currentAccountId);requestAnimationFrame(()=>{if(!overviewActive(consoleStore.getState())||state.currentAccountId!==current)return;if(overviewLoopOwner===current&&overviewLoopData)renderAutomationOverview(overviewLoopData);if(saved)requestAnimationFrame(()=>{if(!overviewActive(consoleStore.getState())||state.currentAccountId!==current)return;window.scrollTo(0,saved.scroll??0);const node=[...$('overview-task-groups').querySelectorAll('[data-overview-focus]')].find(node=>node.dataset.overviewFocus===saved.focus&&node.matches('button,summary'));node?.focus({preventScroll:true});});});}
});
