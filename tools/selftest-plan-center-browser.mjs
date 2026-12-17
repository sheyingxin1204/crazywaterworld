// 自动化中心：独立端口与账号，仅使用隔离设置接口，禁止真实游戏连接或启停。
import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {chromium} from 'playwright-core';
const temp=fs.realpathSync(os.tmpdir()),directory=fs.mkdtempSync(path.join(temp,'cw-plan-center-'));process.env.CW_DATA_DIR=directory;process.env.CW_CONFIG_PACK=path.join(directory,'config.json');process.env.CW_RESOURCE_AUTO_UPDATE='0';fs.writeFileSync(process.env.CW_CONFIG_PACK,JSON.stringify([[1,'BuildingUnlockCfg',{data:[{buildingType:'远征船',buildingId:'1远征船'}]}]]));
const {saveStore}=await import('../src/accounts.mjs');const {defaultSettings,saveAutomationSettings,loadAutomationSettings}=await import('../src/automation-settings.mjs');const {createConsole}=await import('../src/server.mjs');const {GameClient}=await import('../src/client.mjs');let connections=0;GameClient.prototype.connect=async()=>{connections++;throw Error('禁止真实游戏连接');};
const executablePath=[process.env.CW_BROWSER_TEST_EXECUTABLE,chromium.executablePath(),'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(file=>file&&fs.existsSync(file));assert(executablePath);
const output=path.resolve('output/plan-center');fs.mkdirSync(output,{recursive:true});const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};const gate=()=>({entered:deferred(),release:deferred(),done:deferred()});
try{for(const width of [1440,768,360,320]){
 const a='plan-a-'+width,b='plan-b-'+width,accounts=[a,b].map((id,index)=>({id,label:index?'方案乙船长':'方案甲船长',url:'wss://fixture.invalid',login:{},automation:{enabled:false,autoStart:false,paused:true},lastSeen:{nickname:'同名角色',worldId:index?2002:1001,worldName:index?'海岛2002服':'海岛1001服',level:33}}));saveStore({activeId:a,accounts});const settings=defaultSettings();Object.assign(settings.loop,{world:true,dailies:true});Object.assign(settings.building,{enabled:true,collect:true,upgrade:true});settings.gold.enabled=true;settings.schedule.seasonChest=true;settings.schedule.shop=true;settings.schedule.mail=true;settings.dailies.claimGift=true;settings.resources.diamondThreshold=77;settings.factory.demandPriority.reverse();saveAutomationSettings(a,settings,{revision:0});saveAutomationSettings(b,defaultSettings(),{revision:0});const baseline=loadAutomationSettings(a),other=loadAutomationSettings(b);const app=createConsole({port:0,protocol:{},resourceUpdates:false});let browser,activeWrite;
 try{
  const base=await app.listen();browser=await chromium.launch({executablePath,headless:true});const page=await browser.newPage({viewport:{width,height:720},isMobile:width<600,hasTouch:width<600});page.setDefaultTimeout(15000);const errors=[],writes=[];let settingsReads=0,dropAfter=false,abortBefore=false,failRead=false,nextWrite=null,runningView=false,freezeRevision,nextAlphaRead;page.on('pageerror',e=>errors.push(e.message));page.on('request',request=>{if(request.method()==='POST')writes.push({path:new URL(request.url()).pathname,account:new URL(request.url()).searchParams.get('account'),body:request.postDataJSON()});});
  await page.route('**/api/settings?**',async route=>{
   if(route.request().method()==='GET'){settingsReads++;if(failRead)return route.fulfill({status:503,json:{error:'模拟回读失败'}});return route.continue();}
   if(abortBefore){abortBefore=false;await route.abort('failed');return;}
   const response=await route.fetch(),held=nextWrite;nextWrite=null;if(held){held.entered.resolve();await held.release.promise;}
   if(dropAfter){dropAfter=false;await route.abort('failed');}else await route.fulfill({response});held?.done.resolve();
  });
  await page.route('**/api/loop?**',async route=>{const response=await route.fetch(),data=await response.json();const isAlpha=new URL(route.request().url()).searchParams.get('account')===a;data.running=isAlpha&&runningView;const held=isAlpha?nextAlphaRead:null;if(held){nextAlphaRead=null;held.entered.resolve();await held.release.promise;}if(freezeRevision!==undefined)data.settingsRevision=freezeRevision;await route.fulfill({response,json:data});});
  await page.route('**/api/overview?**',async route=>{const id=new URL(route.request().url()).searchParams.get('account');await route.fulfill({json:{player:accounts.find(account=>account.id===id)?.lastSeen,resources:[],status:{connected:false,paused:true,looping:runningView}}});});
  const center=page.locator('#automation-root'),review=page.getByRole('dialog',{name:'计划变更预览',exact:true}),taskDialog=page.getByRole('dialog',{name:'任务配置详情',exact:true}),task=key=>center.locator('[data-plan-task="'+key+'"]');
  const reads=()=>settingsReads,posts=()=>writes.filter(write=>write.path==='/api/settings').length;
  async function ready(){await page.waitForFunction(()=>{const button=document.querySelector('#automation-root .plan-scheme:nth-of-type(3)');return button&&!button.disabled;});}
  async function showPreview(){await center.getByRole('button',{name:/^预览变更/}).click();await review.waitFor({state:'visible'});}
  async function showAll(){await center.getByRole('navigation',{name:'任务分类'}).getByRole('button',{name:/^全部任务/}).click();await center.getByLabel('筛选任务',{exact:true}).selectOption('全部');}
  async function fit(dialog,height=720){for(const selector of ['.plan-dialog-heading','.plan-review-footer']){const r=await dialog.locator(selector).boundingBox();assert(r&&r.y>=0&&r.y+r.height<=height,'确认角色与操作不截断：'+selector+' '+JSON.stringify(r));}assert(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth));}
  await page.goto(base);await page.locator('#tabs [data-tab=automation]').click();await ready();assert.equal(await center.locator('.plan-scheme').count(),3);assert.equal(await center.getByRole('button',{name:/^我的配置/}).getAttribute('aria-pressed'),'true');assert.equal(writes.length,0);
  runningView=true;
  const oldPlanRead=gate();
  nextAlphaRead=oldPlanRead;
  const pendingPlan=page.evaluate(()=>refreshLoop());
  try{
   await oldPlanRead.entered.promise;
   await page.evaluate(id=>selectLoadedAccount(id),b);
   await ready();
   await center.getByRole('button',{name:/^自己挑选/}).click();
   await ready();await showAll();
   const betaGift=task('dailies.claimGift').getByRole('switch');
   assert.equal(await betaGift.isChecked(),Boolean(other.settings.dailies.claimGift));
   assert.notEqual(other.settings.dailies.claimGift,baseline.settings.dailies.claimGift);
   const betaIdentity=await center.locator('.plan-identity').innerText();
   assert.match(betaIdentity,/方案乙船长.*海岛2002服/);
   oldPlanRead.release.resolve();
   await pendingPlan;
   assert.equal(await betaGift.isChecked(),Boolean(other.settings.dailies.claimGift));
   assert.equal(await center.locator('.plan-identity').innerText(),betaIdentity);
   assert.equal(posts(),0,'切号和旧计划到达时不自动保存');
  }finally{oldPlanRead.release.resolve();}
  await page.evaluate(id=>selectLoadedAccount(id),a);await ready();
  runningView=false;await page.evaluate(()=>refreshLoop());
  await center.getByRole('button',{name:/^自己挑选/}).click();await ready();await showAll();await center.getByLabel('筛选任务',{exact:true}).selectOption('已选');assert.equal(await center.locator('.plan-item').count(),7,'总控不得计入具体动作');assert.equal(await center.locator('[data-plan-task="loop.world"]').count(),0);
  await task('dailies.claimGift').getByRole('button',{name:'查看详情 每日免费赠礼',exact:true}).click();await taskDialog.waitFor();assert.match(await taskDialog.innerText(),/方案甲船长.*海岛1001服/);assert.match(await taskDialog.innerText(),/每日任务与奖励总开关 · 未选/);await fit(taskDialog);await taskDialog.getByRole('button',{name:'查看本角色日志',exact:true}).click();await page.locator('#journal-dialog').waitFor({state:'visible'});await page.keyboard.press('Escape');assert(await taskDialog.isVisible(),'内层日志关闭不关闭任务详情');assert(await page.locator('#journal-dialog').isHidden());await taskDialog.getByRole('button',{name:'定位条件',exact:true}).click();await page.locator('#config-field-dailies-enabled').waitFor({state:'visible'});assert.equal(await page.locator('#config-field-dailies-enabled').isChecked(),false);assert.equal(posts(),0,'定位条件不改变原开关');await page.locator('#tabs [data-tab=automation]').click();await ready();await task('dailies.claimGift').getByRole('button',{name:'查看详情 每日免费赠礼',exact:true}).click();await taskDialog.getByRole('switch',{name:'每日免费赠礼',exact:true}).click();assert.equal(loadAutomationSettings(a).settings.dailies.claimGift,true);await page.keyboard.press('Escape');await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='筛选任务');assert.equal(posts(),0);
  await center.getByRole('button',{name:/^我的配置/}).click();const swap=page.getByRole('dialog',{name:'替换本页草稿',exact:true});await swap.waitFor();await swap.getByRole('button',{name:'保留当前草稿',exact:true}).click();await center.getByLabel('筛选任务',{exact:true}).selectOption('全部');assert.equal(await task('dailies.claimGift').getByRole('switch').isChecked(),false);await center.getByRole('button',{name:/^我的配置/}).click();await swap.getByRole('button',{name:'确认替换草稿',exact:true}).click();await ready();assert.equal(posts(),0);assert.deepEqual(loadAutomationSettings(a),baseline);
  await center.getByRole('navigation',{name:'任务分类'}).getByRole('button',{name:/^总开关/}).click();await center.getByRole('switch',{name:'自动钻石消耗总开关',exact:true}).click();await showPreview();assert.match(await review.innerText(),/自动钻石权限将放开/);assert.match(await review.innerText(),/每日自动钻石预算/);assert.match(await review.innerText(),/每日钻石点金/);await review.getByRole('button',{name:'返回修改',exact:true}).click();assert.equal(posts(),0);await center.getByRole('button',{name:/^我的配置/}).click();await swap.getByRole('button',{name:'确认替换草稿',exact:true}).click();await ready();
  await page.evaluate(id=>document.getElementById('home-root').dispatchEvent(new CustomEvent('home-setting',{detail:{account:id,key:'treasure.maxProgress'}})),a);await page.locator('#config-field-treasure-maxProgress').fill('');await page.locator('#tabs [data-tab=automation]').click();await center.getByRole('status').filter({hasText:'高级配置存在未保存'}).waitFor();const invalidDraft=await page.evaluate(()=>JSON.stringify(configEditor.draft));assert(await center.getByRole('button',{name:/^只领免费奖励/}).isDisabled());assert.equal(await page.evaluate(()=>JSON.stringify(configEditor.draft)),invalidDraft);assert.equal(posts(),0,'无效高级草稿不被新方案覆盖');await page.evaluate(id=>document.getElementById('home-root').dispatchEvent(new CustomEvent('home-setting',{detail:{account:id,key:'treasure.maxProgress'}})),a);await page.locator('#config-field-treasure-maxProgress').fill('90');await page.locator('#config-state').filter({hasText:'配置已同步'}).waitFor();await page.locator('#tabs [data-tab=automation]').click();await ready();
  await center.getByRole('button',{name:/^只领免费奖励/}).click();await review.waitFor();assert.match(await review.locator('.plan-dialog-heading').innerText(),/方案甲船长.*海岛1001服.*基准版本 1/);assert.match(await review.innerText(),/自动升级建筑/);assert.match(await review.innerText(),/钥匙/);await review.locator('.plan-dialog-body').evaluate(node=>{node.scrollTop=node.scrollHeight;});await fit(review);await page.screenshot({path:path.join(output,'review-'+width+'.png'),animations:'disabled'});if(width===320){await page.setViewportSize({width,height:480});await fit(review,480);await page.screenshot({path:path.join(output,'review-short-'+width+'.png'),animations:'disabled'});await page.setViewportSize({width,height:720});}assert.equal(posts(),0);await review.getByRole('button',{name:'返回修改',exact:true}).click();assert.equal(posts(),0);assert.deepEqual(loadAutomationSettings(a),baseline);await page.screenshot({path:path.join(output,'center-'+width+'.png'),animations:'disabled'});
  runningView=true;await page.evaluate(()=>refreshLoop());await showPreview();await review.getByRole('button',{name:'确认并更新运行计划',exact:true}).waitFor();activeWrite=gate();nextWrite=activeWrite;await review.getByRole('button',{name:'确认并更新运行计划',exact:true}).evaluate(node=>{node.click();node.click();});await activeWrite.entered.promise;assert.equal(posts(),1);await page.evaluate(id=>selectLoadedAccount(id),b);await ready();assert.match(await center.locator('.plan-identity').innerText(),/方案乙船长.*海岛2002服/);activeWrite.release.resolve();await activeWrite.done.promise;activeWrite=null;assert.deepEqual(loadAutomationSettings(b),other);assert.equal(loadAutomationSettings(a).settings.dailies.claimGift,true);assert.equal(loadAutomationSettings(a).settings.schedule.seasonChest,false);assert.equal(loadAutomationSettings(a).settings.resources.diamondThreshold,77);assert.deepEqual(loadAutomationSettings(a).settings.factory.demandPriority,baseline.settings.factory.demandPriority);assert.equal(app.sessions.get(a).loop.running,false);assert.equal(connections,0);
  runningView=false;await page.evaluate(id=>selectLoadedAccount(id),a);await ready();await showAll();await center.getByLabel('筛选任务',{exact:true}).selectOption('全部');await task('dailies.claimGift').getByRole('switch').click();assert.equal(await taskDialog.count(),0,'任务开关只改草稿，不自动弹详情');await showPreview();const readBefore=reads(),postBefore=posts();
  const disconnectDuringSave=gate();
  nextWrite=disconnectDuringSave;
  dropAfter=true;
  const connection=page.locator('#console-offline');
  const roleStatus=page.locator('#account-picker-status');
  await roleStatus.waitFor({state:'visible'});
  await review.getByRole('button',{name:'仅保存计划',exact:true}).click();
  await disconnectDuringSave.entered.promise;
  try{
   failRead=true;
   await page.context().setOffline(true);
   await page.evaluate(()=>refreshAccountStatuses());
   await connection.filter({hasText:'当前运行状态未知'}).waitFor();
   assert(await roleStatus.isHidden(),'失联不继续展示缓存的角色连接状态');
   disconnectDuringSave.release.resolve();
   await review.getByRole('status').filter({hasText:/回读失败|Failed to fetch/}).waitFor();
   assert.equal(posts(),postBefore+1,'断网时不重发写入');
   assert(await review.getByRole('button',{name:'仅保存计划',exact:true}).isDisabled());
   await page.screenshot({path:path.join(output,'offline-save-'+width+'.png'),animations:'disabled'});
  }finally{
   disconnectDuringSave.release.resolve();
   failRead=false;
   await page.context().setOffline(false);
  }
  await page.evaluate(()=>refreshAccountStatuses());
  await connection.waitFor({state:'hidden'});
  await roleStatus.waitFor({state:'visible'});
  await review.getByRole('button',{name:'重新核对保存值',exact:true}).click();
  await center.getByRole('status').filter({hasText:'已回读确认'}).waitFor();
  assert.equal(posts(),postBefore+1,'重连只回读，不重发保存');
  assert(reads()>readBefore,'结果未知先回读');
  assert.equal(loadAutomationSettings(a).settings.dailies.claimGift,false);
  await center.getByRole('button',{name:/^自己挑选/}).click();await ready();await showAll();await task('dailies.claimGift').getByRole('switch').click();await showPreview();const current=loadAutomationSettings(a);freezeRevision=current.revision;const secondWindow=await browser.newPage({viewport:{width,height:720},isMobile:width<600,hasTouch:width<600});
  try{
   await secondWindow.goto(base);
   await secondWindow.locator('#account-picker-title').filter({hasText:'方案甲船长'}).waitFor();
   await secondWindow.locator('#tabs [data-tab="settings"]').click();
   await secondWindow.locator('[data-config-tab="base"]').click();
   const family=await secondWindow.evaluate(()=>baseFamilies.find(item=>item.groups.includes('factory')).id);
   await secondWindow.locator('[data-config-family="'+family+'"]').click();
   const factoryTab=secondWindow.locator('[data-config-group="factory"]');
   if(await factoryTab.isVisible())await factoryTab.click();
   const keepStock=secondWindow.locator('#config-field-factory-keepStock');
   await keepStock.waitFor({state:'visible'});
   assert.equal(await keepStock.inputValue(),String(current.settings.factory.keepStock));
   const firstSave=secondWindow.waitForResponse(response=>new URL(response.url()).pathname==='/api/settings'&&response.request().method()==='POST');
   await keepStock.fill('888');
   await keepStock.press('Tab');
   const response=await firstSave;
   assert(response.ok(),await response.text());
   assert.equal(loadAutomationSettings(a).settings.factory.keepStock,888);
  }finally{await secondWindow.close();}await review.getByRole('button',{name:'仅保存计划',exact:true}).click();await review.getByText(/已回读版本/).waitFor();assert(await review.getByRole('button',{name:'仅保存计划',exact:true}).isDisabled());assert.equal(loadAutomationSettings(a).settings.dailies.claimGift,false);await review.getByRole('button',{name:'基于最新值重建预览',exact:true}).click();freezeRevision=undefined;await page.evaluate(()=>refreshLoop());await page.waitForFunction(()=>!document.querySelector('.plan-dialog .plan-primary')?.disabled);await review.getByRole('button',{name:'仅保存计划',exact:true}).click();await center.getByRole('status').filter({hasText:'配置已保存。未改变挂机状态。'}).waitFor();assert.equal(loadAutomationSettings(a).settings.dailies.claimGift,true);assert.equal(loadAutomationSettings(a).settings.factory.keepStock,888,'重新比较保留其他窗口更新的参数');
  await showAll();await task('dailies.claimGift').getByRole('switch').click();await showPreview();failRead=true;abortBefore=true;const beforeFailure=posts();await review.getByRole('button',{name:'仅保存计划',exact:true}).click();await review.getByRole('status').filter({hasText:'模拟回读失败'}).waitFor();assert.equal(posts(),beforeFailure+1);assert(await review.getByRole('button',{name:'仅保存计划',exact:true}).isDisabled());const downloaded=page.waitForEvent('download');await review.getByRole('button',{name:'下载草稿',exact:true}).click();const file=await downloaded,document=JSON.parse(fs.readFileSync(await file.path(),'utf8'));assert.equal(document.format,'crazywaterworld-automation');assert.equal(document.settings.dailies.claimGift,false);assert.equal(document.settings.factory.keepStock,888);assert(!JSON.stringify(document).includes('fixture.invalid'));failRead=false;await review.getByRole('button',{name:'重新核对保存值',exact:true}).click();await review.getByRole('button',{name:'基于最新值重建预览',exact:true}).waitFor();await review.getByRole('button',{name:'基于最新值重建预览',exact:true}).click();await page.evaluate(()=>refreshLoop());await review.getByRole('button',{name:'返回修改',exact:true}).click();
  await page.evaluate(()=>window.cwConsoleVersion.reject('模拟控制台已更新'));await page.locator('#console-version-warning').waitFor();const staleDownload=page.waitForEvent('download');await page.locator('#console-version-download').click();const staleFile=await staleDownload,staleDoc=JSON.parse(fs.readFileSync(await staleFile.path(),'utf8'));assert.equal(staleDoc.settings.dailies.claimGift,false,'全局过期提示也导出本页计划草稿');await page.locator('#console-version-dismiss').click();
  const beforePausedFixture=loadAutomationSettings(a);
  const paidPlan=structuredClone(baseline.settings);
  Object.assign(paidPlan.treasure,{enabled:true,autoJoin:true,fleetIds:['1远征船'],followNames:['隔离跟随船长']});
  saveAutomationSettings(a,paidPlan,{revision:beforePausedFixture.revision});
  const pausedBaseline=loadAutomationSettings(a);
  await page.reload();
  await page.locator('#tabs [data-tab=automation]').click();await ready();
  const writesBeforePausedPlan=writes.length;
  await center.getByRole('button',{name:/^只领免费奖励/}).click();await review.waitFor();
  assert.match(await review.innerText(),/巨轮/);
  assert.match(await review.innerText(),/购买/);
  assert.match(await review.innerText(),/钥匙/);
  assert.match(await review.innerText(),/自动升级建筑/);
  await review.getByRole('button',{name:'返回修改',exact:true}).click();
  assert.deepEqual(loadAutomationSettings(a),pausedBaseline);
  assert.equal(writes.length,writesBeforePausedPlan);
  await showPreview();
  const pausedResponse=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/settings'&&response.request().method()==='POST');
  await review.getByRole('button',{name:'仅保存计划',exact:true}).click();
  const result=await pausedResponse;assert(result.ok(),await result.text());
  await center.getByRole('status').filter({hasText:'配置已保存。未改变挂机状态。'}).waitFor();
  assert.deepEqual(writes.slice(writesBeforePausedPlan).map(write=>[write.path,write.account]),[['/api/settings',a]]);
  const pausedPlan=loadAutomationSettings(a).settings;
  assert.equal(pausedPlan.building.upgrade,false);
  assert.equal(pausedPlan.treasure.enabled,false);
  assert.equal(pausedPlan.treasure.autoJoin,pausedBaseline.settings.treasure.autoJoin);
  assert.deepEqual(pausedPlan.treasure.fleetIds,pausedBaseline.settings.treasure.fleetIds);
  assert.equal(pausedPlan.schedule.shop,false);
  assert.equal(pausedPlan.schedule.seasonChest,false);
  assert.equal(pausedPlan.dailies.claimGift,true);
  assert.deepEqual(pausedPlan.treasure.followNames,pausedBaseline.settings.treasure.followNames);
  assert.equal(pausedPlan.resources.diamondThreshold,pausedBaseline.settings.resources.diamondThreshold);
  assert.equal(app.sessions.get(a).loop.running,false);
  const collectOnly=defaultSettings();
  collectOnly.building.collect=true;
  saveAutomationSettings(a,collectOnly,{revision:loadAutomationSettings(a).revision});
  await page.reload();
  const collectBaseline=loadAutomationSettings(a).settings;
  const openBuildingSetting=async key=>{
   await page.locator('#home-root').waitFor({state:'attached'});
   await page.evaluate(({account,key})=>document.getElementById('home-root').dispatchEvent(new CustomEvent('home-setting',{detail:{account,key}})),{account:a,key});
   await page.locator('#config-field-'+key.replace('.','-')).waitFor({state:'visible'});
   await page.locator('#config-state').filter({hasText:'配置已同步'}).waitFor();
  };
  const openGate=async key=>{
   const id='#config-field-'+key.replace('.','-');
   const saved=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/settings'&&response.request().method()==='POST');
   await page.locator(id).check();
   const response=await saved;
   assert(response.ok(),await response.text());
   await page.locator('#config-state').filter({hasText:'配置已同步'}).waitFor();
  };
  const beforeGates=writes.length;
  await openBuildingSetting('building.collect');
  const restrictions=page.locator('#config-field-building-collect-note');
  await restrictions.filter({hasText:/基地执行总开关、建筑总开关/}).waitFor();
  await restrictions.getByRole('button',{name:'定位开关'}).click();
  await openGate('loop.world');
  await openBuildingSetting('building.collect');
  await restrictions.filter({hasText:'建筑总开关'}).waitFor();
  assert.doesNotMatch(await restrictions.innerText(),/基地执行总开关/);
  await restrictions.getByRole('button',{name:'定位开关'}).click();
  await openGate('building.enabled');
  await openBuildingSetting('building.collect');
  assert(!await restrictions.isVisible()||!(await restrictions.innerText()).includes('建筑总开关'));
  assert.deepEqual(writes.slice(beforeGates).map(write=>[write.path,write.account]),[['/api/settings',a],['/api/settings',a]]);
  const expectedCollect=structuredClone(collectBaseline);
  expectedCollect.loop.world=true;
  expectedCollect.building.enabled=true;
  assert.deepEqual(loadAutomationSettings(a).settings,expectedCollect);
  assert.deepEqual(loadAutomationSettings(b),other);assert(!writes.some(write=>['/api/loop/start','/api/loop/stop','/api/connect','/api/accounts/pause'].includes(write.path)));assert.equal(connections,0);assert.deepEqual(errors,[]);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));console.log('通过：'+width+'px 三方案、动作总控计数、详情返回、预览取消、仅保存、回读冲突与过期草稿保护');
 }finally{activeWrite?.release.resolve();await browser?.close();app.server.closeAllConnections();await app.close();}
}}finally{assert.equal(path.dirname(directory),temp);fs.rmSync(directory,{recursive:true,force:true});}
