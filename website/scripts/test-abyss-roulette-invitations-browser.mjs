import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
export async function rouletteInvitationsBrowser({db,address,tickets,alice,bob,mid,ownMid}) {
 const {chromium}=await import(process.env.ROULETTE_PLAYWRIGHT||'playwright-core')
 const browser=await chromium.launch({executablePath:process.env.ROULETTE_CHROMIUM||undefined})
 const errors=[],button=(scope,name)=>scope.getByRole('button',{name,exact:true})
 const table=page=>page.getByRole('dialog',{name:'恶魔轮盘',exact:true})
 const incoming=page=>page.getByRole('dialog',{name:'恶魔轮盘 PK 邀请',exact:true})
 const mini=page=>page.getByRole('complementary',{name:'恶魔轮盘等待小窗'})
 let desktop,phone
 async function login(uid,mobile,path) {
  const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1280,height:900},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  await context.route('**/*',r=>new URL(r.request().url()).origin===address?r.continue():r.abort())
  await context.addCookies([{name:'sid',value:tickets.get(uid).slice(4),url:address}])
  await context.addInitScript(()=>localStorage.setItem('guideDone','1'))
  const page=await context.newPage();page.setDefaultTimeout(15000)
  page.on('pageerror',e=>errors.push(e.message));await page.goto(address+path)
  return page
 }
 async function send(page,revenge=false) {
  const confirm=page.getByRole('dialog',{name:revenge?'发起复仇':'邀请 PK',exact:true})
  await confirm.getByRole('checkbox').check()
  await button(confirm,revenge?'发起复仇':'发送邀请').click()
  await button(table(page),'小窗等待').waitFor()
 }
 async function resign(page) {
  await button(table(page),'认输').click()
  await button(page.getByRole('dialog',{name:'确认',exact:true}),'确定').click()
  await table(page).getByText(/ 获胜$/).waitFor()
 }
 async function closeTable(page) {if(await table(page).count()) await button(table(page),'关闭').click()}
 try {
  desktop=await login(alice,false,'/chat/8');phone=await login(bob,true,'/gallery')
  await desktop.locator('[data-msg="'+mid+'"] .cm-face').click({button:'right'})
  await button(desktop,'邀请 PK').click();await send(desktop)
  const first=db.prepare("SELECT id FROM abyss_roulette_matches WHERE host=? AND status='waiting'").get(alice).id
  await button(table(desktop),'小窗等待').click();await mini(desktop).waitFor()
  await incoming(phone).waitFor()
  assert.ok(new URL(phone.url()).pathname==='/gallery')
  assert.equal(await button(incoming(phone),'接受并开战').isDisabled(),true)
  await incoming(phone).getByRole('timer').getByText(/剩余 \d+ 秒/).waitFor()
  await incoming(phone).getByRole('checkbox').check();await button(incoming(phone),'接受并开战').click()
  await button(table(phone),'认输').waitFor();await button(table(desktop),'认输').waitFor()
  assert.equal(await mini(desktop).count(),0)
  await resign(desktop)
  await button(table(desktop),'复仇，再来一把').click();await send(desktop,true)
  await incoming(phone).waitFor();await button(incoming(phone),'拒绝邀请').click()
  await table(desktop).getByText('对方拒绝了邀请，赌局已撤回。',{exact:true}).waitFor()
  const rejected=db.prepare("SELECT invite_state,revenge_count FROM abyss_roulette_matches WHERE revenge_root=? AND host=?").get(first,alice)
  assert.deepEqual({...rejected},{invite_state:'rejected',revenge_count:1})
  await closeTable(desktop);await closeTable(phone)
  // A real touch hold opens the avatar menu on a phone, then the small window can cancel.
  await phone.goto(address+'/chat/8')
  const face=phone.locator('[data-msg="'+ownMid+'"] .cm-face');await face.scrollIntoViewIfNeeded()
  const box=await face.boundingBox(),cdp=await phone.context().newCDPSession(phone)
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:box.x+box.width/2,y:box.y+box.height/2}]})
  await delay(650)
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  await button(phone,'邀请 PK').tap();await send(phone)
  await incoming(desktop).waitFor()
  await button(table(phone),'小窗等待').click();await button(mini(phone),'撤回赌局').click()
  await table(phone).getByText('邀请已撤回。',{exact:true}).waitFor()
  await incoming(desktop).waitFor({state:'detached'})
  await closeTable(phone)
  await desktop.locator('[data-msg="'+mid+'"] .cm-face').click({button:'right'})
  await button(desktop,'邀请 PK').click();await send(desktop)
  await incoming(phone).waitFor()
  db.prepare("UPDATE abyss_roulette_matches SET expires_at=unixepoch() WHERE host=? AND status='waiting'").run(alice)
  await table(desktop).getByText('三十秒内无人接受，邀请已过期并撤回。',{exact:true}).waitFor()
  await incoming(phone).waitFor({state:'detached'});await closeTable(desktop)
  // Independent static pages receive the popup too, then navigate to a working match deep link.
  await phone.goto(address+'/slime-game.html')
  await desktop.locator('[data-msg="'+mid+'"] .cm-face').click({button:'right'})
  await button(desktop,'邀请 PK').click();await send(desktop)
  await incoming(phone).waitFor()
  await incoming(phone).getByRole('checkbox').check();await button(incoming(phone),'接受并开战').click()
  await phone.waitForURL('**/chat/8*');await button(table(phone),'认输').waitFor()
  await resign(desktop);await closeTable(desktop);await closeTable(phone)
  // Finished match deep links open the table; AI revenge preserves the previous difficulty.
  const id=randomUUID().replaceAll('-',''),root='/api/chat/groups/8/roulette'
  const create=await phone.request.post(address+root+'/tables',{headers:{origin:address},data:{id,mode:'pc',ai_level:'ferryman',accept_risk:true,accept_retry:true}})
  assert.equal(create.status(),200)
  let response=await phone.request.get(address+root+'/tables/'+id),match=await response.json()
  const lose=await phone.request.post(address+root+'/tables/'+id+'/move',{headers:{origin:address},data:{version:match.version,move:'resign'}})
  assert.equal(lose.status(),200)
  await phone.goto(address+'/chat/8?roulette='+id)
  await button(table(phone),'复仇，再来一把').click()
  const confirm=phone.getByRole('dialog',{name:'发起复仇',exact:true})
  await confirm.getByRole('checkbox').check();await button(confirm,'发起复仇').click()
  await button(table(phone),'认输').waitFor()
  const ai=db.prepare("SELECT board,revenge_count FROM abyss_roulette_matches WHERE host=? AND revenge_root=?").get(bob,id)
  assert.equal(JSON.parse(ai.board).aiLevel,'ferryman');assert.equal(ai.revenge_count,1)
  await resign(phone)
  assert.deepEqual(errors,[])
  console.log('Passed invitation Chromium: desktop avatar menu, real mobile long press, online popup outside chat, risk acknowledgement, accepted auto-entry and restored mini window, declined revenge, mini cancellation, expiry, deep links and same-level AI revenge.')
 } catch(error) {
  console.error('Invitation browser diagnostic',await desktop?.locator('body').innerText(),await phone?.locator('body').innerText(),errors)
  throw error
 } finally {await browser.close()}
}
