// 公共页头在滚动中的可达性。独立端口与账号，所有停止操作均使用模拟响应。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {chromium} from 'playwright-core';
const temp=fs.realpathSync(os.tmpdir()),directory=fs.mkdtempSync(path.join(temp,'cw-header-'));
process.env.CW_DATA_DIR=directory;process.env.CW_CONFIG_PACK=path.join(directory,'config.json');process.env.CW_RESOURCE_AUTO_UPDATE='0';fs.writeFileSync(process.env.CW_CONFIG_PACK,'[]');
const {saveStore,describeAccount}=await import('../src/accounts.mjs');
const {GameClient}=await import('../src/client.mjs');
const {createConsole}=await import('../src/server.mjs');
let connections=0;GameClient.prototype.connect=async()=>{connections++;throw Error('禁止真实连接');};
const executablePath=[process.env.CW_BROWSER_TEST_EXECUTABLE,chromium.executablePath(),'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(file=>file&&fs.existsSync(file));assert(executablePath);
const output=path.resolve('output/header');fs.mkdirSync(output,{recursive:true});
const accounts=['header-a','header-b'].map((id,index)=>({id,label:index?'页头乙船长':'页头甲船长',url:'wss://fixture.invalid',login:{},automation:{autoStart:false,enabled:false,paused:true},lastSeen:{nickname:index?'乙角色':'甲角色',worldId:index?2002:1001,worldName:index?'海岛2002服':'海岛1001服',level:33}}));
async function geometry(page,context){
  const layout=await page.evaluate(()=>{
    const ids=['#tabs .harbor-more','#logs-open','#console-quick-open','#tabs [data-tab=account]','.profile-menu-trigger'];
    const items=ids.map(selector=>{const node=document.querySelector(selector),r=node.getBoundingClientRect();return {selector,left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};});
    const r=document.querySelector('header').getBoundingClientRect();return {items,header:{top:r.top,bottom:r.bottom,height:r.height},width:innerWidth,height:innerHeight,scroll:scrollY,pageWidth:document.documentElement.scrollWidth};
  });
  assert(layout.scroll>200,'需在长页面下滚动验证');
  assert(layout.header.top>=-1,'页头应保持在视口顶部：'+context+' '+JSON.stringify(layout.header));
  assert(layout.pageWidth<=layout.width,'不能整页横向溢出');
  for(const r of layout.items){assert(r.top>=-1&&r.bottom<=layout.height&&r.left>=-1&&r.right<=layout.width+1,'入口可见：'+context+' '+JSON.stringify(r));assert(r.width>=44&&r.height>=44,'触摸目标至少44px：'+JSON.stringify(r));}
  return layout;
}
try{
 const widths=process.env.CW_HEADER_ZOOM_ONLY==='1'?[1280]:[1672,1440,1280,1024,768,390,360,320];
 for(const width of widths){
  saveStore({activeId:'header-a',accounts});const app=createConsole({port:0,protocol:{},resourceUpdates:false});let browser,releaseCompatibility;
  try{
   const base=await app.listen(),loop=await fetch(base+'/api/loop?account=header-a').then(response=>response.json());
   const controls=loop.controls.filter(control=>control.group!=='总控制'&&!/^(控制项|分组控制)/.test(control.observation?.text||'')).slice(0,16).map(control=>({...control,enabled:true,blockedBy:[],observation:{state:'waiting',text:'等待下一轮',checkedAt:Math.floor(Date.now()/1000)}}));
   let noAccounts=false,status={connected:false,paused:true,looping:false,state:'IDLE',loopStopping:false};const writes=[],errors=[];let streams=0;
   app.server.on('request',request=>{if(request.url.startsWith('/api/events'))streams++;});
   browser=await chromium.launch({executablePath,headless:true});const page=await browser.newPage({viewport:{width,height:720},isMobile:width<600,hasTouch:width<600});page.setDefaultTimeout(12000);
   page.on('pageerror',error=>errors.push(error.message));
   await page.addInitScript(() => {
    window.headerIntervalRegistrations = 0;
    const schedule = window.setInterval;
    window.setInterval = (...args) => {
      window.headerIntervalRegistrations++;
      return schedule(...args);
    };
   });

   const serveFixture=async route=>{
    const request=route.request(),url=new URL(request.url()),id=url.searchParams.get('account')||'header-a';
    if(request.method()==='POST')writes.push({path:url.pathname,account:id,body:request.postDataJSON()});
    if(url.pathname==='/api/accounts'){await route.fulfill({json:{activeId:noAccounts?null:'header-a',accounts:noAccounts?[]:accounts.map(account=>({...describeAccount(account),status:account.id==='header-a'?status:{connected:false,paused:true}}))}});return;}
    if(url.pathname==='/api/loop'){await route.fulfill({json:{...loop,controls,running:status.looping,stopping:false}});return;}
    if(url.pathname==='/api/overview'){const account=accounts.find(account=>account.id===id);await route.fulfill({json:{account:describeAccount(account),player:account.lastSeen,status,resources:[]}});return;}
    if(url.pathname==='/api/disconnect'){status={...status,connected:false,looping:false};await route.fulfill({json:{ok:true}});return;}
    if(url.pathname==='/api/loop/stop'){status={...status,looping:false};await route.fulfill({json:{status}});return;}
    if(url.pathname==='/api/accounts/pause'&&request.method()==='POST'){assert.equal(request.postDataJSON().paused,true,'快捷入口只能暂停，不能启动');status={...status,paused:true,connected:false,looping:false};await route.fulfill({json:status});return;}
    await route.continue();
   };
   await page.route('**/api/**',serveFixture);
   await page.goto(base);await page.locator('#account-picker-title').filter({hasText:'页头甲'}).waitFor();await page.locator('.report-row').first().waitFor();
   await page.screenshot({path:path.join(output,'home-top-'+width+'.png'),animations:'disabled'});
   if(width>=1024)assert(await page.locator('.connection').evaluate(node=>node.getBoundingClientRect().height<=220),'宽屏海报应压缩到约210px');
   const navigationOrder=['#tabs [data-tab=overview]','#tabs [data-tab=automation]','#tabs [data-tab=settings]','.harbor-daily','#tabs [data-tab=manual]','.harbor-heroes','.harbor-map','.harbor-more','#logs-open','#console-quick-open','#tabs [data-tab=account]','.profile-menu-trigger'];
   const visible=[];for(const selector of navigationOrder)if(await page.locator(selector).isVisible())visible.push(selector);
   await page.locator(visible[0]).focus();
   for(const selector of visible.slice(1)){await page.keyboard.press('Tab');assert(await page.locator(selector).evaluate(node=>node===document.activeElement),'主导航键盘顺序：'+selector);}
   await page.evaluate(()=>{window.headerTestNodes=['account','account-picker-trigger','loop-every','loop-toggle','account-pause','logs-open','console-quick-open'].map(id=>document.getElementById(id));document.getElementById('loop-every').value='73';});
   if(await page.locator('.report-all').isVisible())await page.locator('.report-all').click();
   await page.evaluate(()=>scrollTo(0,900));await geometry(page,'首页 '+width);
   assert(await page.locator('.connection').evaluate(node=>node.getBoundingClientRect().bottom<0),'首页海报应随内容滚走');
   await page.screenshot({path:path.join(output,'home-scrolled-'+width+'.png'),animations:'disabled'});
   await page.locator('#console-quick-open').click();await page.locator('#console-quick-query').fill('自动领取产出');await page.getByRole('option').filter({hasText:'自动领取产出'}).first().click();
   await page.locator('#config-field-building-collect').waitFor({state:'visible'});
   await page.waitForFunction(()=>{
     const field=document.getElementById('config-field-building-collect').getBoundingClientRect(),header=document.querySelector('header').getBoundingClientRect(),toolbar=document.querySelector('.config-toolbar');
     const bottom=toolbar&&getComputedStyle(toolbar).position==='sticky'?Math.max(header.bottom,toolbar.getBoundingClientRect().bottom):header.bottom;
     return field.top>=bottom-1&&field.bottom<=innerHeight;
   });
   assert.equal(await page.locator('#loop-every').inputValue(),'73','页间保留同一个间隔输入');
   assert(await page.evaluate(()=>window.headerTestNodes.every(node=>document.getElementById(node.id)===node)),'控件不得重建或复制');
   await page.evaluate(()=>scrollTo(0,900));await geometry(page,'高级配置 '+width);
   await page.screenshot({path:path.join(output,'settings-scrolled-'+width+'.png'),animations:'disabled'});
   await page.locator('#logs-open').click();await page.locator('#logs-close').click();assert(await page.locator('#logs-open').evaluate(node=>node===document.activeElement));
   for(let round=0;round<3;round++){
    await page.locator('#tabs [data-tab=overview]').click();await page.locator('.report-row').first().waitFor();
    await page.locator('#tabs [data-tab=settings]').click();await page.locator('#config-field-building-collect').waitFor({state:'visible'});
   }
   if(width===1280||width===320){
    const intervals=await page.evaluate(()=>window.headerIntervalRegistrations);
    for(let round=0;round<3;round++){
     const reached=await page.evaluate(()=>{
      const destinations=[...document.querySelectorAll('#tabs [data-tab]')].filter(tab=>tab.dataset.tab!=='resources');
      const opened=[];
      for(const destination of destinations){
       destination.click();
       opened.push([destination.dataset.tab,document.body.dataset.page]);
      }
      for(const tab of document.querySelectorAll('[data-resource-tab]')){
       tab.click();
       opened.push([tab.dataset.resourceTab,document.body.dataset.page]);
      }
      for(const area of ['world-map-fleets','resource-fields-overview','silicon-overview','overview-task-groups']){
       document.getElementById('island-root').dispatchEvent(new CustomEvent('overview-area',{detail:area}));
       opened.push([area,document.body.dataset.area]);
      }
      document.querySelector('#tabs [data-tab="overview"]').click();
      return opened;
     });
     assert.deepEqual(reached.map(([key])=>key).sort(),[
      'overview','automation','settings','manual','stages','lineups','activities','account',
       'guild','inventory','heroes','giftcodes','dailies','account-profile',
      'world-map-fleets','resource-fields-overview','silicon-overview','overview-task-groups',
     ].sort());
     for(const [expected,actual] of reached) assert.equal(actual,expected,'原导航入口正确落点');
     await page.locator('.report-row').first().waitFor();
    }
    assert.equal(await page.evaluate(()=>window.headerIntervalRegistrations),intervals,'循环导航没有注册新的轮询定时器');
    assert.equal(await page.locator('#world-map').count(),1,'循环导航保留同一个地图实例');
   }
   assert.equal(streams,1,'切页不创建第二份事件订阅');assert.deepEqual(writes,[],'查看和定位不写配置');
   await page.locator('#tabs [data-tab=overview]').click();await page.locator('.report-row').first().waitFor();if(await page.locator('.report-all').isVisible())await page.locator('.report-all').click();
   await page.evaluate(()=>scrollTo(0,900));await geometry(page,'返回首页 '+width);
   status={...status,connected:true,paused:false,looping:true,state:'READY'};await page.evaluate(async()=>{await refreshAccountStatuses();await refreshLoop();});
   await page.locator('.profile-menu-trigger').click();await page.locator('#profile-pause-loop').waitFor({state:'visible'});await page.waitForFunction(()=>!document.getElementById('profile-pause-loop').disabled);
   assert.match(await page.locator('.profile-current').innerText(),/页头甲.*海岛1001服/);
   await page.locator('#profile-pause-loop').click();await page.waitForFunction(()=>document.getElementById('loop-toggle').dataset.controlAction==='start');
   assert.equal(writes.filter(write=>write.path==='/api/loop/stop').length,1);assert.equal(status.connected,true,'暂停保留连接');
   await page.locator('.profile-menu-trigger').click();await page.waitForFunction(()=>!document.getElementById('profile-disconnect').disabled);
   await page.evaluate(()=>{setAccountStatus('header-a',{connected:false,paused:true,looping:false,state:'IDLE'});renderAccountSelect();document.getElementById('profile-disconnect').click();});
   assert.equal(writes.length,1,'实际控件变为恢复时，旧快捷入口不能启动');
   status={connected:true,paused:false,looping:false,state:'READY',loopStopping:false};await page.evaluate(async()=>{await refreshAccountStatuses();await refreshLoop();});await page.waitForFunction(()=>!document.getElementById('profile-disconnect').disabled);
   await page.locator('#profile-disconnect').click();await page.waitForFunction(()=>document.getElementById('account-pause').dataset.controlAction==='resume');
   assert.deepEqual(writes.map(write=>write.path),['/api/loop/stop','/api/accounts/pause']);assert(writes.every(write=>write.account==='header-a'));assert(writes.every(write=>write.body.start!==true));
   await page.locator('#tabs [data-tab=automation]').click();
   await page.locator('#automation-root').waitFor({state:'visible'});
   await page.evaluate(async()=>{await refreshAccountStatuses();await refreshLoop();});
   const accountControl=page.locator('#account-pause');
   assert.equal(await accountControl.getAttribute('data-control-action'),'resume');
   assert.match(await page.locator('#account-picker-status').innerText(),/已暂停/);
   assert.doesNotMatch(await page.locator('#account-picker-status').innerText(),/挂机中|已连接/);
   assert.deepEqual(writes.map(write=>write.path),['/api/loop/stop','/api/accounts/pause'],'切页和轮询不会恢复账号');
   await page.locator('#tabs [data-tab=overview]').click();
   status={connected:true,paused:false,looping:false,state:'READY',loopStopping:false};await page.evaluate(async()=>{await refreshAccountStatuses();await refreshLoop();});
   await page.evaluate(()=>window.cwConsoleVersion.reject());await page.locator('#console-version-dismiss').click();
   const versionRect=await page.locator('#console-version-open').boundingBox();assert(versionRect&&versionRect.y>=0&&versionRect.y+versionRect.height<=720);
   await page.locator('.profile-menu-trigger').click();await page.waitForFunction(()=>!document.getElementById('profile-disconnect').disabled);await page.locator('#profile-disconnect').click();
   await page.locator('#console-version-result').filter({hasText:'当前账号已断开'}).waitFor();
   assert.deepEqual(writes.map(write=>write.path),['/api/loop/stop','/api/accounts/pause','/api/disconnect']);assert(writes.every(write=>write.account==='header-a'));
   await page.locator('#console-version-dismiss').click();
   await page.screenshot({path:path.join(output,'version-scrolled-'+width+'.png'),animations:'disabled'});
   assert(await page.evaluate(()=>window.headerTestNodes.every(node=>document.getElementById(node.id)===node)),'停止与版本状态变化也不重建原控件');
   noAccounts=true;await page.reload();await page.locator('#home-profile .empty-actions').waitFor({state:'visible'});
   assert.equal(await page.locator('#loop-every').count(),1);assert.equal(await page.locator('#account').count(),1);assert.equal(await page.locator('#profile-pause-loop').count(),0);
   if(width===1280||width===320){
    const previousWrites=writes.length;
    await page.locator('#home-profile .empty-actions').getByRole('button',{name:'添加账号',exact:true}).click();
    await page.getByRole('dialog',{name:'添加账号',exact:true}).waitFor();
    await page.locator('#account-add-close').click();
    await page.locator('#account-add-dialog').waitFor({state:'hidden'});
    await page.locator('#tabs [data-tab="overview"]').click();
    const choosing=page.waitForEvent('filechooser');
    await page.locator('#home-profile .empty-actions').getByRole('button',{name:'导入备份',exact:true}).click();
    const fileChooser=await choosing;
    await fileChooser.setFiles([]);
    assert.equal(await page.locator('#import-accounts-file').evaluate(node=>node.files.length),0);
    assert.equal(await page.evaluate(()=>current),null);
    assert.equal(writes.length,previousWrites,'空账号打开添加再退出、导入不选文件均不发送写请求');
   }

   await page.screenshot({path:path.join(output,'empty-'+width+'.png'),animations:'disabled'});
   if(width===1280){
     const legacy=await browser.newPage({viewport:{width:1280,height:720}}),legacyErrors=[];legacy.on('pageerror',error=>legacyErrors.push(error.message));
     const held=new Promise(resolve=>releaseCompatibility=resolve);
     await legacy.route('**/ui/chunks/shell-*.js',async route=>{await held;await route.continue();});
     const requested=legacy.waitForRequest(request=>new URL(request.url()).pathname.includes('/ui/chunks/shell-'),{timeout:12000});
     const navigation=legacy.goto(base,{waitUntil:'domcontentloaded'});await requested;
     await legacy.evaluate(()=>{
       document.getElementById('console-header')?.removeAttribute('id');
       const slot=document.getElementById('console-role-slot');if(slot)slot.replaceWith(...slot.childNodes);
       document.getElementById('console-connection')?.removeAttribute('id');document.getElementById('home-role-slot')?.remove();
     });
     releaseCompatibility();releaseCompatibility=null;await navigation;
     await legacy.locator('#home-root .report-title').waitFor({state:'visible'});
     assert(await legacy.locator('.connection').evaluate(node=>!!node.closest('header')),'缺少新布局槽位时保留旧结构');
     assert.equal(await legacy.locator('#account').count(),1);assert.deepEqual(legacyErrors,[]);await legacy.close();
   }
   if(width===1280){
    noAccounts=false;
    status={connected:true,paused:false,looping:true,state:'READY',loopStopping:false};
    const writesBeforeZoom=writes.length;
    const zoomProfile=fs.mkdtempSync(path.join(directory,'chrome-zoom-'));
    const chrome=['C:/Program Files/Google/Chrome/Application/chrome.exe',executablePath].find(fs.existsSync);
    let zoomContext;
    try {
     zoomContext=await chromium.launchPersistentContext(zoomProfile,{executablePath:chrome,headless:true,viewport:null,args:['--window-size=1280,900']});
     const zoomPage=zoomContext.pages()[0];
     const zoomCdp=await zoomContext.newCDPSession(zoomPage);
     const zoomScreenshot=async name=>{
      const {data}=await zoomCdp.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
      fs.writeFileSync(path.join(output,name),Buffer.from(data,'base64'));
     };

     zoomPage.on('pageerror',error=>errors.push(error.message));
     await zoomPage.route('**/api/**',serveFixture);
     await zoomPage.goto(base);
     await zoomPage.locator('.report-row').first().waitFor();
     const before=await zoomPage.evaluate(()=>({ratio:devicePixelRatio,width:innerWidth}));
     const appearance=await zoomContext.newPage();
     await appearance.goto('chrome://settings/appearance');
     await appearance.getByRole('combobox',{name:/^(网页缩放|页面缩放|Page zoom)$/i}).selectOption({label:'125%'});
     await appearance.close();
     await zoomPage.waitForFunction(value=>Math.abs(devicePixelRatio/value.ratio-1.25)<0.02&&innerWidth<value.width,before);
     assert.equal(await zoomPage.evaluate(()=>visualViewport.scale),1,'网页缩放不依赖捏合缩放');
     await zoomPage.locator('#console-quick-open').click();
     await zoomPage.locator('#console-quick-query').fill('自动领取产出');
     await zoomPage.getByRole('option').filter({hasText:'自动领取产出'}).first().click();
     await zoomPage.locator('#config-field-building-collect').waitFor({state:'visible'});
     await zoomPage.evaluate(()=>scrollTo({top:900,behavior:'instant'}));
     await geometry(zoomPage,'Chrome 125% 网页缩放');
     await zoomScreenshot('chrome-125-config.png');
     await zoomPage.locator('#config-history-open').click();
     const history=zoomPage.locator('#config-history-dialog');
     const closeHistory=history.getByRole('button',{name:'关闭',exact:true});
     await closeHistory.waitFor();
     assert(await closeHistory.evaluate(node=>{const r=node.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth;}));
     await history.evaluate(async node=>{await Promise.all(node.getAnimations().map(animation=>animation.finished));});
     await zoomScreenshot('chrome-125-history.png');
     await closeHistory.click();
     await zoomPage.locator('.profile-menu-trigger').click();
     await zoomPage.locator('#profile-pause-loop').waitFor({state:'visible'});
     assert(await zoomPage.locator('#profile-pause-loop').evaluate(node=>{const r=node.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight;}));
     assert.equal(writes.length,writesBeforeZoom,'缩放、导航、查看历史及打开停止菜单均不提交');
     console.log('通过：独立 Chrome 实际 125% 缩放下导航、字段定位、配置历史关闭及暂停入口可达');
    } finally {await zoomContext?.close();}
   }
   assert.deepEqual(errors,[]);assert.equal(connections,0);
   console.log('通过：'+width+'px 首页与内页滚动导航、原控件与间隔保留、三轮订阅、暂停保留连接及断开快捷入口');
  }finally{releaseCompatibility?.();await browser?.close();app.server.closeAllConnections();await app.close();}
 }
}finally{assert.equal(path.dirname(directory),temp);fs.rmSync(directory,{recursive:true,force:true});}
