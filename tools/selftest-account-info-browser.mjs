// Account detail isolation in the real console. All game-facing responses are local fixtures.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { chromium } from 'playwright-core';
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'cw-account-info-'));
process.env.CW_DATA_DIR=directory;process.env.CW_CONFIG_PACK=path.join(directory,'config.json');process.env.CW_RESOURCE_AUTO_UPDATE='0';
fs.writeFileSync(process.env.CW_CONFIG_PACK,'[]');
const { saveStore,loadStore }=await import('../src/accounts.mjs');
const { GameClient }=await import('../src/client.mjs');
const { createConsole }=await import('../src/server.mjs');
let connections=0;GameClient.prototype.connect=async()=>{connections++;throw Error('禁止真实连接');};
const titleB='同名角色的第二份记录-LongCaptainNameWithoutAnySpaces0123456789';
const makeAccount=(id,index)=>({id,label:index?titleB:'当前查看中的账号',url:'wss://invalid.invalid',source:'wechat',
  login:{eworldParams:{openId:id}},automation:{enabled:false,paused:true},
  lastSeen:{nickname:'同名船长',worldId:index?2002:1001,worldName:index?'海岛2002服':'海岛1001服',level:33,power:12345,at:'2026-12-15T02:00:00Z'}});
const output=path.resolve('output/account-info');fs.mkdirSync(output,{recursive:true});
const executablePath=[process.env.CW_BROWSER_TEST_EXECUTABLE,chromium.executablePath(),'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(file=>file&&fs.existsSync(file));
const errors=[];
for(const width of [1440,360,320]){
  saveStore({activeId:'info-a',accounts:[makeAccount('info-a',0),makeAccount('info-b',1)]});
  const app=createConsole({port:0,protocol:{},resourceUpdates:false});
  let browser,releaseLate;
  try{
    const base=await app.listen();
    for(const [index,id]of ['info-a','info-b'].entries()){
      await fetch(base+'/api/settings?account='+id);
      const client=new EventEmitter();
      Object.assign(client,{connected:index===0,serverClockOffsetMs:0,async request(){throw Error('仅使用本机响应');},
        interleaveRead(work){return work();},stop(){this.connected=false;}});
      const session=app.sessions.get(id);session.client=client;session.paused=false;
      session.player={playerId:index+1,worldId:index?2002:1001,nickname:'同名船长',level:33};
    }
    browser=await chromium.launch({executablePath,headless:true});
    const page=await browser.newPage({viewport:{width,height:900},isMobile:width<600,hasTouch:width<600});
    page.setDefaultTimeout(12000);page.on('pageerror',error=>errors.push(error.message));
    const writes=[],worldReads=[];
    let lateGate=null,enteredLate=null;
    page.on('request',request=>{if(request.method()==='POST')writes.push({url:new URL(request.url()),body:request.postDataJSON()});});
    await page.route('**/api/**',async route=>{
      const url=new URL(route.request().url()),id=url.searchParams.get('account')||'info-a';
      const account=makeAccount(id,id==='info-b'?1:0);
      if(url.pathname==='/api/overview'){
        const data={account:{id,title:account.label},player:account.lastSeen,status:{connected:true,paused:false,looping:false},
          resources:[{name:'汽油',amount:id==='info-b'?222:111}]};
        if(id==='info-b'&&lateGate){enteredLate();await lateGate;}
        return route.fulfill({json:data});
      }
      if(url.pathname==='/api/connect'){
        app.sessions.get(id).client.connected=true;
        return route.fulfill({json:{ok:true}});
      }
      if(url.pathname==='/api/worlds'){
        worldReads.push(id);
        return route.fulfill({json:{recentWorlds:[{worldId:id==='info-b'?2002:1001,worldName:account.lastSeen.worldName,role:{id:id==='info-b'?22:11,nickname:'同名船长',level:33}}],latestGroupId:1}});
      }
      if(url.pathname==='/api/worlds/enter')return route.fulfill({json:{player:account.lastSeen}});
      if(url.pathname==='/api/world/overview')return route.fulfill({json:{width:1,height:1,scenario:1,checkedAt:Date.now()/1000,regions:[],points:[],fleets:[],routes:[],layers:{},notes:[],owners:[]}});
      return route.continue();
    });
    await page.goto(base);await page.locator('#tabs [data-tab=account]').click();
    const cardA=page.locator('.account-card').filter({hasText:'当前查看中的账号'});
    const cardB=page.locator('.account-card').filter({hasText:titleB});
    assert.equal(await cardA.locator('[data-account-field=role]').innerText(),'同名船长');
    assert.equal(await cardB.locator('[data-account-field=role]').innerText(),'同名船长');
    assert.match(await cardA.locator('[data-account-field=world]').innerText(),/海岛1001服/);
    assert.match(await cardB.locator('[data-account-field=world]').innerText(),/海岛2002服/);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await cardB.locator('[data-account-action=details]').click();
    const dialog=page.locator('#account-info-dialog');
    await dialog.waitFor();
    assert.equal(loadStore().activeId,'info-a');
    assert.equal(await page.evaluate(()=>current),'info-a');
    assert.match(await page.locator('#account-info-scope').innerText(),/后台账号.*海岛2002服/);
    assert.equal(writes.length,0,'离线详情打开不连接或切换账号');
    await page.locator('#account-info-refresh').click();
    await page.locator('#account-info-notice').getByText(/资料读取于/).waitFor();
    assert.match(await page.locator('#res').innerText(),/222/);
    assert.equal(writes[0].url.pathname,'/api/connect');
    assert.equal(writes[0].url.searchParams.get('account'),'info-b');
    assert.equal(loadStore().activeId,'info-a');
    await page.evaluate(()=>refreshAccountStatuses());
    assert.equal(await dialog.isVisible(),true,'账号轮询不会关闭后台账号详情');
    await page.evaluate(()=>renderOverview({account:{id:'info-a',title:'当前查看中的账号'},player:{nickname:'当前角色的新资料',worldId:1001,level:33},
      status:{connected:true,paused:false},resources:[{name:'汽油',amount:999}]}));
    assert.doesNotMatch(await page.locator('#who').innerText(),/当前角色的新资料/,'当前账号资料刷新不会覆盖后台账号详情');
    assert.match(await page.locator('#res').innerText(),/222/);assert.doesNotMatch(await page.locator('#res').innerText(),/999/);
    assert.match(await page.locator('#who').innerText(),/海岛2002服/);
    assert.equal(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth+1),true,'长备注不撑破详情弹窗');
    if(width<600){
      await page.locator('#account-details').evaluate(node=>{node.scrollTop=node.scrollHeight;});
      const close=await page.locator('#account-info-close').boundingBox();
      assert(close.y>=0&&close.y+close.height<=900,'滚动资料后关闭按钮仍在视野中');
      await page.locator('#account-details').evaluate(node=>{node.scrollTop=0;});
    }
    await dialog.screenshot({path:path.join(output,'details-'+width+'.png'),animations:'disabled'});
    await page.locator('#load-worlds').click();
    await page.locator('#worlds').getByText('海岛2002服（2002）',{exact:true}).waitFor();
    assert.deepEqual(worldReads,['info-b']);
    await page.locator('#world-input').fill('-1');await page.locator('#enter-world').click();
    assert.match(await page.locator('#worlds-hint').innerText(),/正整数/);
    assert.equal(writes.filter(row=>row.url.pathname==='/api/worlds/enter').length,0);
    await page.locator('#world-input').fill('2002');await page.locator('#enter-world').click();
    await page.locator('#worlds-hint').getByText(/已在/).waitFor();
    assert.equal(writes.find(row=>row.url.pathname==='/api/worlds/enter').url.searchParams.get('account'),'info-b');
    await page.waitForFunction(()=>!accountInfoBusy);
    await page.locator('#account-info-close').click();
    let entered;
    const started=new Promise(resolve=>{entered=resolve;});
    lateGate=new Promise(resolve=>{releaseLate=resolve;});enteredLate=entered;
    await cardB.locator('[data-account-action=details]').click();await started;
    await page.locator('#account-info-close').click();
    await cardB.locator('.account-card-menu summary').click();
    await cardB.locator('[data-account-action=remove]').click();
    await page.locator('#account-dialog').getByRole('button',{name:'确认',exact:true}).click();
    await cardB.waitFor({state:'detached'});
    assert.equal(loadStore().activeId,'info-a');
    await cardA.locator('[data-account-action=details]').click();
    await page.locator('#account-info-notice').getByText(/资料读取于/).waitFor();
    releaseLate();await page.waitForFunction(()=>callsInFlight===0);
    assert.match(await page.locator('#account-info-title').innerText(),/当前查看中的账号/);
    assert.match(await page.locator('#res').innerText(),/111/);assert.doesNotMatch(await page.locator('#res').innerText(),/222/);
    assert.equal(await page.evaluate(()=>current),'info-a');
    assert.equal(writes.some(row=>row.url.pathname==='/api/accounts/active'),false,'查看、连接后台账号和移除都不切换当前角色');
    await browser.close();browser=null;
    console.log('通过：'+width+'px 同名与长备注、后台详情、连接与区服作用账号、移除后迟到响应隔离');
  }finally{
    releaseLate?.();await browser?.close();for(const session of app.sessions.values())session.client=null;
    app.server.closeAllConnections();await app.close();
  }
}
assert.equal(connections,0);assert.deepEqual(errors,[]);
assert.equal(path.dirname(directory),path.resolve(os.tmpdir()));assert(path.basename(directory).startsWith('cw-account-info-'));
fs.rmSync(directory,{recursive:true,force:true});
console.log('账号详情浏览器验收通过，游戏请求均为本机模拟');
