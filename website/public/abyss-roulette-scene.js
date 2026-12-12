import {cards,createRouletteItemEffect,itemIcon,itemReadouts,itemStatuses} from '/abyss-roulette-items.js?v=1'

const resultNames={live:'实弹',blank:'空弹'}
export const rouletteMotto='知足是凡人的美德，胆怯是赌徒的禁忌。'

// The scene consumes public snapshots in order. Legal moves and deadlines still come from the table.
export function createRouletteScene(h,{onReplay,onReady,onItemMove}) {
  const skip=h('button',{type:'button',class:'roulette-skip',hidden:true,onclick:finish},'跳过演出')
  const round=h('span',{class:'roulette-stage-round'})
  const score=h('strong',{class:'roulette-stage-score',hidden:true})
  const clock=h('span',{class:'roulette-stage-clock',role:'timer'})
  const turn=h('strong',{class:'roulette-stage-turn'})
  const log=h('div',{class:'roulette-stage-log',role:'log','aria-label':'对局记录'})
  const readout=kind=>h('strong',{'data-ammo-number':kind})
  const live=readout('live'),blanks=readout('blank')
  const stockLive=readout('live'),stockBlanks=readout('blank')
  const inverted=h('strong',{class:'roulette-stage-invert',hidden:true},'下一枪反转')
  const ammunition=h('div',{class:'roulette-stage-ammo','aria-label':'剩余弹量'},
    h('span',{'data-ammo':'live'},'实弹 ',live),h('span',{'data-ammo':'blank'},'空弹 ',blanks),inverted)
  const stock=h('div',{class:'roulette-gun-counter'},h('span',{'data-ammo':'live'},stockLive),h('span',{'data-ammo':'blank'},stockBlanks))
  const resultName=h('strong',{class:'roulette-stage-result-name'})
  const tray=h('div',{class:'roulette-stage-tray',hidden:true},h('i',{class:'roulette-stage-shell'}),resultName)
  const gun=(pose,asset,children)=>h('div',{class:'roulette-stage-prop','data-pose':pose},
    h('img',{src:'/roulette-art/'+asset+'.webp',alt:'',draggable:'false'}),children)
  const itemEffects=['near','far'].map(end=>h('div',{class:'roulette-stage-effects','data-end':end}))
  const targetLabel=h('span',{class:'roulette-shot-target',hidden:true})
  const impactLabel=h('strong',{class:'roulette-impact-label',hidden:true})
  const reloadRack=h('div',{class:'roulette-reload-rack',hidden:true})
  const props=h('div',{class:'roulette-stage-props','aria-hidden':'true'},
    gun('rest','prop',stock),gun('held','prop-held'),gun('far','prop-at-dealer'),gun('near','prop-at-viewer'),
    gun('dealer-near','prop-from-dealer'),targetLabel,tray,...itemEffects,reloadRack)
  const kits=h('div',{class:'roulette-table-kits',hidden:true})
  const readouts=h('div',{class:'roulette-stage-readouts',role:'status','aria-label':'私密道具结果',hidden:true})
  const chamber=h('div',{class:'roulette-chamber',role:'group','aria-label':'桌面弹槽',hidden:true})
  const duelHeading=h('span',{class:'roulette-duel-heading'})
  const duelWinner=h('strong',{class:'roulette-duel-winner'})
  const duelScore=h('span',{class:'roulette-duel-score'})
  const duelTransition=h('div',{class:'roulette-duel-transition',role:'status',hidden:true},
    h('div',{class:'roulette-duel-caption'},duelHeading,duelWinner,duelScore))
  const settlementHeading=h('strong',{class:'roulette-settlement-heading'})
  const settlementWinner=h('p',{class:'roulette-settlement-winner'})
  const settlementScore=h('p',{class:'roulette-settlement-score'})
  const settlement=h('div',{class:'roulette-settlement',role:'status',hidden:true},
    h('div',{class:'roulette-settlement-plate'},settlementHeading,settlementWinner,settlementScore,
      h('blockquote',{class:'roulette-settlement-motto'},rouletteMotto)))
  const seats=[0,1].map(i=>{
    const name=h('strong',{class:'roulette-stage-name'})
    const vitality=h('span',{class:'roulette-stage-vitality'})
    const meter=h('div',{class:'roulette-hp','aria-hidden':'true'})
    const status=h('span',{class:'roulette-stage-status'})
    const effects=h('div',{class:'roulette-stage-seat-effects',hidden:true})
    const element=h('div',{class:'roulette-stage-seat','data-side':i},
      h('div',{class:'roulette-stage-vitals'},name,vitality),meter,status,effects)
    return {element,name,vitality,meter,status,effects}
  })
  const room=h('div',{class:'roulette-stage-room'},
      h('div',{class:'roulette-stage-backdrop','aria-hidden':'true'}),
      h('img',{class:'roulette-opponent-dealer',src:'/roulette-art/dealer.webp',alt:''}),
      h('img',{class:'roulette-opponent-dealer','data-raised':true,src:'/roulette-art/dealer-raised.webp',alt:''}),
      h('div',{class:'roulette-stage-header'},round,score,turn,clock,ammunition,skip),
      log,
      props,
      chamber,
      kits,
      readouts,
      h('div',{class:'roulette-stage-monitor'},h('div',{class:'roulette-stage-screen'},seats[0].element,seats[1].element)),
      h('div',{class:'roulette-stage-flare','aria-hidden':'true'}),
      h('div',{class:'roulette-stage-impact','aria-hidden':'true'}),impactLabel,duelTransition,settlement)
  const element=h('section',{class:'roulette-stage',hidden:true,'aria-label':'动画赌桌'},room)

  // The room and each pose use the same 1440 × 758 projection and centered cover crop.
  const observer=new ResizeObserver(([{contentRect}])=>{
    const scale=Math.max(contentRect.width/1440,contentRect.height/758)
    if(!scale) return
    room.style.setProperty('--projection-width',(1440*scale)+'px')
    room.style.setProperty('--projection-height',(758*scale)+'px')
    scrollLatestLog()
  })
  observer.observe(room)

  const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)')
  let enabled=true,latest=null,queue=[],cursor=null,timer,playing=false,shownHp=null,shownHandSizes=null
  let shownItemReadouts=null,chamberState=null

  function showResult(kind) {
    const result=resultNames[kind]
    tray.hidden=!result
    if(result) tray.dataset.result=kind
    else delete tray.dataset.result
    resultName.textContent=result??''
  }

  function syncBoard(state,deal) {
    shownHp=state.hp
    shownHandSizes=state.handSizes
    element.toggleAttribute('data-player-critical',latest.seat!==null&&state.hp[latest.seat]===1)
    const duel=state.series?.duel??state.duel
    const wins=state.series?.wins??state.duelWins
    round.textContent=duel?'第 '+duel+' 回合 · 第 '+state.round+' 阶段':'第 '+state.round+' 轮'
    score.hidden=!wins
    if(wins) score.textContent='比分 '+wins.join(' : ')
    live.textContent=stockLive.textContent=state.live
    blanks.textContent=stockBlanks.textContent=state.blanks
    inverted.hidden=!state.invertNext
    seats.forEach(({element,name,vitality,meter,status,effects},i)=>{
      name.textContent=latest.names[i]+(latest.seat===i?'（我）':'')
      const max=state.maxHps?.[i]??state.maxHp??3
      vitality.textContent='生命 '+state.hp[i]+' / '+max
      if(meter.childElementCount!==max) {
        meter.style.setProperty('--roulette-hp-columns',Math.min(max,12))
        meter.replaceChildren(...Array.from({length:max},()=>h('span')))
      }
      Array.from(meter.children).forEach((cell,point)=>cell.toggleAttribute('data-full',point<state.hp[i]))
      const armor=state.shield?.[i]??0
      const hand=state.handSizes?.[i]??latest.board.handSizes[i]
      status.textContent='道具 '+hand+(armor?' · 护盾 '+armor:'')
      const tags=itemStatuses(state,i).map(({kind,text})=>h('small',{'data-item-status':kind},text))
      effects.hidden=!tags.length
      effects.replaceChildren(...tags)
      element.toggleAttribute('data-current',!playing&&latest.status==='playing'&&state.turn===i)
      element.toggleAttribute('data-near',i===(latest.seat??0))
      element.toggleAttribute('data-critical',state.hp[i]===1)
    })
    syncChamber(state)
    syncKits(state,deal)
  }

  function syncChamber(state) {
    const first=state.firedShells?.length??0
    const count=state.live+state.blanks
    const phase=(state.series?.duel??state.duel)+':'+state.round
    chamber.hidden=!(state.series||state.duel)||!count
    const previous=chamberState
    chamberState={first,count,phase}
    if(chamber.hidden) {
      chamber.replaceChildren()
      return
    }
    if(previous?.first===first&&previous.count===count&&previous.phase===phase) return
    const shift=previous?.phase===phase?Math.max(0,first-previous.first):0
    chamber.style.setProperty('--shell-slots',first+count)
    chamber.style.setProperty('--chamber-shift',shift)
    chamber.replaceChildren(...Array.from({length:count},(_,i)=>{
      const number=first+i+1
      return h('span',{class:'roulette-chamber-slot','data-shell-number':number,'data-slide':shift>0,role:'img'},
        h('i',{'aria-hidden':'true'}),h('small',{'aria-hidden':'true'},number))
    }))
    syncChamberReadings()
  }

  function syncChamberReadings() {
    if(chamber.hidden) return
    const read=shownItemReadouts
    const phone=read?.phoneReadout
    Array.from(chamber.children).forEach((slot,i)=>{
      const number=Number(slot.dataset.shellNumber)
      const readings=[]
      if(i===0&&read?.next!=null) readings.push({item:'lens',live:read.next})
      if(phone?.index===number-1) readings.push({item:'probe',live:phone.live})
      const details=readings.map(({item,live})=>cards[item][0]+'：'+(live?'实弹':'空弹')+(read.invertNext?'（原弹种）':''))
      const label='第 '+number+' 发 · 待发'+(details.length?' · '+details.join(' · '):'')
      slot.setAttribute('aria-label',label)
      slot.title=label
      if(readings.length) slot.dataset.knownShell=readings[0].live?'live':'blank'
      else delete slot.dataset.knownShell
    })
  }

  function showItemReadouts(state) {
    shownItemReadouts=state
    const lines=state&&!state.series&&latest?.seat!=null?itemReadouts(state).map(({live,text})=>
      h('span',{'data-mark':live?'live':'blank'},text)):[]
    if(state?.contract&&state.turn===latest?.seat) {
      lines.push(h('span',null,state.contract===2?'契约第一步：选对手，或交出两张验弹镜。':'契约第二步：必须选自己。'))
    }
    readouts.hidden=!lines.length
    if(lines.length!==readouts.childElementCount||lines.some((line,i)=>!line.isEqualNode(readouts.children[i]))) {
      readouts.replaceChildren(...lines)
    }
    syncChamberReadings()
  }

  function syncKits(state,deal) {
    const hands=state.visibleHands??state.hands
    kits.hidden=!hands||latest.status==='finished'&&!playing
    if(!hands) {
      if(readouts.parentElement!==room) room.append(readouts)
      return
    }
    const perspective=latest.seat??0
    kits.replaceChildren(...hands.map((hand,i)=>{
      const mine=i===latest.seat
      const items=hand.map((id,index)=>{
        const [name,help]=cards[id]
        const symbol=itemIcon(h,id,'roulette-kit-icon')
        const label=h('span',null,name)
        const item=mine?h('button',{type:'button','data-item':id,title:help,disabled:playing||!state.legal?.includes(id),
          onclick:()=>onItemMove?.(id,latest.version)},symbol,label):h('span',{'data-item':id,title:help},symbol,label)
        if(deal&&index>=deal.kept[i]) {
          item.dataset.dealt=''
          item.style.setProperty('--deal-delay',((index-deal.kept[i])*deal.stagger)+'ms')
        }
        return item
      })
      const name=mine?'我的道具':latest.names[i]+'的道具'
      return h('div',{class:'roulette-kit','data-near':i===perspective,'aria-label':name,role:'group'},
        h('span',{class:'roulette-kit-caption'},name),mine?readouts:null,
        h('div',{class:'roulette-kit-items'},items.length?items:h('span',null,'空置')))
    }))
  }

  function showSettlement(data) {
    settlement.hidden=data?.status!=='finished'
    if(settlement.hidden) return
    const won=data.seat===data.winner
    settlement.dataset.result=data.seat===null?'closed':won?'win':'loss'
    settlementHeading.textContent=data.seat===null?'终局':won?'胜利':'失败'
    settlementWinner.textContent=data.names[data.winner]+' 获胜'
    const wins=data.board.series?.wins
    settlementScore.hidden=!wins
    if(wins) settlementScore.textContent=wins.join(' : ')
  }

  function clearImpact() {
    delete element.dataset.impact
    impactLabel.hidden=true
  }

  function showImpact(event) {
    if(event.kind!=='live'||event.target===null||!shownHp) return 0
    const damage=Math.max(0,shownHp[event.target]-event.hp[event.target])
    element.dataset.impact=damage?'hit':'blocked'
    impactLabel.textContent=damage?'−'+damage+' 生命':'伤害被挡下'
    impactLabel.hidden=false
    return damage
  }

  function clearItemEffects() {
    itemEffects.forEach(layer=>layer.replaceChildren())
  }

  function showItemEffects(event) {
    const perspective=latest.seat??0
    const visuals=[[],[]]
    const add=(seat,visual)=>{
      if(visual) visuals[seat===perspective?0:1].push(visual)
    }
    for(const entry of event.log) {
      if(!entry.effect) continue
      const stolen=entry.effect==='steal'?event.hands?.[entry.seat]?.at(-1):null
      add(entry.seat??event.actor,createRouletteItemEffect(h,entry.effect,entry.mark,entry.delta,stolen))
    }
    if(event.kind==='item'&&!visuals[0].length&&!visuals[1].length) add(event.actor,createRouletteItemEffect(h,'item'))
    itemEffects.forEach((layer,i)=>layer.replaceChildren(...visuals[i]))
  }

  function hideReload() {
    reloadRack.hidden=true
    delete reloadRack.dataset.phase
  }

  function loadShells(fast) {
    const receiver=stock.getBoundingClientRect()
    const spacing=fast?18:68
    const flight=fast?180:360
    let lastDelay=0
    // Both trays feed into the same animation without exposing the shuffled chamber order.
    for(const group of reloadRack.querySelectorAll('.roulette-reload-shells')) {
      Array.from(group.children).forEach((shell,i)=>{
        const from=shell.getBoundingClientRect()
        const dx=receiver.left+receiver.width/2-from.left-from.width/2
        const dy=receiver.top+receiver.height/2-from.top-from.height/2
        const delay=i*spacing
        shell.style.setProperty('--shell-path',dx+'px,'+dy+'px')
        shell.style.setProperty('--shell-delay',delay+'ms')
        lastDelay=Math.max(lastDelay,delay)
      })
    }
    const duration=flight+lastDelay
    reloadRack.style.setProperty('--shell-flight',flight+'ms')
    reloadRack.style.setProperty('--load-duration',duration+'ms')
    element.dataset.supply='load'
    reloadRack.dataset.phase='load'
    turn.textContent='装填弹药'
    return duration
  }

  function playReload(event,fast) {
    const kept=event.round===1?[0,0]:shownHandSizes??[0,0]
    const dealt=Math.max(...event.handSizes.map((count,i)=>count-kept[i]))
    const stagger=fast?28:75
    element.dataset.effect='round'
    element.dataset.supply='deal'
    element.style.setProperty('--deal-duration',fast?'210ms':'390ms')
    turn.textContent=dealt?'发放道具':'准备弹药'
    syncBoard({...event,live:0,blanks:0},{kept,stagger})
    updateLog(event.log,true)

    const group=(kind,count)=>h('div',{class:'roulette-reload-group','data-mark':kind},
      h('strong',null,resultNames[kind]+' '+count),
      h('div',{class:'roulette-reload-shells'},Array.from({length:Math.min(count,6)},()=>h('i',{class:'roulette-stage-shell'}))))
    reloadRack.replaceChildren(group('live',event.live),group('blank',event.blanks))
    timer=setTimeout(()=>{
      element.dataset.supply='display'
      turn.textContent='展示弹药'
      reloadRack.hidden=false
      reloadRack.dataset.phase='display'
      timer=setTimeout(()=>{
        const duration=loadShells(fast)
        timer=setTimeout(()=>{
          hideReload()
          syncBoard(event)
          element.dataset.supply='ready'
          turn.textContent='装填完成'
          timer=setTimeout(()=>{
            delete element.dataset.supply
            playNext()
          },fast?90:250)
        },duration)
      },fast?400:700)
    },dealt?Math.min(dealt-1,4)*stagger+(fast?240:465):(fast?80:160))
  }

  function playDuelResult(event,fast) {
    element.dataset.effect='duel-won'
    turn.textContent='回合结束'
    syncBoard(event)
    updateLog(event.log,true)
    const next=queue[0]
    if(next?.kind!=='round'||next.duel!==event.duel+1) {
      timer=setTimeout(playNext,fast?240:560)
      return
    }

    const dissolve=fast?180:360
    duelHeading.textContent='第 '+event.duel+' 回合结束'
    duelWinner.textContent=latest.names[event.actor]+' 赢下本回合'
    duelScore.textContent=event.duelWins.join(' : ')
    duelTransition.style.setProperty('--duel-dissolve',dissolve+'ms')
    duelTransition.dataset.phase='result'
    duelTransition.hidden=false
    timer=setTimeout(()=>{
      syncBoard({...next,hands:[[],[]],handSizes:[0,0],live:0,blanks:0})
      turn.textContent='第 '+next.duel+' 回合开始'
      duelTransition.dataset.phase='out'
      timer=setTimeout(()=>{
        duelTransition.hidden=true
        playNext()
      },dissolve)
    },fast?480:1050)
  }

  function syncClock() {
    const deadline=latest?.status==='playing'?latest.turn_deadline:null
    clock.hidden=!deadline
    if(!deadline) return
    const seconds=Math.max(0,Math.ceil(deadline-Date.now()/1000))
    clock.textContent=seconds+' 秒'
    clock.setAttribute('aria-label','出牌剩余 '+seconds+' 秒')
    clock.toggleAttribute('data-urgent',seconds<=10)
  }

  function scrollLatestLog() {
    log.scrollTop=log.scrollHeight
    log.toggleAttribute('data-overflow',log.scrollHeight>log.clientHeight)
  }

  function updateLog(entries,append=false) {
    const lines=entries.slice(-8).map(({seat,text})=>h('p',null,seat==null?text:latest.names[seat]+' '+text))
    if(append) {
      log.append(...lines)
      while(log.childElementCount>8) log.firstElementChild.remove()
    } else if(lines.length!==log.childElementCount||lines.some((line,i)=>!line.isEqualNode(log.children[i]))) {
      log.replaceChildren(...lines)
    }
    scrollLatestLog()
  }

  function finish() {
    clearTimeout(timer)
    queue=[]
    playing=false
    delete element.dataset.effect
    delete element.dataset.supply
    delete element.dataset.actor
    delete element.dataset.target
    delete element.dataset.facing
    delete element.dataset.shooter
    targetLabel.hidden=true
    clearImpact()
    clearItemEffects()
    hideReload()
    duelTransition.hidden=true
    skip.hidden=true
    showResult(null)
    if(!latest) return
    const {board,status,seat,names,winner,scene}=latest
    element.hidden=!enabled||!board||(status!=='playing'&&status!=='finished')
    if(!element.hidden) {
      syncBoard(board)
      showItemReadouts(status==='playing'?board:null)
      syncClock()
      turn.textContent=status==='finished'?'对局结束':board.turn===seat?'轮到你了':'轮到 '+names[board.turn]
      const recent=scene?.at(-1)
      const lastLog=board.log?.at(-1)
      const event=recent?.log.at(-1)?.text===lastLog?.text?recent:null
      updateLog(board.log??[])
      showSettlement(latest)
      showResult(event?.kind)
    }
    onReady(latest)
  }

  function playNext() {
    const event=queue.shift()
    if(!event) {finish();return}
    const shot=event.kind==='live'||event.kind==='blank'
    const fast=queue.length>=8||(latest.status==='playing'&&latest.turn_deadline-Date.now()/1000<14)
    showResult(null)
    clearImpact()
    clearItemEffects()
    hideReload()
    element.dataset.actor=event.actor??''
    element.dataset.target=event.target??''
    element.dataset.facing=shot?(event.target===(latest.seat??0)?'near':'far'):''
    element.dataset.shooter=shot?(event.actor===(latest.seat??0)?'near':'far'):''
    targetLabel.hidden=!shot
    if(shot) targetLabel.textContent='枪口对准 '+(event.target===latest.seat?'你':latest.names[event.target])
    // Clear the effect before each frame so consecutive moves of the same type animate independently.
    delete element.dataset.effect
    void element.offsetWidth
    turn.textContent=event.actor==null?'补充中':latest.names[event.actor]+' 行动中'
    if(event.kind==='round'||event.kind==='duel-won') {
      showItemReadouts(null)
      if(event.kind==='round') playReload(event,fast||reducedMotion.matches)
      else playDuelResult(event,fast||reducedMotion.matches)
      return
    }
    function reveal() {
      if(shot) showResult(event.kind)
      element.dataset.effect=event.kind
      const damage=showImpact(event)
      showItemEffects(event)
      syncBoard(event)
      if(event.seq===cursor&&latest.status==='playing') showItemReadouts(latest.board)
      else if(shot&&shownItemReadouts) showItemReadouts({...shownItemReadouts,next:null})
      updateLog(event.log,true)
      timer=setTimeout(playNext,fast?430:damage?1400:shot?1120:960)
    }
    if(shot) {
      const aimDuration=fast?220:610
      element.style.setProperty('--roulette-aim-duration',aimDuration+'ms')
      element.dataset.effect='aim'
      timer=setTimeout(reveal,aimDuration)
    } else reveal()
  }

  function receive(data,opening=false) {
    latest=data
    const events=data.scene??[]
    const last=events.at(-1)?.seq??0
    const since=cursor??(opening?0:last)
    cursor=last
    if(!enabled||document.hidden||!data.board||data.status==='closed') {finish();return}
    queue.push(...events.filter(event=>event.seq>since))
    if(playing) {syncClock();return}
    if(!queue.length) {finish();return}
    playing=true
    element.hidden=false
    showSettlement(null)
    for(const control of kits.querySelectorAll('button')) control.disabled=true
    skip.hidden=false
    syncClock()
    onReplay()
    playNext()
  }

  function reset() {
    latest=null
    cursor=null
    finish()
    shownHp=null
    shownHandSizes=null
    chamberState=null
    chamber.hidden=true
    chamber.replaceChildren()
    showItemReadouts(null)
    log.replaceChildren()
    element.removeAttribute('data-player-critical')
    live.textContent=blanks.textContent=stockLive.textContent=stockBlanks.textContent=''
    element.hidden=true
  }

  return {element,receive,syncClock,finish,reset,setEnabled(value) {enabled=value;finish()},dispose() {observer.disconnect();reset()}}
}
