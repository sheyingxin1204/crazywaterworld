// 排产说明与手机分层追溯。所有登录、游戏及计划响应均来自本机隔离数据。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {chromium} from 'playwright-core';
const temp=fs.realpathSync(os.tmpdir()),directory=fs.mkdtempSync(path.join(temp,'cw-plan-browser-'));
process.env.CW_DATA_DIR=directory;process.env.CW_CONFIG_PACK=path.join(directory,'config.json');process.env.CW_RESOURCE_AUTO_UPDATE='0';fs.writeFileSync(process.env.CW_CONFIG_PACK,'[]');
const {saveStore,describeAccount}=await import('../src/accounts.mjs');
const {GameClient}=await import('../src/client.mjs');
const {createConsole}=await import('../src/server.mjs');
let connections=0;GameClient.prototype.connect=async()=>{connections++;throw Error('禁止真实连接');};
const executablePath=[process.env.CW_BROWSER_TEST_EXECUTABLE,chromium.executablePath(),'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(file=>file&&fs.existsSync(file));assert(executablePath);
const output=path.resolve('output/production-planning');fs.mkdirSync(output,{recursive:true});
const accounts=['plan-a','plan-b'].map((id,index)=>({id,label:index?'排产乙船长':'排产甲船长',url:'wss://fixture.invalid',login:{},automation:{autoStart:false,enabled:false,paused:false},lastSeen:{nickname:'同名角色',worldId:index?2002:1001,worldName:index?'海岛2002服':'海岛1001服',level:33}}));
const recipes=[{productId:'bread',output:1,inputs:[...Array.from({length:20},(_,index)=>({id:'extra-'+index,name:'基础原料-'+index,num:1})),{id:'wheat',name:'小麦',num:2}]},
  {productId:'wheat',output:5,inputs:[{id:'seed',name:'种子',num:1}]},
  {productId:'seed',output:1,inputs:[{id:'water',name:'水',num:4},{id:'bread',name:'面包',num:1}]}];
function result(id){
  const now=Math.floor(Date.now()/1000),prefix=id==='plan-a'?'甲':'乙';
  return {status:'best-known',estimated:true,snapshotTime:now,scope:'feasible-demands',completionAt:now+125,upperBound:125,
    orders:[{id:'resident:1',label:prefix+'居民订单',requirements:[{id:'bread',name:'面包',num:3}],completionAt:now+125},
      {id:'blocked:1',label:prefix+'未开放工坊',requirements:[{id:'unknown',name:'未知材料',num:1}],skipped:true,reason:'工厂等级不足，未参与本次排产'}],recipes,
    priorityPolicy:'按已保存的需求顺序核对，先安排居民需求，再安排建筑备料。',
    priorityBounds:[{label:'第1级 · 居民需求',upperBound:60},{label:'第2级 · 建筑备料',upperBound:125}],
    assumptions:['当前等级、加工位和已排队任务保持不变','不包含购买、广告或道具加速'],notes:['生产位与耗时包含估算'],stats:{limitReached:true},
    timeline:[{machineId:'factory:one',machineName:'同名食品厂',itemId:'bread',productName:'面包',quantity:3,startAt:now,finishAt:now+125,timingLabel:'配置估算'},
      {machineId:'factory:two',machineName:'同名食品厂',itemId:'wheat',productName:'小麦',quantity:6,startAt:now,finishAt:now+60,timingLabel:'会话实测'},
      {machineId:'factory:one',machineName:'同名食品厂',itemId:'seed',productName:'种子',quantity:2,startAt:now+20,finishAt:now+90,timingLabel:'配置估算'},
      {kind:'existing',machineId:'farm:one',machineName:'农田一',itemId:'water',productName:'水',quantity:1,startAt:now,finishAt:now+10,timingLabel:'游戏队列'}]};
}
function world(stock){return {serverNow:Math.floor(Date.now()/1000),factories:[{buildingId:'1食品厂',displayName:'共享配方食品厂',type:'食品厂',typeName:'食品厂',level:3,capacity:3,queueKnown:true,autoEnabled:false,jobs:[{index:0,productId:'bread',name:'面包',finishTime:Math.floor(Date.now()/1000)+120}],plannedJobs:[]}],farms:[],buildings:[],orders:[{index:1,workerName:'排产验收居民',requirements:[{id:'wheat',name:'小麦',num:3}],decision:{status:'reserved',reason:'其他订单已占用小麦 1',shortages:[{id:'wheat',name:'小麦',required:3,owned:stock,available:0,allocated:1,missing:3}]},manualDecision:{status:'missing',reason:'材料不足'}}],stock:[{id:'wheat',name:'小麦',num:stock,category:'农产品',sources:['农田']},{id:'seed',name:'种子',num:2,category:'原料'}],recipes,accelerators:0,notes:[],plan:[],text:'',resFields:{fields:[],rows:[],totals:[]}};}
try{
  for(const width of [1440,768,360,320]){
    saveStore({activeId:'plan-a',accounts});const app=createConsole({port:0,protocol:{},resourceUpdates:false});let browser,releaseLate;
    try{
      const base=await app.listen();
      for(const account of accounts){await fetch(base+'/api/settings?account='+account.id);const client=new EventEmitter();Object.assign(client,{connected:true,serverClockOffsetMs:0,request:async()=>{throw Error('仅使用本机数据');},interleaveRead:work=>work(),stop(){this.connected=false;}});const session=app.sessions.get(account.id);session.client=client;session.paused=false;session.player={level:33,worldId:account.lastSeen.worldId};}
      browser=await chromium.launch({executablePath,headless:true});const page=await browser.newPage({viewport:{width,height:width>768?900:780},isMobile:width<600,hasTouch:width<600});page.setDefaultTimeout(12000);
      const errors=[],writes=[],reads=[];let stock=1,fail=false,gate=null,enteredLate;
      page.on('pageerror',error=>errors.push(error.message));page.on('request',request=>{if(request.method()==='POST')writes.push(new URL(request.url()).pathname);});
      await page.route('**/api/**',async route=>{
        const url=new URL(route.request().url()),id=url.searchParams.get('account')||'plan-a';
        if(url.pathname==='/api/world'){await route.fulfill({json:world(stock)});return;}
        if(url.pathname==='/api/world/production-plan'){
          reads.push(id);if(fail){fail=false;await route.fulfill({status:503,json:{error:'模拟排产读取失败'}});return;}
          const data=result(id);if(gate&&id==='plan-a'){const pending=gate;gate=null;enteredLate();await pending;}await route.fulfill({json:data}).catch(()=>{});return;
        }
        if(url.pathname==='/api/overview'){const account=accounts.find(row=>row.id===id);await route.fulfill({json:{account:describeAccount(account),player:account.lastSeen,status:{connected:true,paused:false},resources:[]}});return;}
        await route.continue();
      });
      await page.goto(base);await page.locator('#account-picker-title').filter({hasText:'排产甲'}).waitFor();
      const manual=page.locator('#tabs [data-tab=manual]');if(await manual.isVisible())await manual.click();else{await page.locator('.harbor-more').click();await page.locator('#home-menu .menu-manual').click();}
      await page.waitForFunction(()=>!!document.getElementById('base-summary').baseProductionSnapshot);
      if(width<=768){
        await page.locator('[data-base-detail="factory:1食品厂"]').click();
        const pageY=await page.evaluate(()=>scrollY);
        const material=page.locator('#base-production-body .base-material-details .plan-material-roots').first();
        await material.locator(':scope > li > details > summary').click();
        const nav=material.locator('.plan-material-navigator');
        const modalWheat=nav.getByRole('button',{name:'展开小麦的原料',exact:true});await modalWheat.scrollIntoViewIfNeeded();
        const beforeBody=await page.locator('#base-production-body').evaluate(node=>node.scrollTop),beforeList=await nav.locator('.plan-material-level').evaluate(node=>node.scrollTop);
        await modalWheat.click();
        await nav.getByRole('button',{name:'展开种子的原料',exact:true}).click();
        assert.match(await nav.innerText(),/种子 ×1/);assert.match(await nav.innerText(),/水\s+×4/);
        await page.waitForFunction(()=>{
          const nav=document.querySelector('#base-production-body .base-material-details .plan-material-nav-bar button')?.getBoundingClientRect(),body=document.getElementById('base-production-body').getBoundingClientRect();
          return nav&&nav.top>=body.top&&nav.bottom<=body.bottom;
        });
        assert.equal(await page.evaluate(()=>scrollY),pageY,'弹窗追溯不移动后方页面');
        await page.screenshot({path:path.join(output,'trace-in-dialog-'+width+'.png'),animations:'disabled'});
        await nav.getByRole('button',{name:'返回上一级',exact:true}).click();
        await nav.getByRole('button',{name:'返回上一级',exact:true}).click();
        await page.evaluate(()=>new Promise(requestAnimationFrame));
        assert(Math.abs(await page.locator('#base-production-body').evaluate(node=>node.scrollTop)-beforeBody)<=1,'恢复弹窗外层滚动位置');
        assert(Math.abs(await nav.locator('.plan-material-level').evaluate(node=>node.scrollTop)-beforeList)<=1,'恢复弹窗配方列表位置');
        await page.locator('#base-production-close').click();
      }
      await page.locator('[data-resident-details="1"]').click();
      const resident=page.locator('#resident-order-dialog');
      await resident.waitFor({state:'visible'});
      const wheatMaterial=resident.locator('[data-resident-material="wheat"]');
      assert.deepEqual(await wheatMaterial.locator('dd').allTextContents(),['3','1','0','1','3','未提供']);
      await page.locator('#resident-order-cancel').click();
      await page.locator('.harbor-more').click();
      await page.locator('#home-menu .menu-inventory').click();
      await page.locator('#inventory-query').fill('小麦');
      await page.locator('#inventory-tab-production').click();
      const inventoryWheat=page.locator('[data-inventory-id="wheat"]');
      await inventoryWheat.waitFor({state:'visible'});
      assert.equal(await inventoryWheat.locator('.inventory-amount').innerText(),'1');
      await page.locator('#inventory-tab-all').click();
      assert.equal(await inventoryWheat.locator('.inventory-amount').innerText(),'1');
      const returnBase=page.locator('#tabs [data-tab=manual]');
      if(await returnBase.isVisible())await returnBase.click();
      else{await page.locator('.harbor-more').click();await page.locator('#home-menu .menu-manual').click();}
      await page.locator('#production-plan-refresh').scrollIntoViewIfNeeded();
      await page.evaluate(()=>{$('production-plan-refresh').onclick();$('production-plan-refresh').onclick();});
      await page.locator('.production-plan-summary').filter({hasText:'参与排产的需求预计备齐'}).waitFor();
      await page.waitForFunction(()=>!productionPlanBusy);assert.deepEqual(reads,['plan-a']);
      assert.doesNotMatch(await page.locator('.production-plan-summary').innerText(),/最优/);
      assert.match(await page.locator('.production-plan-snapshot').innerText(),/排产甲船长.*海岛1001服/);
      const basis=page.locator('[data-plan-group=basis]');await basis.locator(':scope > summary').click();
      assert.match(await basis.innerText(),/当前等级、加工位和已排队任务保持不变/);
      assert.match(await basis.innerText(),/库存与排产快照分别读取/);assert.match(await basis.innerText(),/小麦\s+1/);
      assert.match(await basis.innerText(),/第1级 · 居民需求/);assert.match(await basis.innerText(),/会话实测/);
      const planned=page.locator('[data-plan-group=planned]');await planned.locator(':scope > summary').click();
      assert.equal(await planned.locator('[data-plan-machine]').count(),2,'同名设施按实际标识分别分组');
      assert.match(await planned.locator('[data-plan-machine="factory:one"]').innerText(),/同名食品厂 · 2 批/);
      assert.match(await planned.locator('[data-plan-machine="factory:two"]').innerText(),/同名食品厂 · 1 批/);
      await basis.scrollIntoViewIfNeeded();
      await page.screenshot({path:path.join(output,'basis-'+width+'.png'),animations:'disabled'});
      const tree=page.locator('.plan-demand-table tbody tr').first().locator('.plan-material-roots').first();
      await tree.locator(':scope > li > details > summary').click();
      if(width<=768){
        const nav=tree.locator('.plan-material-navigator').first();await nav.waitFor({state:'visible'});
        const wheat=nav.getByRole('button',{name:'展开小麦的原料',exact:true});await wheat.scrollIntoViewIfNeeded();
        const previous=await nav.locator('.plan-material-level').evaluate(node=>node.scrollTop);
        await wheat.click();assert.match(await nav.innerText(),/小麦 ×6/);
        await nav.getByRole('button',{name:'展开种子的原料',exact:true}).click();
        assert.match(await nav.innerText(),/种子 ×2/);assert.match(await nav.innerText(),/水\s+×8/);assert.match(await nav.innerText(),/配方循环，停止展开/);
        assert.equal(await nav.locator('.plan-material-crumbs [aria-current=page]').innerText(),'种子');
        await page.waitForFunction(()=>{
          const back=document.querySelector('.plan-demand-table .plan-material-nav-bar button')?.getBoundingClientRect();
          return back&&back.top>=0&&back.bottom<=innerHeight;
        });
        await page.screenshot({path:path.join(output,'trace-'+width+'.png'),animations:'disabled'});
        await nav.getByRole('button',{name:'返回上一级',exact:true}).click();
        assert.match(await nav.innerText(),/小麦 ×6/);
        await nav.getByRole('button',{name:'返回上一级',exact:true}).click();
        assert.equal(await nav.locator('.plan-material-crumbs [aria-current=page]').innerText(),'面包');
        assert(Math.abs(await nav.locator('.plan-material-level').evaluate(node=>node.scrollTop)-previous)<=1,'逐层返回恢复上级滚动位置');
        assert(await wheat.evaluate(node=>node===document.activeElement));
        assert(await nav.getByRole('button',{name:'返回上一级',exact:true}).isDisabled());
      }else{
        await tree.locator('summary.plan-material-label').filter({hasText:'小麦 ×6'}).click();
        await tree.locator('summary.plan-material-label').filter({hasText:'种子 ×2'}).click();
        await tree.locator('span.plan-material-label').filter({hasText:'水 ×8'}).waitFor({state:'visible'});
        assert.match(await tree.innerText(),/水 ×8/);
        await page.screenshot({path:path.join(output,'trace-'+width+'.png'),animations:'disabled'});
        await page.setViewportSize({width:360,height:780});
        await tree.locator('.plan-material-navigator').waitFor({state:'visible'});
        await page.setViewportSize({width,height:900});
        await tree.locator('.plan-material-branches').first().waitFor({state:'visible'});
        assert.equal(await tree.locator('.plan-material-navigator').count(),0,'视口切换沿用同一配方数据');
      }
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'排产与追溯无整页横向溢出');
      stock=7;await page.evaluate(()=>refreshManualWorld(true));assert(await page.locator('#production-plan-stale').isVisible());
      await page.locator('#production-plan-refresh').click();await page.waitForFunction(()=>!productionPlanBusy);
      assert(await page.locator('#production-plan-stale').isHidden());
      assert.equal(await planned.evaluate(node=>node.open),true);assert.equal(await basis.evaluate(node=>node.open),true,'重新生成保留展开的依据');
      fail=true;await page.locator('#production-plan-refresh').click();
      await page.locator('#production-plan-status').filter({hasText:'生成失败，仍显示上次计划'}).waitFor();
      assert(await page.locator('.production-plan-summary').isVisible());
      let entered;const began=new Promise(resolve=>entered=resolve);enteredLate=entered;gate=new Promise(resolve=>releaseLate=resolve);
      await page.locator('#production-plan-refresh').click();await began;
      await page.evaluate(()=>selectLoadedAccount('plan-b'));assert.equal(await page.locator('#production-plan-result').innerText(),'');
      const late=page.waitForResponse(response=>{const url=new URL(response.url());return url.pathname==='/api/world/production-plan'&&url.searchParams.get('account')==='plan-a';});
      releaseLate();releaseLate=null;await late;await page.evaluate(()=>new Promise(requestAnimationFrame));
      assert.equal(await page.locator('#production-plan-result').innerText(),'');
      await page.locator('#production-plan-refresh').click();await page.waitForFunction(()=>!productionPlanBusy);
      assert.match(await page.locator('.production-plan-snapshot').innerText(),/排产乙船长.*海岛2002服/);
      assert.match(await page.locator('#production-plan-result').innerText(),/乙居民订单/);assert.doesNotMatch(await page.locator('#production-plan-result').innerText(),/甲居民订单/);
      assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);assert.equal(connections,0);
      console.log('通过：'+width+'px 评估依据、同名设施分组、三层换算与返回、循环保护、库存变化、失败留旧及迟到隔离');
    }finally{releaseLate?.();await browser?.close();app.server.closeAllConnections();await app.close();}
  }
}finally{assert.equal(path.dirname(directory),temp);fs.rmSync(directory,{recursive:true,force:true});}
