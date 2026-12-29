// SPDX-License-Identifier: GPL-3.0-only
// 群聊牌局的界面。规则在 chat-duel-rules.js：单机时在本页跑，联机时在服务器跑。
// 两种情况下这里都只拿到自己座位该看的局面，画出来，再把操作交回去。
import {
  atlas, createDuel, color, deck, delayed, equipment, equipmentSlots, face, goals, help, heroByName, gained, identities, lordSkills, names, packs, playable, teamNames,
  shaNames, slots, targeted, tricks, weaponRange,
} from '/chat-duel-rules.js'
import { cards, grades, skins } from '/chat-duel-heroes.js'
import { musicLong, renderMusic } from '/chat-duel-music.js'
import { rate, render as renderSound } from '/chat-duel-sound.js'

// 快捷回应。都是给这里写的闲话，不是任何游戏的台词；点了会当成一条群消息发出去。
const commonLines = ['轮到你啦，快点快点', '别打我，我是好人', '谁有桃，救一下', '这波我站你', '先记你一笔', '下一把一定赢']
const heroLines = {
  曹操: ['你打我的牌，我收下了', '别紧张，我就看看'], 司马懿: ['这个判定我不太满意', '慢慢来，我不急'], 夏侯惇: ['打我一下，你也别想好过', '一只眼也看得清你'],
  张辽: ['手牌先借两张', '我来收个快递'], 许褚: ['热，脱件衣服再打', '少摸一张，多疼一点'], 郭嘉: ['挨打也能摸牌，不亏', '这两张给谁好呢'],
  甄姬: ['黑的，再来一张', '黑牌都是好牌'], 刘备: ['来来来，见者有份', '发牌发到手软'], 关羽: ['红的都是杀，别数了', '这把刀有点沉'],
  张飞: ['杀完了吗？还早呢', '嗓门大，牌也多'], 诸葛亮: ['让我先看看牌堆', '手里没牌，你随意'], 赵云: ['闪也能当杀，没想到吧', '进进出出，习惯了'],
  马超: ['骑马来的，不讲道理', '这一下你闪不掉'], 黄月英: ['用一张摸一张，停不下来', '新发明，拿你试试'], 孙权: ['这手牌不行，换一批', '全换了，手气重来'],
  甘宁: ['黑牌一出，你家少一件', '铃铛响了，小心点'], 吕蒙: ['攒着，先不出', '别数我有几张牌'], 黄盖: ['掉点血，换两张', '疼是真疼，牌也是真多'],
  周瑜: ['猜猜这张什么花色', '每回合多摸一张，谢谢'], 大乔: ['这一下给隔壁吧', '方块留着，请你睡一觉'], 陆逊: ['手里没牌？马上就有', '顺手和乐都别找我'],
  孙尚香: ['换件装备，摸两张', '东西多，慢慢换'], 华佗: ['红的都能救命', '排队，一个一个来'], 吕布: ['一张闪不够，再来一张', '单挑吗？要两张杀的'],
  貂蝉: ['你们俩先打一架', '回合完了，再摸一张'], 黄忠: ['年纪大了，准头还在', '手牌多的先别得意'], 周泰: ['还没倒，继续', '挨打嘛，我熟'],
  曹仁: ['摸四张，歇一轮', '先翻个面，别叫我'], 徐晃: ['你家粮道我看上了', '黑牌先断你一顿'], 庞德: ['这一下，闪也没用', '装备留下，人可以走'],
  夏侯渊: ['判定就跳过了，先来一刀', '跑得快，打得早'], 魏延: ['离我近点，好回血', '打一下，补一口'], 小乔: ['这点伤，麻烦你替我挨', '黑桃在我这儿都是红的'],
  张角: ['出个闪，听个响', '要下雨了，收衣服'], 于吉: ['信不信由你', '你猜这张真的假的'], 卧龙: ['红的就点火，别躲', '没穿防具，等于穿了'],
  庞统: ['连起来，一起烫', '用不上的就重铸'], 荀彧: ['让他俩先碰一碰', '受点伤，把牌补满'], 典韦: ['空着手也能打', '丢件家伙，换你一滴血'],
  太史慈: ['比个点数大小', '赢了我能多杀一张'], 颜良文丑: ['翻一张，看今天决斗谁', '我们两个人算一个'], 袁绍: ['两张换一场箭雨', '同花色的都别藏'],
  孟获: ['大象是我家的', '摸多少，看我掉多少血'], 祝融: ['飞刀接好', '南蛮的牌最后归我'], 曹丕: ['谁走了，牌归我', '翻个面，再送你几张'],
  鲁肃: ['手牌最少的来领', '你们俩换换手牌'], 孙坚: ['血越少，牌越多', '开局先给你送点东西'], 董卓: ['酒池子里全是黑桃', '血多，扛得住'],
  贾诩: ['现在谁也别想救', '黑锦囊别找我'], 姜维: ['来，打我一下试试', '没牌了，才好学东西'], 刘禅: ['这回合让给你了', '想杀我，先丢张牌'],
  张郃: ['丢一张，跳一段', '你的装备挪个地方'], 邓艾: ['种点地，慢慢来', '田多了，路就近了'], 孙策: ['红杀和决斗，都算我一张', '血少一点，本事多一点'],
  张昭张纮: ['这件装备送你，别客气', '你弃的牌，我收着'], 蔡文姬: ['杀我朋友，先判定', '打倒我的，技能清空'], 左慈: ['猜猜我现在是谁', '换张脸，换个技能'], 周仓: ['刀我扛着，你先走', '用过的杀，留给自己人'],
}

