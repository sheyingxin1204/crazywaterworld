// 完整运行概览：独立账号与随机端口；数据来自模拟响应，禁止游戏连接与写操作。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
const temp=fs.realpathSync(os.tmpdir()),directory=fs.mkdtempSync(path.join(temp,'cw-running-overview-'));
process.env.CW_DATA_DIR=directory;process.env.CW_CONFIG_PACK=path.join(directory,'config.json');process.env.CW_RESOURCE_AUTO_UPDATE='0';fs.writeFileSync(process.env.CW_CONFIG_PACK,'[]');
const {saveStore,describeAccount}=await import('../src/accounts.mjs');
const {GameClient}=await import('../src/client.mjs');
const {createConsole}=await import('../src/server.mjs');
let connections=0;GameClient.prototype.connect=async()=>{connections++;throw Error('验收禁止游戏连接');};
const executablePath=[process.env.CW_BROWSER_TEST_EXECUTABLE,chromium.executablePath(),'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(file=>file&&fs.existsSync(file));assert(executablePath);
const output=path.resolve('output/running-overview');fs.mkdirSync(output,{recursive:true});
const accounts=['running-a','running-b'].map((id,index)=>({id,label:index?'概览乙船长':'概览甲船长',url:'wss://fixture.invalid',login:{},automation:{enabled:false,autoStart:false,paused:true},lastSeen:{nickname:index?'乙角色':'甲角色',worldId:index?2002:1001,worldName:index?'海岛2002服':'海岛1001服',level:33}}));
try{
 for(const width of [1440,768,360,320]){
  saveStore({activeId:accounts[0].id,accounts});const app=createConsole({port:0,protocol:{},resourceUpdates:false});let browser;
  try{
   const base=await app.listen(),loop=await fetch(base+'/api/loop?account=running-a').then(response=>response.json()),now=Math.floor(Date.now()/1000);
   const original=key=>{const task=loop.controls.find(task=>task.key===key);assert(task,key);return structuredClone(task);};
   const gate=(key,enabled)=>({...original(key),enabled,blockedBy:[],observation:{state:'unseen',text:'控制项：已保存范围'}});
   const action=(key,enabled,state,text,blockedBy=[])=>({...original(key),enabled,blockedBy,observation:{state,text,checkedAt:now},progress:key==='gold.enabled'?'游戏今日累计 80 钻石（原始记录）':text,condition:blockedBy.length?'受总控限制：'+blockedBy.join('、'):state==='pending'?'请求已发出，回执尚未确认':text});
   let controls=[gate('loop.world',false),gate('loop.dailies',true),gate('resources.allowDiamonds',false),gate('dailies.enabled',true),gate('building.enabled',false),gate('factory.enabled',true),
    action('building.collect',true,'unseen','本次连接尚无检查结果',['基地执行总开关','建筑总开关']),
    action('building.upgrade',false,'pending','升级请求回执待核对'),action('factory.gain',true,'waiting','距离生产结束还有 40 秒'),
    action('gold.enabled',true,'ok','游戏今日点金已有记录',['自动钻石消耗总开关']),action('dailies.claimGift',true,'ok','每日免费赠礼已达目标'),
    action('dailies.claimWeeklyChest',false,'unseen','本周未选择'),action('schedule.ticketRecruit',true,'error','最近招募失败，材料不足'),
    {...action('treasure.enabled',true,'unseen','尚未同步当前条件'),observation:{state:'unseen',text:'尚未同步当前条件'}}];
   const baseline=structuredClone(controls),maintenance={enabled:true,checkedAt:now,reason:'有舰队等待维修回执',rows:Array.from({length:12},(_,index)=>({name:index<2?'同名远征舰队':'远征舰队 '+index,source:index%2?'万吨巨轮':'联盟城战',state:index===0?'unknown':index===1?'waiting':'ready',durability:index===0?0:50,maxDura:100,condition:index===0?'维修请求结果待确认':index===1?'汽油不足，等待补充':'耐久足够，不维修'}))};
   let readFailure=false,empty=false,noAccounts=false,hold=null,release=null,held=false;
   const writes=[],errors=[];let streams=0;app.server.on('request',request=>{if(request.url.startsWith('/api/events'))streams++;});
   browser=await chromium.launch({executablePath,headless:true});const page=await browser.newPage({viewport:{width,height:720},hasTouch:width<600,isMobile:width<600,timezoneId:'America/Los_Angeles'});page.setDefaultTimeout(12000);page.on('pageerror',error=>errors.push(error.message));
   await page.route('**/api/**',async route=>{
    const request=route.request(),url=new URL(request.url()),id=url.searchParams.get('account')||'running-a';
    if(request.method()==='POST'){writes.push(url.pathname);await route.abort();return;}
    if(url.pathname==='/api/accounts'){await route.fulfill({json:{activeId:noAccounts?null:'running-a',accounts:noAccounts?[]:accounts.map(account=>({...describeAccount(account),status:{connected:false,paused:true,looping:false,state:'IDLE'}}))}});return;}
    if(url.pathname==='/api/loop'){
     if(id==='running-a'&&hold&&!held){held=true;await hold;}
     if(readFailure){await route.fulfill({status:503,json:{error:'模拟读取失败'}});return;}
     await route.fulfill({json:{...loop,running:false,controls:empty?[]:id==='running-b'?[{...baseline[10],key:'dailies.claimGift',label:'乙角色独有赠礼',group:'乙角色任务'}]:[...controls,{...controls[6]}],fleetMaintenance:empty||id==='running-b'?null:maintenance}});return;
    }
    if(url.pathname==='/api/overview'){const account=accounts.find(account=>account.id===id);await route.fulfill({json:{player:account?.lastSeen,account:describeAccount(account),status:{connected:false,paused:true},resources:[]}});return;}
    await route.continue();
   });
   const root=page.locator('#overview-task-groups'),summary=page.locator('#overview-task-summary'),query=page.locator('#overview-task-search'),filter=page.locator('#overview-task-filter');
   const open=async()=>{await page.evaluate(()=>document.getElementById('island-root').dispatchEvent(new CustomEvent('overview-area',{detail:'overview-task-groups'})));await root.waitFor({state:'visible'});await summary.filter({hasText:'已选动作'}).waitFor();};
   const row=key=>root.locator('tr[data-overview-key="'+key+'"]');
   await page.goto(base);await page.locator('#account-picker-title').filter({hasText:'概览甲船长'}).waitFor();await open();
   assert.match(await summary.innerText(),/已选动作 6 \/ 8 · 受限或需核对 4/,'同一动作只算一次，总控不计动作');
   assert.match(await page.locator('#overview-task-context').innerText(),/概览甲船长 · 海岛1001服.*游戏未连接.*北京时间/);
   const expectedTime=new Date(now*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
   await page.screenshot({path:path.join(output,'first-screen-'+width+'.png'),animations:'disabled'});await page.locator('#overview-task-expand').click();
   assert.equal(await row('building.collect').count(),1);assert.equal(await row('dailies.claimWeeklyChest').count(),0);assert.equal(await row('building.upgrade').count(),1,'停用项的待确认结果仍须核对');
   assert.match(await row('building.collect').innerText(),/已选择.*受总控限制/s);assert.match(await row('building.collect').innerText(),/基地执行总开关、建筑总开关/);
   for(const [key,status,condition] of [
    ['factory.gain','等待中','距离生产结束还有 40 秒'],
    ['dailies.claimGift','最近成功','每日免费赠礼已达目标'],
    ['schedule.ticketRecruit','最近失败','材料不足'],
    ['treasure.enabled','尚未检查','待同步'],
   ]){
    assert.equal(await row(key).locator('.overview-task-condition strong').innerText(),status);
    assert.match(await row(key).locator('.overview-task-condition').innerText(),new RegExp(condition));
   }
   assert.match(await row('factory.gain').innerText(),/等待中/);assert.match(await row('building.upgrade').innerText(),/未选择.*结果待确认/s);
   assert.match(await row('gold.enabled').innerText(),/游戏今日累计 80 钻石/);assert.match(await row('gold.enabled').innerText(),/上次记录，当前条件需重新核对/);assert((await row('gold.enabled').innerText()).includes(expectedTime));
   for(const word of ['自动领取产出','收取建筑产出']){await query.fill(word);assert.equal(await root.locator('tr[data-overview-key]').count(),1);assert.equal(await row('building.collect').count(),1);}
   await page.locator('#overview-task-clear').click();await filter.selectOption('issues');assert.equal(await root.locator('tr[data-overview-key]').count(),4);assert.equal(await row('schedule.ticketRecruit').count(),1);
   for(const key of ['factory.gain','dailies.claimGift','treasure.enabled'])assert.equal(await row(key).count(),0,'该状态不计入受限：'+key);
   const repairs=root.locator('[data-group="fleet-maintenance"]');if(!await repairs.evaluate(node=>node.open))await repairs.locator('summary').click();assert.equal(await repairs.locator('tbody tr').count(),2);assert.match(await repairs.innerText(),/0\/100.*维修请求结果待确认/s);
   await filter.selectOption('all');await page.locator('#overview-task-expand').click();assert.equal(await root.locator('tr[data-overview-key]').count(),8);assert.equal(await repairs.locator('tbody tr').count(),12);
   await page.screenshot({path:path.join(output,'overview-'+width+'.png'),animations:'disabled'});await root.locator('[data-group="基地"]').evaluate(node=>node.scrollIntoView({block:'start'}));await page.screenshot({path:path.join(output,'tasks-'+width+'.png'),animations:'disabled'});
   const target=row('building.collect').getByRole('button',{name:'收取建筑产出，查看设置',exact:true});await target.focus();
   controls[6].condition='受限于原有总控，最新状态补充';await page.evaluate(()=>refreshLoop());await page.waitForFunction(()=>document.activeElement?.dataset.overviewFocus==='setting:building.collect');
   assert(await root.locator('[data-group="基地"]').evaluate(node=>node.open),'轮询保留展开状态');
   await target.evaluate(node=>node.addEventListener('click',()=>{window.overviewLeavingScroll=scrollY;},{capture:true,once:true}));await target.click();await page.locator('#config-field-building-collect').waitFor({state:'visible'});
   assert.equal(writes.length,0,'定位原设置不写入');await open();await page.waitForFunction(()=>Math.abs(scrollY-window.overviewLeavingScroll)<3);assert(await target.evaluate(node=>node===document.activeElement),'返回恢复来源按钮焦点');
   assert.equal(await filter.inputValue(),'all');
   await row('gold.enabled').getByRole('button',{name:'每日钻石点金，查看本角色日志',exact:true}).click();await page.locator('#journal-dialog').waitFor({state:'visible'});assert.equal(await page.evaluate(()=>window.cwConsoleStore.getState().view.logAccount),'running-a');await page.keyboard.press('Escape');assert.equal(await page.locator('#journal-dialog').isVisible(),false);
   await query.fill('没有此项xyz');await root.getByText('没有符合当前筛选的项目。').waitFor();await root.getByRole('button',{name:'清空筛选',exact:true}).click();assert.equal(await query.inputValue(),'');assert.equal(await filter.inputValue(),'enabled');
   await page.locator('#overview-task-expand').click();readFailure=true;await page.locator('#overview-task-refresh').click();await page.locator('#overview-task-context').filter({hasText:'读取失败，以下为旧快照'}).waitFor();assert.match(await summary.innerText(),/运行状态待核对/);assert.equal(await row('building.collect').count(),1);
   await page.screenshot({path:path.join(output,'read-failure-'+width+'.png'),animations:'disabled'});readFailure=false;await page.locator('#overview-task-refresh').click();await page.waitForFunction(()=>{const text=document.getElementById('overview-task-context').textContent;return text.includes('最近成功读取')&&!text.includes('读取失败');});assert.doesNotMatch(await page.locator('#overview-task-context').innerText(),/读取失败/);
   await query.fill('收取建筑产出');hold=new Promise(resolve=>release=resolve);const lateRead=page.evaluate(()=>refreshLoop());const deadline=Date.now()+5000;while(!held&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10));assert(held,'旧角色读取确已在途');
   await page.evaluate(()=>selectLoadedAccount('running-b'));await summary.filter({hasText:'已选动作 1 / 1'}).waitFor();assert.equal(await query.inputValue(),'');release();hold=null;await lateRead;await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));assert.match(await root.innerText(),/乙角色任务/);assert.doesNotMatch(await root.innerText(),/自动领取产出|海岛1001服/);
   await page.evaluate(()=>selectLoadedAccount('running-a'));await summary.filter({hasText:'已选动作 6 / 8'}).waitFor();assert.equal(await query.inputValue(),'收取建筑产出');assert.equal(await row('building.collect').count(),1);
   for(let index=0;index<3;index++){await page.locator('#tabs [data-tab="automation"]').click();await open();}assert.equal(streams,1,'跨页不增加 SSE');
   await page.locator('#overview-task-clear').click();empty=true;await page.evaluate(()=>refreshLoop());await root.getByText('没有符合当前筛选的项目。').waitFor();assert.match(await summary.innerText(),/已选动作 0 \/ 0/);
   empty=false;await page.evaluate(()=>refreshLoop());await page.locator('#overview-task-expand').click();if(width===320){await page.setViewportSize({width:320,height:480});await root.locator('[data-group="基地"]').evaluate(node=>node.scrollIntoView({block:'start'}));await page.screenshot({path:path.join(output,'short-320.png'),animations:'disabled'});}
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'整页不得横向溢出');
   const small=await root.locator('button:visible').evaluateAll(nodes=>nodes.filter(node=>{const box=node.getBoundingClientRect();return box.width<43.5||box.height<43.5;}).map(node=>node.textContent));assert.deepEqual(small,[],'触摸目标至少44px');
   noAccounts=true;await page.evaluate(()=>loadAccounts(true));await page.locator('#overview-task-context').filter({hasText:'请先添加账号'}).waitFor();assert.equal(await root.locator('tr[data-overview-key]').count(),0);
   assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);console.log('通过：'+width+'px 动作口径、旧名搜索、受限/待确认、维修明细、原设置与日志、返回/轮询/切号、失联只读与零写入');await page.close();
  }finally{if(browser)await browser.close();await app.close();}
 }
 assert.equal(connections,0);
}finally{assert.equal(path.dirname(fs.realpathSync(directory)),temp);fs.rmSync(directory,{recursive:true,force:true});}
