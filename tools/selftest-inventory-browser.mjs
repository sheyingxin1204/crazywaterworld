// 仓库浏览器验收：独立端口、测试账号和假库存，不接触真实游戏。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {chromium} from 'playwright-core';
const temp=fs.realpathSync(os.tmpdir()),directory=fs.mkdtempSync(path.join(temp,'cw-inventory-'));
process.env.CW_DATA_DIR=directory;process.env.CW_CONFIG_PACK=path.join(directory,'config.json');process.env.CW_RESOURCE_AUTO_UPDATE='0';fs.writeFileSync(process.env.CW_CONFIG_PACK,'[]');
const {saveStore,describeAccount}=await import('../src/accounts.mjs');
const {GameClient}=await import('../src/client.mjs');
const {createConsole}=await import('../src/server.mjs');
let connections=0;GameClient.prototype.connect=async()=>{connections++;throw Error('禁止真实连接');};
const executablePath=[process.env.CW_BROWSER_TEST_EXECUTABLE,chromium.executablePath(),'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(file=>file&&fs.existsSync(file));assert(executablePath);
const output=path.resolve('output/inventory');fs.mkdirSync(output,{recursive:true});
const accounts=['inventory-a','inventory-b'].map((id,index)=>({id,label:index?'仓库乙船长':'仓库甲船长',url:'wss://fixture.invalid',login:{},automation:{autoStart:false,enabled:false,paused:false},lastSeen:{nickname:'同名角色',worldId:index?2002:1001,worldName:index?'海岛2002服':'海岛1001服',level:33}}));
const longName='超长养成材料名称-LongMaterialNameWithoutAnySpaces0123456789';
function stock(id,amount,removed){
  const rows=[{id:'WOOD_PLANK',name:id==='inventory-a'?'木板':'乙账号木板',num:id==='inventory-a'?amount:900,cap:1000,category:'加工品',sources:['木材厂','漂浮物']},
    {id:'RAW_UNKNOWN',name:'未同步原料',num:null,cap:100,category:'原料',sources:[]},
    {id:'iron',name:'铁块',num:0,cap:100,category:'加工品',sources:['炼铁厂']},
    ...Array.from({length:40},(_,index)=>({id:'extra-'+index,name:'物资样本'+String(index).padStart(2,'0'),num:100+index,cap:1000,category:'加工品',sources:['测试工厂']})),
    {id:'HERO_EXP',name:'英雄经验',num:1234567890123,category:'英雄碎片',sources:['英雄养成']},
    {id:'LONG_GROWTH',name:longName,num:8765432101234,category:'芯片',sources:[],icon:{thumb:'/missing-fixture.png',w:24,h:24}},
    {id:'SUPPLY_BOX',name:'补给箱',num:3,category:'随机包',sources:['活动奖励']},
    {id:'AVATAR',name:'船长头像框',num:1,category:'头像框',sources:['赛季活动']},
    {id:'TICKET',name:'通用票券',num:8,category:'道具',sources:['游戏内商店']},
    {id:'TEXT_ONLY',name:'<img src=x onerror=alert(1)>',num:1,category:'其他',sources:['游戏内说明']},
    {id:'MANY_SOURCES',name:'来源较多的物品',num:9,category:'道具',sources:Array.from({length:40},(_,index)=>'已同步获取途径 '+index)}];
  return removed?rows.filter(row=>row.id!=='WOOD_PLANK'):rows;
}
function world(id,amount,removed){const now=Math.floor(Date.now()/1000);return {serverNow:now,
  factories:[{buildingId:'1木材厂',displayName:'木材厂一号',type:'木材厂',typeName:'木材厂',level:3,queueKnown:true,capacity:3,autoEnabled:false,jobs:[{index:0,productId:'plate',name:'合成板',finishTime:now+120}],plannedJobs:[]}],farms:[],buildings:[],
  orders:[{index:2,workerName:'测试居民',requirements:[{id:'WOOD_PLANK',name:'木板',num:5}],decision:{status:'missing',reason:'材料待备齐',shortages:[]},manualDecision:{status:'missing'}}],
  stock:stock(id,amount,removed),recipes:[{productId:'plate',output:1,inputs:[{id:'WOOD_PLANK',name:'木板',num:3}]},{productId:'WOOD_PLANK',output:1,inputs:[{id:'log',name:'原木',num:2}]},{productId:'log',output:1,inputs:[{id:'seed',name:'种子',num:1}]}],
  notes:[],plan:[],text:'',accelerators:0,resFields:{fields:[],rows:[],totals:[]}};}
const familyOf=entry=>['基础资源','原料','加工品','农产品'].includes(entry.category)?'production':['英雄碎片','芯片'].includes(entry.category)?'growth':entry.category==='随机包'?'supplies':entry.category==='头像框'?'appearance':'general';
try{
  for(const width of [1440,768,360,320]){
    saveStore({activeId:'inventory-a',accounts});const app=createConsole({port:0,protocol:{},resourceUpdates:false});let browser,releaseLate;
    try{
      const base=await app.listen();for(const account of accounts){await fetch(base+'/api/settings?account='+account.id);const client=new EventEmitter();Object.assign(client,{connected:true,serverClockOffsetMs:0,request:async()=>{throw Error('仅用假游戏响应');},interleaveRead:work=>work(),stop(){this.connected=false;}});const session=app.sessions.get(account.id);session.client=client;session.paused=false;session.player={worldId:account.lastSeen.worldId,level:33};}
      browser=await chromium.launch({executablePath,headless:true});const page=await browser.newPage({viewport:{width,height:width>768?900:780},isMobile:width<600,hasTouch:width<600});page.setDefaultTimeout(12000);
      const errors=[],writes=[];let amount=7,removed=false,fail=false,invalid=false,empty=false,absentGrowth=false,gate=null,entered;
      page.on('pageerror',error=>errors.push(error.message));page.on('request',request=>{if(request.method()==='POST')writes.push(new URL(request.url()).pathname);});
      await page.route('**/missing-fixture.png',route=>route.fulfill({status:404,body:''}));
      await page.route('**/api/**',async route=>{
        const url=new URL(route.request().url()),id=url.searchParams.get('account')||'inventory-a';
        if(url.pathname==='/api/world'){
          if(fail){fail=false;await route.fulfill({status:503,json:{error:'模拟库存读取失败'}});return;}
          const data=world(id,amount,removed);if(invalid)data.stock=null;if(empty)data.stock=[];if(absentGrowth&&Array.isArray(data.stock))data.stock=data.stock.filter(row=>row.category!=='芯片');if(gate&&id==='inventory-a'){const pending=gate;gate=null;entered();await pending;}await route.fulfill({json:data}).catch(()=>{});return;
        }
        if(url.pathname==='/api/overview'){const account=accounts.find(row=>row.id===id);await route.fulfill({json:{account:describeAccount(account),player:account.lastSeen,status:{connected:true,paused:false},resources:[]}});return;}
        await route.continue();
      });
      const openInventory=async()=>{await page.locator('.harbor-more').click();await page.locator('#home-menu .menu-inventory').click();};
      const category=page.locator('#inventory-category'),sort=page.locator('#inventory-sort'),query=page.locator('#inventory-query');
      const item=id=>page.locator('[data-inventory-open="'+id+'"]');
      const select=async family=>page.locator('#inventory-tab-'+family).click();
      await page.goto(base);await page.locator('#account-picker-title').filter({hasText:'仓库甲'}).waitFor();await openInventory();
      await item('WOOD_PLANK').waitFor();
      const rows=stock('inventory-a',amount,false);
      for(const family of ['production','growth','supplies','appearance','general','all']){
        const expected=family==='all'?rows.length:rows.filter(row=>familyOf(row)===family).length;
        assert.equal(await page.locator('#inventory-tab-'+family+' [data-stock-count]').innerText(),String(expected));
      }
      await page.screenshot({path:path.join(output,'overview-'+width+'.png'),animations:'disabled'});
      await page.locator('#inventory-tab-production').focus();await page.keyboard.press('End');assert.equal(await page.locator('#inventory-tabs [aria-selected=true]').getAttribute('data-family'),'all');await page.keyboard.press('Home');assert.equal(await page.locator('#inventory-tabs [aria-selected=true]').getAttribute('data-family'),'production');
      await query.fill('ｗｏｏｄ＿ｐｌａｎｋ');assert.equal(await page.locator('.inventory-open').count(),1,'兼容编号与全角输入');
      await sort.selectOption('name');await category.selectOption('加工品');await item('WOOD_PLANK').focus();await page.keyboard.press('Enter');
      assert.match(await page.locator('#inventory-detail-scope').innerText(),/仓库甲船长.*海岛1001服.*加工品/);
      assert.match(await page.locator('#inventory-detail-body').innerText(),/木材厂/);assert.match(await page.locator('#inventory-detail-body').innerText(),/漂浮物/);
      assert.match(await page.locator('#inventory-detail-body').innerText(),/居民订单 #2/);assert.match(await page.locator('#inventory-detail-body').innerText(),/每批 3（游戏队列）/);
      assert.match(await page.locator('#inventory-detail-body').innerText(),/不代表预留后的可用量/);
      assert.equal(await page.locator('.inventory-detail-facts dd').first().innerText(),'7');
      const modalLayout=await page.evaluate(()=>{const dialog=$('inventory-detail-dialog'),close=$('inventory-detail-close').getBoundingClientRect(),back=$('inventory-detail-back').getBoundingClientRect();return {fits:dialog.scrollWidth<=dialog.clientWidth&&document.documentElement.scrollWidth<=innerWidth,close:close.top>=0&&close.bottom<=innerHeight,back:back.top>=0&&back.bottom<=innerHeight};});assert.deepEqual(modalLayout,{fits:true,close:true,back:true});
      await page.screenshot({path:path.join(output,'details-'+width+'.png'),animations:'disabled'});
      if(width<=768){
        const tree=page.locator('#inventory-detail-body .plan-material-roots');await tree.locator(':scope > li > details > summary').click();
        const nav=tree.locator('.plan-material-navigator'),background=await page.evaluate(()=>scrollY);
        await nav.getByRole('button',{name:'展开原木的原料',exact:true}).click();assert.match(await nav.innerText(),/种子\s+×2/);
        await page.waitForFunction(()=>{const back=document.querySelector('#inventory-detail-body .plan-material-nav-bar button')?.getBoundingClientRect(),body=document.getElementById('inventory-detail-body').getBoundingClientRect();return back&&back.top>=body.top&&back.bottom<=body.bottom;});
        assert.equal(await page.evaluate(()=>scrollY),background,'物品弹窗配方不移动背景');
        await page.screenshot({path:path.join(output,'recipe-'+width+'.png'),animations:'disabled'});
        await nav.getByRole('button',{name:'返回上一级',exact:true}).click();
      }
      await page.keyboard.press('Escape');assert(await page.locator('#inventory-detail-dialog').isHidden());
      assert.equal(await query.inputValue(),'ｗｏｏｄ＿ｐｌａｎｋ');assert.equal(await category.inputValue(),'加工品');assert.equal(await sort.inputValue(),'name');assert(await item('WOOD_PLANK').evaluate(node=>node===document.activeElement));
      await page.locator('#inventory-query-clear').click();assert.equal(await query.inputValue(),'');assert(await query.evaluate(node=>node===document.activeElement));
      await category.selectOption('');await query.fill('漂浮物');assert.equal(await page.locator('.inventory-open').count(),1);await query.fill('RAW_UNKNOWN');
      assert.equal(await page.locator('[data-inventory-id="RAW_UNKNOWN"] .inventory-amount').innerText(),'未同步');assert.equal(await page.locator('[data-inventory-id="RAW_UNKNOWN"] [role=meter]').count(),0);
      await item('RAW_UNKNOWN').click();assert.equal(await page.locator('.inventory-detail-facts dd').first().innerText(),'未同步');assert(await page.locator('#inventory-detail-related').isHidden());await page.locator('#inventory-detail-close').click();
      await page.locator('#inventory-query-clear').click();
      empty=true;await page.evaluate(()=>refreshManualWorld(true));assert.equal(await page.locator('.inventory-open').count(),0);assert.match(await page.locator('.inventory-empty').innerText(),/本次未返回库存物品/);assert.equal(await page.locator('#inventory-tab-all [data-stock-count]').innerText(),'0');
      empty=false;await page.evaluate(()=>refreshManualWorld(true));await sort.selectOption('scarcity');
      assert.equal(await page.locator('.inventory-open').first().getAttribute('data-inventory-open'),'iron');
      assert.equal(await page.locator('[data-inventory-id=iron] [role=meter]').getAttribute('aria-valuenow'),'0');
      await select('growth');await sort.selectOption('quantity');
      assert.equal(await page.locator('.inventory-open').first().getAttribute('data-inventory-open'),'LONG_GROWTH');
      await item('LONG_GROWTH').scrollIntoViewIfNeeded();await page.locator('[data-inventory-id=LONG_GROWTH] .fallback').waitFor();
      assert.equal(await page.locator('[data-inventory-id=LONG_GROWTH] .inventory-amount').innerText(),'8,765,432,101,234');
      assert(await item('LONG_GROWTH').evaluate(node=>node.scrollWidth<=node.clientWidth),'长名称物品卡片不撑宽');
      assert(await page.locator('[data-inventory-id=LONG_GROWTH] .inventory-amount').evaluate(node=>node.scrollHeight<=node.clientHeight),'长数量完整换行');
      await page.screenshot({path:path.join(output,'large-quantity-'+width+'.png'),animations:'disabled'});
      await item('LONG_GROWTH').click();assert.equal(await page.locator('#inventory-detail-title').innerText(),longName);assert.equal(await page.locator('.inventory-detail-facts dd').first().innerText(),'8,765,432,101,234');assert(await page.locator('.inventory-detail-facts dd').first().evaluate(node=>node.getBoundingClientRect().height<=parseFloat(getComputedStyle(node).lineHeight)+1),'大数量一行可读');assert(await page.locator('#inventory-detail-dialog').evaluate(node=>node.scrollWidth<=node.clientWidth));await page.screenshot({path:path.join(output,'long-detail-'+width+'.png'),animations:'disabled'});await page.locator('#inventory-detail-back').click();
      await category.selectOption('芯片');absentGrowth=true;await page.evaluate(()=>refreshManualWorld(true));
      assert.equal(await category.inputValue(),'芯片');assert.equal(await sort.inputValue(),'quantity');assert(await category.isVisible());
      assert.match(await category.locator('option:checked').innerText(),/本次无条目/);assert(await page.locator('.inventory-empty').isVisible());
      absentGrowth=false;await page.evaluate(()=>refreshManualWorld(true));assert.equal(await category.inputValue(),'芯片');await item('LONG_GROWTH').waitFor();
      await select('all');await sort.selectOption('name');await query.fill('onerror');assert.equal(await page.locator('img[src=x]').count(),0);await item('TEXT_ONLY').click();assert.equal(await page.locator('#inventory-detail-title').innerText(),'<img src=x onerror=alert(1)>');await page.locator('#inventory-detail-back').click();
      await page.locator('#inventory-query-clear').click();await query.fill('MANY_SOURCES');await item('MANY_SOURCES').click();
      await page.locator('#inventory-detail-body li').last().scrollIntoViewIfNeeded();
      const longLayout=await page.evaluate(()=>{const body=$('inventory-detail-body'),close=$('inventory-detail-close').getBoundingClientRect(),back=$('inventory-detail-back').getBoundingClientRect();return {scrolls:body.scrollHeight>body.clientHeight,close:close.top>=0&&close.bottom<=innerHeight,back:back.top>=0&&back.bottom<=innerHeight};});
      assert.deepEqual(longLayout,{scrolls:true,close:true,back:true});
      await page.screenshot({path:path.join(output,'long-sources-'+width+'.png'),animations:'disabled'});await page.locator('#inventory-detail-back').click();
      await page.locator('#inventory-query-clear').click();await item('extra-30').scrollIntoViewIfNeeded();
      const before=await page.locator('#world-stock').evaluate(node=>node.scrollTop),pageY=await page.evaluate(()=>scrollY);assert(before>0);
      await item('extra-30').click();await page.locator('#inventory-detail-back').click();
      assert(Math.abs(await page.locator('#world-stock').evaluate(node=>node.scrollTop)-before)<=1);assert.equal(await page.evaluate(()=>scrollY),pageY);
      assert.equal(await page.locator('#inventory-tabs [aria-selected=true]').getAttribute('data-family'),'all');assert.equal(await sort.inputValue(),'name');
      await page.evaluate(()=>refreshManualWorld(true));assert(Math.abs(await page.locator('#world-stock').evaluate(node=>node.scrollTop)-before)<=1,'刷新保留位置');
      await query.fill('WOOD_PLANK');await item('WOOD_PLANK').click();
      amount=19;await page.evaluate(()=>refreshManualWorld(true));assert.equal(await page.locator('.inventory-detail-facts dd').first().innerText(),'19');assert(await page.locator('#inventory-detail-notice').isHidden());
      fail=true;await page.evaluate(()=>refreshManualWorld(true));assert.match(await page.locator('#inventory-detail-notice').innerText(),/刷新失败.*上次快照/);assert.equal(await page.locator('.inventory-detail-facts dd').first().innerText(),'19');
      invalid=true;await page.evaluate(()=>refreshManualWorld(true));invalid=false;
      assert.match(await page.locator('#inventory-status').innerText(),/读取失败.*上次记录/);assert.equal(await page.locator('.inventory-detail-facts dd').first().innerText(),'19');
      removed=true;await page.evaluate(()=>refreshManualWorld(true));assert.match(await page.locator('#inventory-detail-notice').innerText(),/本次库存没有返回此物品/);assert.equal(await page.locator('.inventory-detail-facts dt').first().innerText(),'上次数量');assert.equal(await page.locator('.inventory-detail-facts dd').first().innerText(),'19');assert(await page.locator('#inventory-detail-related').isHidden());
      removed=false;amount=21;await page.evaluate(()=>refreshManualWorld(true));assert.equal(await page.locator('.inventory-detail-facts dd').first().innerText(),'21');await page.locator('#inventory-detail-related').click();
      await page.locator('#tab-manual').waitFor({state:'visible'});assert(await page.locator('#inventory-detail-dialog').isHidden());
      await page.waitForFunction(()=>document.activeElement===document.getElementById('world-orders'));
      await openInventory();await query.fill('WOOD_PLANK');const old=await item('WOOD_PLANK').elementHandle();await item('WOOD_PLANK').click();
      let begun;const start=new Promise(resolve=>begun=resolve);entered=begun;gate=new Promise(resolve=>releaseLate=resolve);
      await page.evaluate(()=>{void refreshManualWorld(true);});await start;
      await page.evaluate(()=>selectLoadedAccount('inventory-b'));
      await item('WOOD_PLANK').filter({hasText:'乙账号木板'}).waitFor();assert(await page.locator('#inventory-detail-dialog').isHidden());assert.equal(await query.inputValue(),'');
      const late=page.waitForResponse(response=>{const url=new URL(response.url());return url.pathname==='/api/world'&&url.searchParams.get('account')==='inventory-a';});releaseLate();releaseLate=null;await late;await page.evaluate(()=>new Promise(requestAnimationFrame));
      assert.match(await page.locator('[data-inventory-id=WOOD_PLANK] .inventory-amount').innerText(),/900/);await old.evaluate(node=>node.onclick());await old.dispose();assert(await page.locator('#inventory-detail-dialog').isHidden());
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      if(width<600){const columns=await page.locator('.inventory-grid').evaluate(node=>getComputedStyle(node).gridTemplateColumns.split(' ').length);assert.equal(columns,2,'手机保持两列');}
      assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);assert.equal(connections,0);
      console.log('通过：'+width+'px 六类计数、来源与编号搜索、未知/零库存、缺图大数、返回与刷新、失败旧值及跨角色隔离');
    }finally{releaseLate?.();await browser?.close();app.server.closeAllConnections();await app.close();}
  }
}finally{assert.equal(path.dirname(directory),temp);fs.rmSync(directory,{recursive:true,force:true});}