export function createDuelPanel({
  pane,
  chat,
  scroller,
  opener,
  toolsBtn,
  group,
  me,
  avatar,
  h,
  icon: glyph,
  sendOnEnter,
  api,
  gid,
  toast,
  say,
}) {
  const myName = me.name || me.username
  const seats = [myName, '阿七', '青团', '阿鹿', '云雀', '小满', '木木', '老猫']
  const panel = h('section', {
    class: 'cm-duel',
    hidden: true,
    'aria-label': '闺me 杀',
  })
  // Only static markup here. Names and messages are always inserted as text.
  panel.innerHTML = `
 <div class="duel-head">
   <button type="button" data-part="toHall" class="cm-ibtn" aria-label="回大厅" title="回大厅"></button>
   <strong data-part="title"></strong>
   <span data-part="signal" role="status"></span>
   <button type="button" data-part="sideOpen" hidden>聊天</button>
   <button type="button" data-part="sound"></button>
   <button type="button" data-part="menuOpen">菜单</button>
   <button type="button" data-part="back" class="cm-ibtn" aria-label="返回群聊" title="返回群聊"></button>
 </div>
 <div data-part="lobby"></div>
 <div class="duel-body">
 <div class="duel-table">
   <div data-part="roster" aria-label="对手"></div>
   <div class="duel-centre">
     <div data-part="stage" aria-hidden="true"></div>
     <div data-part="spread" aria-hidden="true"></div>
   </div>
 </div>
 <div data-part="slot"><div data-part="log">
   <button type="button" data-part="grip" aria-label="展开或收起牌桌聊天" aria-expanded="false"><i></i><span aria-hidden="true">收起</span></button>
   <div class="cm-scroll" data-part="feed" role="log" aria-label="牌局消息"><div data-part="lines"></div></div>
   <button type="button" data-part="latest" hidden>↓ 新消息</button>
   <div data-part="mentions"></div>
   <form class="cm-compose" data-part="chat">
     <textarea data-part="draft" rows="1" aria-label="牌桌发言" maxlength="300" placeholder="说点什么…"></textarea>
     <button type="button" data-part="quick" aria-expanded="false">快捷</button>
     <button type="button" class="cm-ibtn" data-part="at" aria-label="选择群友"></button>
     <button type="submit" class="cm-ibtn" data-part="chatSend" aria-label="发送"></button>
   </form>
 </div></div>
 <div class="duel-mine">
   <div class="duel-tray">
     <div data-part="tip" hidden><span data-part="tipText"></span><button type="button" data-part="tipOk">知道了</button></div>
     <p data-part="hint" aria-live="polite"></p>
     <div data-part="coach" hidden><span data-part="coachText"></span><button type="button" data-part="coachDo">照做</button><button type="button" data-part="coachOff" aria-label="关掉新手助手">关</button></div>
     <div data-part="ways"></div>
     <div class="duel-options">
       <div data-part="targets"></div>
       <button type="button" data-part="send" hidden></button>
       <button type="button" data-part="cancel" hidden>取消</button>
     </div>
   </div>
   <div class="duel-bar">
     <div data-part="me"></div>
     <button type="button" data-part="pass"></button>
   </div>
   <div data-part="worn" role="group" aria-label="我的装备"></div>
   <div data-part="timer" role="timer" hidden>
     <span><i data-part="remaining"></i></span><b data-part="seconds"></b>
   </div>
   <div data-part="hand" aria-label="我的手牌"></div>
 </div>
 </div>
 <div data-part="zones" aria-hidden="true"></div>
<dialog data-part="menu">
<form method="dialog"><h3>牌局菜单</h3><button style="margin-left:auto">关闭</button></form>
<div data-part="rooms"></div>
<div class="duel-links"><button type="button" data-part="skills">武将图鉴</button><button type="button" data-part="library">牌库图鉴</button></div>
</dialog>
<div data-part="fx" aria-hidden="true"></div>
<dialog data-part="roles">
<form method="dialog"><h3 data-part="setupTitle"></h3><button style="margin-left:auto">取消</button></form>
<div data-part="soloPick">
<div data-part="modes"></div>
<div data-part="identityPick">
<h4>你的身份</h4>
<div data-part="rolesList"></div>
</div>
<h4>武将 · 点座位再点武将</h4>
<div data-part="seatPick"></div>
</div>
<div class="duel-intro"><div data-part="heroArt"></div><p data-part="heroDetail"></p></div>
<div data-part="heroPacks"></div>
<div data-part="generals"></div>
<button type="button" data-part="start" class="primary">开始</button>
</dialog>
<dialog data-part="seat">
<form method="dialog"><h3 data-part="seatTitle"></h3><button style="margin-left:auto">关闭</button></form>
<div data-part="seatArt"></div>
<div data-part="seatInfo"></div>
</dialog>
<dialog data-part="look" aria-label="武将原画"><div data-part="lookArt"></div><button type="button" data-part="lookClose">收起原画</button></dialog>
<dialog data-part="choice" aria-label="选择卡牌">
<div class="duel-ask"><h3 data-part="prompt"></h3><b data-part="choiceTime"></b></div><p data-part="choiceNote" hidden></p><div data-part="pool"></div>
<button data-part="confirm" class="primary" disabled>确认</button>
<button type="button" data-part="choiceSkip" hidden></button>
</dialog>
<dialog data-part="over" aria-label="本局结果">
<h3 data-part="overTitle"></h3><p data-part="overText"></p><div data-part="overList"></div>
<div class="duel-over"><button type="button" data-part="overAgain" class="primary">再来一局</button><button type="button" data-part="overHall">回大厅</button><button type="button" data-part="overLook">看看牌桌</button></div>
</dialog>
<dialog data-part="record" aria-label="战绩榜"><form method="dialog"><h3>战绩榜</h3><button style="margin-left:auto">关闭</button></form><p>两个以上群友一起打完的局才算。</p><div data-part="recordList"></div></dialog>
<dialog data-part="looks" aria-label="外观"><form method="dialog"><h3>外观</h3><button style="margin-left:auto">关闭</button></form><p>只改你自己看到的样子，记在这台设备上。</p><div data-part="lookList"></div></dialog>
<dialog data-part="sure"><p data-part="sureText"></p><div class="duel-over"><button type="button" data-part="sureYes" class="primary"></button><button type="button" data-part="sureNo">算了</button></div></dialog>
<dialog data-part="guide">
<button data-part="close">关闭</button>
<div data-part="tabs">
<button type="button" data-tab="rules">怎么玩</button>
<button type="button" data-tab="cards">牌库图鉴</button>
<button type="button" data-tab="heroes">武将图鉴</button>
</div>
<p data-part="counts"></p>
<div data-part="catalog"></div>
<div class="duel-intro foot"><div data-part="detailArt"></div><p data-part="detail"></p></div>
<p>组队时同一队的人一起赢，打到场上只剩一队为止。斗D主是一个地主打两个农民。</p>
<p>混战里活到最后就赢。身份场里，主公和忠臣要消灭反贼和内奸；主公阵亡时，内奸独活则内奸赢，否则反贼赢。电脑只看场上公开的表现判断敌友。</p>
<small>适配自 <a href="https://github.com/libnoname/noname/tree/9fae6c85849ceecbce4716f1a101d38a8370964d/apps/core">无名杀标准包 / 神华 / 军争 / 神话再临 / 冰世</a> · <a href="/chat-duel/GPL.txt">GPL-3.0</a> · <a href="/chat-duel-rules.js">规则源码</a> · <a href="/chat-duel-standard.js">牌堆源码</a> · <a href="/chat-duel.js">界面源码</a></small>
</dialog>
`
  const parts = Object.fromEntries(
    [...panel.querySelectorAll('[data-part]')].map((item) => [
      item.dataset.part,
      item,
    ]),
  )
  const el = (key) => parts[key]
  el('chatSend').append(glyph('send'))
  el('at').append(glyph('at'))
  el('back').append(glyph('close'))
  el('toHall').append(glyph('chevL'))
  el('back').onclick = () => close(true)
  sendOnEnter(el('draft'), () => el('chat').requestSubmit())
  let keyed = false
  panel.addEventListener('pointerdown', () => { keyed = false }, true)
  panel.addEventListener('keydown', (e) => {
    keyed = e.key === 'Tab' || e.key === 'Enter' || e.key === ' ' || keyed
    if (e.key === 'Escape' && (drag?.ghost || room?.inspect) && !panel.querySelector('dialog[open]')) {
      e.preventDefault()
      e.stopPropagation()
      if (drag?.ghost) dragStop()
      resetChoice()
      render()
    } else if (e.key === 'Escape' && !panel.querySelector('dialog[open]')) {
      e.preventDefault()
      e.stopPropagation()
      if (!quips.hidden) hideQuips(true)
      else if (isOpen()) toggleLog(false)
      else if (!aside.hidden) showSide(false)
      else close(true)
    }
  })
  pane.append(panel)
  let savedScroll = null
  let destroyed = false
  // 与 chat.css 的全屏规则一致，手机横屏时不能让记录侧栏也占满整个视口。
  const fullscreen = pane.ownerDocument.defaultView.matchMedia('(max-width: 640px), (max-height: 500px)')
  const canDock = () => pane.clientWidth >= 720 && !fullscreen.matches
  function layout() {
    if (panel.hidden) return
    const wide = canDock()
    if (!wide && savedScroll === null) savedScroll = scroller.scrollTop
    pane.classList.add('gr-open')
    pane.classList.toggle('gr-wide', wide)
    pane.style.setProperty(
      '--guess-w',
      Math.min(510, Math.round(pane.clientWidth * 0.47)) + 'px',
    )
    chat.inert = !wide
    panel.classList.toggle('flat', panel.clientWidth > panel.clientHeight)
    dock()
    fitTable()
    if (room && view === 'table') controls()
  }
  function restoreScroll() {
    if (savedScroll !== null) scroller.scrollTop = savedScroll
    savedScroll = null
  }
  const observer = new ResizeObserver(layout)
  function open() {
    if (destroyed || !panel.hidden) return
    panel.hidden = false
    opener.setAttribute('aria-expanded', 'true')
    layout()
    dress('scene')
    dress('back')
    observer.observe(pane)
    fullscreen.addEventListener('change', layout)
    animate(panel, [{ transform: 'translateX(24px)', opacity: 0 }, { transform: 'none', opacity: 1 }], 240)
    follow = true
    if (net) net.poke()
    if (view === 'hall') showHall()
    else refresh()
    if (showChoice && !el('choice').open) el('choice').showModal()
    else el('back').focus({ preventScroll: true })
  }
  function close(focus = false) {
    if (panel.hidden) return
    if (!destroyed) remember(false)
    if (drag) dragStop()
    if (isOpen()) toggleLog(false)
    unpeek()
    stopTimer()
    observer.disconnect()
    fullscreen.removeEventListener('change', layout)
    for (const dialog of panel.querySelectorAll('dialog[open]')) dialog.close()
    panel.hidden = true
    tune()
    hallWatch?.stop()
    if (net && net.frame?.seat < 0) unplug()
    el('fx').replaceChildren()
    chat.inert = false
    hideQuips()
    dock()
    pane.classList.remove('gr-open', 'gr-wide', 'duel-sided', 'duel-cover')
    pane.style.removeProperty('--guess-w')
    pane.style.removeProperty('--duel-side')
    restoreScroll()
    opener.setAttribute('aria-expanded', 'false')
    if (focus)
      (opener.getClientRects().length ? opener : toolsBtn).focus({
        preventScroll: true,
      })
  }
  function destroy() {
    destroyed = true
    close()
    pane.ownerDocument.removeEventListener('visibilitychange', tune)
    audio?.close().catch(() => {})
    unplug()
    solo?.stop()
    clearInterval(quietTimer)
    aside.remove()
    panel.remove()
  }
  let showChoice = false
  // view：'hall' 大厅，'seat' 等人的房间，'table' 牌桌。
  let view = 'hall'
  let room = null
  // ---- 牌桌镜像：把领到的局面还原成规则能查的样子，界面就能直接问「这张牌能打谁」。
  const probe = createDuel()
  const { uses, legal, canTarget, canSkill, skills, handOf, usable, zoneOf, distanceTo, shaLimit, forms, bladeVictims } = probe
  const kindOf = (card) => card.viewedAs || card.name
  const isSha = (card) => shaNames.includes(card.name)
  const isTrick = (card) => tricks.includes(card.name) || delayed.includes(card.name)
  const hero = () => room?.players[room.seat] || null
  const who = (p) => (p === hero() ? '你' : p.name)
  const skillInfo = new Map([...gained, ...atlas.flatMap((info) => info.skills)].map((skill) => [skill.name, skill]))
  const facedown = Object.freeze({ no: 0, name: 'back' })
  function newTable(link, seat) {
    return {
      link, seat, epoch: '', players: [], cards: new Map(), pile: [], discard: [], messages: [], table: [], shown: {}, clocks: new Map(),
      seq: 0, round: 0, turn: 0, phase: 'hero', identity: false, playPhase: false, ended: false, result: null, action: null,
      busy: true, pending: null, playId: 0, sent: 0, draft: '', selected: null, target: null, inspect: null, picking: false,
    }
  }
  function apply(game, { clock = [], left } = {}) {
    // 牌一离手就找不到它原来的位置，先记下来，打出的牌从那里飞出去。
    const known = new Map(room.table.map((entry) => [entry.id, entry]))
    const had = { hand: hero()?.hand.length || 0, pile: room.pile.length }
    const spots = new Map()
    for (const { id, by, card } of game.table)
      if (!known.has(id)) spots.set(id, by === room.seat ? dragBox || boxOf(cardEls.get(room.cards.get(card.no))) : null)
    const real = (card) => {
      if (!card) return null
      let own = room.cards.get(card.no)
      if (!own) room.cards.set(card.no, (own = { no: card.no, suit: card.suit, rank: card.rank, name: card.name }))
      if (card.viewedAs) own.viewedAs = card.viewedAs
      else delete own.viewedAs
      return own
    }
    const pile = (cards) => (typeof cards === 'number' ? Array(cards).fill(facedown) : (cards || []).map(real))
    game.players.forEach((data, i) => {
      const p = (room.players[i] ||= probe.createPlayer({ name: data.name, human: data.human }, i))
      const hand = pile(data.hand)
      // 自己理过的顺序留着，新摸的牌排在后面。
      if (i === room.seat) hand.sort((a, b) => (p.hand.indexOf(a) + 1 || 999) - (p.hand.indexOf(b) + 1 || 999))
      Object.assign(p, {
        name: data.name, role: data.role || '', skin: data.skin || '', sex: data.sex || 'male', group: data.group || '', identity: data.identity || '',
        hp: data.hp || 0, maxHp: data.maxHp || 0, human: !!data.human, chosen: !!data.chosen, auto: !!data.auto, wary: !!data.wary, quitting: !!data.quitting,
        skills: (data.skills || []).map((name) => skillInfo.get(name)),
        hand, cargo: pile(data.cargo), judge: pile(data.judge), fields: pile(data.fields), wounds: pile(data.wounds),
        masks: typeof data.masks === 'number' ? Array(data.masks).fill('') : data.masks || [], morph: data.morph || null,
        stars: pile(data.stars), marks: data.marks || {}, gale: Array(data.gale || 0).fill(-1), fog: Array(data.fog || 0).fill(-1), lent: data.lent || [], stripped: !!data.stripped,
        sure: data.sure || 0, loose: data.loose || 0, extra: data.extra || 0, roomy: data.roomy || 0,
        used: data.used || {}, limited: data.limited || {}, attacks: data.attacks || 0, qimou: data.qimou || 0, tianyi: data.tianyi || '', shuangxiong: data.shuangxiong || '',
        dead: !!data.dead, dying: !!data.dying, facedown: !!data.facedown, linked: !!data.linked, drunk: !!data.drunk, luoyi: !!data.luoyi,
      })
      for (const slot of equipmentSlots) p[slot] = real(data[slot])
    })
    const at = (i) => room.players[i]
    const { seq, phase, identity, mode = '', round, turn, playPhase, ended, result, stance = {} } = game
    Object.assign(room, { phase, identity, mode, round, turn, playPhase, ended, result, stance })
    syncAsk()
    room.pile.length = game.pile
    room.discard.length = game.discard
    room.action = game.action && { from: at(game.action.from), targets: game.action.targets.map(at) }
    const strikes = []
    room.table = game.table.map((entry) => {
      const old = known.get(entry.id)
      if (old) return old
      const by = at(entry.by)
      const next = { ...entry, by, to: entry.to.map(at), from: spots.get(entry.id) || seatBox(by), item: null }
      if (entry.by === room.seat) dragBox = null
      if (!entry.reply && !entry.verdict) strikes.push(next)
      return next
    })
    const now = performance.now()
    room.clocks = new Map(clock.filter(([i]) => i !== room.seat).map(([i, ms]) => {
      const old = room.clocks.get(i)
      const until = now + ms
      return [i, old && Math.abs(old.until - until) < 1500 ? old : { until, total: Math.max(ms, 1) }]
    }))
    room.spread = game.spread?.map(({ card, by }) => ({ card: real(card), by: at(by) }))
    takePending(game.pending, at, real, left)
    const effects = []
    for (const entry of game.log) {
      if (entry.seq <= room.seq) continue
      if (entry.fx) effects.push(entry)
      else {
        const from = entry.from === undefined ? null : at(entry.from)
        room.messages.push({ ...entry, from, targets: (entry.targets || []).map(at) })
        if (entry.talk) effects.push({ fx: 'say', from: entry.from, text: entry.text })
      }
    }
    room.seq = seq
    if (room.messages.length > 500) {
      room.messages.splice(0, 200)
      feedCount = Math.max(0, feedCount - 200)
    }
    if (view === 'table') {
      render()
      const fresh = room.table.filter(({ id }) => !known.has(id))
      if (fresh.length) cardSound(fresh)
      else if ((hero()?.hand.length || 0) > had.hand && room.pile.length < had.pile) sound('draw')
      if (!panel.hidden) for (const entry of effects) perform(entry, at, real)
      if (strikes.length) setTimeout(() => strikes.forEach(({ by, to, card }) => {
        for (const p of to) strike(seatBox(p), card.name)
        for (const p of card.name === 'jiedao' ? to.slice(0, 1) : to.length ? to : [by]) flair(p, card.name)
      }), calm.matches ? 0 : 340)
    }
  }
  // 轮到自己选的时候才有 pending；出牌阶段单独记成 playId，可以随便点牌试。
  function takePending(data, at, real, left) {
    const old = room.pending?.id || room.playId
    if (data?.id === old) {
      if (left !== undefined) room.until = performance.now() + left
      room.busy = !room.playId
      return
    }
    if (old) resetChoice()
    room.pending = null
    room.playId = 0
    closeChoice()
    // 已经交上去的那一步，等结果就好。
    if (data && data.id !== room.sent) {
      room.total = left ?? data.limit * 1000
      room.until = left === undefined ? 0 : performance.now() + left
      if (data.kind === 'play') room.playId = data.id
      else {
        const pending = (room.pending = { min: 1, max: 1, ...data, picked: [] })
        if (data.kind === 'cards' || data.kind === 'sort') pending.choices = data.choices.map(real)
        if (data.looks) pending.looks = data.looks.map(([zone, list]) => [zone, list.map(real)])
        if (data.gift) pending.gift = data.gift.map(real)
        if (data.kind === 'sort') sortCards(pending)
        if (data.kind === 'players') pending.choices = data.choices.map(at)
        if (data.kind === 'options') pending.choices = data.choices.map((label, i) => [i, label])
        if (data.kind === 'pick') {
          pending.groups = data.groups.map(([zone, list, hidden]) => [zone, hidden ? Array(list).fill(facedown) : list.map((card) => (card.info ? card : real(card))), hidden])
          pickCard(pending)
        }
        if (data.kind === 'hero') pickHero(pending)
        else sound('ask', 0.35)
      }
      if (panel.hidden) nudge()
    }
    room.busy = !room.playId
  }
  // 面板收着的时候轮到自己，喊一声。
  let nudged = 0
  function nudge() {
    if (room.link.kind !== 'online' || Date.now() - nudged < 15000 || destroyed) return
    nudged = Date.now()
    toast(room.pending?.kind === 'hero' ? '「闺me 杀」开打了，来选武将' : '闺me 杀：轮到你了')
  }
  function perform(entry, at, real) {
    const player = at(entry.player)
    switch (entry.fx) {
      case 'say':
        return bubble(at(entry.from), entry.text)
      case 'flash':
        return flash(player, entry.text)
      case 'tell':
        return tell(player, entry.text)
      case 'pop':
        sound(entry.delta < 0 ? 'hurt' : 'heal')
        return pop(player, entry.delta)
      case 'turn':
        if (player === hero()) {
          banner()
          sound('turn')
          if (!loud && !recall('duel-sound-told', {}).on) {
            store('duel-sound-told', { on: true })
            toast('点右上角的 ♪ 可以打开声音')
          }
        }
        return
      case 'fly': {
        const stage = () => boxOf(el('stage'))
        return fly(entry.card ? real(entry.card) : null, at(entry.from) ? seatBox(at(entry.from)) : stage(), at(entry.to) ? seatBox(at(entry.to)) : stage())
      }
      case 'fall': {
        const killer = at(entry.killer)
        sound('fall')
        return cutIn(killer || player, killer ? '击杀' : '阵亡', killer ? killer.role + ' 击败 ' + player.role : player.role, { rival: killer && player, dead: true })
      }
      case 'end': {
        const me_ = hero()
        const won = !!me_ && room.result.winners.includes(me_.playerid)
        sound(won || !me_ ? 'win' : 'lose')
        return finale(won, room.result.text + (me_?.identity ? ' · 你是' + me_.identity : ''))
      }
    }
  }
  // ---- 交操作。先按交出去了画，被拒绝再退回来。
  function answer(value) {
    const { pending } = room
    if (!pending) return
    const move = { id: pending.id }
    if (value === null || value === undefined) move.skip = true
    else if (pending.kind === 'cards') move.pick = value.map((card) => pending.choices.indexOf(card))
    else if (pending.kind === 'sort') Object.assign(move, { pick: value.cards.map((card) => pending.choices.indexOf(card)), top: value.top })
    else move.pick = pending.kind === 'players' ? value.playerid : value
    if (pending.kind === 'cards' && value?.length === 1 && !dragBox) dragBox = boxOf(cardEls.get(value[0]))
    submit(move)
  }
  async function submit(move) {
    const table = room
    if (move.card && !dragBox) dragBox = boxOf(cardEls.get(table.cards.get(move.card)))
    table.sent = move.id
    if (table.taught) store('duel-seen', { ...recall('duel-seen', {}), [table.taught]: 1 })
    table.taught = ''
    table.pending = null
    table.playId = 0
    table.busy = true
    resetChoice()
    render()
    try {
      await table.link.act(move)
    } catch (error) {
      if (room !== table || destroyed) return
      table.sent = 0
      dragBox = null
      table.link.again()
      warn(error.message)
    }
  }
  // 稳赚的技能默认自动发动。关掉后每次先问，记在这台设备上，每局开打时告诉规则。
  const askFirst = () => Boolean(recall('duel-ask', {}).on)
  function syncAsk() {
    const me_ = hero()
    const on = askFirst()
    if (!me_ || room.phase !== 'play' || room.ended || me_.dead || me_.wary === on || room.asked === on) return
    room.asked = on
    void room.link.ask(on)
  }
  // ---- 单机：规则就在本页跑，规则和联机是同一份。
  let solo = null
  const quick = { get on() { try { return localStorage.getItem('duel-quick') === '1' } catch { return false } }, set on(v) { try { localStorage.setItem('duel-quick', v ? '1' : '0') } catch {} } }
  function playAlone({ identity, mode = '', size, role = '随机', picked = [], strong = false }) {
    solo?.stop()
    let table
    const show = () => {
      if (solo !== link || room !== table || destroyed) return
      apply(duel.view(0, table.seq))
    }
    const duel = createDuel({
      identity,
      mode,
      strong,
      roles: role === '随机' ? [] : [role],
      seats: Array.from({ length: size }, (_, i) => ({ name: seats[i], human: !i, role: picked[i] === '随机' ? '' : picked[i] })),
      sleep: (ms) => new Promise((done) => setTimeout(done, quick.on ? ms / 2.5 : ms)),
      onChange: show,
    })
    const link = {
      kind: 'solo',
      setup: { identity, mode, size, role, picked, strong },
      act: async (move) => duel.act(0, move),
      again: show,
      expire: () => duel.expire(duel.room.players[0]),
      say: (text) => duel.heckle(0, text),
      quit: () => duel.quit(duel.room.players[0]),
      auto: (on) => duel.setAuto(duel.room.players[0], on),
      ask: async (on) => duel.setWary(duel.room.players[0], on),
      stop: () => duel.inner.stop(),
      show() {
        room = table
        probe.attach(room)
        view = 'table'
        refresh()
        show()
      },
    }
    solo = link
    table = newTable(link, 0)
    room = table
    probe.attach(room)
    view = 'table'
    refresh()
    void duel.start()
  }
  // ---- 联机：带着上次的进度去要新局面，服务器有变化就立刻回。断了自己重试，回来先对一遍全局。
  let net = null
  const base = `/chat/groups/${gid}/duels`
  const pause = (ms) => new Promise((done) => setTimeout(done, ms))
  function poll(path, take) {
    let stopped = false
    let ctl = null
    let fails = 0
    let wake = null
    const doc = pane.ownerDocument
    const poke = () => {
      wake?.()
      ctl?.abort()
    }
    const back = () => doc.visibilityState !== 'hidden' && poke()
    doc.addEventListener('visibilitychange', back)
    doc.defaultView.addEventListener('online', poke)
    ;(async () => {
      while (!stopped && !destroyed) {
        ctl = new AbortController()
        const slow = setTimeout(() => ctl.abort(), 16000)
        try {
          const data = await api(path(), { signal: ctl.signal })
          if (stopped || destroyed) return
          if (fails) signal('')
          fails = 0
          take(data)
        } catch (error) {
          if (stopped || destroyed) return
          if ([401, 403, 404, 503].includes(error.status)) {
            stopped = true
            take(null, error)
            return
          }
          if (error.name === 'AbortError' && !fails) {
            fails = 0.5
            continue
          }
          fails = Math.floor(fails) + 1
          if (fails > 1) signal('网络不稳，重连中…')
          await Promise.race([pause(Math.min(6000, 400 * 2 ** fails)), new Promise((done) => (wake = done))])
        } finally {
          clearTimeout(slow)
        }
      }
    })()
    return {
      poke,
      stop() {
        stopped = true
        ctl?.abort()
        doc.removeEventListener('visibilitychange', back)
        doc.defaultView.removeEventListener('online', poke)
      },
    }
  }
  // 打到一半刷新了页面，回来直接接着打。
  function remember(on) {
    try {
      if (on) sessionStorage.setItem('duel-open', gid)
      else sessionStorage.removeItem('duel-open')
    } catch {}
  }
  function signal(text) {
    el('signal').textContent = text
  }
  function command(id, body) {
    return api(`${base}/${id}`, { method: 'POST', body })
  }
  function unplug() {
    net?.stop()
    net = null
    signal('')
  }
  function plug(id) {
    if (net?.id === id) return
    unplug()
    hallWatch?.stop()
    let rev = 0
    const link = {
      kind: 'online',
      act: (move) => command(id, { do: 'act', move }),
      again() {
        rev = 0
        room.epoch = ''
        net?.poke()
      },
      say: (text) => say(text),
      quit: () => command(id, { do: 'quit' }),
      auto: (on) => command(id, { do: 'auto', on }).catch((error) => toast(error.message, 'err')),
      dress: (skin) => command(id, { do: 'skin', skin }).catch(() => {}),
      ask: (on) => command(id, { do: 'ask', on }).catch(() => {}),
      show() {
        view = net?.frame?.game ? 'table' : 'seat'
        refresh()
      },
    }
    const path = () => `${base}/${id}?rev=${rev}` + (room?.link === link ? `&after=${room.seq}&epoch=${room.epoch}` : '')
    const watch = poll(path, (frame, error) => {
      if (net?.id !== id) return
      if (error) {
        unplug()
        toast(error.status === 404 ? '这桌已经散了' : error.message)
        room = null
        return showHall()
      }
      rev = frame.rev
      const before = net.frame
      net.frame = frame
      remember(frame.seat >= 0 && frame.state === 'playing')
      if (frame.broken && !before?.broken) toast(frame.broken, 'err')
      if (!frame.game) {
        if (room?.link === link) room = null
        if (view !== 'hall') view = 'seat'
        refresh()
        return
      }
      if (room?.link !== link || room.epoch !== frame.epoch || room.seat !== frame.seat) {
        // 新开一局、服务器重启、或者从旁观换成入座：从头对一遍。
        const kept = room?.link === link ? room.messages.filter((msg) => msg.guest) : []
        const draft = room?.draft || ''
        room = newTable(link, frame.seat)
        room.epoch = frame.epoch
        room.draft = draft
        room.messages = kept
        probe.attach(room)
        if (view !== 'hall') view = 'table'
        refresh()
      }
      apply(frame.game, frame)
    })
    net = { id, frame: null, link, stop: watch.stop, poke: watch.poke }
    view = 'seat'
    refresh()
  }
  // ---- 群里的话：同一条群消息既在牌局消息里，也从说话人的座位上冒出来。
  function hear(items) {
    if (destroyed || !net || !room || room.link !== net.link) return
    for (const m of items) {
      if (m.system_kind || m.deleted) continue
      const name = m.user.name || m.user.username
      const text = (m.body || '').trim() || (m.media || m.image ? '[图片]' : '')
      if (!text) continue
      const from = m.mine ? hero() : room.players.find((p) => p.human && p.name === name)
      const short = text.length > 60 ? text.slice(0, 60) + '…' : text
      if (from) room.messages.push({ from, text, talk: true })
      else room.messages.push({ guest: { name, avatar: m.user.avatar }, mine: m.mine, text })
      if (from && !panel.hidden && view === 'table') bubble(from, short)
    }
    if (view === 'table' && !panel.hidden) renderFeed()
  }
  function guestView({ guest, mine, text }) {
    return h('div', { class: 'cm-msg guest' + (mine ? ' mine' : '') },
      h('div', { class: 'cm-side' }, avatar(guest.avatar, guest.name, 24)),
      h('div', { class: 'cm-main' }, h('div', { class: 'cm-head' }, node('span', guest.name, 'cm-name')), node('div', text, 'cm-text')))
  }
  // ---- 大厅。
  let hallWatch = null
  let hall = null
  let offline = false
  const recall = (key, fallback) => { try { return { ...fallback, ...JSON.parse(localStorage.getItem(key)) } } catch { return fallback } }
  const store = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)) } catch {} }
  // ---- 外观：背景和卡背各选各的，只在自己屏幕上生效，记在本机。图选中后才下载，下好再换上。
  const looks = {
    scene: { title: '牌桌背景', list: { '': '青绿山水', lake: '枫湖灯影' } },
    back: { title: '卡背', list: { '': '朱漆金线', family: '全家福' } },
  }
  const lookOf = (kind) => { const pick = recall('duel-look', {})[kind]; return pick && Object.hasOwn(looks[kind].list, pick) ? pick : '' }
  const lookUrl = (kind) => '/chat-duel/looks/' + (kind === 'back' ? 'card-back-small' : panel.clientWidth > panel.clientHeight ? 'bg-wide' : 'bg-tall') + '.webp'
  function dress(kind, tell) {
    const pick = lookOf(kind)
    const put = () => { for (const host of [panel, aside]) host.dataset[kind] = pick }
    if (!pick || panel.dataset[kind] === pick) return put()
    const pic = new Image()
    pic.onload = () => lookOf(kind) === pick && put()
    pic.onerror = () => tell && lookOf(kind) === pick && toast('图片没下载下来，先用原来的样子')
    pic.src = lookUrl(kind)
  }
  function openLooks() {
    el('lookList').replaceChildren(...Object.entries(looks).map(([kind, { title, list }]) => h('section', { role: 'group', 'aria-label': title }, node('h4', title),
      ...Object.entries(list).map(([name, label]) => {
        const item = button(label, () => {
          store('duel-look', { ...recall('duel-look', {}), [kind]: name })
          for (const other of item.parentNode.querySelectorAll('button')) other.setAttribute('aria-pressed', other === item)
          dress(kind, true)
        })
        item.prepend(node('i', '', 'look-' + kind + ' ' + (name || 'plain')))
        item.setAttribute('aria-pressed', lookOf(kind) === name)
        return item
      }))))
    el('looks').showModal()
  }
  // 玩法：身份场、混战、自由组队、三人斗地主。
  const modes = { identity: '身份场', melee: '混战', team: '组队', landlord: '斗D主' }
  const modeOf = (options) => (modes[options.mode] ? options.mode : options.identity === false ? 'melee' : 'identity')
  const modeName = (options) => (modeOf(options) === 'landlord' ? '三人斗D主' : options.size + ' 人' + modes[modeOf(options)]) + (options.strong ? ' · 强将' : '')
  const modeNote = (options) => ({
    identity: () => rolesText(options.size),
    melee: '谁也不帮谁，活到最后的赢。',
    team: '点自己座位上的队名换队，怎么分大家商量，两边人数不用一样。同一队的人一起赢。想挨着坐就先点空位换座。',
    landlord: '固定三人，开局随机一人当地主：多 1 点体力、先手，多「飞扬」「跋扈」两个技能。两个农民一伙。',
  })[modeOf(options)]
  const noteOf = (options) => { const note = modeNote(options); return typeof note === 'function' ? note() : note }
  const paceName = { fast: '快', normal: '正常', slow: '慢慢想' }
  // 点名的武将：没点过就用自己报名的那名。
  const wish = () => { const { want } = recall('duel-want', {}); return want === undefined ? myHero() : want }
  const wishBody = () => ({ want: wish(), skin: wish() ? skinOf(wish())?.[1] || '' : '' })
  function showHall() {
    view = 'hall'
    tune()
    room = null
    closeChoice()
    refresh()
    if (panel.hidden || offline) return
    hallWatch?.stop()
    let rev = 0
    hallWatch = poll(() => `${base}?rev=${rev}`, (data, error) => {
      if (error) {
        offline = error.status === 503
        hall = { tables: [], error: offline ? '' : error.message }
        return refresh()
      }
      rev = data.rev
      hall = data
      // 自己还坐着的那桌直接回去。
      const mine = data.tables.find((table) => table.seat >= 0 && !table.left)
      if (mine && view === 'hall' && !net) return plug(mine.id)
      refresh()
    })
  }
  async function attempt(run, item) {
    if (item) item.disabled = true
    try {
      return await run()
    } catch (error) {
      toast(error.message, 'err')
    } finally {
      if (item) item.disabled = false
    }
  }
  function openTable(item) {
    return attempt(async () => {
      const { id } = await api(base, { method: 'POST', body: { options: recall('duel-options', {}), call: true, ...wishBody() } })
      plug(id)
    }, item)
  }
  function join(id, item) {
    return attempt(async () => {
      await command(id, { do: 'sit', ...wishBody() })
      plug(id)
    }, item)
  }
  // 从群消息里的按钮进来。
  async function visit(id) {
    open()
    if (net?.id === id && net.frame?.seat >= 0) return net.link.show()
    if (net && net.frame?.seat >= 0) return toast('你还坐在另一桌')
    // 点了「加入牌局」就直接坐下；坐满了或开打了才改成旁观。
    try {
      await command(id, { do: 'sit', ...wishBody() })
    } catch (error) {
      if (error.status !== 404) toast(error.message)
    }
    if (net?.id === id) net.link.show()
    else plug(id)
  }
  // 给没玩过的人看的规则，一屏多一点。
  function manual() {
    const part = (title, ...lines) => h('section', { class: 'manual' }, node('h4', title), ...lines.map((line) => node('p', line)))
    return [
      part('要做什么', '每人一名武将，有自己的体力和技能。体力扣到 0，又没人出【桃】来救，就离场。', '混战：谁也不帮谁，活到最后的赢。'),
      part('身份场', '开局每人拿到一个身份，只有主公是公开的，其他人是谁要靠猜。', ...identities[8].filter((name, i, list) => list.indexOf(name) === i).map((name) => name + '：' + goals[name] + '。')),
      part('组队', '几个人都能开。开局前每人在自己的座位上选队，最多四队，怎么分自己商量，两边人数不用一样。', '队伍是公开的。打到场上只剩一队，这一队的人都算赢，先离场的也算。'),
      part('斗D主', '就是三国杀的斗地主，名字是群友起的。固定三人。开局随机一人当地主，另外两人是农民，身份公开。地主先手，多 1 点体力，选将时多看三张候选。', '地主多两个技能。飞扬：判定阶段开始时，可以弃两张牌，把自己判定区的牌全弃掉。跋扈：准备阶段多摸一张牌，出牌阶段可以多出一张【杀】。', '一个农民离场时，另一个农民可以选摸两张牌或回复 1 点体力。地主离场农民赢，两个农民都离场地主赢。'),
      part('你的回合', '先摸两张牌，再随便出牌，最后点「结束回合」。手牌比体力多的部分要弃掉。', '点一张牌会说明它的用处；要选人的牌，再点对方的武将，或者直接把牌拖过去。'),
      part('强将', '神将和势魏延比普通武将强得多，平时不会出现。开桌时打开「强将」，每个人的候选里至少有一名。', '身份场里，选了神将的人要再选一个势力，只影响别人的主公技。'),
      part('最常用的牌', '【杀】打一个够得着的人，每回合一般只能出一张。', '【闪】别人对你出【杀】时用来躲。', '【桃】回复 1 点体力，也能救体力到 0 的人。', '【无懈可击】让一张锦囊对某个人失效。', '装备点一下就穿上，武器能让你打得更远。'),
      part('够不够得着', '座位挨着的人距离是 1，隔一个人是 2，两边取近的算。没有武器时只能打到距离 1 的人，够不着的人会变暗。'),
      part('中途有事', '超时没选，系统会替你跳过；两次没理就由电脑代打，回来点「自己来」就能接着玩。'),
    ]
  }
  const seatFace = (seat) => (seat.role ? facePic(seat) : seat.bot ? node('span', '电', 'duel-face bot') : seat.avatar ? avatar(seat.avatar, seat.name, 34) : blank(seat.name, 'duel-face'))
  function hallView() {
    const list = (hall?.tables || []).map((table) => {
      const free = table.seats.filter((seat) => !seat).length
      const row = node('div', '', 'hall-seats')
      row.append(...table.seats.map((seat) => (seat ? Object.assign(seatFace(seat), { title: seat.name }) : node('i', '', 'vacant'))))
      const go = table.left
        ? button('回到牌局', () => attempt(async () => { await command(table.id, { do: 'auto', on: false }); plug(table.id) }, go))
        : table.state === 'waiting' && free
          ? button('加入', () => join(table.id, go))
          : button('旁观', () => plug(table.id))
      if (table.left || (table.state === 'waiting' && free)) go.className = 'primary'
      const text = table.state === 'waiting' ? (free ? '还差 ' + free + ' 人' : '人齐了，等开局') : table.round ? '第 ' + table.round + ' 轮' : '正在选将'
      return h('div', { class: 'hall-table' }, h('div', { class: 'hall-info' }, node('b', table.host + ' 的桌'), node('small', modeName(table.options) + ' · ' + text + (table.watching ? ' · ' + table.watching + ' 人旁观' : '')), row), go)
    })
    const start = button('开一桌，叫群友来', () => openTable(start))
    start.className = 'primary big'
    const alone = (identity, size, label, text, mode = '') => {
      const item = button('', () => setupRoom({ identity, size, mode }))
      item.append(node('b', label), node('small', text))
      return item
    }
    const back = solo && !solo.over && button('接着打刚才那局', () => { hallWatch?.stop(); solo.show() })
    return [
      !offline && h('section', { class: 'hall-main' },
        node('h3', '和群友一起玩'),
        node('p', '玩法和三国杀一样。开桌后群里会收到一条邀请，人不够可以补电脑，没位置的群友能旁观。'),
        start,
        hall?.error && node('p', hall.error, 'hall-none'),
        ...(list.length ? list : [node('p', hall ? '现在没人开桌，你来开第一桌吧。' : '正在看有没有人开桌…', 'hall-none')])),
      h('section', null,
        node('h3', '自己和电脑打'),
        offline && node('p', '这里还不能联机，先和电脑练练手。', 'hall-none'),
        back,
        h('div', { class: 'hall-solo' }, alone(false, 3, '三人混战', '一局几分钟，最适合上手'), alone(true, 5, '五人身份场', '主公、忠臣、反贼、内奸'), alone(false, 3, '三人斗D主', '一个地主打两个农民', 'landlord'))),
      h('section', { class: 'duel-links' }, button('怎么玩', () => openGuide('rules')), button('武将图鉴', () => openGuide('heroes')), button('牌库图鉴', () => openGuide('cards')), button('外观', openLooks), !offline && button('战绩榜', openRecord)),
    ].filter(Boolean)
  }
  async function openRecord() {
    const data = await attempt(() => api(base + '/record'))
    if (!data) return
    const rate = (row) => Math.round((row.wins / row.games) * 100) + '%'
    el('recordList').replaceChildren(
      ...(data.rows.length ? data.rows.map((row, i) =>
        h('div', { class: 'over-row' + (row.mine ? ' won' : '') }, node('em', String(i + 1)), row.hero ? facePic(row.hero) : blank(row.name, 'duel-face'),
          h('span', null, node('b', row.name), node('small', '常用 ' + row.hero)), h('span', { class: 'score' }, node('b', row.wins + ' 胜 / ' + row.games + ' 局'), node('small', '胜率 ' + rate(row)))))
        : [node('p', '还没有人打完过。两个以上群友一起打完一局就会上榜。', 'hall-none')]),
      ...(data.recent.length ? [node('h4', '我最近的局'), ...data.recent.map((row) =>
        h('div', { class: 'over-row' + (row.won ? ' won' : '') }, facePic(row.hero), h('span', null, node('b', row.hero), node('small', row.players + ' 人' + (row.identity ? ' · ' + row.identity : '混战') + (row.humans < 2 ? ' · 和电脑' : ''))), node('strong', row.won ? '胜' : '负')))] : []),
    )
    el('record').showModal()
  }
  // ---- 新手提示：每种情况第一次遇到时说一句，看过就不再出现。
  const lessons = {
    hero: '第一次玩：挑技能看得懂的就行。体力是你的命，扣到 0 又没人给【桃】就离场。',
    play: '轮到你时，点一张牌再点对手，或者直接把牌拖过去。每回合一般只能出一张【杀】，出完点「结束回合」。',
    shan: '有人要打你。打出【闪】就能躲开，不出就扣 1 点体力。',
    sha: '这时要打出一张【杀】来应付，不出就会受伤。',
    tao: '有人体力到 0 了。出一张【桃】能救回来，不想救就放弃。',
    wuxie: '【无懈可击】能让一张锦囊对某个人失效。不想拦就选「不出」。',
    drop: '回合结束时，手牌不能比体力多，多出来的要弃掉。',
    skill: '技能问你要不要发动，按钮上写了会发生什么。拿不准就跳过，不吃亏。',
  }
  function lesson() {
    const { pending } = room
    if (!pending && !room.playId) return ''
    if (!pending) return 'play'
    if (pending.kind === 'hero') return 'hero'
    if (pending.respond) return pending.respond
    if (/手牌超过上限/.test(pending.label)) return 'drop'
    return pending.kind === 'options' && pending.skip ? 'skill' : ''
  }
  function teach() {
    const key = lesson()
    const seen = recall('duel-seen', {})
    const show = key && !seen[key] && lessons[key]
    el('tip').hidden = !show
    if (!show) return
    el('tipText').textContent = (key === 'play' && hero().identity ? '你是' + hero().identity + '，要' + goals[hero().identity] + '。' : '') + lessons[key]
    el('tipOk').onclick = () => {
      store('duel-seen', { ...recall('duel-seen', {}), [key]: 1 })
      el('tip').hidden = true
    }
    // 选过一次就算看过了。
    room.taught = key
  }
  // ---- 新手助手：轮到自己时说一句现在出什么、打谁、为什么；别人对自己用牌时说一句怎么应对。
  // 只在自己屏幕上算，用的是自己本来就看得到的局面。没玩过的人默认开，菜单里随时能关。
  const coachOn = () => {
    let { on } = recall('duel-coach', {})
    // 第一次来时定下来：还没看过任何新手提示的人默认开，之后只听开关的。
    if (on === undefined) store('duel-coach', { on: (on = !Object.keys(recall('duel-seen', {})).length) })
    return !!on
  }
  const setCoach = (on) => { store('duel-coach', { on }); if (room) render() }
  const why = {
    sha: '每回合一般只能出一张，先打威胁大、血少的对手', huosha: '每回合一般只能出一张，先打威胁大、血少的对手', leisha: '每回合一般只能出一张，先打威胁大、血少的对手',
    jiu: '先喝酒，接下来这张【杀】多打 1 点', tao: '你受伤了，回 1 点体力', wuzhong: '白摸两张牌，有就先用',
    shunshou: '拿走对手一张牌', guohe: '拆掉对手一张牌，优先拆装备', juedou: '你手里【杀】多，拼得过他', huogong: '你手牌多，容易凑出同花色打出伤害',
    nanman: '对手比队友多，每人不出【杀】就掉血', wanjian: '对手比队友多，每人不出【闪】就掉血', taoyuan: '自己人受伤的多，大家一起回血', wugu: '每人拿一张牌，你先挑',
    lebu: '让他下回合出不了牌', bingliang: '让他下回合摸不了牌', shandian: '赌一把：闪电转到谁头上谁可能掉 3 点血', tiesuo: '把对手连起来，之后的火、雷伤害会一起吃', jiedao: '借他的刀去打别人',
  }
  function advice() {
    const me_ = hero()
    const { pending } = room
    if (!me_ || me_.dead || me_.auto || room.ended) return null
    if (pending) {
      const got = pending.choices?.length
      // 激将、护驾是主公请别人替他出牌，出不出都不伤到自己。
      if (/^(激将|护驾)/.test(pending.label)) return { text: '这是主公请人替他出牌。你和他是一边的就帮，不是就点「放弃」，不帮你也不会掉血。' }
      if (pending.respond === 'shan') return { text: got ? '打出【闪】就不掉血。你现在 ' + me_.hp + ' 点体力，一般都该躲。' : '你没有【闪】，只能挨这一下。' }
      if (pending.respond === 'sha') return { text: got ? '打出【杀】应付过去，不出会掉 1 点体力。' : '你没有【杀】，只能认了。' }
      if (pending.respond === 'tao') {
        const sick = room.players.find((p) => p.dying)
        if (!sick || sick === me_) return { text: '你的体力到 0 了。有【桃】或【酒】就用，不然这局就出局了。' }
        const lean = probe.leaning(me_, sick)
        const known = room.mode || sick.identity || me_.identity === '主公'
        return { text: sick.name + ' 快出局了。' + (lean < 0 ? '他是自己人，有【桃】建议救。' : known && lean > 0 ? '他是对手，不用救，点「放弃」。' : '还看不出他是哪边的，【桃】留给自己更稳。') }
      }
      if (pending.respond === 'wuxie') return { text: '【无懈可击】很少，留给要紧的时候：这张锦囊在害你或自己人就挡，否则点「不出」。' }
      if (/手牌超过上限/.test(pending.label)) return { text: '先弃多余的【杀】和用不上的装备，尽量留【闪】【桃】【无懈可击】。' }
      return null
    }
    if (room.busy || !room.playPhase || !room.playId) return null
    // 同一步里只算一次，免得每次重画都换说法。
    if (room.coach?.id !== room.playId) {
      const plan = probe.advise(me_)
      let out
      if (!plan) {
        const over = handOf(me_).length - probe.inner.handLimit(me_)
        out = { text: '没有值得出的牌了，可以点「结束回合」。' + (over > 0 ? '结束时要弃 ' + over + ' 张，先弃多余的【杀】，留【闪】和【桃】。' : '') }
      } else if (plan.recast) out = { text: '【' + names[plan.recast.name] + '】现在用不上，可以重铸：弃掉它换一张新牌。', move: { card: plan.recast.no, recast: true } }
      else {
        const { play, target } = plan
        const card = play.raws[0]
        const title = '【' + names[play.name] + '】'
        const how = play.skill ? '用「' + play.skill + '」把【' + names[card.name] + '】当' + title : title
        const reason = slots[play.name] ? '装备先穿上，不占手牌' : why[play.name] || help[play.name] || ''
        out = {
          text: (target ? '对 ' + target.name + (target.role ? '（' + target.role + '）' : '') + ' 出' + how : '出' + how) + (reason ? '：' + reason.replace(/。$/, '') + '。' : '。'),
          move: { card: card.no, name: play.name, ...(target ? { target: target.playerid } : {}) },
        }
      }
      room.coach = { id: room.playId, out }
    }
    return room.coach.out
  }
  function coach() {
    const tip = coachOn() && view === 'table' && room ? advice() : null
    el('coach').hidden = !tip
    // 建议出的那张牌在手牌里描一圈，方便对上。
    for (const item of panel.querySelectorAll('.coach-pick')) item.classList.remove('coach-pick')
    if (tip?.move) cardEls.get(room.cards.get(tip.move.card))?.classList.add('coach-pick')
    if (!tip) return
    el('coachText').textContent = '助手：' + tip.text
    el('coachDo').hidden = !tip.move
    el('coachDo').onclick = () => { if (room.playId && tip.move) submit({ id: room.playId, ...tip.move }) }
    el('coachOff').onclick = () => { setCoach(false); toast('新手助手关掉了，想再打开在「菜单」里') }
  }
  // ---- 声音：用代码现算，不用下载文件。默认关，牌桌右上角可以开。
  let audio = null
  let speaker = null
  let loud = recall('duel-sound', { on: false }).on
  const clips = new Map()
  const played = new Map()
  // 浏览器要等人点过页面才肯出声，切出去再回来也可能停掉。每次点牌桌顺手叫醒它。
  function wake() {
    if (!loud || destroyed) return
    try {
      if (!audio) {
        audio = new (pane.ownerDocument.defaultView.AudioContext)()
        // 几个声音撞在一起时压一压，不炸耳朵。
        speaker = audio.createDynamicsCompressor()
        speaker.connect(audio.destination)
      }
      if (audio.state !== 'running') return audio.resume().then(tune)
    } catch {}
    tune()
  }
  // ---- 背景音乐：默认关，在菜单里开。♪ 是总开关，关掉就都不响。
  let song = null
  let songClip = null
  const musicOn = () => Boolean(recall('duel-music', {}).on)
  // 该响就响，该停就停。回大厅、收起牌桌、切到别的页面都停，回来接着放。
  function tune() {
    const doc = pane.ownerDocument
    const play = loud && musicOn() && !destroyed && !panel.hidden && view === 'table' && !doc.hidden && audio?.state === 'running'
    if (!play) {
      if (!song) return
      const { src, gain, from } = song
      const at = audio.currentTime
      song = null
      songFrom = (at - from) % musicLong
      gain.gain.setTargetAtTime(0, at, 0.12)
      src.stop(at + 0.6)
      return
    }
    if (song) return
    // 第一次开要算一会儿，算好再来一次。
    if (!songClip) {
      songClip = renderMusic(() => new Promise((done) => setTimeout(done))).then((wave) => {
        songClip = audio.createBuffer(1, wave.length, rate)
        songClip.copyToChannel(wave, 0)
        tune()
      }).catch(() => (songClip = null))
      return
    }
    if (songClip instanceof Promise) return
    const src = audio.createBufferSource()
    const gain = audio.createGain()
    const now = audio.currentTime
    src.buffer = songClip
    src.loop = true
    gain.gain.setValueAtTime(0, now)
    gain.gain.linearRampToValueAtTime(0.45, now + 1.5)
    src.connect(gain).connect(speaker)
    src.start(now, songFrom)
    song = { src, gain, from: now - songFrom }
  }
  let songFrom = 0
  pane.ownerDocument.addEventListener('visibilitychange', tune)
  function sound(name, wait = 0) {
    // 没醒就不排队，否则一醒过来会一起响。
    if (!loud || panel.hidden || audio?.state !== 'running') return
    const now = audio.currentTime
    if (now - (played.get(name) ?? -1) < 0.12) return
    played.set(name, now)
    if (!clips.has(name)) {
      const wave = renderSound(name)
      const clip = audio.createBuffer(1, wave.length, rate)
      clip.copyToChannel(wave, 0)
      clips.set(name, clip)
    }
    const src = audio.createBufferSource()
    src.buffer = clips.get(name)
    src.connect(speaker)
    src.start(now + (calm.matches ? 0 : wait))
  }
  // 桌上新出现的牌各有各的声音，同时出现好几张只响最要紧的一个。
  function cardSound(list) {
    const has = (test) => list.some(({ card, verdict }) => !verdict && test(card.name))
    if (has((name) => shaNames.includes(name))) return sound('sha', 0.2)
    if (has((name) => name === 'shan')) return sound('shan')
    sound(has((name) => tricks.includes(name)) ? 'trick' : 'card')
  }
  function drawSound() {
    el('sound').textContent = '♪'
    el('sound').title = loud ? '声音开着，点一下关掉' : '声音关着，点一下打开'
    el('sound').setAttribute('aria-label', '声音')
    el('sound').setAttribute('aria-pressed', loud)
  }
  el('sound').onclick = () => {
    loud = !loud
    store('duel-sound', { on: loud })
    drawSound()
    void Promise.resolve(wake()).then(() => sound('turn'))
    tune()
  }
  for (const type of ['pointerup', 'keydown']) panel.addEventListener(type, () => void wake())
  drawSound()
  // ---- 等人的房间。
  function seatRoom() {
    const f = net?.frame
    if (!f) return [node('p', '正在进桌…', 'hall-none')]
    const send = (body, item) => attempt(() => command(f.id, body), item)
    const host = f.host === f.seat && f.seat >= 0
    const mine = f.seats[f.seat]
    const mode = modeOf(f.options)
    const teams = mode === 'team'
    const sides = new Set(f.seats.filter(Boolean).map((seat) => seat.team || 0)).size
    const people = f.seats.map((seat, i) => {
      if (!seat) {
        const item = host ? button('＋ 电脑', () => send({ do: 'bot', seat: i }, item)) : button(mine ? '坐这里' : '坐下', () => (mine ? send({ do: 'sit', seat: i }, item) : attempt(() => command(f.id, { do: 'sit', seat: i, ...wishBody() }), item)))
        return h('div', { class: 'room-seat empty' }, node('span', '', 'duel-face'), node('b', '空位'), item)
      }
      const face = seat.want ? facePic({ role: seat.want, skin: seat.skin }) : seatFace(seat)
      const state = seat.bot ? '电脑' : !seat.online ? '离线' : i === f.host ? '房主' : seat.ready ? '已准备' : '未准备'
      const box = h('div', { class: 'room-seat' + (seat.ready ? ' ready' : '') + (i === f.seat ? ' me' : '') + (!seat.bot && !seat.online ? ' off' : '') }, face, node('b', seat.name), node('small', state + (seat.want ? ' · ' + seat.want : '')))
      if (teams) {
        // 自己的队自己换，电脑的队由房主换；别人的只能看。
        const can = i === f.seat || (host && seat.bot)
        const team = seat.team || 0
        const flag = can ? button(teamNames[team] + ' ⇄', () => send({ do: 'team', seat: i, team: (team + 1) % teamNames.length }, flag)) : node('span', teamNames[team])
        flag.className = 'room-team team-' + team
        if (can) flag.title = '点一下换队'
        box.append(flag)
      }
      if (host && i !== f.seat) {
        const item = button(seat.bot ? '撤掉' : '请出', () => (seat.bot ? send({ do: 'bot', seat: i }, item) : confirmBox('把 ' + seat.name + ' 请出这桌？', '请出', () => send({ do: 'kick', seat: i }))))
        item.className = 'quiet'
        box.append(item)
      }
      return box
    })
    const chips = (label, values, now, name, key) =>
      h('div', { class: 'room-row' }, node('span', label), ...values.map((value) => {
        const item = button(name(value), () => {
          store('duel-options', { ...f.options, [key]: value })
          return send({ do: 'options', options: { [key]: value } })
        })
        item.setAttribute('aria-pressed', value === now)
        item.disabled = !host
        return item
      }))
    const free = f.seats.filter((seat) => !seat).length
    const slow = f.seats.find((seat) => seat && !seat.bot && !seat.ready)
    const main = !mine
      ? null
      : host
        ? button(slow ? '等 ' + slow.name + ' 准备' : teams && !free && sides < 2 ? '先分成两队' : free ? '补 ' + free + ' 个电脑，开局' : '开局', () => attempt(async () => {
            if (free) await command(f.id, { do: 'bot', seat: 'all' })
            await command(f.id, { do: 'start' })
          }, main))
        : button(mine.ready ? '等一下，我还没好' : '准备', () => send({ do: 'ready', on: !mine.ready }, main))
    if (main) {
      main.className = host || !mine.ready ? 'primary big' : 'big'
      main.disabled = host && (!!slow || (teams && !free && sides < 2))
    }
    const want = mine && button('', () => setupRoom({ wish: true }))
    if (want) {
      want.className = 'room-want'
      want.append(mine.want ? facePic(mine.want) : node('span', '？', 'duel-face bot'), h('span', null, node('b', mine.want ? '想玩 ' + mine.want : '随机候选'), node('small', mine.want ? '选将时一定有这张，别人也点了就看手气' : '点这里可以点名想玩的武将')))
    }
    const call = mine && free > 0 && button('再喊一次群友', () => attempt(async () => { await command(f.id, { do: 'call' }); toast('已经在群里喊了', 'ok') }, call))
    const quit = button(mine ? '离开这桌' : '不看了', leaveTable)
    return [
      h('section', { class: 'room-people' }, ...people),
      !mine && node('p', free ? '你在旁观这桌。点空位就能加入。' : '这桌坐满了，你可以旁观。', 'hall-none'),
      want,
      h('section', { class: 'room-set' + (host ? '' : ' locked') },
        chips('玩法', Object.keys(modes), mode, (v) => modes[v], 'mode'),
        mode !== 'landlord' && chips('人数', [2, 3, 4, 5, 6, 7, 8], f.options.size, String, 'size'),
        node('p', noteOf(f.options)),
        chips('候选武将', [3, 5, 8], f.options.choices, (v) => v + ' 选 1', 'choices'),
        chips('强将', [false, true], !!f.options.strong, (v) => (v ? '开' : '关'), 'strong'),
        f.options.strong && node('p', strongNote),
        chips('出牌时间', ['fast', 'normal', 'slow'], f.options.pace, (v) => paceName[v], 'pace')),
      h('section', { class: 'room-go' },
        mine && node('p', host ? (free ? '还差 ' + free + ' 人。可以等群友来，也可以现在就开。' : '人齐了。') : mine.ready ? '坐好了，等 ' + f.seats[f.host]?.name + ' 开局。' : '准备好了就点一下。', 'room-say'),
        main, h('div', { class: 'room-row' }, call, button('怎么玩', () => openGuide('rules')), quit)),
      mine && node('p', '等人的时候可以收起牌桌去群里聊天，座位给你留着，开局会叫你。', 'hall-none'),
    ].filter(Boolean)
  }
  const strongNote = '每个人的候选里至少有一名强将：八名神将和势魏延。比普通武将强得多。'
  const rolesText = (size) => {
    const count = {}
    for (const name of identities[size]) count[name] = (count[name] || 0) + 1
    return Object.entries(count).map(([name, n]) => n + ' ' + name).join(' · ')
  }
  function leaveTable() {
    const f = net?.frame
    const go = async () => {
      if (f?.seat >= 0) await attempt(() => command(f.id, { do: 'leave' }))
      unplug()
      showHall()
    }
    if (f?.seat >= 0 && f.state === 'playing' && !hero()?.dead) return confirmBox('现在离开，这局会由电脑替你打完。没打完之前都能从大厅回来。', '离开', go)
    return go()
  }
  function confirmBox(text, yes, run) {
    el('sureText').textContent = text
    el('sureYes').textContent = yes
    el('sureYes').onclick = () => { el('sure').close(); void run() }
    el('sureNo').onclick = () => el('sure').close()
    el('sure').showModal()
  }
  function again() {
    el('over').close()
    // 别人已经先点了再来一局：直接坐好准备。
    if (net?.frame?.state === 'waiting') return net.frame.host === net.frame.seat ? undefined : attempt(() => command(net.id, { do: 'ready', on: true }))
    if (room.link.kind === 'solo') return playAlone(room.link.setup)
    return attempt(() => command(net.id, { do: 'again' }))
  }
  const ending = { 反贼获胜: '主公离场了。', 主忠获胜: '反贼和内奸都离场了。', 内奸获胜: '内奸活到了最后。', 地主获胜: '两个农民都离场了。', 农民获胜: '地主离场了。' }
  // 终局：身份和武将都亮出来。
  function showResult() {
    if (!room?.ended || panel.hidden || el('over').open) return
    const me_ = hero()
    const won = room.result.winners
    el('overTitle').textContent = room.result.text
    el('overText').textContent = me_ ? (ending[room.result.text] || '') + (won.includes(me_.playerid) ? '你赢了这局' : '你输了这局') + (me_.identity ? '，身份是' + me_.identity : '') : ending[room.result.text] || '旁观结束'
    el('overList').replaceChildren(...room.players.map((p) => {
      const item = h('div', { class: 'over-row' + (won.includes(p.playerid) ? ' won' : '') }, facePic(p), h('span', null, node('b', p.role), node('small', p.name + (p === me_ ? '（你）' : ''))), p.identity && node('em', p.identity), node('strong', won.includes(p.playerid) ? '胜' : p.quitting ? '投降' : '负'))
      return item
    }))
    el('overAgain').hidden = !me_
    el('over').showModal()
  }
  el('overAgain').onclick = again
  el('overHall').onclick = () => { el('over').close(); goHall() }
  el('overLook').onclick = () => el('over').close()
  function goHall() {
    if (view === 'table' && room?.link.kind === 'solo') {
      if (room.ended) solo = null
      return showHall()
    }
    if (net?.frame?.state === 'playing' && net.frame.seat >= 0 && !hero()?.dead) return leaveTable()
    if (net) return leaveTable()
    showHall()
  }
  el('toHall').onclick = goHall
  function openMenu() {
    const items = []
    const { link } = room || {}
    const me_ = hero()
    const live = me_ && !me_.dead && !room.ended
    const add = (label, run) => items.push(button(label, () => { el('menu').close(); run() }))
    if (live && room.phase === 'play' && !me_.quitting) {
      add(me_.auto ? '自己来，不要托管' : '托管，让电脑替我打', () => link.auto(!me_.auto))
      add('投降', () => confirmBox('投降后你会在这个回合结束时离场，算输。' + (me_.identity === '主公' ? '你是主公，离场后这局直接结束。' : ''), '投降', () => attempt(async () => link.quit())))
    }
    if (me_) add('新手助手：' + (coachOn() ? '开着，点一下关掉' : '关着，点一下打开，轮到你时告诉你出什么'), () => setCoach(!coachOn()))
    if (me_)
      add(askFirst() ? '奸雄、英姿这类技能：每次先问我，点一下改成自动' : '奸雄、英姿这类技能：自动发动，点一下改成每次先问我', () => {
        store('duel-ask', { on: !askFirst() })
        syncAsk()
        toast(askFirst() ? '之后这类技能发动前都会先问你' : '之后这类技能会自动发动')
      })
    add('背景音乐：' + (loud && musicOn() ? '开' : '关') + '，点一下' + (loud && musicOn() ? '关掉' : '打开'), () => {
      const on = !(loud && musicOn())
      store('duel-music', { on })
      if (on && !loud) {
        loud = true
        store('duel-sound', { on: true })
        drawSound()
      }
      void wake()
      tune()
    })
    add('外观：换牌桌背景和卡背', openLooks)
    add('怎么玩', () => openGuide('rules'))
    if (link?.kind === 'solo') {
      add('电脑出牌：' + (quick.on ? '快' : '正常') + '，点一下切换', () => (quick.on = !quick.on))
      add('重新开一桌', () => setupRoom(link.setup))
    }
    if (Object.keys(recall('duel-seen', {})).length) add('重新看一遍新手提示', () => { store('duel-seen', {}); render() })
    if (net?.frame && link?.kind === 'online') el('rooms').dataset.note = net.frame.watching ? net.frame.watching + ' 人在旁观' : ''
    else delete el('rooms').dataset.note
    add(link?.kind === 'online' ? (net?.frame?.seat >= 0 ? '离开这桌' : '不看了') : '回大厅', goHall)
    el('rooms').replaceChildren(...items)
    el('menu').showModal()
  }
  function openGuide(tab) {
    showAtlas(tab)
    el('guide').showModal()
  }
  // ---- 选牌、选将的弹窗。时间照样在走，显示在标题旁边。
  function closeChoice() {
    if (!showChoice) return
    showChoice = false
    clearTimeout(autoSend)
    el('choice').querySelector('.pulled')?.remove()
    el('choice').classList.remove('pulling', 'out')
    if (el('choice').open) el('choice').close()
  }
  let autoSend
  function holdOn() {
    clearTimeout(autoSend)
    el('confirm').classList.remove('counting')
  }
  // 弹窗里的牌都能拖。over 每次移动都问一声，返回松手会怎样；drop 返回真值表示已经收下，否则弹回原位。
  function pullable(item, { over, drop }) {
    const dialog = el('choice')
    let from = null
    let ghost = null
    item.ondragstart = () => false
    item.onpointerdown = (event) => {
      if (event.button || from) return
      holdOn()
      from = { x: event.clientX, y: event.clientY, id: event.pointerId }
      // 牌会在两摞之间换位置，所以由弹窗来跟手指，不靠牌自己。
      dialog.addEventListener('pointermove', move)
      for (const type of ends) dialog.addEventListener(type, end)
    }
    const ends = ['pointerup', 'pointercancel', 'lostpointercapture']
    const move = (event) => {
      if (event.pointerId !== from?.id) return
      const dx = event.clientX - from.x
      const dy = event.clientY - from.y
      if (!ghost) {
        if (Math.hypot(dx, dy) < 6) return
        const r = item.getBoundingClientRect()
        ghost = item.cloneNode(true)
        ghost.classList.add('pulled')
        Object.assign(ghost.style, { left: r.left + 'px', top: r.top + 'px' })
        dialog.append(ghost)
        item.classList.add('dragging')
        dialog.classList.add('pulling')
        dialog.setPointerCapture(from.id)
      }
      ghost.style.transform = `translate(${dx}px,${dy}px) scale(1.1) rotate(${Math.max(-8, Math.min(8, dx / 14))}deg)`
      ghost.dataset.say = over(event, item) || ''
    }
    const end = (event) => {
      // 转交捕获权时子元素会冒泡一次失去捕获，不算松手。
      if (event.pointerId !== from?.id || (event.type === 'lostpointercapture' && event.target !== dialog)) return
      from = null
      dialog.removeEventListener('pointermove', move)
      for (const type of ends) dialog.removeEventListener(type, end)
      if (!ghost) return
      const held = ghost
      ghost = null
      dragEnded = performance.now()
      dialog.classList.remove('pulling', 'out')
      const done = () => {
        held.remove()
        item.classList.remove('dragging')
      }
      if (event.type === 'pointerup' && drop(event, item)) return done()
      held.dataset.say = ''
      const a = held.getBoundingClientRect()
      const b = item.getBoundingClientRect()
      const back = animate(held, [{ translate: '0 0' }, { translate: b.x + b.width / 2 - a.x - a.width / 2 + 'px ' + (b.y + b.height / 2 - a.y - a.height / 2) + 'px' }], 200)
      if (back) back.finished.then(done, done)
      else done()
    }
  }
  function openChoice(pending, verb) {
    const dialog = el('choice')
    const confirm = el('confirm')
    el('pool').replaceChildren()
    el('choiceNote').hidden = true
    confirm.disabled = true
    confirm.hidden = false
    confirm.textContent = verb
    el('choiceSkip').hidden = !pending.skip
    el('choiceSkip').textContent = pending.skip || ''
    el('choiceSkip').onclick = () => finish(null)
    holdOn()
    dialog.oncancel = (e) => e.preventDefault()
    // 浏览器会在连按 Esc 或返回手势时越过 cancel 直接关窗，未选牌就重新打开。
    dialog.onclose = () => {
      if (showChoice && !panel.hidden && !dialog.open) dialog.showModal()
    }
    dialog.classList.toggle('heroes', pending.kind === 'hero')
    // 弹窗开在牌桌上，不开在整个网页中间。
    const { left, width } = panel.getBoundingClientRect()
    dialog.style.left = width ? 2 * left + width - innerWidth + 'px' : ''
    showChoice = true
    const finish = (value) => {
      if (room.pending !== pending) return
      closeChoice()
      answer(value)
    }
    return {
      finish,
      // quick：点一下抬起，过一会儿自己交出去，中间可以改；再点一下马上交。
      take(option, label, value, quick) {
        if (quick && option.classList.contains('picked')) return finish(value)
        el('pool').querySelector('.picked')?.classList.remove('picked')
        option.classList.add('picked')
        holdOn()
        if (quick) {
          void confirm.offsetWidth
          confirm.classList.add('counting')
          autoSend = setTimeout(finish, 1000, value)
        }
        confirm.disabled = false
        confirm.textContent = label
        confirm.onclick = () => finish(value)
      },
    }
  }
  function pickCard(pending) {
    const { groups, verb } = pending
    const box = openChoice(pending, groups.some(([, list]) => list[0]?.info) ? '请选择一个技能' : '请选择一张牌')
    el('prompt').textContent = pending.label
    const pool = el('pool')
    let index = 0
    for (const [zone, list, hidden] of groups) {
      if (!list.length) continue
      pool.append(node('h4', zone + (list[0].info ? ' 张' : ' · ' + list.length + ' 张')))
      list.forEach((card, i) => {
        const at = index++
        const label = hidden ? '手牌 ' + (i + 1) : card.info ? card.role + ' · ' + card.name : names[kindOf(card)]
        const option = button('', () => box.take(option, verb + '「' + label + '」', at, !card.info))
        if (!card.info)
          pullable(option, {
            over: (event) => {
              const out = outside(event)
              el('choice').classList.toggle('out', out)
              return out ? '松手' + verb : ''
            },
            drop: (event) => outside(event) && (box.finish(at), true),
          })
        if (hidden) {
          option.className = 'back'
          option.append(node('span', label))
        } else if (card.info) {
          option.className = 'morph'
          option.append(facePic(card.role), node('b', card.name), node('small', card.info))
        } else option.append(cardFace(card))
        pool.append(option)
      })
    }
    for (const { card, by } of (verb === '获得' && room.spread) || []) {
      if (!by) continue
      const gone = node('span', '', 'taken')
      gone.append(cardFace(card), node('small', who(by)))
      pool.append(gone)
    }
    // 没有能选的牌时只剩「看完了」。
    const idle = !groups.some(([, list]) => list.length)
    el('confirm').hidden = idle
    el('choiceNote').hidden = idle || groups.some(([, list]) => list[0]?.info)
    el('choiceNote').textContent = '把牌拖出去松手，或点一下'
    // 只给看、不能选的牌。
    for (const [zone, list] of pending.looks || []) {
      pool.append(node('h4', zone + ' · ' + list.length + ' 张'))
      for (const card of list) {
        const shown = node('span', '', 'only-look')
        shown.append(cardFace(card))
        pool.append(shown)
      }
    }
    if (!panel.hidden) el('choice').showModal()
  }
  function outside({ clientX: x, clientY: y }) {
    const r = el('choice').getBoundingClientRect()
    return x < r.left + 8 || x > r.right - 8 || y < r.top + 8 || y > r.bottom - 8
  }
  // 观星和七星：上下两摞，拖着排，或点一下换到另一摞。
  function sortCards(pending) {
    const box = openChoice(pending, '就这样放')
    const pool = el('pool')
    el('prompt').textContent = pending.label
    el('choiceNote').hidden = false
    el('choiceNote').textContent = '拖着排，或点一下换到另一摞'
    const cardAt = new Map()
    const { keep } = pending
    // 七星换牌时，留下的星张数不能变。
    const count = () => {
      if (keep === undefined) return
      const n = top.children.length
      el('confirm').disabled = n !== keep
      el('confirm').textContent = n === keep ? '就这样换' : n > keep ? '星多了 ' + (n - keep) + ' 张' : '星还差 ' + (keep - n) + ' 张'
    }
    const [top, rest] = (pending.piles || ['牌堆顶 · 左边的先摸到', '牌堆底']).map((title) => {
      const row = node('div', '', 'duel-pile')
      pool.append(node('h4', title), row)
      return row
    })
    for (const card of pending.choices) {
      const item = button('', () => {
        ;(item.parentNode === top ? rest : top).append(item)
        count()
      })
      item.append(cardFace(card))
      cardAt.set(item, card)
      pullable(item, {
        over: ({ clientX: x, clientY: y }) => {
          const row = y > rest.previousSibling.getBoundingClientRect().top ? rest : top
          const next = [...row.children].find((other) => {
            const r = other.getBoundingClientRect()
            return other !== item && y < r.bottom && x < r.left + r.width / 2
          }) || null
          if (item.parentNode !== row || (item.nextSibling !== next && next !== item)) row.insertBefore(item, next)
        },
        drop: () => (count(), false),
      })
      ;(top.children.length < (keep ?? Infinity) ? top : rest).append(item)
    }
    el('confirm').disabled = false
    count()
    el('confirm').onclick = () => box.finish({ cards: [...top.children, ...rest.children].map((item) => cardAt.get(item)), top: top.children.length })
    if (!panel.hidden) el('choice').showModal()
  }
  // 技能简单、不用看时机的武将，选将时标出来。
  const easy = new Set(['张飞', '关羽', '赵云', '马超', '黄忠', '吕布', '许褚', '周瑜', '孙权', '黄月英', '甘宁', '华佗', '曹操'])
  function pickHero(pending) {
    const box = openChoice(pending, '点一名武将')
    const me_ = hero()
    const lord = room.players.find((p) => p.identity === '主公')
    el('prompt').textContent = me_.identity ? '你是' + me_.identity : '选一名武将'
    el('choiceNote').hidden = !me_.identity
    el('choiceNote').textContent = me_.identity ? goals[me_.identity] + (lord && lord !== me_ && lord.role ? '。主公 ' + lord.name + ' 选了 ' : '') : ''
    if (me_.identity && lord && lord !== me_ && lord.role) el('choiceNote').append(withHero(node('b', lord.role), lord.role))
    if (!recall('duel-seen', {}).hero) {
      el('choiceNote').hidden = false
      el('choiceNote').append(node('em', lessons.hero))
    }
    // 第一次玩的人先看到好上手的。
    const order = pending.choices.map((role, i) => [role, i])
    if (!recall('duel-seen', {}).hero) order.sort(([a], [b]) => easy.has(b) - easy.has(a))
    order.forEach(([role, i]) => {
      const info = heroByName(role)
      const option = button('', () => box.take(option, '就用 ' + role, i))
      option.className = 'pick-hero'
      const art = node('span', '', 'pick-art')
      art.append(crop(role, 2, 9), node('b', role))
      const text = node('span', '', 'pick-text')
      text.append(node('small', info.group + ' · ' + info.hp + ' 体力' + (me_.identity === '主公' && room.players.length > 4 ? '，主公再加 1' : me_.identity === '地主' ? '，地主再加 1' : '')))
      if (easy.has(role)) text.append(node('em', '好上手'))
      for (const skill of info.skills) {
        const line = node('p')
        const idle = lordSkills.has(skill.name) && me_.identity !== '主公'
        line.append(node('b', skill.name), idle ? '主公才有的技能' : skill.info)
        text.append(line)
      }
      option.append(art, text)
      el('pool').append(option)
    })
    if (!panel.hidden) el('choice').showModal()
  }
  // 单机开局的设置。wish 为真时只点名想玩的武将，联机入座后用。
  function setupRoom({ identity = true, mode = '', size = 5, role = '随机', picked = [], strong = false, wish: only = false } = {}) {
    if (only) strong = !!net?.frame?.options.strong
    // 单机不分队：和电脑没法商量。
    if (mode !== 'landlord') mode = ''
    const castOf = () => (mode ? ['地主', '农民'] : identities[size])
    if (el('menu').open) el('menu').close()
    const chosen = Array.from({ length: 8 }, (_, i) => (heroByName(picked[i]) ? picked[i] : '随机'))
    if (only) chosen[0] = wish() || '随机'
    const allowed = (name) => strong || !heroByName(name)?.strong
    const trim = () => chosen.forEach((name, i) => { if (!allowed(name)) chosen[i] = '随机' })
    trim()
    let seat = 0
    let pack = heroByName(chosen[0])?.pack || '标准'
    const pill = (label, on, action) => {
      const item = button(label, action)
      item.setAttribute('aria-pressed', on)
      return item
    }
    const draw = () => {
      el('soloPick').hidden = only
      el('identityPick').hidden = !identity && !mode
      const row = (label, ...items) => h('div', { class: 'room-row' }, node('span', label), ...items)
      el('modes').replaceChildren(
        row('玩法',
          pill('身份场', identity, () => { identity = true; mode = ''; role = '随机'; draw() }),
          pill('混战', !identity && !mode, () => { identity = false; mode = ''; role = '随机'; draw() }),
          pill('斗D主', !!mode, () => { identity = false; mode = 'landlord'; size = 3; seat = Math.min(seat, 2); role = '随机'; draw() })),
        ...(mode ? [] : [row('人数', ...[2, 3, 4, 5, 6, 7, 8].map((n) => pill(String(n), size === n, () => { size = n; seat = Math.min(seat, n - 1); if (!identities[n].includes(role)) role = '随机'; draw() })))]),
        row('强将', ...[false, true].map((on) => pill(on ? '开' : '关', strong === on, () => { strong = on; trim(); pack = on ? '强将' : pack === '强将' ? '标准' : pack; draw() }))),
        ...(strong ? [node('p', strongNote)] : []),
        ...(identity || mode ? [node('p', mode ? noteOf({ mode }) : rolesText(size))] : []),
      )
      el('rolesList').replaceChildren(
        ...['随机', ...new Set(castOf())].map((name) => pill(name, role === name, () => { role = name; draw() })),
      )
      el('seatPick').replaceChildren(
        ...seats.slice(0, size).map((name, i) => {
          const item = pill(i ? name : '你', seat === i, () => { seat = i; draw() })
          item.append(node('small', chosen[i] === '随机' && !i ? '选将时定' : chosen[i]))
          return item
        }),
      )
      el('heroPacks').replaceChildren(...packs.filter((name) => strong || name !== '强将').map((name) => pill(name, pack === name, () => { pack = name; draw() })))
      const pool = atlas.filter((info) => info.pack === pack)
      const choose = (name) => { chosen[seat] = name; draw() }
      const current = heroByName(chosen[seat])
      el('heroArt').replaceChildren(...(current ? [artButton(current.name, draw)] : []))
      el('heroDetail').textContent = current
        ? current.name + ' · ' + current.hp + ' 体力\n' + current.skills.map((skill) => skill.name + '：' + skill.info).join('\n')
        : only || !seat ? '开局时从几张候选里选一名' : '从 ' + playable.filter((info) => allowed(info.name)).length + ' 名武将里随机抽一名'
      const taken = only ? [] : chosen.slice(0, size)
      el('generals').replaceChildren(
        pill('随机', !current, () => choose('随机')),
        ...pool.map((info) => {
          const item = pill(info.name, chosen[seat] === info.name, () => choose(info.name))
          item.prepend(facePic(info.name), node('b', info.group, 'duel-group ' + info.group))
          item.append(node('small', playable.includes(info) ? info.skills.map((skill) => skill.name).join(' ') : '技能未开放'))
          withHero(item, info.name)
          item.disabled = !playable.includes(info) || (taken.includes(info.name) && chosen[seat] !== info.name)
          return item
        }),
      )
    }
    el('setupTitle').textContent = only ? '想玩谁' : '和电脑打一局'
    el('start').textContent = only ? '就这样' : '开始'
    draw()
    el('start').onclick = () => {
      el('roles').close()
      if (!only) {
        hallWatch?.stop()
        return playAlone({ identity, mode, size, role: identity || mode ? role : '随机', picked: chosen.slice(0, size), strong })
      }
      store('duel-want', { want: chosen[0] === '随机' ? '' : chosen[0] })
      if (net) void attempt(() => command(net.id, { do: 'want', ...wishBody() }))
    }
    if (!el('roles').open) el('roles').showModal()
  }
  function showSeat(p) {
    const lines = p.skills.map(
      (skill) => skill.name + (lordSkills.has(skill.name) && p.identity !== '主公' ? '（非主公，不生效）' : '') + '：' + skill.info,
    )
    if (!lines.length) lines.push('没有技能')
    for (const card of equipment(p))
      lines.push('装备【' + face(card) + ' ' + names[card.name] + '】' + help[card.name])
    for (const card of p.judge) lines.push('判定区【' + names[kindOf(card)] + '】' + help[kindOf(card)])
    for (const [text] of states(p)) lines.push('状态：' + text)
    el('seatTitle').textContent = p.name + ' · ' + p.role
    artBoard(el('seatArt'), p)
    el('seatInfo').replaceChildren(
      node('p', p.group + ' · 体力 ' + Math.max(0, p.hp) + '/' + p.maxHp + ' · 手牌 ' + p.hand.length + ' 张' +
        (!hero() || p === hero() || p.dead ? '' : ' · 你到对方的距离 ' + distanceTo(hero(), p))),
      ...lines.map((line) => node('p', line)),
    )
    el('seat').showModal()
  }
  // 座位上要让人一眼看到的状态：全称和缩写。
  function states(p) {
    return [
      p.marks.nu && ['暴怒 ' + p.marks.nu + ' 枚', '怒' + p.marks.nu],
      p.marks.ren && ['忍 ' + p.marks.ren + ' 枚', '忍' + p.marks.ren],
      p.marks.yan && ['梦魇 ' + p.marks.yan + ' 枚，神关羽阵亡时会从最多的人里选一个判定', '魇' + p.marks.yan],
      p.stars.length && ['有 ' + p.stars.length + ' 张星' + (p === hero() ? '：' + p.stars.map((card) => face(card) + names[card.name]).join('、') : ''), '星' + p.stars.length],
      p.fog.length && ['大雾：只有雷电伤害有效', '雾'],
      p.gale.length && ['狂风：受到的火焰伤害 +' + p.gale.length, '风'],
      p.stripped && ['防具在这个回合无效', '破防'],
      p.sure && ['壮誓：接下来 ' + p.sure + ' 张牌无距离限制、不能被响应', '必中' + p.sure],
      p.loose && ['壮誓：接下来 ' + p.loose + ' 张牌不计次数', '多出' + p.loose],
      p.linked && ['铁索横置，受到属性伤害会传导', '连'],
      p.facedown && ['武将牌翻面，下个回合跳过', '翻面'],
      p.drunk && ['喝了酒，下一张杀伤害 +1', '酒'],
      p.luoyi && ['裸衣，杀和决斗伤害 +1', '裸衣'],
      p.tianyi === 'win' && ['天义拼点赢', '天义'],
      p.cargo.length && ['木牛流马下有 ' + p.cargo.length + ' 张牌', '牛' + p.cargo.length],
      p.fields.length && ['有 ' + p.fields.length + ' 张田', '田' + p.fields.length],
      p.morph && ['化身为 ' + p.morph.role + '，共 ' + p.masks.length + ' 张化身牌' + (p === hero() ? '：' + p.masks.join('、') : ''), '化' + p.masks.length],
      p.wounds.length && ['不屈的创：' + p.wounds.map(face).join(' '), '创' + p.wounds.length],
    ].filter(Boolean)
  }
  function resetChoice() {
    if (!room) return
    room.selected = room.target = room.inspect = null
    room.picking = false
  }
  function node(tag, text = '', className = '') {
    // 用 h() 建节点，聊天弹成小窗时才会落在同一个窗口里。
    const item = h(tag)
    item.textContent = text
    item.className = className
    return item
  }
  function button(label, action) {
    const item = node('button', label)
    item.type = 'button'
    item.onclick = action
    return item
  }
  // 装备和延时锦囊直接写字：武器写攻击范围，坐骑写加减，不用图标让人猜。
  const brief = {
    zhuge: '连弩', qinggang: '青釭', cixiong: '雌雄', hanbing: '寒冰', guding: '古锭', qinglong: '青龙', zhangba: '蛇矛', guanshi: '贯石',
    zhuque: '羽扇', fangtian: '方天', qilin: '麒麟', bagua: '八卦', renwang: '仁王', tengjia: '藤甲', baiyin: '白银', muniu: '木牛',
  }
  const marks = { muniu: '宝', lebu: '乐', bingliang: '兵', shandian: '电' }
  for (const [name, slot] of Object.entries(slots))
    marks[name] ||= { weapon: String(weaponRange[name]), armor: '防', defense: '+1', offense: '-1' }[slot]
  // 每种牌的代表图：牌堆里的第一张。
  const prints = {}
  deck.forEach(([, , name], i) => (prints[name] ||= cards[i + 1]))
  // 实体牌用自己那张图；没有编号，或被当成别的牌用时，用那种牌的代表图。
  function print(card, shown = kindOf(card)) {
    const img = node('img')
    img.draggable = false
    img.alt = ''
    img.decoding = 'async'
    img.src = '/chat-duel/cards/' + ((shown === card.name && cards[card.no]) || prints[shown]) + '.webp'
    img.onerror = () => img.replaceWith(node('i', names[shown][0], 'duel-fallback'))
    return img
  }
  const sortOf = (name) => (name in slots ? 'gear' : isTrick({ name }) ? 'trick' : 'basic')
  // 聊天里的小牌：底色分基本、锦囊、装备，旁边写着花色和牌名。
  function stamp(card) {
    const shown = kindOf(card)
    const item = node('span', '', 'stamp ' + sortOf(shown) + ' ' + shown)
    item.append(node('small', face(card), card.suit ? color(card) : ''), print(card), node('b', names[shown]))
    return item
  }
  function cardFace(card) {
    // 蛊惑扣着的牌：只看得到他声明了什么。
    if (card.masked) {
      const back = node('span', '', 'duel-card masked')
      back.append(node('small', '声明'), node('b', names[card.name]), node('i', '？'))
      return back
    }
    const shown = kindOf(card)
    const item = node('span', '', 'duel-card ' + sortOf(shown) + ' ' + shown)
    const corner = node('span', '', 'corner')
    const name = node('b', names[shown])
    name.style.setProperty('--n', [0, 34, 28, 23, 18][names[shown].length] || 14.5)
    corner.append(node('small', face(card), card.suit ? color(card) : ''), name)
    item.append(corner, print(card))
    // 装备在右上角写明攻击范围、防具或坐骑加减。
    if (shown in slots) item.append(node('i', marks[shown], 'rank ' + slots[shown]))
    return item
  }
  function hearts(p, hp = p.hp) {
    const now = Math.max(0, hp)
    return p.maxHp > 6 ? '♥ ' + now + '/' + p.maxHp : '♥'.repeat(now) + '♡'.repeat(Math.max(0, p.maxHp - now))
  }
  function messageView(msg) {
    // 摸牌、扣血这类座位上已经看得到的事，收起时不重复显示。
    if (!msg.from)
      return node(
        'div',
        msg.text,
        /摸了|弃置|受到|回复|失去|将【|^第/.test(msg.text) ? 'duel-note minor' : 'duel-note',
      )
    if (msg.guest) return guestView(msg)
    const player = msg.from
    const mine = player === hero()
    const face = facePic(player)
    face.title = player.role
    const name = button(player.name, () => mention(player))
    name.className = 'cm-name'
    name.title = '@' + player.name
    if (player.name.length > 8) name.classList.add('long')
    const body = node(
      'div',
      msg.text || '',
      msg.card ? 'cm-text stk-only' : 'cm-text',
    )
    if (msg.card) {
      body.append(stamp(msg.card))
      const targets = msg.targets.filter((target) => target !== player)
      if (targets.length)
        body.append(
          node(
            'div',
            targets.length > 3 ? '@所有人' : targets.map((target) => '@' + target.name).join(' '),
            'duel-aim',
          ),
        )
    }
    return h(
      'div',
      { class: 'cm-msg' + (mine ? ' mine' : '') },
      h('div', { class: 'cm-side' }, face),
      h(
        'div',
        { class: 'cm-main' },
        h(
          'div',
          { class: 'cm-head' },
          name,
          node('span', '♥ ' + Math.max(0, msg.hp ?? player.hp) + '/' + player.maxHp, 'duel-tag'),
        ),
        body,
      ),
    )
  }
  // 牌现在为什么不能用。能用时返回空字符串。
  function blocked(card) {
    const { pending } = room
    if (room.ended) return '本桌已结束'
    if (pending) {
      if (pending.gift?.includes(card)) return ''
      if (pending.kind !== 'cards') return '先回答上面的问题'
      if (pending.choices.includes(card)) return ''
      return pending.respond ? '现在只能打出【' + names[pending.respond] + '】' : '这张牌现在不能选'
    }
    if (!hero()) return '你在旁观'
    if (room.busy || !room.playPhase) return '还没轮到你'
    if (uses(hero(), card).length || canRecast(card)) return ''
    if (isSha(card)) {
      if (hero().tianyi === 'lose') return '「天义」没赢，本回合不能出【杀】'
      return hero().attacks >= shaLimit(hero()) ? '这回合已经出过【杀】了' : '没有够得着的对手'
    }
    switch (card.name) {
      case 'shan':
        return '【闪】要等别人对你出【杀】时才能打出'
      case 'wuxie':
        return '【无懈可击】要等锦囊生效前才能打出'
      case 'tao':
        return '体力已满，【桃】先留着'
      case 'jiu':
        return '每回合只能喝一次【酒】'
      case 'shandian':
        return '你的判定区已经有【闪电】了'
      case 'taoyuan':
        return '现在没有人受伤，【桃园结义】先留着'
      case 'jiedao':
        return '没有人拿着武器，【借刀杀人】先留着'
      default:
        return '【' + names[card.name] + '】现在没有可用的目标'
    }
  }
  function canRecast(card) {
    return handOf(hero()).includes(card) && forms(hero(), card).some((form) => form.name === 'tiesuo')
  }
  let notice = ''
  let noticeTimer
  function warn(text, card) {
    notice = text
    clearTimeout(noticeTimer)
    noticeTimer = setTimeout(() => {
      notice = ''
      if (!destroyed && !panel.hidden) controls()
    }, 2400)
    controls()
    animate(
      card ? cardEls.get(card) : el('hint'),
      [0, -7, 6, -4, 2, 0].map((x) => ({ transform: `translateX(${x}px)` })),
      320,
      { easing: 'linear' },
    )
  }
  function pick(card, name) {
    resetChoice()
    notice = ''
    const plays = uses(hero(), card)
    room.inspect = card
    room.selected = plays.find((play) => play.name === name) || plays[0] || null
  }
  function select(card) {
    const reason = blocked(card)
    if (reason) {
      if (!room.pending && !room.busy) resetChoice()
      render()
      return warn(reason, card)
    }
    const { pending } = room
    if (pending) {
      if (pending.gift) return warn('拖到一个人身上，或直接点他的头像', card)
      if (pending.max === 1 && pending.min === 1) return answer([card])
      toggle(card)
    } else if (room.inspect === card) resetChoice()
    else pick(card)
    render()
  }
  // 多选时点一下选中，再点一下取消。
  function toggle(card, on = !room.pending.picked.includes(card)) {
    const { pending } = room
    const rest = pending.picked.filter((c) => c !== card)
    if (on && rest.length >= pending.max) return warn('最多选 ' + pending.max + ' 张', card)
    pending.picked = on ? [...rest, card] : rest
  }
  function canAim(p) {
    const { selected, pending } = room
    if (pending) return pending.kind === 'players' && pending.choices.includes(p)
    if (!hero()) return false
    return targeted.includes(selected?.name) && canTarget(hero(), selected, p)
  }
  function isAiming() {
    return room.pending ? room.pending.kind === 'players' : !room.busy && targeted.includes(room.selected?.name)
  }
  function aims() {
    return room.players.filter(canAim)
  }
  function choose(p) {
    if (!canAim(p)) return
    if (room.pending) answer(p)
    else play(p)
  }
  function play(target = null) {
    const { selected } = room
    if (!selected || !legal(hero(), selected)) return
    if (targeted.includes(selected.name) && !(target && canTarget(hero(), selected, target))) return
    submit({ id: room.playId, card: room.inspect.no, name: selected.name, target: target?.playerid })
  }
  function mention(p) {
    room.draft += '@' + p.name + ' '
    room.picking = false
    toggleLog(true)
    render()
    el('draft').focus({ preventScroll: true })
  }
  // ---- 武将原画。清单里每张图是 [画的是谁, 文件名, 脸的横向位置, 纵向位置, 脸占图宽的比例]。
  // 图都是 2:3 竖版，按脸的位置裁；没有原画的武将用势力色和名字顶上。
  const worn = (() => {
    try {
      return JSON.parse(localStorage.getItem('duel-skin')) || {}
    } catch {
      return {}
    }
  })()
  const loaded = new Set()
  const roleOf = (who) => (typeof who === 'string' ? who : who.role)
  // 按武将记住自己选的卡面，谁用这名武将都换成它，只影响这台设备。没选过时，别人用别人选的那张。
  // 强将没有自己的原画时，先借普通版的。
  const skinsOf = (role) => skins[role] || skins[heroByName(role)?.base]
  function skinOf(who) {
    const role = roleOf(who)
    const list = skinsOf(role)
    if (typeof who !== 'string' && who !== hero()) {
      const mine = [].concat(worn[role] || [])[1]
      return list?.find((skin) => skin[1] === mine) || list?.find((skin) => skin[1] === who.skin) || list?.[0]
    }
    // 选过的那张被撤下时，先找同一个人的，再退回第一张。没选过就先用自己报名的那张。
    const [by, file] = [].concat(worn[role] || [])
    return list?.find((skin) => skin[1] === file) || list?.find((skin) => skin[0] === (by || myName)) || list?.[0]
  }
  // 卡面品质：只加质感，不影响强弱。清单里按图片编号写了的听清单的；没写时默认那张高一档，主公武将再高一档。
  function gradeOf(role, skin) {
    const info = heroByName(role)
    const grade = grades[skin[1]] || (info?.strong ? '传说' : skins[role]?.[0] !== skin ? '普通' : info?.lord ? '史诗' : '稀有')
    return grade in foils ? grade : ''
  }
  const foils = { 稀有: 'rare', 史诗: 'epic', 传说: 'legend' }
  function foil(role, skin) {
    const grade = gradeOf(role, skin)
    return grade && node('i', '', 'foil ' + foils[grade])
  }
  // 大图跟着手指或鼠标反光，松开后自己慢慢晃。
  function shine(card) {
    if (calm.matches) return
    const move = ({ clientX, clientY }) => {
      const box = card.parentNode.getBoundingClientRect()
      const x = Math.max(-1, Math.min(1, ((clientX - box.left) / box.width) * 2 - 1))
      const y = Math.max(-1, Math.min(1, ((clientY - box.top) / box.height) * 2 - 1))
      card.classList.add('held')
      card.style.setProperty('--x', x.toFixed(3))
      card.style.setProperty('--y', y.toFixed(3))
    }
    const rest = () => {
      card.classList.remove('held')
      card.style.removeProperty('--x')
      card.style.removeProperty('--y')
    }
    card.onpointermove = move
    for (const type of ['pointerleave', 'pointercancel', 'pointerup']) card.addEventListener(type, rest)
  }
  // 自己报名的那名武将。
  const myHero = () => Object.keys(skins).find((role) => playable.some((info) => info.name === role) && skins[role].some((skin) => skin[0] === myName)) || ''
  const artUrl = (skin, face = '') => '/chat-duel/heroes/' + skin[1] + face + '.webp'
  function preload(who) {
    const skin = skinOf(who)
    if (!skin || loaded.has(skin[1])) return
    const img = new Image()
    img.onload = () => loaded.add(skin[1])
    img.src = artUrl(skin)
  }
  function blank(who, className) {
    const role = roleOf(who) || '？'
    const item = node('span', '', className + ' plain ' + (heroByName(role)?.group || '群'))
    item.append(node('i', [...role][0]))
    return item
  }
  function facePic(who) {
    const skin = skinOf(who)
    if (!skin) return blank(who, 'duel-face')
    const item = node('span', '', 'duel-face')
    item.style.backgroundImage = `url("${artUrl(skin, '-face')}")`
    return item
  }
  // shape 是框的高除以宽，zoom 越大露出的身体越多，high 是脸在框里的高度。
  function crop(who, shape, zoom, high = 0.4) {
    const skin = skinOf(who)
    if (!skin) return blank(who, 'duel-art')
    const [, , x = 0.5, y = 0.28, size = 0.42] = skin
    const wide = Math.min(1, size * zoom, 1.5 / shape)
    const tall = (wide * shape) / 1.5
    const place = (at, part, anchor) => (part > 0.999 ? 50 : Math.max(0, Math.min(1, (at - part * anchor) / (1 - part))) * 100)
    const item = node('span', '', 'duel-art')
    item.style.backgroundImage = `url("${artUrl(skin)}")`
    item.style.backgroundSize = 100 / wide + '% auto'
    item.style.backgroundPosition = place(x, wide, 0.5) + '% ' + place(y, tall, high) + '%'
    item.append(foil(roleOf(who), skin) || '')
    return item
  }
  // 座位每次刷新都会重建内容，图只在换人或换卡面时才重做，免得闪。
  const seatArts = new WeakMap()
  function seatArt(p, mine) {
    const short = panel.classList.contains('short')
    const small = short || room.players.length > 5
    const key = p.role + (skinOf(p)?.[1] || '') + small
    let kept = seatArts.get(p)
    if (kept?.key !== key) {
      kept = { key, item: mine ? facePic(p) : small ? crop(p, 1, 2, 0.3) : crop(p, 4 / 3, 1.85, 0.25) }
      seatArts.set(p, kept)
      preload(p)
    }
    return kept.item
  }
  function wear(role, skin) {
    if (skin) worn[role] = skin.slice(0, 2)
    else delete worn[role]
    try {
      localStorage.setItem('duel-skin', JSON.stringify(worn))
    } catch {}
    preload(role)
    if (skin && room?.link.dress && hero()?.role === role) room.link.dress(skin[1])
    // 记录里已经说过的话，头像也一起换。
    const old = skinsOf(role).map((one) => artUrl(one, '-face'))
    const next = facePic(room?.players.find((p) => p.role === role) || role).style.backgroundImage
    for (const item of el('lines').querySelectorAll('.duel-face'))
      if (old.some((url) => item.style.backgroundImage.includes(url))) item.style.backgroundImage = next
    refresh()
  }
  // 整张原画，下面一排可以换卡面。别人的武将也能换，只在自己这边变。
  function artBoard(host, who, changed) {
    const role = roleOf(who)
    const theirs = typeof who !== 'string' && who !== hero()
    const skin = skinOf(who)
    if (!skin) return host.replaceChildren(blank(who, 'duel-art wide'))
    const frame = node('div', '', 'duel-whole')
    const back = node('span', '', 'duel-blur')
    back.style.backgroundImage = `url("${artUrl(skin, '-face')}")`
    const img = h('img', { src: artUrl(skin), alt: role + '原画' })
    const card = node('div', '', 'duel-card-art')
    const sheen = foil(role, skin)
    card.append(img, sheen || '')
    frame.append(back, card)
    if (sheen) {
      card.append(node('small', gradeOf(role, skin), 'grade ' + foils[gradeOf(role, skin)]))
      shine(card)
    }
    const row = node('div', '', 'duel-skins')
    const swap = (next) => {
      wear(role, next)
      artBoard(host, who, changed)
      animate(host.querySelector('img'), [{ opacity: 0, transform: 'scale(1.04)' }, { opacity: 1, transform: 'none' }], 320)
      changed?.()
    }
    for (const other of skinsOf(role)) {
      const item = button('', () => {
        if (other !== skin) swap(other)
      })
      const face = node('span', '', 'duel-face')
      face.style.backgroundImage = `url("${artUrl(other, '-face')}")`
      const label = node('small', other[0])
      const grade = gradeOf(role, other)
      if (grade) label.append(node('b', grade, 'grade ' + foils[grade]))
      item.append(face, label)
      item.setAttribute('aria-pressed', other === skin)
      row.append(item)
    }
    row.hidden = skinsOf(role).length < 2
    const left = host.querySelector('.duel-skins')?.scrollLeft || 0
    host.replaceChildren(frame, row)
    if (theirs && !row.hidden) {
      const note = node('p', '只在你的屏幕上换，以后见到' + role + '都用这张。', 'duel-skin-note')
      if (worn[role]) note.append(button('改回原样', () => swap(null)))
      host.append(note)
    }
    row.scrollLeft = left
  }
  function artButton(role, changed) {
    const item = button('', () => {
      artBoard(el('lookArt'), role, changed)
      el('look').showModal()
    })
    item.className = 'duel-peek'
    item.disabled = !skinsOf(role)
    item.setAttribute('aria-label', '看' + role + '的整张原画')
    item.append(crop(role, 1.5, 3))
    if (skinsOf(role)) item.append(node('small', skinsOf(role).length > 1 ? '看原画 · ' + skinsOf(role).length + ' 款' : '看原画'))
    return item
  }
  el('look').onclick = (event) => {
    if (!event.target.closest('.duel-skins')) el('look').close()
  }
  // 关键时刻原画滑进来亮一下就收走。它不挡操作，也不让结算等它。
  let cutting = null
  function cutIn(player, title, sub, { rival = null, dead = false } = {}) {
    const skin = skinOf(player)
    if (calm.matches || panel.hidden || isOpen() || drag?.ghost) return false
    if (!rival && !dead && (!skin || !loaded.has(skin[1]))) return false
    if (cutting) {
      if (!dead) return false
      cutting.remove()
    }
    const at = boxOf(el('stage'))
    if (!at) return false
    const group = heroByName(player.role)?.group || '群'
    const right = !rival && player === hero()
    const band = node('div', '', 'fx-cut ' + group + (right ? ' right' : '') + (rival ? ' versus' : '') + (dead ? ' dead' : ''))
    const side = (who, className) => {
      const box = node('span', '', 'cut-art ' + className)
      box.append(crop(who, 0.72, 2.1, 0.46))
      return box
    }
    const main = side(player, 'main')
    const text = node('span', '', 'cut-text')
    text.append(node('b', title), node('small', sub))
    band.append(main, text)
    const other = rival && side(rival, 'rival')
    if (other) band.append(other)
    band.style.top = at.y + 'px'
    el('fx').append(band)
    cutting = band
    const long = dead ? 1700 : 1150
    const inn = 220 / long
    const out = 1 - 240 / long
    const slide = (item, from) =>
      animate(
        item,
        [
          { transform: `translateX(${from}%)`, easing: 'cubic-bezier(.16,1,.3,1)' },
          { transform: 'translateX(0)', offset: inn * 1.5, easing: 'linear' },
          { transform: `translateX(${-from / 40}%)`, offset: out, easing: 'cubic-bezier(.6,0,.9,.4)' },
          { transform: `translateX(${from}%)` },
        ],
        long,
        { fill: 'forwards' },
      )
    slide(main, right ? 105 : -105)
    if (other) slide(other, 105)
    animate(text, [{ opacity: 0, transform: 'scale(1.5)' }, { opacity: 0, transform: 'scale(1.5)', offset: inn * 0.7 }, { opacity: 1, transform: 'none', offset: inn * 1.7 }, { opacity: 1, transform: 'none', offset: out }, { opacity: 0, transform: 'none' }], long, { fill: 'forwards' })
    animate(band, [{ opacity: 0 }, { opacity: 1, offset: inn * 0.6 }, { opacity: 1, offset: out }, { opacity: 0 }], long, { fill: 'forwards', easing: 'linear' })
    setTimeout(() => {
      band.remove()
      if (cutting === band) cutting = null
    }, long)
    return true
  }
  function seatView(p, aiming) {
    let seat = seatEls.get(p)
    if (!seat) seatEls.set(p, (seat = button('')))
    seat.onclick = () => (aiming ? choose(p) : showSeat(p))
    seat.disabled = aiming && !canAim(p)
    const lord = p.identity === '主公'
    const revealed = p === hero() || lord || p.dead || room.ended
    const mine = p === hero()
    const portrait = node('span', '', 'seat-face ' + p.group)
    portrait.append(seatArt(p, mine))
    const idle = p.identity !== '主公'
    if (p.role) withSkills(portrait, 'seat:' + p.playerid + p.skills.map((skill) => skill.name).join(), p.role, p.name + ' · ' + p.group, p.skills, idle)
    if (!mine) portrait.append(node('b', String(p.hand.length), 'seat-count'))
    portrait.append(node('b', p.group, 'seat-group'))
    const role = lord ? '主公' : (revealed || room.mode) && p.identity
    const clock = room.clocks.get(p.playerid)
    if (role) portrait.append(node('b', role, lord || role === '地主' ? 'seat-role lord' : teamNames.includes(role) ? 'seat-role team-' + teamNames.indexOf(role) : 'seat-role'))
    const life = node('span', '', 'seat-life ' + (p.hp <= 1 ? 'low' : p.hp * 2 <= p.maxHp ? 'half' : ''))
    life.setAttribute('aria-label', '体力 ' + p.hp + '/' + p.maxHp)
    if (p.maxHp > 6) life.append(node('i', '', 'on'), node('b', Math.max(0, p.hp) + '/' + p.maxHp))
    else for (let i = 0; i < p.maxHp; i++) life.append(node('i', '', i < p.hp ? 'on' : ''))
    const gear = node('span', '', 'seat-gear')
    // 自己的装备单独一排，在头像下面。
    if (!mine) for (const card of equipment(p)) gear.append(gearChip(card))
    const fates = node('span', '', 'seat-fates')
    // 延时锦囊单独一行，避免和横置、翻面叠在一起。
    const judge = node('span', '', 'seat-judge')
    for (const card of p.judge) {
      const kind = kindOf(card)
      const label = p.judge.length === 1 ? names[kind] : marks[kind]
      judge.append(tagged(node('b', label, kind), card, '待判定：' + names[kind]))
    }
    if (mine && p.judge.length) portrait.append(judge)
    if (p.linked || p.facedown) {
      for (const [on, mark, kind, title] of [[p.linked, '连', 'chained', '铁索横置'], [p.facedown, '翻', 'flipped', '武将牌翻面']])
        if (on) fates.append(h('b', { class: 'fate ' + kind, title, 'aria-label': title }, mark))
      if (p.linked) portrait.append(node('span', '', 'seat-chain'))
      if (!mine) portrait.append(fates)
    }
    gearNews(p, [mine ? el('worn') : gear, judge], portrait)
    for (const [title, text] of states(p)) {
      if (text === '连' || text === '翻面') continue
      const tag = node('b', text)
      tag.title = title
      gear.append(tag)
    }
    const far =
      aiming && !room.pending && !mine && !p.dead && !canAim(p) &&
      ['sha', 'huosha', 'leisha', 'shunshou', 'bingliang'].includes(room.selected.name) &&
      distanceTo(hero(), p) > 1
    const text = node('span', '', 'seat-text')
    const label = node('small', p.dying ? '濒死' : p.dead ? '已离场' : far ? '够不着' : mine ? p.skills.map((skill) => skill.name).join(' ') : p.name)
    if (mine) text.append(node('b', p.role), fates, label, life, gear)
    else {
      const plate = node('span', '', 'seat-plate')
      plate.append(node('b', p.role), life)
      portrait.append(plate)
      if (p.judge.length) text.append(judge)
      text.append(label, gear)
    }
    if (clock && !mine) {
      // 正在等他：一条慢慢走完的时间。
      const bar = node('i', '', 'seat-wait')
      bar.style.animationDuration = clock.total + 'ms'
      bar.style.animationDelay = clock.until - clock.total - performance.now() + 'ms'
      portrait.append(bar)
    }
    if (p.auto && !p.dead) portrait.append(node('b', p.quitting ? '投降' : '托管', 'seat-auto'))
    // 自己的每个技能名都能单独看说明。
    if (mine && !p.dying && !p.dead) label.replaceChildren(...p.skills.flatMap((skill) => [withSkill(node('span', skill.name), skill, idle), ' ']))
    seat.replaceChildren(portrait, text)
    const { action } = room
    seat.classList.toggle('active', p.playerid === room.turn && !room.ended)
    seat.classList.toggle('gone', p.dead)
    seat.classList.toggle('asleep', p.facedown)
    seat.classList.toggle('dying', p.dying)
    seat.classList.toggle('acting', room.busy && action?.from === p)
    seat.classList.toggle('hit', room.busy && !!action?.targets.includes(p))
    seat.classList.toggle('waited', !!clock)
    seat.classList.toggle('picked', aiming && room.target === p)
    return seat
  }
  function tagged(item, card, label) {
    item.dataset.card = card.no
    item.setAttribute('aria-label', label)
    cardAt.set(item, card)
    return item
  }
  function gearChip(card, item = node('b')) {
    const slot = slots[card.name]
    item.className = 'gear ' + slot
    item.append(brief[card.name] || '')
    if (slot === 'weapon') item.append(node('i', String(weaponRange[card.name])))
    else if (!brief[card.name]) item.append(node('i', marks[card.name]), '马')
    return tagged(item, card, names[card.name] + (slot === 'weapon' ? '，攻击范围 ' + weaponRange[card.name] : ''))
  }
  const cardAt = new WeakMap()
  // 装上、换下、失去时，在座位上短短提示一下。
  const dressed = new WeakMap()
  function gearNews(p, boxes, portrait) {
    const now = new Map([...equipment(p).map((card) => [card, brief[card.name] || marks[card.name] + ' 马']), ...p.judge.map((card) => [card, names[kindOf(card)]])].map(([card, name]) => [card.no, { card, name }]))
    const before = dressed.get(p)
    dressed.set(p, now)
    if (!before || p.dead || room.ended) return
    const fresh = [...now.keys()].filter((no) => !before.has(no))
    const lost = [...before].filter(([no]) => !now.has(no)).map(([, old]) => old.name)
    if (!fresh.length && !lost.length) return
    queueMicrotask(() => {
      for (const no of fresh) {
        const item = boxes.map((box) => box.querySelector('[data-card="' + no + '"]')).find(Boolean)
        animate(item, [{ transform: 'scale(1.9)', opacity: 0 }, { transform: 'scale(1)', opacity: 1, offset: 0.4 }, { transform: 'scale(1.16)', offset: 0.6 }, { transform: 'none' }], 620)
      }
      if (!lost.length || calm.matches) return
      const at = boxOf(boxes[0].childElementCount ? boxes[0] : portrait)
      if (!at) return
      const item = float('失去 ' + lost.join('、'), at, 'fx-lost')
      const move = animate(item, [{ opacity: 0, transform: 'translate(-50%,-20%)' }, { opacity: 1, transform: 'translate(-50%,-50%)', offset: 0.15 }, { opacity: 1, transform: 'translate(-50%,-60%)', offset: 0.7 }, { opacity: 0, transform: 'translate(-50%,-110%)' }], 1300)
      move.finished.finally(() => item.remove())
    })
  }
  // 看牌：鼠标停在装备或判定牌上、手机点一下或按住、键盘停在座位上，都亮出完整的牌。
  let peeking = null
  function peek(cards, anchor, how) {
    if (!cards.length) return
    openTip(cards.map((card) => {
      const kind = kindOf(card)
      const row = node('div')
      const text = node('div', '', 'peek-text')
      text.append(node('b', names[kind]), node('small', face(card) + (kind !== card.name ? ' · 原牌【' + names[card.name] + '】' : '')), node('p', help[kind]))
      row.append(cardFace(card), text)
      return row
    }), cards[0], anchor, how)
  }
  // 技能说明和看牌用同一个框。skillAt 记着每个技能名、头像或武将格子该显示什么。
  const skillAt = new WeakMap()
  function withSkills(item, key, title, sub, list, idle = false) {
    item.dataset.skills = key
    skillAt.set(item, { key, title, sub, list, idle })
    return item
  }
  // 单个技能，手机上可以按住看。
  function withSkill(item, skill, idle = false) {
    if (!skill?.info) return item
    item.dataset.hold = ''
    return withSkills(item, 'skill:' + skill.name, '', '', [skill], idle)
  }
  function withHero(item, role) {
    const info = heroByName(role)
    return info ? withSkills(item, 'hero:' + role, role, info.group + ' · ' + info.hp + ' 体力', info.skills) : item
  }
  function peekSkills({ key, title, sub, list, idle }, anchor, how) {
    const text = node('div', '', 'peek-text')
    if (title) text.append(node('b', title), node('small', sub))
    for (const skill of list) {
      const line = node('p')
      line.append(node('b', skill.name), idle && lordSkills.has(skill.name) ? '（非主公，不生效）' : '', skill.info)
      text.append(line)
    }
    if (!list.length) text.append(node('p', '没有技能'))
    const row = node('div')
    row.append(text)
    openTip([row], key, anchor, how)
  }
  function openTip(rows, key, anchor, how) {
    if (drag?.ghost) return
    unpeek()
    const box = node('div', '', 'card-tip')
    box.setAttribute('role', 'tooltip')
    box.append(...rows)
    // 弹窗开着时要浮在弹窗上面。
    const dialog = anchor.closest('dialog')
    ;(dialog || panel).append(box)
    if (dialog && box.showPopover) {
      box.popover = 'manual'
      box.showPopover()
    }
    const floating = !!box.popover
    const view_ = pane.ownerDocument.defaultView
    const outer = floating ? { left: 0, top: 0, width: view_.innerWidth, height: view_.innerHeight } : panel.getBoundingClientRect()
    const r = anchor.getBoundingClientRect()
    const x = Math.max(8, Math.min(r.left - outer.left + r.width / 2 - box.offsetWidth / 2, outer.width - box.offsetWidth - 8))
    const under = r.bottom - outer.top + 8
    const over = r.top - outer.top - box.offsetHeight - 8
    // 下半屏的往上弹，不挡手牌和按钮。
    const low = r.top - outer.top > outer.height * 0.55 && over > 8
    const y = !low && under + box.offsetHeight < outer.height - 8 ? under : Math.max(8, over)
    box.style.left = x + 'px'
    box.style.top = y + 'px'
    animate(box, [{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }], 120)
    peeking = { box, how, key }
  }
  function unpeek() {
    clearTimeout(resting?.timer)
    resting = null
    peeking?.box.remove()
    peeking = null
  }
  const peeked = (event) => event.target.closest?.('[data-card]')
  // 座位随时会重画，原来那格不在了就找同一张牌或同一个技能的新格子。
  function current(item) {
    if (item.isConnected) return item
    const { card, skills: key } = item.dataset
    return [...panel.querySelectorAll('[data-card],[data-skills]')].find((other) => (card ? other.dataset.card === card : other.dataset.skills === key && other.tagName === item.tagName)) || panel
  }
  // 鼠标停在头像或武将格子上，稍等一下再出，免得划过就闪。
  let resting = null
  function rest(item) {
    const skills_ = skillAt.get(item)
    const key = skills_ ? skills_.key : cardAt.get(item)
    if (peeking?.how === 'hover' && peeking.key === key) return
    if (resting?.key === key) return void (resting.item = item)
    unpeek()
    const open = () => {
      const at = current(resting.item)
      if (at === panel) return unpeek()
      if (skills_) peekSkills(skills_, at, 'hover')
      else peek([key], at, 'hover')
    }
    resting = { key, item }
    if (!skills_ || 'hold' in item.dataset) open()
    else resting.timer = setTimeout(open, 300)
  }
  panel.addEventListener('pointerover', (event) => {
    if (event.pointerType !== 'mouse') return
    const item = event.target.closest?.('[data-card],[data-skills]')
    if (item) rest(item)
    else if (resting || peeking?.how === 'hover') unpeek()
  })
  panel.addEventListener('pointerleave', () => (resting || peeking?.how === 'hover') && unpeek())
  let press = 0
  let pressed = -1e3
  panel.addEventListener('pointerdown', (event) => {
    clearTimeout(press)
    if (peeking || resting) unpeek()
    const item = event.target.closest?.('[data-card],[data-hold]')
    if (!item || event.pointerType === 'mouse') return
    const card = cardAt.get(item)
    press = setTimeout(() => {
      pressed = performance.now()
      const at = current(item)
      if (card) peek([card], at, 'press')
      else peekSkills(skillAt.get(item), at, 'press')
    }, 320)
  })
  for (const type of ['pointerup', 'pointercancel'])
    panel.addEventListener(type, () => {
      clearTimeout(press)
      if (peeking?.how !== 'press') return
      pressed = performance.now()
      unpeek()
    })
  panel.addEventListener('click', (event) => {
    const item = peeked(event)
    const held = performance.now() - pressed < 400
    // 自己能用的装备，点一下就是用它，长按才看牌。
    if (!held && item?.classList.contains('ready')) return
    // 正在选目标时，点到牌条也算点这个人；平时点一下就看牌。
    if (!held && (!item || !event.detail || isAiming())) return
    event.preventDefault()
    event.stopPropagation()
    if (!held) peek([cardAt.get(item)], item, 'tap')
  }, true)
  panel.addEventListener('contextmenu', (event) => event.target.closest?.('[data-card],[data-hold]') && event.preventDefault())
  panel.addEventListener('focusin', (event) => {
    if (!event.target.matches('[data-part=roster] button,[data-part=me] button') || !event.target.matches(':focus-visible')) return
    peek([...event.target.querySelectorAll('[data-card]')].map((item) => cardAt.get(item)), event.target, 'focus')
  })
  panel.addEventListener('focusout', () => peeking?.how === 'focus' && unpeek())
  // ---- 动效。全部走 transform 和 opacity，系统设置了减少动态效果时直接跳过。
  const calm = pane.ownerDocument.defaultView.matchMedia('(prefers-reduced-motion: reduce)')
  const seatEls = new WeakMap()
  const cardEls = new WeakMap()
  const glide = 'cubic-bezier(.2,.8,.2,1)'
  let dragBox = null
  function animate(item, frames, duration, options = {}) {
    if (calm.matches || !item?.animate) return null
    return item.animate(frames, { duration, easing: glide, ...options })
  }
  function boxOf(item) {
    if (!item?.isConnected || panel.hidden) return null
    const outer = panel.getBoundingClientRect()
    const r = item.getBoundingClientRect()
    return { x: r.left - outer.left + r.width / 2, y: r.top - outer.top + r.height / 2 }
  }
  function seatBox(player) {
    return boxOf(seatEls.get(player)?.querySelector('.seat-face'))
  }
  function float(content, at, className) {
    const item = node('span', '', className)
    item.append(content)
    item.style.left = at.x + 'px'
    item.style.top = at.y + 'px'
    el('fx').append(item)
    return item
  }
  function fly(card, from, to, delay = 0) {
    if (calm.matches || !from || !to) return
    const item = float(card ? cardFace(card) : node('span', '', 'card-back'), from, 'fx-card')
    const dx = to.x - from.x
    const dy = to.y - from.y
    animate(
      item,
      [
        { transform: 'translate(-50%,-50%) scale(1)', opacity: 1 },
        {
          transform: `translate(calc(-50% + ${dx * 0.5}px),calc(-50% + ${dy * 0.5 - 18}px)) scale(1.18)`,
          opacity: 1,
        },
        { transform: `translate(calc(-50% + ${dx}px),calc(-50% + ${dy}px)) scale(.6)`, opacity: 0 },
      ],
      460,
      { delay, fill: 'both', easing: 'cubic-bezier(.4,0,.3,1)' },
    ).finished.then(() => item.remove(), () => item.remove())
  }
  // 出杀时在目标身上划开一刀，火杀和雷杀各有颜色。
  function gash(at, kind) {
    for (const [turn, delay] of [[-38, 0], [32, 90]]) {
      const cut = float('', at, 'fx-slash ' + kind)
      const spin = `translate(-50%,-50%) rotate(${turn}deg) `
      animate(
        cut,
        [
          { transform: spin + 'scale(0,1)', opacity: 1 },
          { transform: spin + 'scale(1.1,1)', opacity: 1, offset: 0.35 },
          { transform: spin + 'scale(1.2,.1)', opacity: 0 },
        ],
        420,
        { delay, fill: 'both' },
      ).finished.then(() => cut.remove(), () => cut.remove())
    }
  }
  // 轮到自己时横幅扫过；终局时盖一枚大印。都不挡操作。
  function banner() {
    const at = boxOf(el('stage'))
    if (!at || calm.matches || cutting || isOpen()) return
    const item = float(node('b', '你的回合'), { x: 0, y: at.y }, 'fx-turn')
    animate(item.firstChild, [{ transform: 'translateX(-46px)', opacity: 0 }, { transform: 'none', opacity: 1, offset: 0.25 }, { transform: 'translateX(6px)', opacity: 1, offset: 0.75 }, { transform: 'translateX(52px)', opacity: 0 }], 1050, { fill: 'both' })
    animate(item, [{ opacity: 0 }, { opacity: 1, offset: 0.18 }, { opacity: 1, offset: 0.78 }, { opacity: 0 }], 1050, { fill: 'both' }).finished.then(() => item.remove(), () => item.remove())
  }
  function finale(won, text) {
    const watching = !hero()
    const table = room
    setTimeout(() => {
      if (destroyed || panel.hidden || room !== table) return
      const item = node('div', '', 'fx-end' + (won ? ' won' : ''))
      const seal = node('b', watching ? '终' : won ? '胜' : '败')
      item.append(seal, node('small', text))
      el('fx').append(item)
      animate(item, [{ opacity: 0 }, { opacity: 1 }], 260)
      animate(seal, [{ transform: 'scale(2.4) rotate(-14deg)', opacity: 0 }, { transform: 'scale(.94) rotate(-6deg)', opacity: 1, offset: 0.7 }, { transform: 'scale(1) rotate(-6deg)', opacity: 1 }], 420, { easing: 'cubic-bezier(.5,0,.3,1)' })
      setTimeout(() => {
        const out = animate(item, [{ opacity: 1 }, { opacity: 0 }], 360)
        if (out) out.finished.then(() => item.remove(), () => item.remove())
        else item.remove()
      }, 2200)
      setTimeout(() => room === table && showResult(), 2500)
    }, cutting ? 1500 : 300)
  }
  function strike(to, kind = '') {
    let from = boxOf(el('stage'))
    // 顺手牵羊是往回拉的。
    if (kind === 'shunshou') [from, to] = [to, from]
    if (!from || !to || calm.matches) return
    if (shaNames.includes(kind)) setTimeout(() => gash(to, kind), 170)
    const line = float('', from, 'fx-strike ' + kind)
    const dx = to.x - from.x
    const dy = to.y - from.y
    line.style.width = Math.hypot(dx, dy) + 'px'
    const turn = `rotate(${Math.atan2(dy, dx)}rad)`
    animate(
      line,
      [
        { transform: turn + ' scaleX(0)', opacity: 1 },
        { transform: turn + ' scaleX(1)', opacity: 1, offset: 0.45 },
        { transform: turn + ' scaleX(1)', opacity: 0 },
      ],
      620,
    ).finished.then(() => line.remove(), () => line.remove())
  }
  function renderStage() {
    renderSpread()
    const at = boxOf(el('stage'))
    const count = room.table.length
    el('stage').dataset.pile = count || room.phase === 'hero' ? '' : room.pile.length
    sync(
      el('stage'),
      room.table.map((entry, i) => {
        const fresh = !entry.item
        if (fresh) {
          entry.item = node('div', '', 'duel-played')
          entry.item.append(cardFace(entry.card), node('small', who(entry.by) + (entry.verdict ? ' 判定' : entry.shown ? ' 展示' : entry.card.name === 'jiedao' && entry.to[1] ? ' 借 ' + who(entry.to[0]) + ' 杀 ' + who(entry.to[1]) : entry.to.length ? ' → ' + (entry.to.length > 2 ? '所有人' : entry.to.map(who).join('、')) : '')))
        }
        // 被无懈盖住的那张压暗。
        entry.item.classList.toggle('nulled', room.table[i + 1]?.card.name === 'wuxie')
        entry.item.style.translate = (i - (count - 1) / 2) * 78 + 'px 0'
        entry.item.style.rotate = (i - (count - 1) / 2) * 5 + 'deg'
        if (fresh && at && entry.from)
          animate(
            entry.item,
            [
              {
                transform: `translate(${entry.from.x - at.x}px,${entry.from.y - at.y}px) scale(.5)`,
                opacity: 0.4,
              },
              { transform: 'scale(1.1)', opacity: 1, offset: 0.75 },
              { transform: 'none', opacity: 1 },
            ],
            380,
          )
        return entry.item
      }),
    )
  }
  function bubble(player, text) {
    const at = seatBox(player)
    if (!at || el('log').classList.contains('open')) return
    for (const old of el('fx').querySelectorAll('.fx-say')) if (old.owner === player) old.remove()
    const mine = player === hero()
    const item = float(text, { x: at.x, y: at.y + (mine ? -34 : seatEls.get(player).querySelector('.seat-face').offsetHeight / 2 - 4) }, 'fx-say' + (mine ? ' mine' : ''))
    item.owner = player
    // 靠边的座位把气泡往里收，尖角仍指着说话的人。
    const half = item.offsetWidth / 2
    const x = Math.max(half + 8, Math.min(panel.clientWidth - half - 8, at.x))
    item.style.left = x + 'px'
    item.style.setProperty('--tip', at.x - x + half + 'px')
    animate(item, [{ scale: 0.6, opacity: 0 }, { scale: 1, opacity: 1 }], 220)
    setTimeout(() => {
      const out = animate(item, [{ opacity: 1 }, { opacity: 0 }], 260)
      if (out) out.finished.then(() => item.remove(), () => item.remove())
      else item.remove()
    }, 3000)
  }
  // 五谷丰登亮出的牌，谁都看得到；被拿走的写上归谁。
  function renderSpread() {
    const { spread } = room
    const host = el('spread')
    panel.classList.toggle('spreading', !!spread)
    if (!spread) return host.replaceChildren()
    const fresh = !host.children.length
    host.replaceChildren(...spread.map(({ card, by }, i) => {
      const item = node('span', '', by ? 'taken' : '')
      item.append(cardFace(card), node('small', by ? who(by) : ''))
      if (fresh) animate(item, [{ transform: 'translateY(-24px) rotate(-6deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], 260, { delay: i * 55, fill: 'backwards' })
      return item
    }))
  }
  // 每种锦囊落到人身上时各有一下，样子在样式表里。连着来就放短的。
  const flairs = { guohe: '', shunshou: '', tiesuo: '', huogong: '', nanman: '', wanjian: '', juedou: '', taoyuan: '', wuzhong: '', jiedao: '借', lebu: '乐', bingliang: '兵', shandian: '电' }
  let flairAt = 0
  function flair(player, kind) {
    const at = seatBox(player)
    if (!at || calm.matches || !(kind in flairs)) return
    const now = performance.now()
    const quick = now - flairAt < 900 && now - flairAt > 30
    flairAt = now
    const item = float(flairs[kind], at, 'fx-flair ' + kind + (quick ? ' quick' : ''))
    setTimeout(() => item.remove(), quick ? 420 : 780)
    if (['guohe', 'nanman', 'wanjian', 'juedou'].includes(kind))
      animate(seatEls.get(player), [0, -4, 4, -2, 0].map((x) => ({ transform: `translateX(${x}px)` })), 260, { delay: 120 })
  }
  function tell(player, text) {
    const at = seatBox(player)
    if (!at) return
    const item = float(text, at, 'fx-tell')
    animate(item, [{ transform: 'translate(-50%,-10%)', opacity: 0 }, { transform: 'translate(-50%,-50%)', opacity: 1, offset: 0.15 }, { transform: 'translate(-50%,-50%)', opacity: 1, offset: 0.8 }, { transform: 'translate(-50%,-110%)', opacity: 0 }], 1300)
    setTimeout(() => item.remove(), 1280)
  }
  function flash(player, text) {
    // 同一个技能隔三轮才再亮一次原画，平时只在座位上报技能名。
    const key = player.playerid + text
    if (!(room.round - room.shown[key] < 3) && cutIn(player, text, player.role)) {
      room.shown[key] = room.round
      return
    }
    const at = seatBox(player)
    if (!at) return
    const item = float(text, { x: at.x, y: at.y }, 'fx-skill')
    const shown = animate(
      item,
      [
        { transform: 'translate(-50%,-30%) scale(.6)', opacity: 0 },
        { transform: 'translate(-50%,-50%) scale(1.12)', opacity: 1, offset: 0.2 },
        { transform: 'translate(-50%,-50%) scale(1)', opacity: 1, offset: 0.75 },
        { transform: 'translate(-50%,-90%) scale(1)', opacity: 0 },
      ],
      1100,
    )
    if (!shown) return void setTimeout(() => item.remove(), 900)
    shown.finished.then(() => item.remove(), () => item.remove())
  }
  function pop(player, delta) {
    const at = seatBox(player)
    if (!at) return
    const seat = seatEls.get(player)
    if (delta < 0 && player === hero()) {
      const flare = node('i', '', 'fx-flare')
      el('fx').append(flare)
      const lit = animate(flare, [{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 0 }], 620)
      if (lit) lit.finished.then(() => flare.remove(), () => flare.remove())
      else flare.remove()
    }
    if (delta < 0)
      animate(
        seat,
        [0, -6, 5, -3, 2, 0].map((x) => ({ transform: `translateX(${x}px)` })),
        340,
        { easing: 'linear' },
      )
    const shown = animate(
      float(delta > 0 ? '+' + delta : '−' + -delta, at, 'fx-hp' + (delta > 0 ? ' heal' : '')),
      [
        { transform: 'translate(-50%,-20%) scale(.6)', opacity: 0 },
        { transform: 'translate(-50%,-60%) scale(1.25)', opacity: 1, offset: 0.25 },
        { transform: 'translate(-50%,-70%) scale(1)', opacity: 1, offset: 0.7 },
        { transform: 'translate(-50%,-130%) scale(1)', opacity: 0 },
      ],
      800,
    )
    const item = el('fx').lastChild
    if (!shown) return item.remove()
    shown.finished.then(() => item.remove(), () => item.remove())
  }
  // 只增删有变化的节点，保住过渡、焦点和横向滚动位置。
  function sync(host, items) {
    const keep = new Set(items)
    for (const child of [...host.children]) if (!keep.has(child)) child.remove()
    items.forEach((item, i) => {
      if (host.children[i] !== item) host.insertBefore(item, host.children[i] || null)
    })
  }
  function renderHand(items) {
    const host = el('hand')
    // 牌多时自动叠紧。再叠就不好点了，改成左右滑动，每张至少露出这么宽。
    const width = 74
    const least = matchMedia('(pointer: coarse)').matches ? 40 : 34
    const span = (host.clientWidth || 360) - 20 - width
    const tight = items.length > 1 ? Math.min(width + 4, span / (items.length - 1)) : 0
    const many = items.length > 1 && tight < least
    const step = many ? least : tight
    const middle = (items.length - 1) / 2
    // 选中一张牌时，后面的牌让开，露出它的整张牌面。
    const picked = items.filter((item) => item.getAttribute('aria-pressed') === 'true')
    const spread = many ? step : (span - width - 4) / (items.length - 2)
    const open = picked.length === 1 && step < width && spread >= 19 && items.indexOf(picked[0]) < items.length - 1 ? picked[0] : null
    const strips = items.map((item, i) => (i === items.length - 1 || item === open ? width : Math.min(open ? spread : step, width)))
    items.forEach((item, i) => {
      const lean = Math.min(2.2, 16 / items.length)
      item.style.marginLeft = i ? (items[i - 1] === open ? 4 : (open ? spread : step) - width) + 'px' : '0'
      // 叠紧时只露出左边一条，牌名跟着收窄，不被下一张盖住。
      item.style.setProperty('--strip', strips[i])
      item.style.setProperty('--lean', (i - middle) * lean + 'deg')
      item.style.setProperty('--drop', (i - middle) ** 2 * ((many ? 4 : 12) / Math.max(9, middle ** 2)) + 'px')
    })
    const before = new Map([...host.children].map((item) => [item, item.offsetLeft]))
    host.classList.toggle('many', many)
    sync(host, items)
    if (many) showCard(host, items, before)
    let dealt = 0
    for (const item of items) {
      const old = before.get(item)
      if (old === undefined)
        animate(
          item,
          [
            { transform: 'translateY(36px) rotate(5deg) scale(.85)', opacity: 0 },
            { transform: 'none', opacity: 1 },
          ],
          300,
          { delay: Math.min(dealt++, 8) * 45, fill: 'backwards' },
        )
      else if (old !== item.offsetLeft)
        animate(item, [{ transform: `translateX(${old - item.offsetLeft}px)` }, { transform: 'none' }], 260)
    }
  }
  // 要滑动才放得下时，自动滑到该看的牌：刚摸到的、选中的，或者这一步唯一能用的。
  let shownStep = null
  let shownPick = null
  function showCard(host, items, before) {
    const left = (item) => item.offsetLeft - host.offsetLeft
    const seen = (item, wide = 40) => left(item) >= host.scrollLeft - 4 && left(item) + wide <= host.scrollLeft + host.clientWidth
    const usable = items.filter((item) => !item.classList.contains('dim'))
    const step = room.pending || room.playId || null
    const picked = items.find((item) => item.getAttribute('aria-pressed') === 'true') || null
    let item = before.size ? items.findLast((one) => !before.has(one)) : null
    if (step !== shownStep && usable.length && !usable.some((one) => seen(one))) item = usable[0]
    if (picked && picked !== shownPick) item = picked
    shownStep = step
    shownPick = picked
    if (item && !seen(item, item === picked ? 74 : 40)) host.scrollTo({ left: left(item) - (host.clientWidth - 74) / 2, behavior: calm.matches ? 'auto' : 'smooth' })
    edges()
  }
  // 哪边还有牌，哪边就淡出，让人知道能滑。
  function edges() {
    const host = el('hand')
    host.classList.toggle('more-left', host.scrollLeft > 6)
    host.classList.toggle('more-right', host.scrollLeft + host.clientWidth < host.scrollWidth - 6)
  }
  el('hand').addEventListener('scroll', edges, { passive: true })
  el('hand').addEventListener('wheel', (event) => {
    if (!el('hand').classList.contains('many') || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
    event.preventDefault()
    el('hand').scrollLeft += event.deltaY
  }, { passive: false })
  // 拖牌：任何牌都能拿起。放回手牌区是理牌，放到对手身上或桌面是出牌。
  let drag = null
  let dragEnded = 0
  // 拖出手牌后，在能放的地方画选框。画面只圈住要放的位置，感应按最近的算，整块桌面都能松手。
  function openZones() {
    const host = el('zones')
    host.classList.add('show')
    unpeek()
    const outer = host.getBoundingClientRect()
    const rect = (item) => {
      const r = item.getBoundingClientRect()
      return { x: r.left - outer.left, y: r.top - outer.top, w: r.width, h: r.height }
    }
    const { card, reason } = drag
    const { pending, selected } = room
    const hand = rect(el('hand')).y
    const bar = rect(el('me')).y
    const top = rect(el('roster'))
    const targeting = !reason && (pending ? pending.gift : targeted.includes(selected?.name))
    const zone = (kind, box, parts, more) => {
      const item = node('div', '', 'duel-zone ' + kind)
      if (box) Object.assign(item.style, { left: box.x + 'px', top: box.y + 'px', width: box.w + 'px', height: box.h + 'px' })
      item.append(...parts)
      return { item, kind, target: null, ...more }
    }
    const zones = []
    if (reason) zones.push(zone('no', null, [node('b', reason), node('small', '松手放回')]))
    else if (targeting) {
      // 借刀已经选好拿刀的人，剩下选他去杀谁。
      const people = drag.first && selected?.name === 'jiedao' ? bladeVictims(drag.first) : aims()
      const spare = Math.max(0, Math.min(40, bar - top.y - top.h - 12))
      for (const p of people) {
        const seat = seatEls.get(p)
        const r = rect(seat)
        if (p === hero()) {
          const f = rect(seat.querySelector('.seat-face'))
          zones.push(zone('who self', { x: f.x - 7, y: f.y - 7, w: Math.min(r.w, 190), h: f.h + 14 }, [node('em', pending ? '留给自己' : drag.first ? '对我出杀' : '对自己用')], { target: p, near: true }))
          continue
        }
        const w = Math.min(r.w - 4, 132)
        const y = Math.max(r.y - 4, 4)
        // 下面还坐着人时，框只画到那个人上方。
        const below = room.players.filter((q) => q !== p && q !== hero()).map((q) => rect(seatEls.get(q))).filter((q) => q.y > r.y + 40 && Math.abs(q.x - r.x) < r.w / 2)
        const end = Math.min(r.y + r.h + spare, ...below.map((q) => q.y - 6))
        zones.push(zone('who', { x: r.x + (r.w - w) / 2, y, w, h: end - y }, [node('em', pending ? '松手选定' : '松手使用')], { target: p }))
      }
    } else {
      const stack = pending?.max > 1 && stackOf(card)
      const n = stack && stack.cards.length
      const word = pending ? (pending.respond ? '打出' : pending.max > 1 ? '选中' : pending.verb) : selected ? '使用' : '重铸'
      const name = names[pending || !selected ? card.name : selected.name]
      const y = Math.min(top.y + top.h + 6, bar - 110)
      // 横屏时右边是聊天，框只画在牌桌这一半。
      const across = panel.classList.contains('sideways') ? rect(el('slot')).x : outer.width
      zones.push(zone('go', { x: across * 0.1, y, w: across * 0.8, h: Math.max(96, bar - y - 8) }, stack
        ? [node('b', stack.ready ? pending.verb + ' ' + n + ' 张' : '选中'), node('small', stack.ready ? '松手生效' : n < pending.min ? '还差 ' + (pending.min - n) + ' 张' : '选好后拖任意一张，整叠一起' + pending.verb)]
        : [node('b', word + '【' + name + '】'), node('small', !pending && !selected ? '弃掉它，再摸一张牌' : '松手生效')]))
    }
    // 同一张牌的其他用法放在右下角，和目标分开。重铸直接松手；换一种用法停一下就切过去。
    if (!reason && !pending && selected) {
      const more = uses(hero(), card)
        .filter((way) => way.name !== selected.name)
        .map((way) => ['alt', way.skill ? way.skill + ' · 当' : '改为当', '【' + names[way.name] + '】', { way: way.name }])
      if (canRecast(card)) more.unshift(['recast', '重铸', '弃掉它，摸一张牌', {}])
      more.forEach(([kind, title, text, extra], i) => {
        const w = Math.min(138, outer.width * 0.4)
        zones.push(zone(kind, { x: outer.width - w - 10, y: bar - 68 - i * 62, w, h: 54 }, [node('b', title), node('small', text)], { near: true, ...extra }))
      })
    }
    drag.floor = outer.top + hand - 26
    drag.zones = zones
    drag.zone = null
    panel.classList.toggle('second', !!drag.first)
    host.replaceChildren(...zones.map((z) => z.item))
    for (const z of zones) animate(z.item, [{ opacity: 0 }, { opacity: 1 }], 160, { fill: 'backwards' })
  }
  // 多选时拖一张牌：拖的是已选好的，或刚好凑够张数，就整叠一起交；否则只是加进去。
  function stackOf(card) {
    const { picked, min, max } = room.pending
    const cards = picked.includes(card) ? picked : [...picked, card]
    const ready = cards.length >= Math.max(1, min) && cards.length <= max && (picked.includes(card) || (min === max && cards.length === max))
    return { cards, ready }
  }
  function overChatColumn(x, y) {
    return panel.classList.contains('sideways') && y <= drag.floor && x >= el('slot').getBoundingClientRect().left
  }
  function zoneAt(x, y) {
    const area = el('zones').getBoundingClientRect()
    if (x < area.left - 30 || x > area.right + 30 || y > drag.floor + 26) return null
    const gap = ({ item }) => {
      const r = item.getBoundingClientRect()
      return Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom))
    }
    const best = (list) => list.reduce((a, z) => (!a || gap(z) < gap(a) ? z : a), null)
    const side = best(drag.zones.filter((z) => z.near))
    if (side && gap(side) <= 10) return side
    // 右栏只接受明确的转换、重铸等操作，不能就近选中左栏的对手。
    if (overChatColumn(x, y)) return null
    return y > drag.floor ? null : best(drag.zones.filter((z) => !z.near))
  }
  // 牌会挡住选框里的字，松手会怎样写在提示行里。
  function foretell() {
    const { zone, first, card } = drag
    if (!zone || drag.reason) return
    const name = '【' + names[room.selected?.name || card.name] + '】'
    const who = (p) => (p === hero() ? '自己' : p.role)
    if (zone.kind === 'recast') el('hint').textContent = '松手重铸：弃掉它，摸一张牌'
    else if (zone.kind === 'alt') el('hint').textContent = '停一下，改当【' + names[zone.way] + '】用'
    else if (first && room.selected?.name === 'jiedao') el('hint').textContent = '松手，让 ' + who(first) + ' 对 ' + who(zone.target) + ' 出【杀】'
    else if (first && first !== zone.target) el('hint').textContent = '松手，对 ' + who(first) + ' 和 ' + who(zone.target) + ' 使用' + name
    else if (first) el('hint').textContent = '已选 ' + who(first) + '，可以再拖到另一个人身上，松手就只选这一个'
    else if (room.pending?.gift) el('hint').textContent = '松手，选定 ' + who(zone.target)
    else if (zone.target) el('hint').textContent = '松手，对 ' + who(zone.target) + ' 使用' + name
  }
  // 能选两个目标的牌（铁索连环）：在第一个人身上停一下就记住，接着拖到第二个人再松手。
  // 要真的停在框里才算，路过不算。
  function dwell(event) {
    clearTimeout(drag.timer)
    const { zone } = drag
    drag.rest = { x: event.clientX, y: event.clientY }
    if (!zone) return
    // 从手牌往上拿总会经过自己的框，要先去过别处再回来，才算选自己。
    if (zone.target !== hero()) drag.away = true
    else if (!drag.away) return
    const r = zone.item.getBoundingClientRect()
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) return
    if (zone.kind === 'alt')
      drag.timer = setTimeout(() => {
        if (drag?.zone !== zone) return
        pick(drag.card, zone.way)
        render()
        drag.ghost?.replaceChildren(cardFace(room.selected))
        openZones()
      }, 260)
    else if (zone.target && !drag.first && (room.selected?.name === 'jiedao' ? bladeVictims(zone.target).length : room.selected?.name === 'tiesuo' && drag.zones.filter((z) => z.target).length > 1))
      drag.timer = setTimeout(() => {
        if (drag?.zone !== zone) return
        drag.first = zone.target
        if (room.selected.name === 'jiedao') {
          openZones()
          el('hint').textContent = '再拖到要被杀的人身上：' + who(zone.target) + ' 对谁出【杀】？'
          return
        }
        foretell()
        zone.item.classList.add('kept')
        zone.item.querySelector('em').textContent = '已选'
        animate(zone.item, [{ transform: 'scale(1.06)' }, { transform: 'none' }], 200)
      }, 420)
  }
  function dragStart(card, item, event) {
    if (event.button || !hero()) return
    if (drag) dragStop()
    drag = { card, item, id: event.pointerId, x: event.clientX, y: event.clientY, lastX: event.clientX, tilt: 0, ghost: null }
  }
  function lift() {
    const { card, item, id } = drag
    const at = boxOf(item)
    if (!at) return false
    clearTimeout(press)
    drag.at = at
    drag.reason = blocked(card)
    if (!drag.reason && !room.pending && room.inspect !== card) {
      pick(card)
      drag.picked = true
      render()
    }
    drag.ghost = float(cardFace(room.pending || !room.selected || drag.reason ? card : room.selected), at, 'fx-card held')
    const pile = room.pending?.gift || (room.pending?.max > 1 && !drag.reason && stackOf(card).ready && stackOf(card).cards)
    if (pile?.length > 1) drag.ghost.dataset.n = pile.length
    item.classList.add('dragging')
    panel.classList.add('is-dragging')
    panel.setPointerCapture(id)
    return true
  }
  function reorder(x) {
    const hand = hero().hand
    const from = hand.indexOf(drag.card)
    if (from < 0) return
    const others = hand.filter((c) => c !== drag.card)
    const host = el('hand').getBoundingClientRect()
    let to = 0
    for (const c of others) {
      const item = cardEls.get(c)
      if (item && x > host.left + item.offsetLeft - el('hand').offsetLeft - el('hand').scrollLeft + 26) to++
    }
    if (to === from) return
    others.splice(to, 0, drag.card)
    hero().hand = others
    controls()
  }
  function dragMove(event) {
    if (!drag || event.pointerId !== drag.id) return
    if (!event.buttons) return dragStop()
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    if (!drag.ghost) {
      if (Math.hypot(dx, dy) < 6) return
      // 手牌能滑动时，手指横着走是在翻牌，往上才是拿起来。
      if (event.pointerType === 'touch' && el('hand').classList.contains('many') && -dy <= Math.abs(dx)) return
      if (!lift()) return void (drag = null)
    }
    drag.tilt = drag.tilt * 0.8 + Math.max(-14, Math.min(14, (event.clientX - drag.lastX) * 0.9)) * 0.2
    drag.lastX = event.clientX
    drag.ghost.style.transform = `translate(calc(-50% + ${dx}px),calc(-50% + ${dy}px)) scale(1.12) rotate(${drag.tilt}deg)`
    if (!drag.zones && dy < -12) openZones()
    const over = drag.zones ? zoneAt(event.clientX, event.clientY) : null
    if (over !== drag.zone) {
      drag.zone = over
      foretell()
      dwell(event)
    } else if (over && Math.hypot(event.clientX - drag.rest.x, event.clientY - drag.rest.y) > 8) dwell(event)
    if (!drag.zone && !(drag.zones && overChatColumn(event.clientX, event.clientY))) reorder(event.clientX)
    for (const z of drag.zones || []) z.item.classList.toggle('over', z === drag.zone)
  }
  // 收起拖拽状态。keep 表示牌已经打出，不用飞回手里。
  function dragStop(keep = false) {
    const { item, ghost, card } = drag
    clearTimeout(drag.timer)
    drag = null
    if (!ghost) return
    dragEnded = performance.now()
    panel.classList.remove('is-dragging', 'second')
    el('zones').classList.remove('show')
    const home = boxOf(cardEls.get(card))
    const at = { x: parseFloat(ghost.style.left), y: parseFloat(ghost.style.top) }
    const back =
      !keep && home &&
      animate(
        ghost,
        [
          { transform: ghost.style.transform },
          { transform: `translate(calc(-50% + ${home.x - at.x}px),calc(-50% + ${home.y - at.y}px)) scale(1)` },
        ],
        220,
      )
    const finish = () => {
      ghost.remove()
      item.classList.remove('dragging')
    }
    if (back) back.finished.then(finish, finish)
    else finish()
  }
  // 拖拽时已经选好的第二个目标，等牌桌来问时直接答上。
  let follow2 = null
  function answerSecond() {
    if (!follow2 || !room.pending) return
    const { room: table, target, until } = follow2
    if (room.pending.kind !== 'players') return
    follow2 = null
    if (table === room && performance.now() < until && canAim(target)) queueMicrotask(() => room.pending && canAim(target) && answer(target))
  }
  function dragEnd(event) {
    if (!drag || event.pointerId !== drag.id) return
    if (!drag.ghost) return void (drag = null)
    const { card, at, x, y, reason, zone, picked, first } = drag
    // 触屏快速松手时，最后一个移动事件可能还停留在左栏。
    const out = event.type === 'pointerup' && !!zone &&
      (!panel.classList.contains('sideways') || zoneAt(event.clientX, event.clientY) === zone)
    const spot = { x: at.x + event.clientX - x, y: at.y + event.clientY - y }
    const now = out && blocked(card)
    if (!out || reason || now) {
      dragStop()
      if (out) warn(now || reason, card)
      else if (picked) {
        // 只是理牌，不留下选中状态。
        resetChoice()
        render()
      }
      return
    }
    const { pending } = room
    if (pending) {
      if (pending.gift) {
        dragStop(true)
        return choose(zone.target)
      }
      const { cards, ready } = stackOf(card)
      if (pending.max > 1 && ready) {
        dragStop(true)
        return answer(cards)
      }
      if (pending.max > 1) {
        dragStop()
        toggle(card, true)
        return render()
      }
      dragBox = spot
      dragStop(true)
      return answer([card])
    }
    if (room.inspect !== card) return dragStop()
    const { target } = zone
    if (target && !first && !canAim(target)) return dragStop()
    if (zone.kind === 'alt') {
      dragStop()
      pick(card, zone.way)
      return render()
    }
    dragBox = spot
    dragStop(true)
    if (first && target && first !== target) {
      follow2 = { room, target, until: performance.now() + 6000 }
      play(first)
    } else if (room.selected && zone.kind !== 'recast') play(target)
    else submit({ id: room.playId, card: card.no, recast: true })
  }
  panel.addEventListener('pointermove', dragMove)
  panel.addEventListener('pointerup', dragEnd)
  panel.addEventListener('pointercancel', dragEnd)
  panel.addEventListener('lostpointercapture', (event) => {
    // 触屏从手牌转交捕获权时，子元素也会冒泡一次失去捕获事件。
    if (event.target === panel && drag?.ghost && event.pointerId === drag.id) dragStop()
  })
  panel.addEventListener(
    'click',
    (event) => {
      if (event.isTrusted && performance.now() - dragEnded < 80) {
        event.preventDefault()
        event.stopPropagation()
      }
    },
    true,
  )
  let feedRoom = null
  let feedCount = 0
  let follow = true
  function renderFeed() {
    const feed = el('feed')
    if (feedRoom !== room) {
      el('lines').replaceChildren()
      feedRoom = room
      feedCount = 0
      follow = true
    }
    const fresh = room.messages.slice(feedCount)
    if (fresh.some((msg) => (msg.from && msg.from === hero()) || msg.mine)) follow = true
    const live = feedCount > 0 && fresh.length < 8
    feedCount = room.messages.length
    if (!fresh.length) return
    // 侧栏收起时，只数别人说的话。
    if (docked() && aside.hidden && live) countUnread(unread + fresh.filter((msg) => msg.talk && msg.from !== hero() && !msg.mine).length)
    const lines = el('lines')
    const before = lines.offsetHeight
    const items = fresh.map(messageView)
    lines.append(...items)
    const grown = lines.offsetHeight - before
    if (follow) {
      feed.scrollTop = 0
      el('latest').hidden = true
      if (live && grown) {
        animate(lines, [{ transform: 'translateY(' + grown + 'px)' }, { transform: 'none' }], 260)
        for (const item of items) animate(item, [{ opacity: 0 }, { opacity: 1 }], 260)
      }
    } else {
      feed.scrollTop -= grown
      el('latest').hidden = false
    }
  }
  // 按当前所在的地方画：大厅、等人的房间，或牌桌。
  function refresh() {
    if (destroyed || panel.hidden) return
    const table = view === 'table' && !!room
    panel.classList.toggle('in-lobby', !table)
    el('toHall').hidden = view === 'hall'
    el('menuOpen').hidden = !table
    if (!table) hideQuips()
    dock()
    if (table) {
      fitTable()
      return render()
    }
    stopTimer()
    el('fx').replaceChildren()
    panel.classList.remove('my-turn', 'danger', 'identity')
    const f = view === 'seat' && net?.frame
    el('title').textContent = f ? modeName(f.options) + ' · 等人' : view === 'seat' ? '进桌' : '闺me 杀'
    const host = el('lobby')
    const top = host.scrollTop
    // 重画时留住焦点，键盘操作才不会跳回开头。
    const buttons = () => [...host.querySelectorAll('button')]
    const at = buttons().indexOf(pane.ownerDocument.activeElement)
    host.replaceChildren(...(view === 'seat' ? seatRoom() : hallView()))
    host.scrollTop = top
    if (at >= 0) buttons()[at]?.focus({ preventScroll: true })
  }
  function render() {
    tune()
    if (destroyed || panel.hidden || view !== 'table' || !room) return
    const me_ = hero()
    panel.classList.toggle('my-turn', !!me_ && room.turn === me_.playerid && !me_.dead && !room.ended && room.phase === 'play')
    panel.classList.toggle('danger', !room.ended && room.players.some((p) => p.dying))
    panel.classList.toggle('identity', room.identity)
    panel.classList.toggle('watching', !me_)
    el('title').textContent = (room.phase === 'hero' ? '选将' : '第 ' + room.round + ' 轮') + (me_?.identity ? ' · 你是' + me_.identity : me_ ? '' : ' · 旁观')
    const aiming = isAiming()
    // 从自己的下家开始绕一圈，和真的围着桌子坐一样。
    const from = me_ ? room.seat + 1 : 0
    const ring = room.players.slice(from).concat(room.players.slice(0, from)).filter((p) => p !== me_)
    el('roster').classList.toggle('aiming', aiming)
    el('roster').dataset.count = ring.length
    panel.classList.toggle('crowd', ring.length > 4)
    sync(el('roster'), ring.map((p) => seatView(p, aiming)))
    sync(el('me'), me_ ? [seatView(me_, aiming)] : [])
    renderStage()
    renderFeed()
    if (el('draft').value !== room.draft) el('draft').value = room.draft
    el('draft').placeholder = room.link.kind === 'online' ? '说一句，群里也看得到' : '说点什么…'
    controls()
    teach()
    coach()
    keepFocus()
  }
  // 用键盘玩时，弹窗关掉或按钮被换掉后焦点会掉回页面开头，这里接住它。
  function keepFocus() {
    const doc = pane.ownerDocument
    if (!keyed || doc.activeElement !== doc.body || panel.querySelector('dialog[open]')) return
    const spot = panel.querySelector('[data-part=hand] button:not([aria-disabled=true])') || (el('pass').hidden ? el('menuOpen') : el('pass'))
    spot.focus({ preventScroll: true })
  }
  // 现在在等谁，让不该动的人也看得懂。
  function waitingFor() {
    const names_ = [...room.clocks.keys()].map((i) => room.players[i]).filter(Boolean).map((p) => p.name)
    if (room.phase === 'hero') return names_.length ? '等 ' + names_.join('、') + ' 选将' : '正在选将'
    const turn = room.players[room.turn]
    if (names_.length && !names_.includes(turn?.name)) return '等 ' + names_.join('、')
    return turn && turn !== hero() ? turn.name + ' 的回合' : ''
  }
  function watchControls() {
    stopTimer()
    el('hint').textContent = notice || (room.ended ? room.result.text : waitingFor() || '你在旁观')
    el('hint').classList.toggle('notice', !!notice)
    el('ways').replaceChildren()
    el('targets').replaceChildren()
    el('mentions').replaceChildren(...(room.picking ? room.players.map((p) => button('@' + p.name, () => mention(p))) : []))
    renderHand([])
    for (const key of ['send', 'cancel', 'pass']) el(key).hidden = true
  }
  let timerId
  let timedAction = 0
  function stopTimer() {
    clearInterval(timerId)
    timedAction = 0
    el('timer').hidden = true
    el('choiceTime').textContent = ''
  }
  // 联机按服务器给的时间走，到点由服务器处理；单机自己计时，开着弹窗看说明时不扣时间。
  function updateTimer() {
    const id = room.pending?.id || room.playId
    if (!id || room.ended) return stopTimer()
    if (id === timedAction) return
    stopTimer()
    timedAction = id
    const table = room
    const timer = el('timer')
    timer.hidden = false
    let remaining = room.total
    let last = performance.now()
    function tick() {
      const now = performance.now()
      if (table.until) remaining = Math.max(0, table.until - now)
      else if (showChoice || !panel.querySelector('dialog[open]')) remaining -= now - last
      last = now
      if (remaining <= 0 && !table.until) {
        stopTimer()
        return table.link.expire()
      }
      const seconds = Math.ceil(remaining / 1000)
      timer.classList.toggle('urgent', seconds <= 5)
      el('seconds').textContent = seconds <= 10 ? seconds + ' 秒' : ''
      el('choiceTime').textContent = seconds + ' 秒'
      el('remaining').style.transform = 'scaleX(' + Math.min(1, remaining / table.total) + ')'
    }
    timerId = setInterval(tick, 200)
    tick()
  }
  // 手牌区要显示的牌：手牌、木牛下的牌，以及眼下能选的装备、田或亮出的牌。
  // 自己的装备固定在头像下面，不混进手牌。能用、能弃的亮起来，点它或拖它就行。
  function renderWorn(gear, row, myTurn) {
    sync(el('worn'), gear.map((card) => {
      let item = cardEls.get(card)
      if (!item?.dataset.card) {
        item = gearChip(card, button('', () => (item.classList.contains('ready') ? select(card) : peek([card], item, 'tap'))))
        item.prepend(node('small', face(card), color(card) === 'red' ? 'red' : ''))
        item.onpointerdown = (event) => item.classList.contains('ready') && dragStart(card, item, event)
        cardEls.set(card, item)
      }
      const ready = row.includes(card) && !blocked(card) && (!!room.pending || myTurn)
      item.classList.toggle('ready', ready)
      item.setAttribute('aria-pressed', card === room.inspect || !!room.pending?.picked.includes(card))
      return item
    }))
  }
  function handRow() {
    const player = hero()
    if (!player) return []
    const { pending } = room
    const held = handOf(player)
    if (pending?.gift) return pending.gift
    if (pending?.kind === 'cards') {
      const own = [...usable(player), ...player.fields]
      if (pending.choices.length && !pending.choices.some((c) => own.includes(c))) return pending.choices
      return [...held, ...pending.choices.filter((c) => !held.includes(c))]
    }
    if (room.busy || !room.playPhase) return held
    return [...held, ...[...equipment(player), ...player.fields].filter((c) => uses(player, c).length)]
  }
  function controls() {
    answerSecond()
    yieldTable()
    const { selected, pending, inspect } = room
    const me_ = hero()
    panel.dataset.ask = room.pending?.kind || (room.playId ? 'play' : '')
    if (!me_) return watchControls()
    const myTurn = room.playPhase && !room.busy && !pending && !room.ended && !me_.dead
    const aiming = isAiming() && (pending || myTurn)
    const multiple = pending?.kind === 'cards' && !(pending.max === 1 && pending.min === 1)
    let hint = ''
    if (room.ended)
      hint = room.result?.text || '本桌已结束'
    else if (pending) hint = pending.kind === 'hero' ? '选一名武将' : pending.label
    else if (me_.dead) hint = '你已离场，正在观战'
    else if (me_.auto) hint = me_.quitting ? '你已投降，等这个回合结束' : '电脑正在替你打'
    else if (selected) {
      const title = '【' + names[selected.name] + '】'
      hint = (selected.skill ? selected.skill + ' · 【' + names[inspect.name] + '】当' + title : title) +
        (selected.skill || (aiming && selected.name === 'sha') ? '' : help[selected.name] || '') + (aiming ? '对谁使用？' : '')
    } else if (inspect) hint = '【' + names[inspect.name] + '】可以重铸：弃掉它，摸一张牌'
    else if (myTurn) hint = '轮到你了。点一张牌，或直接拖上桌'
    else hint = waitingFor()
    el('hint').textContent = notice || hint
    el('hint').classList.toggle('notice', !!notice)
    const pass = el('pass')
    const resume = me_.auto && !me_.quitting && !me_.dead && !room.ended
    pass.disabled = !(room.ended || resume || (pending ? pending.skip && pending.kind !== 'pick' : myTurn))
    pass.hidden = pass.disabled
    pass.textContent = room.ended ? '再来一局' : resume ? '自己来' : pending?.skip || '结束回合'
    updateTimer()
    const row = handRow()
    const gear = equipment(me_)
    renderWorn(gear, row, myTurn)
    renderHand(row.filter((card) => !gear.includes(card)).map((card) => {
      let item = cardEls.get(card)
      if (!item || item.dataset.card) {
        item = button('', () => select(card))
        item.append(cardFace(card))
        item.title = help[card.name]
        item.onpointerdown = (event) => dragStart(card, item, event)
        cardEls.set(card, item)
      }
      const zone = zoneOf(me_, card)
      const order = pending?.picked.indexOf(card) ?? -1
      item.dataset.from = { cargo: '木牛', fields: '田' }[zone] || ''
      // 别人的回合里不压暗，免得一直是灰的。
      const off = !!blocked(card)
      item.classList.toggle('dim', off && (!!pending || myTurn))
      item.setAttribute('aria-disabled', off)
      item.setAttribute('aria-pressed', card === inspect || order >= 0)
      return item
    }))
    // 同一张牌的其他用法。
    const ways = []
    if (myTurn && inspect) {
      for (const way of uses(me_, inspect))
        if (way.name !== selected?.name)
          ways.push(button(way.skill ? way.skill + ' · 当【' + names[way.name] + '】' : '当【' + names[way.name] + '】本身用', () => {
            pick(inspect, way.name)
            render()
          }))
      if (canRecast(inspect)) ways.push(button('重铸 · 换一张牌', () => submit({ id: room.playId, card: inspect.no, recast: true })))
    }
    el('ways').replaceChildren(...ways)
    const options = []
    if (aiming) {
      // 和座位从左到右的次序一致，自己放最后。
      const at = room.players.indexOf(me_)
      for (const p of [...room.players.slice(at + 1), ...room.players.slice(0, at)].reverse().concat(me_)) {
        const ok = canAim(p)
        if (p.dead || (!ok && (pending || p === me_))) continue
        const option = button('', () => choose(p))
        option.append(node('b', p.role), node('small', !ok ? '不能选' : p === me_ ? '自己' : p.name))
        option.disabled = !ok
        option.className = 'aim'
        option.onpointerenter = () => seatEls.get(p)?.classList.add('over')
        option.onpointerleave = () => seatEls.get(p)?.classList.remove('over')
        options.push(option)
      }
    } else if (pending?.kind === 'options')
      options.push(...pending.choices.map(([value, label]) => button(label, () => answer(value))))
    else if (pending?.extras) options.push(...pending.extras.map(([, label], i) => button(label, () => submit({ id: pending.id, extra: i }))))
    else if (myTurn && !inspect)
      for (const key of Object.keys(skills))
        if (canSkill(me_, key)) options.push(withSkill(button(skills[key].name, () => submit({ id: room.playId, skill: key })), skillInfo.get(skills[key].name)))
    if (pending?.kind === 'options') for (const option of options) option.classList.add('aim')
    el('targets').replaceChildren(...options)
    el('targets').classList.toggle('people', aiming)
    el('mentions').replaceChildren(
      ...(room.picking
        ? room.players.filter((p) => p !== me_).map((p) => button('@' + p.name, () => mention(p)))
        : []),
    )
    // 响应时只有一种牌可出，就直接给出按钮，不必再去找牌。
    const kinds = new Set(pending?.respond ? pending.choices.map((c) => c.name) : [])
    const send = el('send')
    send.hidden = !(kinds.size === 1 || multiple || (myTurn && selected && !aiming))
    const count = pending?.picked.length || 0
    send.disabled = send.hidden || (multiple && (count < Math.max(1, pending.min) || count > pending.max))
    send.textContent = multiple
      ? pending.verb + ' ' + count + (pending.min === pending.max ? '/' + pending.max : '') + ' 张'
      : kinds.size === 1
        ? '打出' + names[pending.choices[0].name]
        : selected
          ? '使用' + names[selected.name]
          : ''
    el('cancel').hidden = !(myTurn && inspect)
  }
  el('pass').onclick = () => {
    if (room.ended) return again()
    if (hero()?.auto) return room.link.auto?.(false)
    if (room.pending) return answer(null)
    if (room.playId) submit({ id: room.playId, skip: true })
  }
  el('at').onclick = () => {
    room.picking = !room.picking
    controls()
  }
  el('draft').oninput = (event) => {
    room.draft = event.target.value
  }
  el('chat').onsubmit = (event) => {
    event.preventDefault()
    if (!room.draft.trim()) return
    const text = room.draft.trim()
    room.draft = ''
    render()
    room.link.say(text)
  }
  el('send').onclick = () => {
    const { pending } = room
    if (pending) answer(pending.respond ? [pending.choices[0]] : pending.picked)
    else play()
  }
  el('cancel').onclick = () => {
    resetChoice()
    render()
  }
  function showAtlas(tab) {
    const catalog = el('catalog')
    catalog.replaceChildren()
    el('detail').textContent = ''
    el('detailArt').replaceChildren()
    for (const btn of el('tabs').querySelectorAll('button'))
      btn.setAttribute('aria-pressed', btn.dataset.tab === tab)
    if (tab === 'rules') {
      el('counts').textContent = ''
      catalog.append(...manual())
      return
    }
    if (tab === 'cards') {
      el('counts').textContent = '牌库图鉴 · ' + Object.keys(names).length + ' 种 ' + deck.length + ' 张' +
        (room ? ' · 待摸 ' + room.pile.length + ' · 弃牌 ' + room.discard.length : '')
      // 编号就是在牌堆里的次序，和牌局里发到的是同一张图。
      const all = deck.map(([suit, rank, name], i) => ({ suit, rank, name, no: i + 1 }))
      const where = { weapon: '武器', armor: '防具', defense: '防御坐骑', offense: '进攻坐骑', treasure: '宝物' }
      for (const [sort, title] of [['basic', '基本牌'], ['trick', '锦囊牌'], ['gear', '装备牌']]) {
        const kinds = Object.keys(names).filter((key) => sortOf(key) === sort)
        catalog.append(node('h4', title + ' · ' + all.filter((card) => sortOf(card.name) === sort).length + ' 张'))
        for (const key of kinds) {
          const copies = all.filter((card) => card.name === key)
          const item = button('', () => {
            const note = sort === 'gear' ? where[slots[key]] : delayed.includes(key) ? '延时锦囊' : title.slice(0, 2)
            el('detail').textContent = names[key] + ' · ' + note + ' · 共 ' + copies.length + ' 张\n' + help[key].replace(/^(武器|防具|宝物|防御坐骑|进攻坐骑) · /, '')
            const row = node('div', '', 'duel-copies')
            row.append(...copies.map(cardFace))
            el('detailArt').replaceChildren(row)
            for (const other of catalog.querySelectorAll('button')) other.setAttribute('aria-pressed', item === other)
          })
          item.className = 'kind'
          item.append(cardFace(copies[0]), node('span', names[key] + (copies.length > 1 ? ' ×' + copies.length : '')))
          for (const img of item.querySelectorAll('img')) img.loading = 'lazy'
          catalog.append(item)
        }
      }
    } else {
      const seated = new Set(room?.players.map((p) => p.role))
      el('counts').textContent =
        '武将图鉴 · ' +
        packs.map((name) => name + ' ' + atlas.filter((h) => h.pack === name).length).join(' · ') +
        ' · 强将要在开桌时打开开关才会出现'
      let current
      for (const hero of atlas) {
        const item = button(
          hero.name,
          () => {
            current = item
            el('detailArt').replaceChildren(artButton(hero.name, () => item.click()))
            el('detail').textContent =
              hero.group +
              ' · ' +
              hero.sex +
              ' · ' +
              hero.hp +
              ' 血' +
              (hero.lord ? ' · 主公技' : '') +
              ' · ' +
              hero.pack +
              (playable.includes(hero) ? '' : ' · 技能未开放') +
              '\n' +
              hero.skills
                .map(
                  (sk) =>
                    sk.name +
                    '：' +
                    sk.info,
                )
                .join('\n')
            for (const other of catalog.children)
              other.setAttribute('aria-pressed', item === other)
          },
        )
        item.prepend(facePic(hero.name), node('b', hero.group, 'duel-group ' + hero.group))
        item.append(node('small', hero.skills.map((sk) => sk.name).join(' ')))
        withHero(item, hero.name)
        if (seated.has(hero.name)) item.setAttribute('data-seated', 'true')
        catalog.append(item)
      }
      const mine = [...catalog.children].find((item) => item.getAttribute('data-seated'))
      ;(mine || catalog.firstChild).click()
      return
    }
    catalog.firstChild?.click()
  }
  el('skills').onclick = () => {
    showAtlas('heroes')
    el('guide').showModal()
  }
  el('library').onclick = () => {
    showAtlas('cards')
    el('guide').showModal()
  }
  el('tabs').onclick = (event) => {
    const tab = event.target.dataset.tab
    if (tab) showAtlas(tab)
  }
  // 消息区从底部往上排，scrollTop 为 0 就是最新一条，往上翻是负数。
  el('feed').onscroll = () => {
    if (panel.hidden || !el('feed').clientHeight) return
    follow = el('feed').scrollTop > -40
    if (follow) el('latest').hidden = true
  }
  el('latest').onclick = () => {
    follow = true
    el('latest').hidden = true
    el('feed').scrollTo({ top: 0, behavior: calm.matches ? 'instant' : 'smooth' })
  }
  // ---- 牌桌聊天。它浮在自己的占位上往上长，展开、收起和弹出键盘都不会挤动牌桌。
  const isOpen = () => !docked() && el('log').classList.contains('open')
  const body = panel.querySelector('.duel-body')
  let held = null
  let release = 0
  function fitTable() {
    if (view !== 'table') return
    const { clientWidth: width, clientHeight: height } = panel
    // 展开时锁住牌桌高度，键盘只会盖住下半截；转屏或窗口变大时重新排。
    if (held && (held.width !== width || height > held.height)) held = null
    if (!held) {
      panel.classList.toggle('mid', height <= 800)
      panel.classList.toggle('tiny', height <= 600)
      // 手机横屏：对手和牌桌在左，聊天在右，自己和手牌排在底下一行。
      panel.classList.toggle('sideways', height <= 500 && width >= 560)
      const short = panel.classList.contains('short')
      if (panel.classList.toggle('short', height <= 780) !== short && room) render()
      panel.style.setProperty('--dock', Math.max(74, Math.min(168, height * 0.17)) + 'px')
      body.style.height = ''
      if (isOpen()) hold()
    }
    fitLog()
  }
  function hold() {
    clearTimeout(release)
    if (held) return
    held = { width: panel.clientWidth, height: panel.clientHeight }
    body.style.height = body.offsetHeight + 'px'
  }
  function fitLog() {
    const outer = panel.getBoundingClientRect()
    const bottom = el('slot').getBoundingClientRect().bottom - outer.top
    const lift = Math.max(0, bottom - panel.clientHeight + 6)
    // 够高就停在对手座位下面，座位还能看、还能点；不够高才盖过去。
    const under = el('roster').getBoundingClientRect().bottom - outer.top + 6
    const top = bottom - lift - under >= 240 ? under : 50
    el('log').style.setProperty('--lift', lift + 'px')
    el('log').style.setProperty('--tall', Math.max(120, bottom - lift - top) + 'px')
  }
  function toggleLog(open) {
    if (docked()) return open ? showSide(true) : undefined
    const log = el('log')
    if (isOpen() === open) return
    if (open) {
      // 聊天里已经有这些话，座位上的气泡就先收掉。
      for (const item of el('fx').querySelectorAll('.fx-say')) item.remove()
      hold()
      fitLog()
    } else
      release = setTimeout(() => {
        held = null
        fitTable()
      }, 450)
    follow = true
    el('feed').scrollTop = 0
    el('latest').hidden = true
    // 展开后会多出摸牌、扣血等小字，让原来的几行滑到新位置，不要闪过去。
    const tail = [...el('lines').children].slice(-16)
    const base = () => el('lines').getBoundingClientRect().bottom
    const from = base()
    const old = tail.map((line) => (line.offsetHeight ? from - line.getBoundingClientRect().bottom : null))
    log.classList.toggle('open', open)
    el('grip').setAttribute('aria-expanded', open)
    watchBack(open)
    const to = base()
    tail.forEach((line, i) => {
      if (!line.offsetHeight) return
      if (old[i] === null) return animate(line, [{ opacity: 0 }, { opacity: 0, offset: 0.4 }, { opacity: 1 }], 360)
      const shift = to - line.getBoundingClientRect().bottom - old[i]
      if (shift) animate(line, [{ transform: 'translateY(' + shift + 'px)' }, { transform: 'none' }], 360)
    })
    if (!open) {
      if (room?.picking) {
        room.picking = false
        controls()
      }
      el('draft').blur()
    }
  }
  el('draft').onfocus = () => toggleLog(true)
  // 按住聊天往上拉就跟着手指长高，往下拉收起；轻点直接展开或收起。
  let tug = null
  function pullStart(event) {
    if (docked()) return
    const grip = event.target.closest('[data-part=grip]')
    // 展开后整条顶栏都能拖；手指从消息列表往下拉，列表已经到顶时也能收起。
    const list = !grip && isOpen()
    if (event.button || (!grip && event.target.closest('textarea,button')) || (list && !(event.pointerType === 'touch' && event.target.closest('[data-part=feed]') && atTop()))) return
    fitLog()
    const log = el('log')
    tug = {
      id: event.pointerId,
      y: event.clientY,
      last: event.clientY,
      time: event.timeStamp,
      speed: 0,
      height: log.offsetHeight,
      moved: false,
      list,
    }
  }
  function pullMove(event) {
    if (!tug || event.pointerId !== tug.id) return
    const log = el('log')
    if (!tug.moved) {
      if (tug.list && event.clientY < tug.y - 3) return void (tug = null)
      if (Math.abs(event.clientY - tug.y) < 6) return
      tug.moved = true
      log.setPointerCapture(tug.id)
      log.classList.add('pulling')
    }
    const dt = event.timeStamp - tug.time
    if (dt > 0) tug.speed = (event.clientY - tug.last) / dt
    tug.last = event.clientY
    tug.time = event.timeStamp
    const tall = parseFloat(log.style.getPropertyValue('--tall'))
    const low = el('slot').offsetHeight
    log.style.height = Math.max(low, Math.min(tall, tug.height + tug.y - event.clientY)) + 'px'
  }
  function pullEnd(event) {
    if (!tug || event.pointerId !== tug.id) return
    const { moved, speed } = tug
    tug = null
    if (!moved) return
    const log = el('log')
    const tall = parseFloat(log.style.getPropertyValue('--tall'))
    const low = el('slot').offsetHeight
    const open = Math.abs(speed) > 0.35 ? speed < 0 : log.offsetHeight > (tall + low) / 2
    log.classList.remove('pulling')
    log.style.height = ''
    toggleLog(open)
    // 拖动结束时浏览器还会补一次点击，别让它又切回去。
    pulledAt = event.timeStamp
  }
  let pulledAt = -1e3
  // 消息列表是倒着排的，滚到顶时 scrollTop 是负的最大值。
  function atTop() {
    const feed = el('feed')
    return feed.scrollHeight - feed.clientHeight + feed.scrollTop < 2
  }
  // 列表到顶还往下拉时，别让浏览器接管成滚动。
  let touchY = 0
  el('feed').addEventListener('touchstart', (event) => (touchY = event.touches[0].clientY), { passive: true })
  el('feed').addEventListener('touchmove', (event) => {
    if (isOpen() && tug?.list && event.cancelable && (tug.moved || event.touches[0].clientY > touchY)) event.preventDefault()
  }, { passive: false })
  // 聊天展开时，点外面任何地方都只负责收起，不会顺手出牌或选人。
  let hushed = -1e3
  panel.addEventListener('pointerdown', (event) => {
    if (!isOpen() || event.target.closest('[data-part=log],.duel-head button,dialog')) return
    event.preventDefault()
    event.stopPropagation()
    hushed = event.timeStamp
    toggleLog(false)
  }, true)
  panel.addEventListener('click', (event) => {
    if (event.detail && event.timeStamp - hushed < 700) {
      hushed = -1e3
      event.preventDefault()
      event.stopPropagation()
    }
  }, true)
  // 轮到自己出牌或回应时，聊天自动收成小条；没发出去的字留在输入框里。
  let yielded = null
  function yieldTable() {
    const step = room.pending ? (room.pending.id ?? room.pending) : (room.playPhase && !room.busy && !room.ended && hero()?.playerid === room.turn ? 'play' + room.round : null)
    if (step === yielded) return
    yielded = step
    if (step && isOpen()) queueMicrotask(() => isOpen() && toggleLog(false))
  }
  // 手机的返回手势先收聊天，不退出牌桌。
  let unwatch = null
  function watchBack(on) {
    const win = pane.ownerDocument.defaultView
    if (!on) {
      const stop = unwatch
      unwatch = null
      return stop?.()
    }
    if (unwatch) return
    if (win.CloseWatcher) {
      const watcher = new win.CloseWatcher()
      watcher.onclose = () => {
        unwatch = null
        toggleLog(false)
      }
      unwatch = () => watcher.destroy()
      return
    }
    if (!win.matchMedia('(pointer: coarse)').matches) return
    win.history.pushState({ ...win.history.state, duelChat: true }, '')
    const back = (event) => {
      win.removeEventListener('popstate', back, true)
      event.stopImmediatePropagation()
      if (!unwatch) return
      unwatch = null
      toggleLog(false)
    }
    win.addEventListener('popstate', back, true)
    unwatch = () => {
      if (win.history.state?.duelChat) win.history.back()
      else win.removeEventListener('popstate', back, true)
    }
  }
  // 只看不选的弹窗，点外面就关。
  panel.addEventListener('click', (event) => {
    const dialog = event.target
    if (dialog.localName !== 'dialog' || !['menu', 'guide', 'seat', 'record', 'roles', 'look'].includes(dialog.dataset.part)) return
    const r = dialog.getBoundingClientRect()
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close()
  })
  el('log').addEventListener('pointerdown', pullStart)
  panel.addEventListener('pointermove', pullMove)
  panel.addEventListener('pointerup', pullEnd)
  panel.addEventListener('pointercancel', pullEnd)
  el('grip').onclick = (event) => {
    if (event.timeStamp - pulledAt > 300) toggleLog(!isOpen())
  }
  el('feed').onclick = (event) => {
    if (event.timeStamp - pulledAt > 300 && !event.target.closest('button')) toggleLog(true)
  }
  // ---- 电脑上聊天和记录放在牌桌左边，不遮桌面。手机上仍是桌面下沿的小条。
  const aside = h('aside', { class: 'cm-duel duel-side', hidden: true, 'aria-label': '牌局聊天和记录' })
  const sideHead = node('div', '', 'duel-head')
  const sideClose = button('', () => showSide(false))
  sideClose.className = 'cm-ibtn'
  sideClose.setAttribute('aria-label', '收起聊天')
  sideClose.title = '收起聊天'
  sideClose.append(glyph('close'))
  sideHead.append(node('strong', '聊天和记录'), sideClose)
  aside.append(sideHead)
  pane.append(aside)
  let sideOn = recall('duel-side')?.on ?? true
  let unread = 0
  // 放得下牌桌加侧栏时才用侧栏。
  const docked = () => el('log').parentNode === aside
  function dock() {
    const table = canDock() && !panel.hidden && view === 'table' && !!room
    if (table !== docked()) {
      if (table) {
        el('log').classList.remove('pulling')
        el('log').style.height = ''
        toggleLog(false)
        clearTimeout(release)
        held = null
        body.style.height = ''
      }
      el('log').classList.toggle('open', table)
      ;(table ? aside : el('slot')).append(el('log'))
    }
    const open = table && sideOn
    aside.hidden = !open
    el('sideOpen').hidden = !table
    el('sideOpen').setAttribute('aria-expanded', open)
    el('slot').hidden = table
    // 群聊那一栏太窄就整个让给侧栏，牌桌的大小和位置都不变。
    const rest = pane.clientWidth - parseFloat(pane.style.getPropertyValue('--guess-w')) - 8
    const cover = open && rest < 600
    pane.style.setProperty('--duel-side', open ? (cover ? rest + 8 : 320) + 'px' : '8px')
    if (cover && !pane.classList.contains('duel-cover') && savedScroll === null) savedScroll = scroller.scrollTop
    pane.classList.toggle('duel-sided', open)
    pane.classList.toggle('duel-cover', cover)
    aside.classList.toggle('flat', aside.clientWidth > aside.clientHeight)
    if (!cover && pane.classList.contains('gr-wide')) restoreScroll()
    if (open) countUnread(0)
  }
  function showSide(on) {
    if (!docked() || sideOn === on) return
    sideOn = on
    store('duel-side', { on })
    const inside = aside.contains(pane.ownerDocument.activeElement)
    dock()
    fitTable()
    if (on) {
      follow = true
      el('feed').scrollTop = 0
      el('latest').hidden = true
      animate(aside, [{ transform: 'translateX(-24px)', opacity: 0 }, { transform: 'none', opacity: 1 }], 220)
    } else if (inside) el('sideOpen').focus({ preventScroll: true })
  }
  function countUnread(n) {
    unread = n
    el('sideOpen').textContent = n ? '聊天 ' + Math.min(n, 99) : '聊天'
    el('sideOpen').setAttribute('aria-label', n ? '聊天，' + n + ' 条新消息' : '聊天')
    el('sideOpen').classList.toggle('fresh', n > 0)
  }
  el('sideOpen').onclick = () => showSide(!sideOn)
  aside.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    if (quips.hidden) showSide(false)
    else hideQuips(true)
  })
  // ---- 快捷回应：点一下就发。发完隔几秒才能再发，免得刷屏。
  const quips = node('div', '', 'duel-quips')
  quips.hidden = true
  quips.setAttribute('role', 'group')
  quips.setAttribute('aria-label', '快捷回应')
  let quietUntil = 0
  let quietTimer = 0
  function hideQuips(focus = false) {
    if (quips.hidden) return
    quips.hidden = true
    el('quick').setAttribute('aria-expanded', 'false')
    if (focus) el('quick').focus({ preventScroll: true })
  }
  function showQuips() {
    const role = hero()?.role
    const own = heroLines[role] || []
    const option = (text) =>
      button(text, () => {
        if (Date.now() < quietUntil) return
        quietUntil = Date.now() + 5000
        hideQuips()
        coolQuips()
        room.link.say(text)
      })
    quips.replaceChildren(...(own.length ? [node('small', role)] : []), ...own.map(option), ...commonLines.map(option))
    const host = docked() ? aside : panel
    host.append(quips)
    quips.hidden = false
    const outer = host.getBoundingClientRect()
    quips.style.bottom = Math.max(8, outer.bottom - el('chat').getBoundingClientRect().top + 6) + 'px'
    el('quick').setAttribute('aria-expanded', 'true')
    animate(quips, [{ transform: 'translateY(10px)', opacity: 0 }, { transform: 'none', opacity: 1 }], 160)
    if (keyed) quips.querySelector('button').focus({ preventScroll: true })
  }
  function coolQuips() {
    clearInterval(quietTimer)
    const tick = () => {
      const left = Math.ceil((quietUntil - Date.now()) / 1000)
      el('quick').disabled = left > 0
      el('quick').textContent = left > 0 ? left + ' 秒' : '快捷'
      if (left <= 0) clearInterval(quietTimer)
    }
    quietTimer = setInterval(tick, 250)
    tick()
  }
  el('quick').onclick = () => (quips.hidden ? showQuips() : hideQuips())
  for (const host of [panel, aside])
    host.addEventListener('pointerdown', (event) => {
      if (!quips.hidden && !event.target.closest('.duel-quips,[data-part=quick]')) hideQuips()
    }, true)
  el('menuOpen').onclick = openMenu
  el('close').onclick = () => el('guide').close()
  return { open, close, destroy, hear, visit }
}
