import {rouletteNickname} from '/abyss-roulette-nickname.js?v=1'
import {requestRouletteInvitation} from '/abyss-roulette-invitations.js?v=1'
import {createRouletteScene,rouletteMotto} from '/abyss-roulette-scene.js?v=1'
import {cards,itemIcon,itemReadouts,itemStatuses,tableItems} from '/abyss-roulette-items.js?v=1'

const actionNames = {
  self:'选自己', opponent:'选对手', redeem:'交出两张验弹镜',
  mirageLive:'伪造读数陷阱 · 预设实弹', mirageBlank:'伪造读数陷阱 · 预设空弹',
  betLive:'押下一发 · 实弹', betBlank:'押下一发 · 空弹',
}
const fireLabels={self:'对自己开枪',opponent:'对对手开枪'}
const itemGlyphs={pass:'→',seal:'⊘',eject:'↓',double:'×2',swap:'⇄',puppet:'▨',
  pawn:'±',break:'×',bet:'?',debt:'↶',ward:'▣',cancel:'⊘',mirage:'◉',redeem:'◎'}
const nonce = () => crypto.randomUUID().replaceAll('-','')
const protectionTime = until => new Date(until*1000).toLocaleTimeString('zh-CN',{hour12:false})
const displayKey='abyssRouletteDisplay'

