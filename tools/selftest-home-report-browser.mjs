// 首页报告：测试账号、独立端口与假运行记录，所有查看路径禁止写入及真实游戏连接。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {chromium} from 'playwright-core';
const temp=fs.realpathSync(os.tmpdir()),directory=fs.mkdtempSync(path.join(temp,'cw-home-report-'));
process.env.CW_DATA_DIR=directory;process.env.CW_CONFIG_PACK=path.join(directory,'config.json');process.env.CW_RESOURCE_AUTO_UPDATE='0';fs.writeFileSync(process.env.CW_CONFIG_PACK,'[]');
const {saveStore,describeAccount}=await import('../src/accounts.mjs');
const {GameClient}=await import('../src/client.mjs');const {createConsole}=await import('../src/server.mjs');
let connections=0;GameClient.prototype.connect=async()=>{connections++;throw Error('禁止真实游戏连接');};
const executablePath=[process.env.CW_BROWSER_TEST_EXECUTABLE,chromium.executablePath(),'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(file=>file&&fs.existsSync(file));assert(executablePath);
const output=path.resolve('output/home-report');fs.mkdirSync(output,{recursive:true});
const accounts=['report-a','report-b'].map((id,index)=>({id,label:index?'报告乙船长':'报告甲船长',url:'wss://fixture.invalid',login:{},automation:{autoStart:false,enabled:false,paused:true},lastSeen:{nickname:index?'乙角色':'甲角色',worldId:index?2002:1001,worldName:index?'海岛2002服':'海岛1001服',level:33}}));
try{
 for(const width of [1440,1280,768,360,320]){
  saveStore({activeId:'report-a',accounts});const app=createConsole({port:0,protocol:{},resourceUpdates:false});let browser;
  try{
   const base=await app.listen(),loop=await fetch(base+'/api/loop?account=report-a').then(response=>response.json());
   const now=Math.floor(Date.now()/1000),leaves=loop.controls.filter(control=>control.group!=='总控制'&&!/^(控制项|分组控制)/.test(control.observation?.text||'')).slice(0,14);
   assert.equal(leaves.length,14);
   const original=leaves.map((control,index)=>({...control,label:'报告任务'+index,enabled:index!==0,blockedBy:[],configurationNote:undefined,observation:{state:index===0?'pending':index<3?'error':index===12?'ok':index===13?undefined:'waiting',text:index===0?'赠送回执待确认':'记录 '+index,checkedAt:index===13?null:now}}));
   let controls=structuredClone(original),noAccounts=false,holdAlphaLoop=false;
   let markAlphaLoopRequested,releaseAlphaLoop;
   const writes=[],errors=[];let streams=0;app.server.on('request',request=>{if(request.url.startsWith('/api/events'))streams++;});
   browser=await chromium.launch({executablePath,headless:true});const page=await browser.newPage({viewport:{width,height:720},isMobile:width<600,hasTouch:width<600});page.setDefaultTimeout(12000);page.on('pageerror',error=>errors.push(error.message));
   await page.route('**/api/**',async route=>{
    const request=route.request(),url=new URL(request.url()),id=url.searchParams.get('account')||'report-a';if(request.method()==='POST')writes.push({path:url.pathname,account:id});
    if(url.pathname==='/api/accounts'){await route.fulfill({json:{activeId:noAccounts?null:'report-a',accounts:noAccounts?[]:accounts.map(account=>({...describeAccount(account),status:{connected:true,paused:account.id==='report-b',looping:account.id==='report-a',state:'IDLE'}}))}});return;}
    if(url.pathname==='/api/loop'){
     if(id==='report-a'&&holdAlphaLoop){holdAlphaLoop=false;await new Promise(resolve=>{releaseAlphaLoop=resolve;markAlphaLoopRequested();});}
     await route.fulfill({json:{...loop,running:id==='report-a',controls:id==='report-b'?[{...original[3],key:'report.b',label:'乙账号独有任务'}]:[...controls,{...controls[3]}]}});return;}
    if(url.pathname==='/api/overview'){const account=accounts.find(account=>account.id===id);await route.fulfill({json:{player:account?.lastSeen,account:describeAccount(account),status:{connected:true,paused:id==='report-b',looping:id==='report-a'},resources:[]}});return;}
    await route.continue();
   });
   const report=page.getByRole('region',{name:'托管报告',exact:true});
   const taskRow=key=>report.locator('.report-row[data-report-key="'+key+'"]');
   await page.goto(base);await report.locator('.report-row').first().waitFor();
   assert.equal(await report.locator('.report-filters button').filter({hasText:/^全部 14$/}).count(),1,'重复引用只算一次，未确认停用项仍列入报告');
   assert.match(await report.locator('.report-plan').innerText(),/已选 13 项/);assert.match(await report.locator('.report-pending').innerText(),/有 1 项结果待确认/);
   assert.equal(await report.locator('.report-row').first().getAttribute('data-report-key'),original[0].key);assert.equal(await taskRow(original[0].key).locator('[data-status]').innerText(),'待确认');
   if(width>=1024){const third=await report.locator('.report-row').nth(2).boundingBox();assert(third&&third.y+third.height<=720,'720高首屏应看到前三条事项：'+JSON.stringify(third));}
   await page.screenshot({path:path.join(output,'overview-'+width+'.png'),animations:'disabled'});
   if(width<=850)await taskRow(original[0].key).click();await page.locator('#report-detail').getByRole('button',{name:'核对本角色日志',exact:true}).click();await page.locator('#journal-dialog').waitFor({state:'visible'});await page.locator('#logs-close').click();
   await report.locator('.report-filters button').filter({hasText:/^等待中 /}).click();await report.locator('.report-all').click();const selectedKey=original[9].key;
   await taskRow(selectedKey).click();assert.equal(await taskRow(selectedKey).getAttribute('aria-pressed'),'true');assert.equal(await page.locator('#report-detail').count(),1);
   if(width<=850){assert(await page.locator('#report-detail').evaluate(node=>node.previousElementSibling?.dataset.reportKey===node.querySelector('button')?.closest('.report')?.querySelector('.report-row[aria-pressed=true]')?.dataset.reportKey),'手机详情紧跟所选任务');assert(await page.locator('#report-detail').evaluate(node=>!!node.closest('.report-body')));}
   else assert(await page.locator('#report-detail').evaluate(node=>!node.closest('.report-body')));
   await page.screenshot({path:path.join(output,'detail-'+width+'.png'),animations:'disabled'});
   const setting=page.locator('#report-detail > button').last();await setting.evaluate(node=>node.addEventListener('click',()=>{window.reportLeavingScroll=scrollY;},{capture:true,once:true}));await setting.click();await page.locator('#config-root').waitFor({state:'visible'});
   await page.locator('#tabs [data-tab=overview]').click();await report.waitFor();await page.waitForFunction(()=>Math.abs(scrollY-window.reportLeavingScroll)<3);
   assert.equal(await report.locator('.report-filters [aria-pressed=true]').innerText(),'等待中 9');assert.equal(await taskRow(selectedKey).getAttribute('aria-pressed'),'true');assert.equal(await report.locator('.report-all').innerText(),'收起列表');assert(await taskRow(selectedKey).evaluate(node=>node===document.activeElement),'返回时恢复所选任务焦点');
   for(let pass=0;pass<3;pass++){await page.locator('#tabs [data-tab=automation]').click();await page.locator('#tabs [data-tab=overview]').click();await report.waitFor();}
   assert.equal(streams,1,'报告往返不增加事件流订阅');assert.equal(await taskRow(selectedKey).getAttribute('aria-pressed'),'true');
   await report.locator('.report-filters button').filter({hasText:/^全部 /}).click();const pollKey=original[4].key;await taskRow(pollKey).click();
   for(let index=5;index<=10;index++)controls[index].observation={state:'error',text:'新发现的条件 '+index,checkedAt:now+1};
   await page.evaluate(()=>refreshLoop());assert(await taskRow(pollKey).isVisible(),'轮询重排后仍保留所选行');assert.equal(await taskRow(pollKey).getAttribute('aria-pressed'),'true');assert.match(await page.locator('#report-detail').innerText(),new RegExp(original[4].label),'轮询不抢走所选任务');
   if(width<=850){await page.locator('.report-collapse').click();assert.equal(await page.locator('#report-detail').count(),0);await taskRow(original[0].key).click();}
   await report.getByRole('button',{name:'查看待确认',exact:true}).click();assert.equal(await report.locator('.report-row').count(),1);assert.equal(await report.locator('.report-row [data-status]').innerText(),'待确认');
   controls[0].observation={state:'waiting',text:'已核对，无待确认记录',checkedAt:now+2};await page.evaluate(()=>refreshLoop());assert.equal(await report.locator('.report-pending').count(),0);assert.equal(await report.locator('.report-row').count(),0);assert.match(await report.locator('.report-blank').innerText(),/此分类暂无任务/);
   const yesterday=now-86400;controls=original.map(control=>({...control,observation:{state:'ok',text:'上一日的最近成功记录',checkedAt:yesterday}}));await page.evaluate(()=>refreshLoop());await report.locator('.report-filters button').filter({hasText:/^最近成功 /}).click();
   assert.equal(await report.locator('.report-title h2').innerText(),'最近运行情况');const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(yesterday*1000);assert((await report.innerText()).includes(day),'最近检查显示记录所属的完整日期');assert(!(await report.innerText()).includes('今日已完成'));
   await report.locator('.report-row').first().click();const oldKey=await report.locator('.report-row[aria-pressed=true]').getAttribute('data-report-key');const alphaLoopRequested = new Promise(resolve => { markAlphaLoopRequested = resolve; });
   holdAlphaLoop = true;
   const delayedAlphaRefresh = page.evaluate(()=>refreshLoop());
   await alphaLoopRequested;
   await page.evaluate(()=>selectLoadedAccount('report-b'));await report.getByText('乙账号独有任务',{exact:true}).first().waitFor();assert.match(await report.locator('.report-filters [aria-pressed=true]').innerText(),/^全部 /);assert.equal(await report.locator('.report-row').count(),1);assert(!(await report.innerText()).includes('上一日的最近成功记录'));
   const pausedReport = await report.innerText();
   const pausedAction = await page.locator('#account-pause').innerText();
   releaseAlphaLoop();
   await delayedAlphaRefresh;
   assert.equal(await report.innerText(), pausedReport, '甲的迟到报告不会改写乙');
   assert.equal(await page.locator('#account-pause').innerText(), pausedAction, '甲的迟到运行状态不会改写乙的操作按钮');
   await page.evaluate(()=>selectLoadedAccount('report-a'));await report.locator('.report-row').first().waitFor();assert.match(await report.locator('.report-filters [aria-pressed=true]').innerText(),/^最近成功 /);assert.equal(await taskRow(oldKey).getAttribute('aria-pressed'),'true');
   const nextWidth=width>850?320:1440;await page.setViewportSize({width:nextWidth,height:720});await page.waitForFunction(narrow=>{const detail=document.getElementById('report-detail');return detail&&!!detail.closest('.report-body')===narrow;},nextWidth<=850);assert.equal(await page.locator('#report-detail').count(),1);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   noAccounts=true;await page.reload();await page.getByRole('heading',{name:'添加第一个游戏账号',exact:true}).waitFor();assert.equal(await page.locator('.report').count(),0);assert.equal(writes.length,0,'查看、筛选、往返、切号和无账号均不写入');assert.deepEqual(errors,[]);assert.equal(connections,0);
   console.log('通过：'+width+'px 报告去重、停用待确认、手机行内详情、筛选滚动恢复、轮询不抢选择、跨日与切号隔离');
  }finally{await browser?.close();app.server.closeAllConnections();await app.close();}
 }
}finally{assert.equal(path.dirname(directory),temp);fs.rmSync(directory,{recursive:true,force:true});}
