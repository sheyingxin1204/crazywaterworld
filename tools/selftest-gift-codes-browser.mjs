// Isolated full-console test. Gift requests use local responses and never reach the game.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { chromium } from 'playwright-core';
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'cw-gifts-browser-'));
process.env.CW_DATA_DIR=directory;process.env.CW_CONFIG_PACK=path.join(directory,'config.json');process.env.CW_RESOURCE_AUTO_UPDATE='0';
fs.writeFileSync(process.env.CW_CONFIG_PACK,'[]');
const { saveStore }=await import('../src/accounts.mjs');
const { GameClient }=await import('../src/client.mjs');
const { createConsole }=await import('../src/server.mjs');
const { paginateGiftRecords,giftRecordsCsv }=await import('../src/gift-code-records.mjs');
let connections=0;GameClient.prototype.connect=async()=>{connections++;throw Error('禁止真实连接');};
const ids=['gift-a','gift-b'];
saveStore({activeId:ids[0],accounts:ids.map((id,index)=>({id,label:index?'兑换验收乙':'兑换验收甲',url:'wss://invalid.invalid',login:{},automation:{enabled:false,paused:true}}))});
const app=createConsole({port:0,protocol:{},resourceUpdates:false});
const output=path.resolve('output/gift-codes');fs.mkdirSync(output,{recursive:true});
let browser;
const errors=[],redeems=[],retries=[];
const rows=account=>{
  const prefix=account==='gift-b'?'B-':'A-',at='2026-12-15T02:00:00Z';
  return [
    {code:'SUCCESS',status:'success',detail:'金币 ×10'},
    {code:'USED',status:'used',detail:'该礼包已兑换'},
    {code:'EXPIRED',status:'rejected',detail:'礼包码已过期'},
    {code:'LIMITED',status:'rejected',detail:'请求过于频繁',promptName:'GIFT_CODE_TOO_MANY_REQUESTS',retryable:true},
    {code:'UNKNOWN',status:'unknown',detail:'服务器结果待确认'},
    {code:'SKIPPED',status:'skipped',detail:'未发送'},
    {code:'QUEUED',status:'queued',detail:'等待兑换'},
    {code:'SENDING',status:'sending',detail:'等待服务器回包'},
    ...Array.from({length:5},(_,i)=>({code:'HISTORY-'+i,status:'success',detail:'物料 ×1'})),
  ].map(row=>({...row,code:prefix+row.code,at,retryable:!!row.retryable}));
};
try{
  const base=await app.listen();
  for(const id of ids){
    await fetch(base+'/api/settings?account='+id);
    const session=app.sessions.get(id),client=new EventEmitter();
    Object.assign(client,{connected:true,serverClockOffsetMs:0,async request(){throw Error('游戏读取不在本测试范围');},interleaveRead(work){return work();}});
    session.client=client;session.paused=false;session.player={playerId:id==='gift-a'?'1001':'1002',worldId:1000001,level:33};
  }
  const executablePath=[process.env.CW_BROWSER_TEST_EXECUTABLE,chromium.executablePath(),'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(file=>file&&fs.existsSync(file));
  browser=await chromium.launch({executablePath,headless:true});
  for(const width of [1440,360,320]){
    const state={codes:['FIRST','SECOND'],accounts:ids.map((id,index)=>({id,title:index?'兑换验收乙':'兑换验收甲',paused:false,running:false,connected:true,counts:{},total:0,available:index?1:2,autoRedeem:false}))};
    const manualWrites=[],posts=[];
    const channels=Array.from({length:24},(_,index)=>({id:'channel-'+index,name:'测试礼包渠道 '+index,url:'https://example.invalid/source/'+index,enabled:true}));
    const context=await browser.newContext({viewport:{width,height:900},isMobile:width<600,hasTouch:width<600,acceptDownloads:true});
    const page=await context.newPage();page.setDefaultTimeout(12000);page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/api/**',async route=>{
      const request=route.request(),url=new URL(request.url()),account=url.searchParams.get('account')||'gift-a';
      if(request.method()==='POST')posts.push(url.pathname);
      const reply=json=>route.fulfill({json});
      if(url.pathname==='/api/gift-codes/accounts')return reply({accounts:state.accounts});
      if(url.pathname==='/api/gift-codes/initial')return reply({tryCodes:state.codes,available:state.codes.length,total:state.codes.length,channels,
        displayRows:[...state.codes.map(code=>({code,eligible:true,expiresAt:null})),{code:'DONE',eligible:false,expiresAt:'2026-01-01'}]});
      if(url.pathname==='/api/gift-codes/manual'){manualWrites.push(request.postDataJSON());return reply({saved:2});}
      if(url.pathname==='/api/gift-codes/redeem'){
        const body=request.postDataJSON();redeems.push(body);
        state.accounts[0].running=true;state.accounts[0].total=2;state.accounts[0].counts={queued:1,sending:1};state.accounts[0].available=0;
        return reply({accepted:1,results:[{id:'gift-a',title:'兑换验收甲',accepted:true},{id:'gift-b',title:'兑换验收乙',accepted:false,error:'模拟该账号已有批次'}]});
      }
      if(url.pathname==='/api/gift-codes/retry'){retries.push({account,body:request.postDataJSON()});return reply({accepted:true});}
      if(url.pathname==='/api/gift-codes'){
        return reply(paginateGiftRecords(rows(account),{page:url.searchParams.get('page')||'1',pageSize:url.searchParams.get('pageSize')||'10',status:url.searchParams.get('status')||'exclude-invalid'}));
      }
      if(url.pathname==='/api/gift-codes/export')return route.fulfill({status:200,contentType:'text/csv;charset=utf-8',body:giftRecordsCsv(rows(account),url.searchParams.get('status')||'all')});
      if(url.pathname==='/api/overview')return reply({player:{nickname:'兑换验收船长',level:33},status:{connected:true,paused:false,looping:false},resources:[]});
      if(url.pathname==='/api/world/overview')return reply({checkedAt:Date.now()/1000,scenario:1,width:1,height:1,regions:[],routes:[],points:[],fleets:[],layers:{},notes:[],owners:[]});
      return route.continue();
    });
    await page.goto(base);
    await page.locator('#tabs .harbor-more').click();await page.locator('#home-menu .menu-giftcodes').click();
    await page.locator('#gift-account-list .gift-account').nth(1).waitFor();
    if(width===320)await page.setViewportSize({width,height:480});
    const channelList=page.locator('#gift-channel-list-dialog');
    await page.locator('#gift-channel-show').click();
    assert.equal(await channelList.locator('#gift-channel-list tr').count(),24);
    await page.locator('#gift-channel-add').click();
    const channelEditor=page.locator('#gift-channel-dialog');
    await channelEditor.waitFor();
    await page.locator('#gift-channel-name').fill('测试渠道草稿');
    assert(await page.locator('#gift-channel-cancel').evaluate(node=>node.getBoundingClientRect().bottom<=innerHeight));
    await channelEditor.screenshot({path:path.join(output,'channel-'+width+'.png'),animations:'disabled'});
    await page.keyboard.press('Escape');
    assert(await channelList.isVisible());
    assert.equal(await channelEditor.isVisible(),false);
    await page.locator('#gift-channel-close').click();
    await page.locator('#gift-batch-add').click();
    await page.locator('#gift-batch-save').click();
    await page.locator('#gift-batch-error').getByText('请至少输入一条礼包码').waitFor();
    await page.locator('#gift-batch-input').fill('ALPHA\nALPHA\n BETA ');
    if(width===320){
      assert.match(await page.locator('meta[name=viewport]').getAttribute('content'), /interactive-widget=resizes-content/);
      await page.setViewportSize({width,height:300});
      assert(await page.locator('#gift-batch-input').evaluate(node=>node===document.activeElement));
      const expiry=page.locator('#gift-batch-expiry');
      await expiry.evaluate(node=>node.scrollIntoView({block:'center'}));
      assert(await expiry.evaluate(node=>{
        const rect=node.getBoundingClientRect(), body=node.closest('.gift-batch-fields').getBoundingClientRect();
        return rect.top>=body.top&&rect.bottom<=body.bottom+1;
      }), '输入导致可见高度缩小时，正文仍能滚到日期字段');
      for(const id of ['gift-batch-save','gift-batch-cancel']){
        assert(await page.locator('#'+id).evaluate(node=>{const rect=node.getBoundingClientRect();return rect.top>=0&&rect.bottom<=innerHeight;}));
      }
      await page.screenshot({path:path.join(output,'batch-input-320x300.png'),animations:'disabled'});
    }

    assert.equal(await page.locator('#gift-batch-error').innerText(),'');
    assert(await page.locator('#gift-batch-cancel').evaluate(node=>node.getBoundingClientRect().bottom<=innerHeight));
    await page.locator('#gift-batch-dialog').screenshot({path:path.join(output,'batch-'+width+'.png'),animations:'disabled'});
    await page.locator('#gift-batch-cancel').click();
    assert.deepEqual(manualWrites,[]);
    if(width===320)await page.setViewportSize({width,height:480});
    await page.locator('#gift-batch-add').click();
    await page.locator('#gift-batch-input').fill('ALPHA\nALPHA\n BETA ');
    await page.locator('#gift-batch-save').click();
    await page.locator('#gift-batch-dialog').waitFor({state:'hidden'});
    assert.deepEqual(manualWrites,[{confirm:true,codes:['ALPHA','BETA'],expiresAt:null}]);
    if(width===320)await page.setViewportSize({width,height:900});
    const before=redeems.length, beforeLogCrossPage=posts.length;
    const activeBefore=await page.evaluate(()=>current);
    await page.locator('#gift-select-all').click();
    await page.locator('#gift-target-summary').getByText('本次范围 2 个账号 · 预计 3 次兑换').waitFor();
    const dialog=page.locator('#gift-redeem-dialog'),confirm=page.locator('#gift-redeem-confirm');
    await page.locator('#gift-code-start').click();
    await confirm.waitFor();await page.waitForFunction(()=>!document.getElementById('gift-redeem-confirm').disabled);
    assert.equal(await page.locator('#gift-redeem-summary').innerText(),'2 个账号 · 2 种礼包码 · 预计 3 次兑换');
    assert.match(await page.locator('#gift-redeem-accounts').innerText(),/兑换验收甲.*2 条[\s\S]*兑换验收乙.*1 条/s);
    assert.equal(redeems.length,before,'打开范围确认不提交兑换');
    await dialog.screenshot({path:path.join(output,'confirmation-'+width+'.png'),animations:'disabled'});
    await page.locator('#gift-redeem-cancel').click();
    assert.equal(await page.locator('#gift-account-list input:checked').count(),2);
    assert.equal(redeems.length,before);
    await page.evaluate(()=>{
      appendLog({id:90001,t:Date.now(),level:'info',account:'gift-a',message:'隔离验收日志甲'});
      appendLog({id:90002,t:Date.now()+1,level:'info',account:'gift-b',message:'隔离验收日志乙'});
    });
    await page.locator('#logs-open').click();
    await page.locator('#log-account-tabs [data-log-account="gift-b"]').click();
    await page.locator('#log').getByText('隔离验收日志乙',{exact:true}).waitFor();
    assert.equal(await page.locator('#log').getByText('隔离验收日志甲',{exact:true}).isVisible(),false);
    await page.locator('#logs-close').click();
    assert.equal(await page.evaluate(()=>current),activeBefore,'日志筛选不切换控制台角色');
    assert.equal(await page.locator('#gift-account-list input:checked').count(),2,'取消并查看日志保留原兑换范围');
    assert.equal(posts.length,beforeLogCrossPage,'选择、预览、取消和日志筛选不写入任何配置或兑换');
    await page.locator('#gift-code-start').click();
    await page.waitForFunction(()=>!document.getElementById('gift-redeem-confirm').disabled);
    await page.evaluate(()=>activateConsolePage(document.querySelector('#tabs [data-tab=automation]')));
    assert.equal(await dialog.isVisible(),false,'显式离开页面取消未提交确认');
    assert.equal(redeems.length,before);
    await page.locator('#tabs .harbor-more').click();await page.locator('#home-menu .menu-giftcodes').click();
    await page.locator('#gift-code-start').click();
    await page.waitForFunction(()=>!document.getElementById('gift-redeem-confirm').disabled);
    state.codes.push('NEW');state.accounts[0].available=3;
    await confirm.click();
    await page.locator('#gift-redeem-notice').getByText(/范围已变化/).waitFor();
    assert.equal(redeems.length,before,'范围变化后需要再次确认');
    assert.match(await page.locator('#gift-redeem-summary').innerText(),/3 种礼包码 · 预计 4 次/);
    state.accounts[1].paused=true;
    await confirm.click();
    await page.locator('#gift-redeem-notice').getByText(/所选账号已暂停/).waitFor();
    assert.equal(await confirm.isDisabled(),true);
    assert.equal(redeems.length,before);
    await page.locator('#gift-redeem-cancel').click();
    state.accounts[1].paused=false;
    await page.locator('#gift-code-start').click();
    await page.waitForFunction(()=>!document.getElementById('gift-redeem-confirm').disabled);
    await page.evaluate(()=>{document.getElementById('gift-redeem-confirm').click();document.getElementById('gift-redeem-confirm').click();});
    await page.locator('#gift-code-state').getByText(/未开始.*兑换验收乙/).waitFor();
    assert.equal(redeems.length,before+1);
    await page.locator('#gift-selected-count').getByText('已勾选 2 个 · 可提交 1 个',{exact:true}).waitFor();
    assert.deepEqual(redeems.at(-1),{confirm:true,library:true,accounts:ids});
    await page.locator('#gift-record-account').selectOption('gift-b');
    await page.locator('#gift-code-history tr').first().getByText('B-SUCCESS',{exact:true}).waitFor();
    await page.locator('#gift-record-status').selectOption('unknown');
    await page.locator('#gift-code-history').getByText('B-UNKNOWN',{exact:true}).waitFor();
    assert.equal(await page.locator('#gift-code-history button').count(),0);
    assert.equal(await page.evaluate(()=>current),'gift-a','查看乙的记录不切换当前角色');
    await page.locator('#gift-record-status').selectOption('all');
    await page.locator('#gift-page').getByText('1 / 2 页，共 13 条').waitFor();
    await page.locator('#gift-next').click();
    await page.locator('#gift-page').getByText('2 / 2 页，共 13 条').waitFor();
    await page.locator('#gift-page-size').selectOption('20');
    await page.locator('#gift-page').getByText('1 / 1 页，共 13 条').waitFor();
    await page.locator('#gift-record-status').selectOption('retryable');
    await page.locator('#gift-code-history').getByText('B-LIMITED',{exact:true}).waitFor();
    const retryDialog=page.waitForEvent('dialog').then(async dialog=>{assert.match(dialog.message(),/兑换验收乙.*B-LIMITED/);await dialog.accept();});
    await page.locator('#gift-code-history button').click();await retryDialog;
    await page.locator('#gift-record-notice').getByText('已提交重试',{exact:true}).waitFor();
    assert.deepEqual(retries.at(-1),{account:'gift-b',body:{confirm:true,code:'B-LIMITED'}});
    await page.locator('#gift-record-status').selectOption('all');
    await page.locator('#gift-code-history').getByText('B-SENDING',{exact:true}).waitFor();
    const download=page.waitForEvent('download');await page.locator('#gift-record-export').click();
    const file=await download,stream=await file.createReadStream();let csv='';for await(const part of stream)csv+=part.toString('utf8');
    assert.match(csv,/B-SUCCESS/);assert.match(csv,/B-UNKNOWN/);assert.doesNotMatch(csv,/A-SUCCESS/);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    if(width<600){
      await page.locator('#gift-page').scrollIntoViewIfNeeded();
      const bounds=await page.locator('.gift-redeem-actions').boundingBox();
      assert(bounds.y>=0&&bounds.y+bounds.height<=900,'手机查看记录时仍能看到选择数量与兑换按钮');
    }
    await page.screenshot({path:path.join(output,'records-'+width+'.png'),animations:'disabled',fullPage:true});
    await context.close();console.log('通过：'+width+'px 批量确认、取消、范围变化、部分接受、记录隔离、重试与CSV');
  }
  assert.equal(connections,0);assert.deepEqual(errors,[]);
  console.log('礼包兑换浏览器验收通过，兑换和重试全部使用本机模拟响应');
}finally{
  await browser?.close();for(const session of app.sessions.values())session.client=null;
  app.server.closeAllConnections();await app.close();
  assert.equal(path.dirname(directory),path.resolve(os.tmpdir()));assert(path.basename(directory).startsWith('cw-gifts-browser-'));
  fs.rmSync(directory,{recursive:true,force:true});
}
