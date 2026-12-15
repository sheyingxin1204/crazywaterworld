// 联盟专项：独立端口、假账号、模拟联盟与费用响应，禁止真实游戏连接。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {chromium} from 'playwright-core';
const temp=fs.realpathSync(os.tmpdir()),directory=fs.mkdtempSync(path.join(temp,'cw-guild-page-'));
process.env.CW_DATA_DIR=directory;process.env.CW_CONFIG_PACK=path.join(directory,'config.json');process.env.CW_RESOURCE_AUTO_UPDATE='0';fs.writeFileSync(process.env.CW_CONFIG_PACK,'[]');
const {saveStore,describeAccount}=await import('../src/accounts.mjs');
const {GameClient}=await import('../src/client.mjs');
const {createConsole}=await import('../src/server.mjs');
let connections=0;GameClient.prototype.connect=async()=>{connections++;throw Error('禁止真实游戏连接');};
const executablePath=[process.env.CW_BROWSER_TEST_EXECUTABLE,chromium.executablePath(),'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(file=>file&&fs.existsSync(file));assert(executablePath);
const output=path.resolve('output/guild-page');fs.mkdirSync(output,{recursive:true});
const accounts=['guild-a','guild-b'].map((id,index)=>({id,label:index?'联盟乙船长':'联盟甲船长',url:'wss://fixture.invalid',login:{},automation:{autoStart:false,enabled:false,paused:false},lastSeen:{nickname:'同名角色',worldId:index?2002:1001,worldName:index?'海岛2002服':'海岛1001服',level:33}}));
const memberIds=['9007199254740993','9007199254740995'];
const allMembers=()=>[{id:memberIds[0],name:'同名盟友'},{id:memberIds[1],name:'同名盟友'},...Array.from({length:40},(_,i)=>({id:String(100+i),name:'测试盟友较长名称 '+i}))];
const preset=()=>({target:20,mode:'all',memberIds:[],askEnabled:false,askTarget:20,askItemId:'',checkEverySeconds:15});
try{
 for(const width of [1440,768,360,320]){
  saveStore({activeId:'guild-a',accounts});const app=createConsole({port:0,protocol:{},resourceUpdates:false});let browser,releaseStart,releaseOptions,releaseUpgrade;
  try{
   const base=await app.listen();for(const account of accounts){await fetch(base+'/api/settings?account='+account.id);const client=new EventEmitter();Object.assign(client,{connected:true,serverClockOffsetMs:0,request:async()=>{throw Error('仅用假游戏响应');},interleaveRead:work=>work(),stop(){this.connected=false;}});const session=app.sessions.get(account.id);session.client=client;session.paused=false;session.player={...account.lastSeen,playerId:account.id,guildId:'12'};}
   browser=await chromium.launch({executablePath,headless:true});const page=await browser.newPage({viewport:{width,height:720},isMobile:width<600,hasTouch:width<600});page.setDefaultTimeout(12000);
   const errors=[],writes=[];page.on('pageerror',error=>errors.push(error.message));
   const states=Object.fromEntries(accounts.map(account=>[account.id,{running:false,stopping:false,reason:'尚未开启',dailyUsed:2,pendingGifts:0,sent:0,received:0,published:0,preset:preset()}]));
   let failGuild=false,failTech=false,failPreset=false,joined=true,missingMember=false,holdStart=false,holdOptions=false,holdUpgrade=false,upgradeMode='success',techLevel=3,balance=150,pendingTech=false;
   const techName='舰队攻击强化';
   const tech=()=>({state:joined?'member':'notJoined',reason:joined?'':'当前账号未加入联盟',identity:'actor:1001:12',balances:[{id:'points',name:'科技点',value:balance}],learned:1,total:3,totalLevels:techLevel,stage:2,rows:[{id:123,name:techName,type:'世界',effect:techName+' +3%',level:techLevel,maxLevel:8,totalMax:20,cost:40+(techLevel-3)*10,costGrowth:10,itemId:'points',itemName:'科技点',canUpgrade:!pendingTech,reason:pendingTech?'前次升级结果未确认':'',nextEffect:'攻击 +4%'},{id:124,name:'阶段尚未开放的科技',type:'世界',effect:'阶段限制',level:0,maxLevel:0,totalMax:20,cost:200,itemName:'职级科技点',canUpgrade:false,reason:'赛季阶段未开放'}]});
   const guild=state=>({state:joined?'member':'notJoined',reason:joined?'':'当前账号未加入联盟',name:'测试联盟',id:'12',requests:Array.from({length:60},(_,i)=>({requester:'测试求助成员 '+i,material:'木板',quantity:1})),myRequests:[{id:'own-1',material:'橡胶圈',quantity:1,status:'待领取',helper:'同名盟友',ready:true},{id:'own-2',material:'木板',quantity:1,status:'等待援助',helper:'',ready:false}],myAidCount:1,myAidPending:state.claimPending||false,mutualAid:states['guild-a']});
   await page.route('**/api/**',async route=>{
    const request=route.request(),url=new URL(request.url()),id=url.searchParams.get('account')||'guild-a';const state=states[id]||states['guild-a'];
    if(request.method()==='POST')writes.push({path:url.pathname,account:id,body:request.postDataJSON()});
    if(url.pathname==='/api/accounts'){await route.fulfill({json:{activeId:'guild-a',accounts:accounts.map(account=>({...describeAccount(account),status:{connected:true,paused:false,state:'READY',looping:false}}))}});return;}
    if(url.pathname==='/api/overview'){await route.fulfill({json:{player:accounts.find(account=>account.id===id)?.lastSeen,resources:[],status:{connected:true,paused:false,state:'READY'}}});return;}
    if(url.pathname==='/api/guild'){await route.fulfill(failGuild?{status:503,json:{error:'模拟联盟读取失败'}}:{json:{...guild(state),mutualAid:state}});return;}
    if(url.pathname==='/api/guild/tech'){await route.fulfill(failTech?{status:503,json:{error:'模拟科技读取失败'}}:{json:tech()});return;}
    if(url.pathname==='/api/guild/mutual'){await route.fulfill({json:state});return;}
    if(url.pathname==='/api/guild/mutual/options'){
     if(holdOptions){holdOptions=false;await new Promise(resolve=>{releaseOptions=resolve;});}
     await route.fulfill({json:{members:allMembers().filter(member=>!missingMember||member.id!==memberIds[0]),materials:[{id:'rubber',name:'橡胶圈'},{id:'wood',name:'木板'}],askUsed:4,askLimit:20}});return;
    }
    if(url.pathname==='/api/guild/mutual/preset'){if(failPreset){await route.fulfill({status:503,json:{error:'模拟预设保存失败'}});return;}state.preset=request.postDataJSON();await route.fulfill({json:{preset:state.preset}});return;}
    if(url.pathname==='/api/guild/mutual/start'){
     if(holdStart){holdStart=false;await new Promise(resolve=>{releaseStart=resolve;});}
     Object.assign(state,{running:true,reason:'等待盟友求助',options:request.postDataJSON()});await route.fulfill({json:state});return;
    }
    if(url.pathname==='/api/guild/mutual/stop'){Object.assign(state,{running:false,reason:'已手动停止'});await route.fulfill({json:state});return;}
    if(url.pathname==='/api/guild/aid/claim'){state.claimPending=true;await route.fulfill({json:{ok:false,label:'结果待确认'}});return;}
    if(url.pathname==='/api/guild/tech/upgrade'){
     const payload=request.postDataJSON();assert.equal(payload.expectedIdentity,'actor:1001:12');assert.equal(payload.expectedLevel,techLevel);assert.equal(payload.maxCost,40+(techLevel-3)*10);
     if(holdUpgrade){holdUpgrade=false;await new Promise(resolve=>{releaseUpgrade=resolve;});}
     if(upgradeMode==='rejected'){await route.fulfill({status:409,json:{error:'科技点不足，余额已变化'}});return;}
     if(upgradeMode==='unknown'){pendingTech=true;await route.fulfill({json:{ok:false,label:'结果待确认'}});return;}
     const cost=40+(techLevel-3)*10;techLevel++;balance-=cost;await route.fulfill({json:{ok:true,level:techLevel,cost}});return;
    }
    await route.continue();
   });
   const count=pathname=>writes.filter(write=>write.path===pathname).length;
   const start=page.getByRole('button',{name:'开始本次联盟互助',exact:true}),stop=page.getByRole('button',{name:'停止本次联盟互助',exact:true});
   async function saved(){await page.waitForFunction(()=>{const draft=mutualDrafts.get('guild-a');return draft&&!draft.saving&&draft.savedVersion===draft.version;});}
   async function openConfirmation(){await start.click();await page.locator('#modal').waitFor({state:'visible'});}
   await page.goto(base);await page.locator('.harbor-more').click();await page.locator('#home-menu .menu-guild').click();await start.waitFor();await page.locator('.guild-tech-table').waitFor();
   assert.equal(writes.length,0,'只查看联盟页面不写入');
   assert.equal(await page.locator('.island-related').count(),0,'联盟不展示无关的旧杂项导航');assert.equal(await page.locator('.playbook a').count(),4);
   await page.locator('.playbook a[href="#config-group-alliance"]').click();await page.locator('#config-group-alliance').waitFor({state:'visible'});await page.locator('.harbor-more').click();await page.locator('#home-menu .menu-guild').click();await start.waitFor();assert.equal(writes.length,0,'进入原配置再返回不写入');
   assert(await page.locator('#guild-aid-view').evaluate(node=>node.firstElementChild.classList.contains('guild-aid-lists')),'优先显示成员和我的求助');
   await page.getByRole('button',{name:'设置本次互助',exact:true}).click();assert(await page.getByLabel('互助赠送对象',{exact:true}).evaluate(node=>node===document.activeElement));await page.getByRole('button',{name:'查看求助',exact:true}).click();assert(await page.locator('#guild-aid-tab-0').evaluate(node=>node===document.activeElement));
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'联盟页面不能横向溢出');
   await page.evaluate(()=>scrollTo(0,0));
   assert(await page.getByRole('button',{name:'设置本次互助',exact:true}).evaluate(node=>node.getBoundingClientRect().height>=44));
   await page.screenshot({path:path.join(output,'overview-'+width+'.png'),animations:'disabled'});
   await page.locator('#guild-aid-tab-1').click();failGuild=true;await page.evaluate(()=>refreshProgression('guild'));await page.locator('#guild-aid-view .guild-read-failure').waitFor();
   assert(await page.getByRole('button',{name:'领取待领物资（1）',exact:true}).isDisabled(),'旧列表的领取动作暂停');
   await page.locator('#guild-aid-tab-0').click();await page.locator('#guild-aid-tab-1').click();
   assert(await page.getByRole('button',{name:'领取待领物资（1）',exact:true}).isDisabled(),'失败期间换页签不得重新启用领取');
   failGuild=false;await page.evaluate(()=>refreshProgression('guild'));assert(await page.getByRole('button',{name:'领取待领物资（1）',exact:true}).isEnabled());
   await page.getByRole('button',{name:'领取待领物资（1）',exact:true}).click();await page.getByText('上次领取结果待确认，请稍后刷新',{exact:true}).waitFor();assert.equal(count('/api/guild/aid/claim'),1);assert(await page.getByRole('button',{name:'领取待领物资（1）',exact:true}).isDisabled());
   await page.getByLabel('互助赠送对象',{exact:true}).selectOption('selected');await page.locator('.guild-mutual-panel .config-multi > summary').click();await page.getByLabel('互助盟友 同名盟友 '+memberIds[0],{exact:true}).check();
   await page.getByLabel('本工具今日赠送目标',{exact:true}).fill('5');await page.getByLabel('发起同材料求助',{exact:true}).check();await page.getByLabel('互赠求助材料',{exact:true}).selectOption('rubber');await page.getByLabel('游戏今日发起求助目标',{exact:true}).fill('8');await saved();
   const edits=writes.length;await openConfirmation();const confirmation=await page.locator('.guild-mutual-confirmation').innerText();
   assert.match(confirmation,/联盟甲船长.*海岛1001服/);assert.match(confirmation,/最多再送 3 份/);assert.match(confirmation,/橡胶圈/);assert.match(confirmation,/暂不能预估/);assert.match(confirmation,/不使用常驻策略中的库存保留值/);
   await page.locator('.guild-mutual-confirmation summary').click();assert.match(await page.locator('.guild-confirmation-members').innerText(),new RegExp(memberIds[0]));assert(!(await page.locator('.guild-confirmation-members').innerText()).includes(memberIds[1]),'同名盟友按精确ID区分');
   const buttonRect=await page.locator('#m-ok').boundingBox();assert(buttonRect&&buttonRect.y>=0&&buttonRect.y+buttonRect.height<=720,'确认始终在视口中');assert.equal(writes.length,edits,'核对只读取');
   await page.screenshot({path:path.join(output,'confirmation-'+width+'.png'),animations:'disabled'});
   await page.locator('#m-cancel').click();assert.equal(writes.length,edits,'取消零提交');await page.waitForFunction(()=>document.querySelector('[aria-label="开始本次联盟互助"]')===document.activeElement);
   holdStart=true;await openConfirmation();await page.locator('#m-ok').click();await page.waitForFunction(()=>mutualStarting.has('guild-a'));await page.waitForTimeout(80);await page.evaluate(()=>refreshGuildMutualState());assert(await start.isDisabled(),'提交等待中即使读到旧未运行状态也不能重开');
   await page.evaluate(()=>document.querySelector('[aria-label="开始本次联盟互助"]').onclick());assert.equal(count('/api/guild/mutual/start'),1);releaseStart();releaseStart=null;await stop.waitFor({state:'visible'});await page.waitForFunction(()=>!document.querySelector('[aria-label="停止本次联盟互助"]').disabled);await stop.click();await page.waitForFunction(()=>!document.querySelector('[aria-label="开始本次联盟互助"]').disabled);
   assert.equal(count('/api/guild/mutual/stop'),1);assert(writes.filter(write=>/guild\/mutual\/(start|stop)$/.test(write.path)).every(write=>write.account==='guild-a'));
   states['guild-a'].pendingGifts=1;await page.evaluate(()=>refreshGuildMutualState());assert(await start.isDisabled(),'待确认赠送不能再次开启');assert.equal(count('/api/guild/mutual/start'),1);states['guild-a'].pendingGifts=0;await page.evaluate(()=>refreshGuildMutualState());
   await openConfirmation();await page.evaluate(()=>selectLoadedAccount('guild-b'));assert(await page.locator('#modal').isHidden(),'切换账号关闭原角色确认');assert.equal(count('/api/guild/mutual/start'),1);await page.evaluate(()=>selectLoadedAccount('guild-a'));await start.waitFor();
   missingMember=true;await start.click();await page.getByText('部分指定盟友未在最新名单中，请重新选择。',{exact:true}).waitFor();assert(await page.locator('#modal').isHidden());assert.equal(count('/api/guild/mutual/start'),1);missingMember=false;
   holdOptions=true;await start.click();await page.waitForTimeout(80);await page.evaluate(()=>selectLoadedAccount('guild-b'));releaseOptions();releaseOptions=null;await page.waitForTimeout(100);assert(await page.locator('#modal').isHidden(),'跨角色迟到的名单不打开确认');assert.equal(count('/api/guild/mutual/start'),1);
   await page.evaluate(()=>selectLoadedAccount('guild-a'));await page.getByLabel('互助赠送对象',{exact:true}).waitFor();await saved();assert.equal(await page.getByLabel('本工具今日赠送目标',{exact:true}).inputValue(),'5');
   await page.getByLabel('发起同材料求助',{exact:true}).uncheck();await page.getByLabel('互助赠送对象',{exact:true}).selectOption('all');await saved();await openConfirmation();await page.locator('.guild-mutual-confirmation summary').click();assert.equal(await page.locator('.guild-confirmation-members li').count(),42);assert.match(await page.locator('.guild-confirmation-footer').innerText(),/对象：全部盟友[\s\S]*物料：按求助选材[\s\S]*最多 3 份[\s\S]*预计剩余：暂无法预估/);await page.locator('#m-body').evaluate(node=>{node.scrollTop=node.scrollHeight;});assert(await page.locator('#m-ok').evaluate(node=>{const rect=node.getBoundingClientRect();return rect.top>=0&&rect.bottom<=innerHeight;}));await page.screenshot({path:path.join(output,'all-members-'+width+'.png'),animations:'disabled'});await page.locator('#m-cancel').click();await page.getByLabel('本工具今日赠送目标',{exact:true}).fill('0');await saved();await openConfirmation();assert.match(await page.locator('.guild-confirmation-summary').innerText(),/不赠送[\s\S]*0 份[\s\S]*无赠送扣减/);await page.keyboard.press('Escape');assert.equal(count('/api/guild/mutual/start'),1);
   failPreset=true;await page.getByLabel('本工具今日赠送目标',{exact:true}).fill('4');await page.getByText(/预设未保存：.*模拟预设保存失败/).waitFor();await openConfirmation();await page.locator('#m-ok').click();await page.getByText('预设未保存，请重试保存后再开启互助。',{exact:true}).waitFor();assert.equal(count('/api/guild/mutual/start'),1,'保存失败不能启动');failPreset=false;await page.getByRole('button',{name:'保存预设',exact:true}).click();await saved();await page.getByLabel('本工具今日赠送目标',{exact:true}).fill('0');await saved();
   await page.evaluate(()=>openConfirm('其他功能的确认',[el('p','','验证原有通用确认仍可使用')],()=>{}));assert.equal(await page.locator('.guild-confirmation-footer').count(),0);assert.equal(await page.locator('.guild-mutual-confirmation').count(),0);await page.locator('#m-cancel').click();
   const upgrade=page.getByRole('button',{name:'升级'+techName,exact:true});await upgrade.click();assert.match(await page.locator('#guild-tech-owner').innerText(),/联盟甲船长.*海岛1001服/);assert.equal(await page.locator('#guild-tech-estimate').innerText(),'40 科技点');assert.equal(await page.locator('#guild-tech-remaining').innerText(),'110 科技点');
   await page.locator('#guild-tech-highest').click();assert.equal(await page.locator('#guild-tech-target').inputValue(),'6');assert.equal(await page.locator('#guild-tech-remaining').innerText(),'0 科技点');await page.screenshot({path:path.join(output,'technology-'+width+'.png'),animations:'disabled'});if(width<=360){await page.setViewportSize({width,height:480});assert(await page.locator('#guild-tech-submit').evaluate(node=>{const rect=node.getBoundingClientRect();return rect.top>=0&&rect.bottom<=innerHeight;}),'短窗口升级按钮可达');await page.screenshot({path:path.join(output,'technology-short-'+width+'.png'),animations:'disabled'});await page.setViewportSize({width,height:720});}await page.locator('#guild-tech-dismiss').click();assert.equal(count('/api/guild/tech/upgrade'),0,'取消升级不写入');
   await upgrade.click();await page.locator('#guild-tech-highest').click();holdUpgrade=true;await page.locator('#guild-tech-submit').click();await page.waitForTimeout(80);await page.locator('#guild-tech-dismiss').click();releaseUpgrade();releaseUpgrade=null;await page.getByText(/已停止，当前 4 级，共消耗 40 科技点。/).waitFor();assert.equal(count('/api/guild/tech/upgrade'),1,'停止后不继续下一级');await page.locator('#guild-tech-dismiss').click();
   await upgrade.click();await page.locator('#guild-tech-highest').click();await page.locator('#guild-tech-submit').click();await page.getByText(/已升至 6 级，共消耗 110 科技点。/).waitFor();assert.equal(count('/api/guild/tech/upgrade'),3);await page.locator('#guild-tech-dismiss').click();
   techLevel=3;balance=150;await page.evaluate(()=>refreshProgression('guild-tech'));upgradeMode='rejected';await upgrade.click();await page.locator('#guild-tech-submit').click();await page.getByText(/已确认至 3 级，升级中止。.*科技点不足/).waitFor();assert.equal(count('/api/guild/tech/upgrade'),4);await page.locator('#guild-tech-dismiss').click();
   upgradeMode='unknown';await upgrade.click();await page.locator('#guild-tech-submit').click();await page.getByText(/已确认至 3 级，升级中止。.*本级结果待确认/).waitFor();assert.equal(count('/api/guild/tech/upgrade'),5);await page.locator('#guild-tech-dismiss').click();assert.equal(await upgrade.count(),0,'未知结果不显示可重复升级');
   pendingTech=false;await page.evaluate(()=>refreshProgression('guild-tech'));failTech=true;await page.evaluate(()=>refreshProgression('guild-tech'));assert(await upgrade.isDisabled());await page.screenshot({path:path.join(output,'read-failure-'+width+'.png'),animations:'disabled'});failTech=false;await page.evaluate(()=>refreshProgression('guild-tech'));assert(await upgrade.isEnabled(),'同一快照重读成功后恢复按钮');
   joined=false;await page.evaluate(()=>refreshProgression('guild'));await page.getByText('当前账号未加入联盟',{exact:true}).first().waitFor();assert.equal(await page.locator('.guild-mutual-panel').count(),0);joined=true;await page.evaluate(()=>refreshProgression('guild'));assert.equal(await page.getByLabel('本工具今日赠送目标',{exact:true}).inputValue(),'0','重建后仍保留本账号草稿');
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.deepEqual(errors,[]);assert.equal(connections,0);console.log('通过：'+width+'px 联盟收取、确认取消、同名精确ID、迟到响应、提交锁、科技逐级费用及未知结果');
  }finally{releaseStart?.();releaseOptions?.();releaseUpgrade?.();await browser?.close();app.server.closeAllConnections();await app.close();}
 }
}finally{assert.equal(path.dirname(directory),temp);fs.rmSync(directory,{recursive:true,force:true});}