export function mountRoulette(host,{h,api,onRemoval,groupId,tableId,groups,onLeave,onMinimize,onTableState}) {
  const button = (label,click,primary=false) => h('button',{type:'button',class:'btn '+(primary?'abyss-primary':'btn-ghost'),onclick:click},label)
  const row = (...children) => h('div',{class:'roulette-actions'},children)
  const note = text => h('p',{class:'muted sm'},text)
  const errorBox=h('div',{class:'roulette-error',role:'alert'})
  const navigation=h('nav',{class:'roulette-nav','aria-label':'赌桌导航'})
  const content=h('section',{class:'roulette-content'})
  let display='animated',tableData=null
  try {if(localStorage.getItem(displayKey)==='text') display='text'}catch {}
  const scene=createRouletteScene(h,{
    onReplay:()=>{content.inert=true;host.setAttribute('data-roulette-replay','')},
    onReady:data=>{content.inert=false;host.removeAttribute('data-roulette-replay');drawTable(data)},
    onItemMove:(move,version)=>void submit(tablePath()+'/move',{move,version}),
  })
  const displayButtons=['animated','text'].map((mode,i)=>h('button',{
    class:'roulette-mode',type:'button','aria-pressed':String(display===mode),onclick:()=>{if(display!==mode) setDisplay(mode)},
  },i===0?'动画版':'文字版'))
  const toolbar=h('div',{class:'roulette-toolbar'},navigation,
    h('div',{class:'roulette-modes',role:'group','aria-label':'赌桌显示模式'},displayButtons))
  const chat=h('section',{class:'roulette-chat',hidden:true,'aria-label':'观战席'})
  const messages=h('ol',{class:'roulette-history','aria-label':'观战发言',role:'log','aria-live':'polite'})
  const composer=h('div',{class:'roulette-composer'})
  chat.append(h('h3',null,'观战席'),messages,composer)
  const controls=h('fieldset',{class:'roulette-controls'},toolbar,scene.element,content,chat)
  const rules=h('details',{class:'roulette-rules'},h('summary',null,'玩法与道具'),
    h('p',null,'每局三回合两胜。开局随机决定双方共用的生命上限（3–5 点），整局固定。每个回合重新满血、重新发道具，双方轮流先手。'),
    h('p',null,'弹舱打空进入下一阶段，只补弹、把道具补到生命上限。生命和护盾照旧。每阶段重新随机装入 3–8 发，实弹和空弹各至少占约三分之一，配比和顺序随机。自射遇到空弹可以继续行动。'),
    h('p',null,'双方道具公开，可以在自己行动时连续使用。每次行动限时 60 秒，主动认输或超时按整局认输结算。'),
    h('dl',null,tableItems.map(id=>h('div',null,h('dt',null,cards[id][0]),h('dd',null,cards[id][1])))),
    h('p',null,'每次赢都解除原群的放逐禁言，五分钟保护从本次获胜重新计时。地狱连胜按不同对手计算，守门人也只算一位。落败或中断对局会断连胜。两场计入连胜的胜局相隔满两小时，从后一局重新起算。'),
    h('p',null,'每场落败昵称追加(输掉了唧唧)；获胜追加(重振雄风)，连续两胜为(长枪依在)，三胜起为(屹立不倒)。每次结算刷新五分钟，到期自动恢复。昵称连胜包含重复对手与守门人，落败、中断或两小时未获胜后重新起算，与出狱奖励分别记录。'),
    h('p',null,'出狱时，三胜鸣钟，四胜擂鼓，五胜通知原群所有在线成员，并获得十分钟直接放逐权。'))
  host.replaceChildren(errorBox,controls,rules)
  setDisplay(display,false)

  let group=groupId, view=tableId?'table':'lobby', table=tableId||null, goBackTo=tableId||null
  let revision=0, request=null, timer=0, busy=false, stopped=false, accepted=false
  let pageKey='', chatKey='', composerKey='', pendingCreate=null, draft=''
  let sourceGroup=null
  let probation=[]
  let aiLevel='keeper'
  let aiLevels=[]
  const base=(gid=group)=>'/chat/groups/'+gid+'/roulette'
  const tablePath=()=>'/tables/'+table
  function setDisplay(mode,save=true) {
    display=mode
    host.dataset.rouletteDisplay=display
    displayButtons.forEach((control,i)=>control.setAttribute('aria-pressed',String(display===(i===0?'animated':'text'))))
    if(save) {try {localStorage.setItem(displayKey,display)}catch {}}
    scene.setEnabled(display==='animated')
  }
  function stopRead() {
    clearTimeout(timer)
    request?.abort()
    request=null
  }
  const wake=()=>{if(document.hidden) scene.finish();else void refresh()}
  const turnClock=setInterval(()=>{
    const invitation=content.querySelector('[data-invite-deadline]')
    if(invitation) invitation.textContent='邀请剩余 '+Math.max(0,Math.ceil(Number(invitation.dataset.inviteDeadline)-Date.now()/1000))+' 秒，超时自动撤回'
    const clock=content.querySelector('[data-turn-deadline]')
    if(!scene.element.hidden) scene.syncClock()
    const deadline=tableData?.status==='playing'?tableData.turn_deadline:null
    if(!deadline) return
    const seconds=Math.max(0,Math.ceil(deadline-Date.now()/1000))
    if(clock) clock.textContent='行动剩余 '+seconds+' 秒 · 道具不会重置计时，超时按认输结算'
    if(!seconds&&!request&&!busy) void refresh()
  },250)
  document.addEventListener('visibilitychange',wake)
  onRemoval(host,()=>{stopped=true;scene.dispose();stopRead();clearInterval(turnClock);document.removeEventListener('visibilitychange',wake)})

  function go(next, id=null, gid=group) {
    stopRead()
    revision++
    group=gid; view=next; table=id
    if (next==='ranks') goBackTo=id
    else goBackTo=null
    busy=false; controls.disabled=false; accepted=false; draft=''; pendingCreate=null
    pageKey=''; chatKey=''; composerKey=''
    tableData=null
    scene.reset()
    content.inert=false
    host.removeAttribute('data-roulette-replay')
    host.dataset.roulettePage=next
    errorBox.textContent=''
    chat.hidden=true
    messages.replaceChildren()
    navigation.replaceChildren(...(next==='lobby'?[]:[button(next==='ranks'&&goBackTo?'返回赌桌':'返回赌桌大厅',
      ()=>go(next==='ranks'&&goBackTo?'table':'lobby',next==='ranks'?goBackTo:null))]),
      ...(next==='ranks'?[]:[button('排行榜',()=>go('ranks',table))]))
    content.replaceChildren(note('读取中…'))
    onTableState?.(null)
    void refresh()
  }

  async function refresh() {
    if(stopped||busy) return
    stopRead()
    const read=new AbortController()
    request=read
    let poll=true
    try {
      const path=view==='table'?tablePath():view==='ranks'?'/ranks':''
      const data=await api(base()+path,{signal:read.signal})
      if(stopped||request!==read) return
      if(Array.isArray(data.probation)) probation=data.probation
      if(Array.isArray(data.ai_levels)) aiLevels=data.ai_levels
      if(view==='table') {
        onTableState?.(data)
        const {messages:feed,...board}=data
        const key=JSON.stringify(board)
        if(key!==pageKey) {
          const opening=!tableData?.board&&data.status==='playing'&&data.version<=1
          if(opening&&display==='animated') content.replaceChildren()
          tableData=data
          scene.receive(data,opening)
          pageKey=key
        }
        drawChat(data,feed)
        poll=data.status==='playing'||data.status==='waiting'||probation.length>0
      } else {
        const key=JSON.stringify(data)
        if(key!==pageKey) {if(view==='ranks') drawRanks(data);else drawLobby(data);pageKey=key}
        poll=view==='lobby'
      }
    } catch(error) {
      if(stopped||request!==read||read.signal.aborted) return
      errorBox.textContent=error.message
      if(error.status===401||error.status===403||error.status===404) {
        onTableState?.(null)
        tableData=null
        scene.reset()
        content.inert=false
        host.removeAttribute('data-roulette-replay')
        chat.hidden=true
        content.replaceChildren(button('返回大厅',()=>go('lobby')))
        poll=false
      }
    } finally {
      if(request===read && !stopped) {
        request=null
        if(poll) timer=setTimeout(refresh,view==='table'?1500:3600)
      }
    }
  }

  async function submit(path,body,done,gid=group) {
    if(busy||stopped) return
    const before=revision
    stopRead(); busy=true; controls.disabled=true; errorBox.textContent=''
    try {
      const result=await api(base(gid)+path,{method:'POST',body})
      if(!stopped && revision===before) await done?.(result)
    } catch(error) {
      if(!stopped && revision===before) errorBox.textContent=error.message
    } finally {
      if(!stopped && revision===before) {
        busy=false; controls.disabled=false
        void refresh()
      }
    }
  }

  function risk(hell, actions) {
    if(hell&&!probation.length) return row(...actions)
    const check=h('input',{type:'checkbox',checked:accepted,onchange:()=>{
      accepted=check.checked
      actions.forEach(b=>b.disabled=!accepted)
    }})
    actions.forEach(b=>b.disabled=!accepted)
    const retry=probation.some(p=>p.attempts>0)
    const help=retry?'再挑战开打时增加五分钟放逐禁言，赢一局取消处罚，三分钟期限不重置。':
      probation.length?'本次翻盘挑战不增加禁言，挑战真人或守门人获胜都能取消下地狱。':
      '普通群败者获得三分钟翻盘期；未能翻盘则本群禁言十分钟，保护期内免罚。'
    return h('div',{class:'roulette-risk'},h('label',null,check,' 我已了解：'+help),row(...actions))
  }
  function probationNotice() {
    if(!probation.length) return null
    const p=probation[0]
    const origin=groups().find(g=>g.id===p.group_id)?.name||'原群'
    return h('section',{class:'roulette-probation',role:'alert'},h('strong',null,'你有三分钟翻盘机会，快找人 PK！'),
      note('挑战真人或地狱守门人，赢一局即可取消下地狱处罚。'+(p.active_match?'对局已开始，可以打完再结算。':'截止 '+protectionTime(p.deadline)+'。')),
      note('若未翻盘，将在「'+origin+'」禁言 '+p.penalty_seconds/60+' 分钟。'+(p.attempts?'再次开打将增加五分钟禁言。':'第一次翻盘挑战免费。')))
  }
  function originPicker(data) {
    if(!data.hell||data.origin!=null) return null
    const choices=groups().filter(g=>!g.abyss)
    if(!choices.length) return null
    const select=h('select',{class:'input','aria-label':'出狱返回群',onchange:()=>{sourceGroup=Number(select.value)||null}},
      h('option',{value:''},'自行入场 · 无原群公告'),choices.map(g=>h('option',{value:g.id},g.name)))
    select.value=sourceGroup==null?'':String(sourceGroup)
    return h('label',{class:'roulette-origin'},'出狱返回群',select)
  }
  function victoryChoice(pass) {
    const choose=choice=>submit('/tables/'+pass.match_id+'/choice',{choice},choice==='leave'?onLeave:null,pass.match_group)
    const tier=pass.streak>=5?'十殿易主':pass.streak>=4?'四关破阵':pass.streak>=3?'三响归钟':''
    return h('section',{class:'roulette-choice'},h('strong',null,'出狱选择'),
      note('本次结算连胜 '+pass.streak+' 位不同对手。'+(tier&&pass.origin?'此时出狱将向原群宣告「'+tier+'」。':'')),
      row(button('离开地狱',()=>choose('leave'),true),button('继续留在地狱',()=>choose('stay'))))
  }
  function create(mode) {
    if(pendingCreate?.mode!==mode||(mode==='pc'&&pendingCreate.ai_level!==aiLevel)) pendingCreate={mode,id:nonce(),...(mode==='pc'?{ai_level:aiLevel}:{})}
    void submit('/tables',{...pendingCreate,accept_risk:accepted,accept_retry:accepted,origin:sourceGroup},result=>{pendingCreate=null;go('table',result.id)})
  }
  function aiPicker() {
    if(!aiLevels.length) return null
    const describe=p=>p?p.help+' 双方生命上限同为 3–5 点，玩家每回合初始护盾 '+p.shield+' 点。':''
    const help=note(describe(aiLevels.find(p=>p.id===aiLevel)))
    const select=h('select',{class:'input','aria-label':'AI 难度',onchange:()=>{
      aiLevel=select.value
      help.textContent=describe(aiLevels.find(p=>p.id===aiLevel))
      for(const el of host.querySelectorAll('[data-ai-challenge]')) el.textContent='挑战'+(aiLevels.find(p=>p.id===aiLevel)?.name||'地狱守门人')
    }},aiLevels.map(p=>h('option',{value:p.id},p.name)))
    select.value=aiLevel
    return h('label',{class:'roulette-origin'},'选择 AI 难度',select,help)
  }
  function aiChallenge() {
    const el=button('挑战'+(aiLevels.find(p=>p.id===aiLevel)?.name||'地狱守门人'),()=>create('pc'),true)
    el.setAttribute('data-ai-challenge','')
    return el
  }
  function drawLobby(data) {
    const nodes=[]
    if(probation.length) nodes.push(probationNotice())
    if(data.reward?.in_hell && !data.reward.choice && !data.mine) nodes.push(victoryChoice(data.reward))
    if(data.hell && data.reward?.streak && data.reward.streak_until>Date.now()/1000)
      nodes.push(note('当前连胜 '+data.reward.streak+' 位对手 · 下一场有效胜利须早于 '+protectionTime(data.reward.streak_until)))
    if(data.manager) nodes.push(row(button(data.enabled?'关闭本群开桌':'开启本群赌桌',
      ()=>submit('/settings',{enabled:!data.enabled}))))
    if(data.mine) nodes.push(button('回到我的赌桌',()=>go('table',data.mine.id,data.mine.group_id),true))
    else if(data.enabled && data.eligible) {
      const picker=originPicker(data)
      if(picker) nodes.push(picker)
      nodes.push(aiPicker())
      nodes.push(risk(data.hell,[aiChallenge(),button('开桌等人应战',()=>create('pvp'))]))
    }
    else nodes.push(note(data.enabled?'当前无法入桌。':'本群尚未开启赌桌。'))
    if(data.abyss && !data.hell) nodes.push(button('进入地狱赌桌',()=>{sourceGroup=group;go('lobby',null,data.abyss)}))
    if(data.reward?.protected_until>Date.now()/1000) nodes.push(note('放逐保护至 '+protectionTime(data.reward.protected_until)))
    const list=(title,tables,empty)=>h('section',null,h('h3',null,title),tables.length?h('ul',{class:'roulette-list'},
      tables.map(m=>h('li',null,h('span',null,m.names[0],' · ',m.status==='finished'?m.names[m.winner]+' 胜':m.names[1]||'空席'),
        button(m.status==='waiting'?'查看邀请':m.status==='playing'?'进入赌桌':'查看结果',()=>go('table',m.id))))):note(empty))
    nodes.push(list('当前赌桌',data.tables,'目前没有人开桌。'),list('最近战果',data.results,'今天还没有战果。'))
    content.replaceChildren(...nodes)
  }

  function drawRanks({wins,losses}) {
    const ranking=(label,rows)=>h('section',null,h('h3',null,label),rows.length?
      h('table',{class:'roulette-rank'},h('thead',null,h('tr',null,['名次','玩家','场次','胜','负'].map(s=>h('th',{scope:'col'},s)))),
        h('tbody',null,rows.map(r=>h('tr',null,[r.place,r.label+(r.mine?'（我）':''),r.games,r.wins,r.losses].map(v=>h('td',null,v)))))):
      note('暂时没有上榜玩家。'))
    content.replaceChildren(ranking('胜者榜',wins),ranking('败者榜',losses))
  }

  function drawTable(data) {
    if(data.status==='finished') window.dispatchEvent(new Event('roulette-nickname-change'))
    const {board:b,seat,status,names,version,hell}=data
    const animated=display==='animated'&&b&&(status==='playing'||status==='finished')
    const nodes=[]
    if(!animated) nodes.push(h('h3',null,names[0],' 对 ',names[1]||'待应战玩家'))
    if(probation.length&&(status==='waiting'||status==='playing')&&seat!==null) nodes.push(probationNotice())
    if(status==='waiting') {
      nodes.push(note(data.invitation?'等待 '+names[1]+' 接受邀请。':'等待应战。'))
      if(data.invitation) nodes.push(h('p',{role:'timer','data-invite-deadline':data.invitation.deadline},'邀请限时 30 秒'))
      if(seat===0) nodes.push(row(
        ...(onMinimize?[button('小窗等待',onMinimize)]:[]),
        button('撤回赌局',()=>submit(tablePath()+'/cancel',{},()=>go('lobby')))))
      else if(!data.invitation||data.invitation.mine) {
        const picker=originPicker(data)
        if(picker) nodes.push(picker)
        nodes.push(risk(hell,[button('接受赌局',()=>submit(tablePath()+'/join',{accept_risk:accepted,accept_retry:accepted,origin:sourceGroup}),true)]))
        if(data.invitation) nodes.push(button('拒绝邀请',()=>submit(tablePath()+'/decline',{})))
      }
      else nodes.push(note('这是定向邀请，仅受邀玩家可以接受。'))
    } else if(status==='closed') nodes.push(note(data.invitation?
      ({rejected:'对方拒绝了邀请，赌局已撤回。',expired:'三十秒内无人接受，邀请已过期并撤回。',cancelled:'邀请已撤回。'}[data.invitation.state]||'邀请已撤回。'):
      '这张桌已关闭，本局不计战绩。'))
    else if(b) {
      if(!animated) nodes.push(h('div',{class:'roulette-fighters'},names.map((name,i)=>
        h('div',{class:'roulette-fighter'+(status==='playing'&&b.turn===i?' current':'')},
          h('strong',null,rouletteNickname(h('span',null,name),{roulette_nickname:data.nicknames?.[i]}),seat===i?'（我）':''),
          h('span',null,'生命 '+b.hp[i]+' / '+(b.maxHps?.[i]??b.maxHp??3)+' · 道具 '+b.handSizes[i]),
          b.visibleHands&&h('span',null,b.visibleHands[i].map(item=>cards[item][0]).join('、')||'没有道具'),
          b.shield?.[i]>0&&h('small',null,'初始护盾 '+b.shield[i]+' 点'),
          itemStatuses(b,i).map(({text})=>h('small',null,text))))))
      if(status==='playing') {
        if(!animated) nodes.push(h('p',{class:'roulette-turn-clock',role:'timer','data-turn-deadline':data.turn_deadline},'每次行动限时 60 秒'),
          h('div',{class:'roulette-dial'},h('strong',null,b.series?'第 '+b.series.duel+' 回合 · 第 '+b.round+' 阶段':'第 '+b.round+' 轮'),
          b.series&&h('span',null,'比分 '+b.series.wins.join(' : ')),
          h('span',null,'实弹 '+b.live+' · 空弹 '+b.blanks)),
          h('p',{class:'roulette-turn',role:'status'},b.turn===seat?'轮到你了':'轮到 '+names[b.turn]))
        if(!animated&&b.invertNext) nodes.push(note('下一枪会反转弹种，弹量按原弹种扣减。'))
        if(!animated) nodes.push(...itemReadouts(b).map(({text})=>h('p',{class:'roulette-private'},text)))
        if(seat!==null) {
          if(b.hand.length&&!b.series) nodes.push(note('我的手牌：'+b.hand.map(item=>cards[item][0]).join('、')))
          if(!animated&&b.contract&&b.turn===seat) nodes.push(note(b.contract===2?'契约第一步：选对手，或交出两张验弹镜。':'契约第二步：必须选自己。'))
          if(b.legal.length) {
            const fire=[],items=[]
            const moves=b.legal.filter(action=>!animated||!b.series||fireLabels[action]).map(action=>{
              const shot=fireLabels[action]
              const item=action.startsWith('mirage')?'mirage':action.startsWith('bet')?'bet':action
              const label=(animated&&shot)||actionNames[action]||cards[action][0]
              const control=button(label,()=>submit(tablePath()+'/move',{move:action,version}),Boolean(shot))
              if(cards[item]) control.title=cards[item][1]
              if(animated) {
                control.dataset.rouletteAction=shot?action:'item'
                if(!shot) control.prepend(itemIcon(h,item,'roulette-action-icon')??h('span',{class:'roulette-item-glyph','aria-hidden':'true'},itemGlyphs[item]))
                const group=shot?fire:items
                group.push(control)
              }
              return control
            })
            nodes.push(animated?h('div',{class:'roulette-action-panel'},h('div',{class:'roulette-fire-actions'},fire),items.length>0&&row(...items)):row(...moves))
          }
        }
      } else {
        if(!animated) {
          nodes.push(h('p',{class:'roulette-turn',role:'status'},names[data.winner]+' 获胜'))
          if(b.series) nodes.push(note('比分 '+b.series.wins.join(' : ')))
          nodes.push(h('blockquote',{class:'roulette-result-quote'},rouletteMotto))
        }
        if(seat!==null&&data.winner!==seat) nodes.push(button('复仇，再来一把',()=>void requestRouletteInvitation({groupId:group,rematchId:data.id,targetLabel:names[data.winner]}).catch(e=>{errorBox.textContent=e.message}),true))
        const reward=data.reward
        if(data.winner===seat && reward?.match_id===data.id) {
          nodes.push(note('下地狱处罚已取消，原群放逐禁言已解除，保护至 '+protectionTime(reward.protected_until)+'。'))
          if(reward.in_hell && !reward.choice) nodes.push(victoryChoice(reward))
          else if(reward.choice) nodes.push(note(reward.choice==='stay'?'你选择了留在地狱。':'你已离开地狱。'))
        } else if(data.winner!==seat && seat!==null && !hell) {
          if(probation.length) nodes.push(probationNotice(),aiPicker(),risk(hell,[
            button('找真人翻盘',()=>create('pvp'),true),aiChallenge()]))
          else if(data.abyss_id) nodes.push(button('前往地狱赌桌',()=>go('lobby',null,data.abyss_id)))
          else if(reward?.protected_until>Date.now()/1000) nodes.push(note('五分钟保护生效，本局免于放逐。'))
        }
      }
      if(!animated) {
        const history=h('ol',{class:'roulette-history roulette-events'},b.log.slice(-8).map(e=>h('li',null,e.seat===null?'':names[e.seat]+' ',e.text)))
        nodes.push(h('section',null,h('h3',null,'对局记录'),history))
      }
      if(status==='playing' && seat!==null) {
        nodes.push(button('认输',async()=>{if(await window.siteConfirm('认输将按本局败者结算。确定认输吗？'))
          void submit(tablePath()+'/move',{move:'resign',version})}))
      }
    }
    content.replaceChildren(...nodes)
  }

  function drawChat(data,feed) {
    chat.hidden=data.status!=='playing' && !feed.length
    const key=JSON.stringify(feed)
    if(key!==chatKey) {
      const atEnd=messages.scrollHeight-messages.scrollTop-messages.clientHeight<8
      messages.replaceChildren(...feed.map(m=>h('li',null,h('strong',null,m.label+' '),m.body)))
      if(atEnd) messages.scrollTop=messages.scrollHeight
      chatKey=key
    }
    const formKey=JSON.stringify([data.seat,data.canChat,data.emotes])
    if(formKey===composerKey) return
    composerKey=formKey
    composer.replaceChildren()
    if(!data.canChat) return
    const send=(kind,body,done)=>submit(tablePath()+'/chat',{kind,body,nonce:nonce()},done)
    if(data.seat===null) {
      const input=h('input',{class:'input',maxlength:160,placeholder:'说给桌上的人听','aria-label':'观战发言',value:draft,
        oninput:()=>{draft=input.value}})
      composer.append(h('form',{class:'roulette-talk',onsubmit:e=>{
        e.preventDefault()
        const value=input.value.trim()
        if(value) void send('text',value,()=>{draft='';input.value='';input.focus()})
      }},input,h('button',{type:'submit',class:'btn btn-ghost'},'发送')))
    }
    composer.append(row(...data.emotes.map(e=>button(e,()=>send('emoji',e)))))
  }

  go(tableId?'table':'lobby',tableId)
}
