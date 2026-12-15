// 基地设施与只读详情验收。使用独立账号文件、端口和模拟游戏响应。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {chromium} from 'playwright-core';
const directory=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'cw-base-production-'));
process.env.CW_DATA_DIR=directory;process.env.CW_CONFIG_PACK=path.join(directory,'config.json');process.env.CW_RESOURCE_AUTO_UPDATE='0';
fs.writeFileSync(process.env.CW_CONFIG_PACK,'[]');
const {saveStore,describeAccount}=await import('../src/accounts.mjs');
const {GameClient}=await import('../src/client.mjs');
const {createConsole}=await import('../src/server.mjs');
let connections=0;GameClient.prototype.connect=async()=>{connections++;throw Error('禁止连接真实游戏');};
const output=path.resolve('output/base-production');fs.mkdirSync(output,{recursive:true});
const executablePath=[process.env.CW_BROWSER_TEST_EXECUTABLE,chromium.executablePath(),'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(file=>file&&fs.existsSync(file));
assert(executablePath,'需要已有 Chrome 或 Edge');
const accounts=['base-a','base-b'].map((id,index)=>({id,label:index?'乙船长':'甲船长',url:'wss://fixture.invalid',source:'wechat',login:{},automation:{autoStart:false,enabled:false,paused:false},lastSeen:{nickname:'同名角色',worldId:index?2002:1001,worldName:index?'海岛2002服':'海岛1001服',level:33,power:12345}}));
function world(account){
  const now=Math.floor(Date.now()/1000),prefix=account==='base-a'?'甲':'乙';
  const factory=(id,extra={})=>({buildingId:id,displayName:prefix+id,type:'木材厂',typeName:'木材厂',level:3,queueKnown:true,jobs:[],plannedJobs:[],capacity:3,autoEnabled:false,...extra});
  return {serverNow:now,factories:[factory('一号工厂',{jobs:[{index:0,productId:'wood',name:'木板',finishTime:now-20},{index:1,productId:'brick',name:'砖块',finishTime:now+120},{index:2,productId:'wood',name:'木板',finishTime:null}],plannedJobs:[{productId:'plate',name:'合成板'}]}),factory('二号工厂'),factory('三号工厂',{queueKnown:false,plannedJobs:null})],
    farms:[{plot:'农田一',displayName:prefix+'农田一',level:2,productId:'corn',productName:'玉米',ripeTime:now+200,state:'growing'},
      {plot:'农田二',displayName:prefix+'农田二',level:0,state:'unbuilt'},
      {plot:'农田三',displayName:prefix+'很长的农田备注-LongFieldNameWithoutAnySpaces0123456789',level:2,productId:'rice',productName:'稻谷',ripeTime:null,state:'unknown'}],
    buildings:[],orders:[],stock:[{id:'wood',name:'木板',num:2,category:'加工品',sources:['木材厂']},{id:'seed',name:'玉米种子',num:1,category:'原料',sources:['种子厂']}],
    recipes:[{productId:'plate',output:1,inputs:[{id:'wood',name:'木板',num:6},{id:'iron',name:'铁块',num:2}]},{productId:'corn',output:1,inputs:[{id:'seed',name:'玉米种子',num:1}]}],
    accelerators:0,notes:[],plan:[],text:'',resFields:{fields:[],rows:[],totals:[]}};
}
try{
  for(const width of [1440,768,360,320]){
    saveStore({activeId:'base-a',accounts});
    const app=createConsole({port:0,protocol:{},resourceUpdates:false});let browser,releaseLate;
    try{
      const base=await app.listen();
      for(const account of accounts){
        await fetch(base+'/api/settings?account='+account.id);
        const client=new EventEmitter();Object.assign(client,{connected:true,serverClockOffsetMs:0,request:async()=>{throw Error('只使用模拟游戏响应');},interleaveRead:work=>work(),stop(){this.connected=false;}});
        const session=app.sessions.get(account.id);session.client=client;session.paused=false;session.player={nickname:'同名角色',worldId:account.lastSeen.worldId,level:33};
      }
      browser=await chromium.launch({executablePath,headless:true});
      const page=await browser.newPage({viewport:{width,height:width>768?900:720},isMobile:width<600,hasTouch:width<600});
      page.setDefaultTimeout(12000);const errors=[],writes=[],reads=[];
      let pending=null,lateEntered,failNext=null,removeFirstFor=null;
      page.on('pageerror',error=>errors.push(error.message));
      page.on('request',request=>{if(request.method()==='POST')writes.push(new URL(request.url()).pathname);});
      await page.route('**/api/**',async route=>{
        const url=new URL(route.request().url()),id=url.searchParams.get('account')||'base-a';
        if(url.pathname==='/api/world'){
          reads.push(id);
          if(failNext===id){failNext=null;await route.fulfill({status:503,json:{error:'模拟基地读取失败'}});return;}
          const data=world(id);if(removeFirstFor===id)data.factories=data.factories.filter(factory=>factory.buildingId!=='一号工厂');
          if(id==='base-a'&&pending){const gate=pending;pending=null;lateEntered();await gate;}
          await route.fulfill({json:data}).catch(()=>{});return;
        }
        if(url.pathname==='/api/overview'){
          const account=accounts.find(row=>row.id===id);await route.fulfill({json:{account:describeAccount(account),player:account.lastSeen,status:{connected:true,paused:false},resources:[]}});return;
        }
        await route.continue();
      });
      await page.goto(base);await page.locator('#account-picker-title').filter({hasText:'甲船长'}).waitFor();
      const openBase=async()=>{
        const button=page.locator('#tabs [data-tab=manual]');
        if(await button.isVisible())await button.click();
        else{await page.locator('.harbor-more').click();await page.locator('#home-menu .menu-manual').click();}
      };
      await openBase();
      await page.locator('#base-summary [data-base-filter=all] strong').filter({hasText:'6'}).waitFor();
      const counts={all:'6',ready:'1',making:'2',idle:'1',waiting:'1',needs:'2',unknown:'2'};
      for(const [key,count]of Object.entries(counts))assert.equal(await page.locator('#base-summary [data-base-filter='+key+'] strong').innerText(),count,key);
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'基地整页没有横向溢出');
      if(width<600){
        const strip=await page.locator('#base-summary').evaluate(root=>({scrolls:root.scrollWidth>root.clientWidth,sameRow:[...root.children].every(button=>Math.abs(button.getBoundingClientRect().top-root.firstElementChild.getBoundingClientRect().top)<1),height:root.getBoundingClientRect().height}));
        assert(strip.scrolls&&strip.sameRow&&strip.height<100,'手机摘要应为一排可横滑按钮：'+JSON.stringify(strip));
        const links=await page.locator('#base-links').evaluate(root=>({sameRow:[...root.children].every(button=>Math.abs(button.getBoundingClientRect().top-root.firstElementChild.getBoundingClientRect().top)<1),height:root.getBoundingClientRect().height}));
        assert(links.sameRow&&links.height<60,'基地分区保持单行横滑：'+JSON.stringify(links));
      }
      await page.screenshot({path:path.join(output,'overview-'+width+'.png'),animations:'disabled'});
      const first=page.locator('[data-base-facility="factory:一号工厂"]');
      await first.locator('[data-factory-production]').click();
      assert.equal(await first.locator('[data-factory-production]').getAttribute('aria-expanded'),'true');
      await page.locator('#base-summary [data-base-filter=idle]').click();
      assert(await first.isHidden());
      const second=page.locator('[data-base-facility="factory:二号工厂"]');assert(await second.isVisible());
      await page.locator('[data-factory-bulk]').click();
      assert.equal(await second.locator('[data-factory-production]').getAttribute('aria-expanded'),'true');
      await page.locator('#base-summary [data-base-filter=all]').click();
      assert.equal(await first.locator('[data-factory-production]').getAttribute('aria-expanded'),'true','切换筛选保留多厂各自展开状态');
      await page.locator('#base-summary [data-base-filter=needs]').click();
      assert.equal(await page.locator('[data-base-facility]:visible').count(),2);
      await first.locator('[data-base-detail]').click();
      await page.locator('#base-production-dialog').waitFor({state:'visible'});
      assert.deepEqual(errors,[]);
      assert.match(await page.locator('#base-production-scope').innerText(),/甲船长.*海岛1001服/);
      assert.equal(await page.locator('#base-production-body .factory-slot').count(),3);
      assert.match(await page.locator('#base-production-body').innerText(),/排队 #1/);
      assert.match(await page.locator('#base-production-body').innerText(),/预留量和可用量未提供/);
      const rows=page.locator('#base-production-body .base-material-table tbody tr');
      assert.match(await rows.nth(0).innerText(),/木板\s+6\s+2\s+4/);
      assert.match(await rows.nth(1).innerText(),/铁块\s+2\s+未同步\s+未核实/,'未知库存不等于零');
      await page.locator('#base-production-body .base-material-sources summary').filter({hasText:'木板'}).click();
      assert.match(await page.locator('#base-production-body').innerText(),/已知来源：木材厂/);
      await page.locator('#base-production-plan').scrollIntoViewIfNeeded();
      const detailLayout=await page.evaluate(()=>{
        const dialog=document.getElementById('base-production-dialog'),close=document.getElementById('base-production-close').getBoundingClientRect(),plan=document.getElementById('base-production-plan').getBoundingClientRect();
        return {fits:dialog.scrollWidth<=dialog.clientWidth&&document.documentElement.scrollWidth<=innerWidth,close:close.top>=0&&close.bottom<=innerHeight,plan:plan.top>=0&&plan.bottom<=innerHeight};
      });assert.deepEqual(detailLayout,{fits:true,close:true,plan:true});
      await page.screenshot({path:path.join(output,'details-'+width+'.png'),animations:'disabled'});
      await page.keyboard.press('Escape');assert(await page.locator('#base-production-dialog').isHidden());
      assert(await first.locator('[data-base-detail]').evaluate(button=>button===document.activeElement));
      assert.equal(await page.locator('#base-summary [aria-pressed=true]').getAttribute('data-base-filter'),'needs');
      await page.locator('#base-summary [data-base-filter=all]').click();
      await page.locator('[data-base-detail="farm:农田三"]').click();
      assert.match(await page.locator('#base-production-title').innerText(),/LongFieldName/);
      assert.match(await page.locator('#base-production-body').innerText(),/待同步/);
      await page.locator('#base-production-plan').click();
      assert(await page.locator('#base-production-dialog').isHidden());
      assert(await page.locator('#production-plan-refresh').evaluate(button=>button===document.activeElement));
      assert(!reads.some(id=>id==='base-b'));
      await page.locator('[data-base-detail="factory:一号工厂"]').click();
      await page.locator('#base-production-settings').click();
      await page.locator('#config-field-factory-enabled').waitFor({state:'visible'});
      assert(await page.locator('#base-production-dialog').isHidden());
      assert.deepEqual(writes,[],'查看详情、来源和跳转均没有写操作');
      await openBase();
      await page.locator('#base-summary [data-base-filter=making]').click();
      const filter=await page.locator('#base-summary [data-base-filter=making]').elementHandle();
      await page.evaluate(()=>{orderClockOffset+=400000;updateWorldProductionTimers();});
      assert.equal(await page.locator('#base-summary [data-base-filter=ready] strong').innerText(),'2');
      assert.equal(await page.locator('#base-summary [data-base-filter=making] strong').innerText(),'0');
      assert(await page.locator('#base-production-empty').isVisible());
      assert(await filter.evaluate(button=>button.isConnected&&button===document.activeElement),'计时刷新不替换筛选按钮');await filter.dispose();
      await page.locator('#base-summary [data-base-filter=all]').click();
      await page.locator('[data-base-detail="factory:一号工厂"]').click();
      let resolveEntered;const entered=new Promise(resolve=>resolveEntered=resolve);lateEntered=resolveEntered;
      pending=new Promise(resolve=>releaseLate=resolve);
      await page.evaluate(()=>{void refreshManualWorld(true);});await entered;
      await page.evaluate(()=>selectLoadedAccount('base-b'));
      await page.locator('[data-base-facility="factory:一号工厂"]').filter({hasText:'乙一号工厂'}).waitFor();
      assert(await page.locator('#base-production-dialog').isHidden(),'切号立即关闭旧角色详情');
      assert.equal(await page.locator('#base-summary [aria-pressed=true]').getAttribute('data-base-filter'),'all');
      const lateResponse=page.waitForResponse(response=>{const url=new URL(response.url());return url.pathname==='/api/world'&&url.searchParams.get('account')==='base-a';});
      releaseLate();releaseLate=null;await lateResponse;await page.evaluate(()=>new Promise(requestAnimationFrame));
      await page.waitForFunction(()=>document.getElementById('world-factories').textContent.includes('乙一号工厂'));
      assert.doesNotMatch(await page.locator('#world-factories').innerText(),/甲一号工厂/);
      await page.locator('[data-base-detail="factory:一号工厂"]').click();
      const savedSnapshot=await page.locator('#base-production-time').innerText();
      assert.match(savedSnapshot,/数据快照/);
      failNext='base-b';await page.evaluate(()=>refreshManualWorld(true));
      assert.match(await page.locator('#base-production-time').innerText(),/刷新失败，仍显示上次快照/);
      assert.match(await page.locator('#base-production-title').innerText(),/乙一号工厂/);
      removeFirstFor='base-b';await page.evaluate(()=>refreshManualWorld(true));
      assert(await page.locator('#base-production-dialog').isHidden(),'刷新后消失的设施关闭旧详情');
      assert.equal(await page.locator('[data-base-facility="factory:一号工厂"]').count(),0);
      await page.locator('[data-base-detail="factory:二号工厂"]').click();
      const beforeDisconnect=reads.length;
      await page.evaluate(()=>{stateActions.setFlag('disconnected','base-b',true);return refreshManualWorld(true);});
      assert.equal(reads.length,beforeDisconnect);
      assert(await page.locator('#base-production-dialog').isHidden());
      assert.equal(await page.locator('#base-summary').innerText(),'');
      assert.match(await page.locator('#world-view').innerText(),/断开连接/);
      assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);assert.equal(connections,0);
      await page.screenshot({path:path.join(output,'switched-'+width+'.png'),animations:'disabled'});
      console.log('通过：'+width+'px 设施分类、多队列、原料来源、未知库存、只读详情、策略定位、计时及迟到响应隔离');
    }finally{releaseLate?.();await browser?.close();app.server.closeAllConnections();await app.close();}
  }
}finally{
  assert.equal(path.dirname(directory),fs.realpathSync(os.tmpdir()));fs.rmSync(directory,{recursive:true,force:true});
}
