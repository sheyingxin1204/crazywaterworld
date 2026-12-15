const historyDialog = $('config-history-dialog');
const historyStatus = $('config-history-status');
const historyBody = $('config-history-body');
const historyActions = $('config-history-actions');
let historySession;

function historyActive(session) {
  const view=consoleStore.getState().view;
  return view.page==='settings'&&!view.area&&historyDialog.open && session === historySession && session.owner === current
    && session.owner === configEditor.owner && session.serial === configEditor.serial;
}
function historySyncButtons() {
  const session=historySession;
  for(const input of historyBody.querySelectorAll('.history-name input'))input.disabled=!!session?.writing;
  for(const button of historyDialog.querySelectorAll('.history-action'))button.disabled=button.classList.contains('history-close')
    ? !!session?.writing : !!session?.working || !!(session?.unknownWrite && button.dataset.historyWrite);
}
function historyButton(label, action, primary = false, options = {}) {
  const button=el('button',primary?'history-action primary':'history-action',label);button.type='button';
  if(options.close)button.classList.add('history-close');
  if(options.historyWrite)button.dataset.historyWrite='true';
  button.onclick=()=>{
    if(options.close ? !historySession?.writing : !historySession?.working && !(options.historyWrite && historySession?.unknownWrite))action();
  };
  return button;
}
function historyScreen(title, message = '') {
  $('config-history-title').textContent=title;historyStatus.textContent=message;
  clear(historyBody);historyBody.scrollTop=0;
  clear(historyActions).append(historyButton('关闭',()=>historyDialog.close(),false,{close:true}));
}
async function historyWork(work, writing = false) {
  const session=historySession;
  if(!session || session.working || !historyActive(session))return;
  session.working=true;session.writing=writing;historyDialog.setAttribute('aria-busy','true');historySyncButtons();
  try{
    if(configPageStale() || configEditor.recoveryBlocked)throw Error('配置已变化，请关闭窗口并重新载入。');
    await work(session);
  }catch(error){if(historyActive(session))historyStatus.textContent=error.message;}
  finally{session.working=false;session.writing=false;if(session===historySession){historyDialog.removeAttribute('aria-busy');historySyncButtons();}}
}
function historyOpen(screen, opener = document.activeElement) {
  if(!current || !configEditor.draft || configEditor.owner!==current || configEditor.busy || configEditor.loading || configEditor.recoveryBlocked || configPageStale())return false;
  const row=accounts.find(account=>account.id===current),running=configEditor.runtime?.running??configEditor.data?.running;
  historySession={owner:current,serial:configEditor.serial,revision:configEditor.data?.revision,baseRevision:configEditor.data?.baseRevision,working:false,writing:false,unknownWrite:false,opener,listTop:0,selectedId:null};
  const context=$('config-history-context');if(context)context.textContent=(row?.label||row?.title||'当前账号')+' · '+(row?.lastSeen?.worldName||row?.loginWorldName||'区服待同步')+' · 基准版本 '+(historySession.revision??'未提供')+' · 打开时'+(running===true?'挂机中':running===false?'未挂机':'运行态未提供');
  configCancelSaveTimer();configBusy(true);configUpdateState();historyDialog.showModal();screen();return true;
}
historyDialog.oncancel=event=>{if(historySession?.writing)event.preventDefault();};
historyDialog.onclose=()=>{
  if(historyDialog.open)return;
  const session=historySession;historySession=null;historyDialog.removeAttribute('aria-busy');
  if(session && session.owner===configEditor.owner && session.serial===configEditor.serial){
    configBusy(false);configUpdateState();
    if(session.editError && configEditor.saveError===session.editError)configErrors(session.editError);
    else if(!session.applied && session.opener?.isConnected && !session.opener.disabled && (document.activeElement===document.body || document.activeElement===session.opener || historyDialog.contains(document.activeElement)))session.opener.focus({preventScroll:true});
  }
};
function historyName(label,value='') {
  const field=el('label','history-name',label),input=el('input');input.type='text';input.maxLength=80;input.value=value;field.append(input);historyBody.append(field);return input;
}
function historyBoundaries() {
  const details=el('details','history-boundaries');details.dataset.historySection='boundaries';details.append(el('summary','','配置与账号备份的区别'),el('p','dim','这里只保存游戏配置和自动化策略，不包含账号登录凭据、库存、游戏进度或当日用量；恢复不能撤销已经执行的游戏动作。账号备份请在账号管理中操作。'));historyBody.append(details);
}
function historyUrl(session,suffix='') {return '/api/settings/history'+suffix+'?account='+encodeURIComponent(session.owner);}
async function saveHistory(session,name,settings,draft=false) {
  try{return await call(historyUrl(session),{method:'POST',body:JSON.stringify({confirm:true,name,settings,draft})});}
  catch(error){
    if(!(error.status>=400 && error.status<500) && error.code!=='CLIENT_VERSION_MISMATCH'){
      session.unknownWrite=true;throw Error('快照保存结果待确认，不会自动重复提交。请关闭后在历史列表核对。'+error.message);
    }
    throw error;
  }
}
function historySaveScreen() {
  const dirty=configIsDirty();
  historyScreen('保存配置快照',dirty?'当前表单还有未保存修改，将备份为历史草稿，不代表已写入运行配置。关闭窗口后原自动保存继续。':'备份当前已同步配置；每个账号保留最近 50 条。保存快照不会启动挂机。');
  const name=historyName('配置名称');name.placeholder='例如：日常挂机';historyBoundaries();
  historyActions.append(historyButton('保存',()=>historyWork(async session=>{
    const title=name.value.trim();if(!title){name.focus();throw Error('请输入配置名称');}
    await saveHistory(session,title,configEditor.draft,dirty);
    if(historyActive(session))historyScreen('快照已保存','已保存「'+title+'」'+(dirty?'（历史草稿）。':'。'));
  },true),true,{historyWrite:true}));name.focus();
}
function historyList(restore = false) {
  historyScreen('历史配置','正在读取…');$('config-history-title').focus({preventScroll:true});
  void historyWork(async session=>{const {entries}=await call(historyUrl(session));if(historyActive(session))historyRenderList(entries,restore);});
}
function historyRenderList(entries,restore=false) {
  const session=historySession;clear(historyBody);historyStatus.textContent='';
  if(!entries.length)historyBody.append(el('p','dim','暂无历史配置。'));
  for(const [index,entry]of entries.entries()){
    const row=el('div','history-record');row.dataset.historyId=entry.id;
    const text=el('div','history-record-info');text.append(el('strong','',entry.name),el('small','',when(entry.at)+(entry.draft?' · 历史草稿':' · 配置快照')));
    const actions=el('div','history-record-actions');
    const remove=historyButton('删除',()=>historyWork(async active=>{
      if(!window.confirm('删除历史配置「'+entry.name+'」？'))return;
      const {entries:remaining}=await call(historyUrl(active,'/delete'),{method:'POST',body:JSON.stringify({confirm:true,id:entry.id})});
      if(!historyActive(active))return;
      active.listTop=historyBody.scrollTop;active.selectedId=remaining[Math.min(index,remaining.length-1)]?.id;
      historyRenderList(remaining,true);
    },true),false,{historyWrite:true});remove.classList.add('history-delete');
    actions.append(historyButton('查看与恢复',()=>{session.listTop=historyBody.scrollTop;session.selectedId=entry.id;void historyWork(active=>historyPreview(active,entry.id,entry));}),remove);
    row.append(text,actions);historyBody.append(row);
  }
  if(restore)requestAnimationFrame(()=>{
    if(!historyActive(session))return;
    historyBody.scrollTop=session.listTop;
    const selected=[...historyBody.querySelectorAll('[data-history-id]')].find(row=>row.dataset.historyId===session.selectedId);
    (selected?.querySelector('button')||historyActions.querySelector('button'))?.focus({preventScroll:true});
  });
}
function historyDifferences(before,after,prefix='',rows=[]) {
  const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
  if(object(before)&&object(after)){for(const key of new Set([...Object.keys(before),...Object.keys(after)]))historyDifferences(before[key],after[key],prefix?prefix+'.'+key:key,rows);}
  else if(JSON.stringify(before)!==JSON.stringify(after))rows.push({key:prefix,before,after});
  return rows;
}
function historyValue(value) {if(typeof value==='boolean')return value?'开启':'关闭';if(value==null||value==='')return '未设置';return typeof value==='object'?JSON.stringify(value):String(value);}
function historyFullRecord(value) {const full=el('details','history-full');full.dataset.historySection='full';full.append(el('summary','','查看完整配置'),el('pre','',JSON.stringify(value,null,2)));historyBody.append(full);return full;}
async function historyPreview(session,id,metadata={}) {
  let record;
  try{record=await call(historyUrl(session)+'&id='+encodeURIComponent(id));}
  catch(error){
    if(!historyActive(session))return;
    historyScreen('记录暂时无法比较','未取得可比较的配置，目前只显示列表信息，不能恢复。'+error.message);
    historyBody.append(el('strong','',metadata.name||'历史记录'),el('p','dim',when(metadata.at)));
    historyActions.append(historyButton('返回列表',()=>historyList(true)),historyButton('重新读取',()=>historyWork(active=>historyPreview(active,id,metadata))));return;
  }
  if(historyActive(session))historyCompare(session,record,configEditor.draft);
}
function historyCompare(session,record,original,restore=false) {
  const target=record.settings,valid=target&&typeof target==='object'&&!Array.isArray(target);
  const changes=valid?historyDifferences(original,target):[];
  historyScreen(record.imported?'配置导入预览':'配置差异',!valid?'该记录无法与当前配置比较，仅能查看原记录。':changes.length?'比较当前表单与候选配置；确认前不会应用。':'候选内容与当前表单相同，无需重复应用。');
  historyBody.append(el('p','history-record-name',(record.imported?'来源文件：':'所选记录：')+(record.sourceName||record.name||'未命名')));
  if(record.imported)historyBody.append(el('p','dim','已通过原接口校验（版本 '+(record.version??'未提供')+'）。将迁移游戏配置到顶部目标账号，不切换账号或登录身份。'));
  historyActions.append(historyButton(record.imported?'返回编辑':'返回列表',()=>record.imported?historyDialog.close():historyList(true)));
  const full=historyFullRecord(valid?target:record);
  if(!valid)return;
  const comparison=el('div','history-differences'),auxiliary=el('details','history-auxiliary'),auxiliaryRows=el('div','history-auxiliary-rows');auxiliary.dataset.historySection='auxiliary';
  let auxiliaryCount=0;
  for(const change of changes){
    const row=el('div','history-change'),field=configEditor.fields.get(change.key),group=configEditor.groups.get(field?.groupId);
    const value=input=>historyValue(input)+(typeof input==='number'&&field?.unit?' '+field.unit:'');
    const taskKey=change.key.startsWith('schedule.')?change.key.slice(9):null,isMapped=taskKey&&configEditor.data?.rules?.mappedTasks?.includes(taskKey);
    const task=isMapped?configEditor.data?.tasks?.find(task=>task.key===taskKey):null;
    row.append(el('strong','',task?.label|| (isMapped?'随主设置同步的项目':group?group.title+' · '+field.label:field?.label||'其他配置字段（'+change.key+'）')),el('p','','当前：'+value(change.before)),el('p','',(record.imported?'导入后：':'恢复后：')+value(change.after)));
    if(isMapped){auxiliaryCount++;auxiliaryRows.append(row);}else comparison.append(row);
  }
  historyBody.insertBefore(comparison,full);
  if(auxiliaryCount){auxiliary.append(el('summary','','随主设置同步的项目（'+auxiliaryCount+'）'),el('p','dim','这些参数随对应主设置一并保存，可展开核对，无需分别配置。'),auxiliaryRows);historyBody.insertBefore(auxiliary,full);}
  const before=original.resources,after=target.resources;
  if(after?.allowDiamonds===true && (before?.allowDiamonds!==true || after.diamondDailyLimit>before.diamondDailyLimit || after.diamondThreshold<before.diamondThreshold)){
    const resources=buildResourceProtection({settings:target,controls:configEditor.runtime?.controls||[]}),diamonds=resources.find(group=>group.id==='diamonds');
    const warning=el('div','history-risk');warning.append(el('strong','','自动钻石权限或限制将放宽'),el('p','',diamonds.parameters.filter(field=>['resources.diamondDailyLimit','resources.diamondThreshold'].includes(field.key)).map(field=>field.label+'：'+field.value).join('；')),el('p','','候选已选关联入口：'+(diamonds.items.filter(item=>item.selected).map(item=>item.label).join('、')||'当前未选已知关联入口')+'。未核实费用仍须在原任务核对。'));historyBody.insertBefore(warning,comparison);
  }
  historyBoundaries();
  if(changes.length)historyActions.append(historyButton(record.imported?'继续导入':record.errors?'取回并编辑':'继续恢复',()=>{
    session.comparisonTop=historyBody.scrollTop;session.openSections=Object.fromEntries([...historyBody.querySelectorAll('[data-history-section]')].map(section=>[section.dataset.historySection,section.open]));historyRestoreScreen(session,record,original);
  },true));
  $('config-history-title').focus({preventScroll:true});
  if(restore){for(const section of historyBody.querySelectorAll('[data-history-section]'))section.open=!!session.openSections?.[section.dataset.historySection];requestAnimationFrame(()=>{if(historyActive(session))historyBody.scrollTop=session.comparisonTop||0;});}
}
function historyPreviewImport(candidate,apply) {
  const sourceName=candidate.name||'导入配置.json';
  const record={name:'导入快照 · '+sourceName,sourceName,imported:true,version:candidate.version,settings:candidate.settings,apply};
  return historyOpen(()=>historyCompare(historySession,record,configEditor.draft),$('config-import'));
}
function historyCheckLocal(session,original) {
  if(!historyActive(session)||configPageStale()||configEditor.recoveryBlocked||configEditor.draft!==original)throw Error('当前配置或角色已变化，请重新核对差异。');
  if(configEditor.saveError?.fields?.revision)throw Error('配置已在其他页面更新，请重新载入后核对差异。');
}
async function historyCheckVersion(session,original) {
  historyCheckLocal(session,original);
  const latest=await call('/api/settings?account='+encodeURIComponent(session.owner));historyCheckLocal(session,original);
  if(latest.recovery?.required||latest.revision!==session.revision||latest.baseRevision!==session.baseRevision){
    const message='配置已在其他页面更新，请关闭窗口，重新载入后核对差异。';
    configEditor.saveError={message,fields:{revision:message}};configMessage(message,'error');configUpdateState();throw Error(message);
  }
}
function historyRestoreScreen(session,record,original) {
  const imported=record.imported;
  historyScreen(imported?'导入前保留当前草稿？':'恢复前保存草稿？',record.errors?'这份历史草稿仍有待修正字段。取回后由原校验决定能否保存。':(imported?'确认后将保存一条导入快照，并自动保存整份候选配置。':'确认后将自动保存整份候选配置。')+'不发送挂机启停操作，运行中的任务按原规则读取新设置。');
  const name=historyName('草稿名称',(imported?'导入前草稿 ':'恢复前草稿 ')+new Date().toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}));
  const importedName=imported?historyName('导入快照名称',record.name.slice(0,80)):null;
  historyBoundaries();
  historyActions.append(historyButton('返回差异',()=>historyCompare(session,record,original,true)));
  const restore=backup=>historyWork(async()=>{
    await historyCheckVersion(session,original);
    if(backup){if(!name.value.trim()){name.focus();throw Error('请输入草稿名称');}await saveHistory(session,name.value,original,true);historyCheckLocal(session,original);}
    if(imported){if(!importedName.value.trim()){importedName.focus();throw Error('请输入导入快照名称');}await saveHistory(session,importedName.value,record.settings);historyCheckLocal(session,original);}
    if(record.apply)record.apply();
    else{
      configEditor.draft=record.settings;configEditor.previewSummary=null;
      try{configRender();}catch(error){configEditor.draft=original;configRender();throw Error('无法在当前版本编辑这份历史配置：'+error.message);}
      configClearErrors();configEditor.saveRetries=0;
      configEditor.saveError=record.errors?{fields:record.errors,message:'已取回草稿，请修正标出的配置。'}:null;
      if(record.errors)session.editError=configEditor.saveError;else configMessage('');
    }
    session.applied=true;historyDialog.close();
  },true);
  historyActions.append(historyButton(imported?'确认导入':record.errors?'直接取回':'直接恢复',()=>restore(false),false,{historyWrite:!!imported}),historyButton(imported?'保存草稿并导入':record.errors?'保存草稿并取回':'保存草稿并恢复',()=>restore(true),true,{historyWrite:true}));
  $('config-history-title').focus({preventScroll:true});historySyncButtons();
}
$('config-history-save').onclick=()=>historyOpen(historySaveScreen);
$('config-history-open').onclick=()=>historyOpen(historyList);

consoleStore.subscribe((state,previous)=>{
  if(state.currentAccountId===previous.currentAccountId&&state.view.page===previous.view.page&&state.view.area===previous.view.area)return;
  if(historyDialog.open&&(state.currentAccountId!==historySession?.owner||state.view.page!=='settings'||state.view.area))historyDialog.close();
});
