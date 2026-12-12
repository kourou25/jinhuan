import assert from 'node:assert/strict'

export async function probationBrowser({db,address,tickets,alice,bob,duel,unprotect}) {
  const {chromium}=await import(process.env.ROULETTE_PLAYWRIGHT||'playwright-core')
  const browser=await chromium.launch({executablePath:process.env.ROULETTE_CHROMIUM||undefined})
  const errors=[]
  const button=(scope,name)=>scope.getByRole('button',{name,exact:true})
  let player,observer
  try {
    db.prepare('UPDATE chat_members SET last_read=(SELECT max(id) FROM chat_messages WHERE group_id=8) WHERE group_id=8 AND user_id IN (?,?)').run(alice,bob)
    async function login(uid) {
      const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'})
      await context.route('**/*',r=>new URL(r.request().url()).origin===address?r.continue():r.abort())
      await context.addCookies([{name:'sid',value:tickets.get(uid).slice(4),url:address}])
      await context.addInitScript(()=>localStorage.setItem('guideDone','1'))
      const page=await context.newPage()
      page.setDefaultTimeout(15000)
      page.on('pageerror',e=>errors.push(e.message))
      await page.goto(address+'/chat/8')
      return page
    }
    player=await login(alice)
    observer=await login(bob)
    const reminder=player.getByRole('alert',{name:'轮盘翻盘提醒',exact:true})
    await reminder.waitFor()
    assert.match(await reminder.innerText(),/真人或守门人/)
    const cause=db.prepare('SELECT match_id FROM abyss_roulette_probation WHERE group_id=8 AND user_id=?').get(alice).match_id
    await button(reminder,'去翻盘').click()
    const table=player.getByRole('dialog',{name:'恶魔轮盘',exact:true})
    await table.getByText('你有三分钟翻盘机会，快找人 PK！',{exact:true}).waitFor()
    await table.getByRole('checkbox').check()
    await table.getByRole('combobox',{name:'AI 难度'}).selectOption('death')
    await table.getByText(/双方生命上限同为 3–5 点，玩家每回合初始护盾 3 点/).waitFor()
    await button(table,'挑战死神').click()
    await button(table,'认输').waitFor()
    const match=db.prepare("SELECT id,version,board FROM abyss_roulette_matches WHERE host=? AND status='playing' AND mode='pc'").get(alice)
    const board=JSON.parse(match.board)
    assert.equal(board.aiLevel,'death')
    const scene=table.getByRole('region',{name:'动画赌桌'})
    await scene.locator('.roulette-stage-seat[data-side="1"]').getByText(new RegExp('生命 .* / '+board.series.maxHp)).waitFor()
    Object.assign(board,{turn:0,hp:[3,1],traps:[null,null],contract:0,deck:[true,false],reading:[null,null],distorted:[false,false],invertNext:false})
    Object.assign(board.series,{duel:2,wins:[1,0]})
    const updated=player.waitForResponse(async r=>r.request().method()==='GET'&&new URL(r.url()).pathname.endsWith('/roulette/tables/'+match.id)&&(await r.json()).version===match.version+1)
    db.prepare('UPDATE abyss_roulette_matches SET board=?,version=version+1 WHERE id=?').run(JSON.stringify(board),match.id)
    await updated
    assert.equal(await scene.locator('.roulette-stage-ammo [data-ammo-number=live]').textContent(),'1')
    assert.equal(await scene.locator('.roulette-stage-ammo [data-ammo-number=blank]').textContent(),'1')
    await button(table,'对对手开枪').click()
    await table.getByText('abyss-fixture-'+alice+' 获胜',{exact:true}).waitFor()
    await scene.locator('.roulette-settlement[data-result=win]').waitFor()
    await table.locator('blockquote:visible').filter({hasText:'知足是凡人的美德，胆怯是赌徒的禁忌。'}).waitFor()
    assert.equal(await scene.locator('.roulette-settlement-score').textContent(),'2 : 0')
    await reminder.waitFor({state:'detached'})
    assert.equal(db.prepare("SELECT count(*) AS n FROM chat_messages WHERE system_kind='roulette_exile_due' AND system_ref=?").get(cause).n,0)
    await button(table,'关闭').click()
    unprotect(alice)
    await duel(8,bob,alice)
    await reminder.waitFor()
    db.prepare('UPDATE abyss_roulette_probation SET deadline=unixepoch()-1 WHERE user_id=?').run(alice)
    assert.equal((await player.request.get(address+'/api/chat/groups')).status(),200)
    await observer.locator('.roulette_exile_due').filter({hasText:'abyss-fixture-'+alice}).first().waitFor()
    await reminder.waitFor({state:'detached'})
    assert.equal(await observer.locator('.roulette_exile_due').filter({hasText:'abyss-fixture-'+alice}).count(),1)
    const denied=await player.request.post(address+'/api/chat/groups/8/messages',{headers:{origin:address},data:{body:'实际下地狱后不能发言'}})
    assert.equal(denied.status(),403)
    assert.deepEqual(errors,[])
    console.log('Passed probation mobile Chromium: persistent personal warning, visible keeper redemption, cancellation without false exile broadcast, original-group actual exile notification and speaking restriction.')
  } catch(error) {
    console.error('Probation browser diagnostic',await player?.locator('body').innerText(),await observer?.locator('body').innerText(),errors)
    throw error
  } finally {await browser.close()}
}
