export type Seat = 0 | 1
type Pair<T> = [T, T]
type TrapCard = 'ward' | 'cancel' | 'mirage' | 'puppet' | 'debt'
type Item = 'lens' | 'probe' | 'pass' | 'seal' | 'eject' | 'heal' | 'serum' | 'cuffs' | 'double' | 'barrel' | 'swap' | 'invert' | 'steal' | 'pawn' | 'break' | 'bet' | TrapCard
export type Move = Exclude<Item,'mirage'|'bet'> | 'mirageLive' | 'mirageBlank' | 'betLive' | 'betBlank' | 'self' | 'opponent' | 'redeem'
type Trap = { card: TrapCard; turns: number; preset: boolean | null }
type BulletHint = {index:number;live:boolean}
type FiredShell = {live:boolean;inverted?:true}
type Effect = Item | 'trap-set' | 'redeem' | 'shield' | 'bet-result' | 'heal-harm'
type PublicLog = {seat: Seat | null; text: string; effect?: Effect; mark?: 'live' | 'blank'; delta?: number}
type SceneKind = 'round' | 'duel-won' | 'live' | 'blank' | 'item'
type MatchSeries = {maxHp:number;duel:number;wins:Pair<number>;starter:Seat;initialShield:Pair<number>}
type SceneEvent = {
  seq: number; kind: SceneKind; actor: Seat | null; target: Seat | null; log: PublicLog[]
  round: number; hp: Pair<number>; maxHps: Pair<number>; shield: Pair<number>; handSizes: Pair<number>; live: number; blanks: number
  invertNext?: boolean
  duel?: number
  duelWins?: Pair<number>
  hands?: Pair<Item[]>
  doubleDamage?: Pair<boolean>
  skipTurns?: Pair<number>
  sealed?: Seat | null
  bets?: Pair<boolean|null>
  traps?: Pair<{turns:number}|null>
  firedShells?: FiredShell[]
}
type Random = () => number
const random: Random = () => crypto.getRandomValues(new Uint32Array(1))[0] / 0x100000000
const other = (seat: Seat): Seat => seat === 0 ? 1 : 0
// 验弹镜权重较高，允许同一手牌中有多张，也可成对用于解除契约。
const pool: Item[] = ['lens','lens','lens','probe','pass','seal','eject','heal','double','ward','cancel','mirage','swap','invert','puppet','steal','pawn','break','bet','debt']
const seriesPool: Item[] = ['lens','probe','heal','serum','cuffs','barrel','steal','invert']
const seats = [0,1] as const
const maxHp = (round:number) => round+2

export const AI_LEVELS = [
  {id:'keeper',hp:3,shield:0,name:'地狱守门人',help:'现有难度，适合熟悉规则。',trials:48,depth:64,tactical:false},
  {id:'undying',hp:5,shield:1,name:'不死者',help:'更充分评估风险与保命时机。',trials:96,depth:80,tactical:true},
  {id:'ferryman',hp:6,shield:1,name:'摆渡人',help:'规划窥视、拆陷阱与道具连招。',trials:144,depth:96,tactical:true},
  {id:'consul',hp:8,shield:2,name:'死亡执政官',help:'更仔细推演对手的反击与资源消耗。',trials:208,depth:112,tactical:true},
  {id:'emperor',hp:8,shield:2,name:'苍白皇帝',help:'高难挑战，深入权衡多回合攻防与残局。',trials:288,depth:128,tactical:true},
  {id:'death',hp:10,shield:3,name:'死神',help:'最高难度，充分推演攻防和不利局面。',trials:384,depth:160,tactical:true},
] as const
export type AiLevel = typeof AI_LEVELS[number]['id']
export const aiProfile = (id:AiLevel='keeper') => AI_LEVELS.find(p=>p.id===id)??AI_LEVELS[0]
export const isAiLevel = (id:unknown):id is AiLevel => AI_LEVELS.some(p=>p.id===id)

export interface Board {
  series?: MatchSeries
  aiLevel?: AiLevel
  baseHp?: Pair<number>
  shield?: Pair<number>
  turn: Seat
  hp: Pair<number>
  hands: Pair<Item[]>
  traps: Pair<Trap | null>
  reading: Pair<boolean | null>
  hints?: Pair<BulletHint|null>
  phoneReadouts?: Pair<BulletHint|null>
  firedShells?: FiredShell[]
  distorted: Pair<boolean>
  spentSeal: Pair<boolean>
  sealed: Seat | null
  // 旧版本已保存的盘面没有这两个字段，读取时按未蓄力、无需跳过处理。
  doubleDamage?: Pair<boolean>
  skipTurns?: Pair<number>
  bets?: Pair<boolean|null>
  invertNext?: boolean
  turnSerial?: number
  contract: 0 | 1 | 2
  round: number // 已保存的字段名，含义为当前回合内的弹舱阶段。
  deck: boolean[]
  winner: Seat | null
  log: PublicLog[]
  scene?: SceneEvent[]
}

const hpLimits = (b:Board):Pair<number> => b.series?[b.series.maxHp,b.series.maxHp]:
  [(b.baseHp?.[0]??3)+b.round-1,(b.baseHp?.[1]??3)+b.round-1]
const handLimit=(b:Board)=>b.series?.maxHp??4
const visibleHands=(b:Board):Pair<Item[]>|null=>b.series?[[...b.hands[0]],[...b.hands[1]]]:null

function record(b: Board, seat: Seat | null, text: string, effect?: Effect, mark?: boolean, delta?: number) {
  const entry: PublicLog={seat,text}
  if(b.scene&&effect) {
    entry.effect=effect
    if(mark!==undefined) entry.mark=mark?'live':'blank'
    if(delta!==undefined) entry.delta=delta
  }
  b.log.push(entry)
  if (b.log.length > 40) b.log.shift()
}

// Replay effects may describe only what the associated public log already reveals.
function recordScene(b: Board, kind: SceneKind, actor: Seat | null, target: Seat | null, log: PublicLog[]) {
  if (!b.scene) return
  const live=b.deck.filter(Boolean).length
  b.scene.push({seq:(b.scene.at(-1)?.seq??0)+1,kind,actor,target,log,round:b.round,
    hp:[...b.hp],maxHps:hpLimits(b),shield:[...(b.shield??[0,0])],handSizes:[b.hands[0].length,b.hands[1].length],live,blanks:b.deck.length-live,
    doubleDamage:[...(b.doubleDamage??[false,false])],skipTurns:[...(b.skipTurns??[0,0])],sealed:b.sealed,
    bets:[...(b.bets??[null,null])],traps:[b.traps[0]&&{turns:b.traps[0].turns},b.traps[1]&&{turns:b.traps[1].turns}],
    invertNext:!!b.invertNext,...(b.series?{duel:b.series.duel,duelWins:[...b.series.wins] as Pair<number>,hands:visibleHands(b)!,firedShells:[...(b.firedShells??[])]}:{})})
  if (b.scene.length>40) b.scene.shift()
}

function refill(b: Board, rng: Random) {
  b.round++
  if(b.hints) b.hints=[null,null]
  if(b.phoneReadouts) b.phoneReadouts=[null,null]
  let live=b.round*3,blanks=maxHp(b.round)
  if(b.series) {
    b.firedShells=[]
    const total=3+Math.floor(rng()*6)
    // 两种弹药各至少占约三分之一，允许范围内的每种配比等概率出现。
    const minPerType=Math.round(total/3)
    live=minPerType+Math.floor(rng()*(total-2*minPerType+1))
    blanks=total-live
  }
  const limits=hpLimits(b)
  if(!b.series) b.hp=b.round===1?[...limits]:[Math.min(limits[0],b.hp[0]+1),Math.min(limits[1],b.hp[1]+1)]
  b.deck = [...Array<boolean>(live).fill(true),...Array<boolean>(blanks).fill(false)]
  for (let i = b.deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[b.deck[i], b.deck[j]] = [b.deck[j], b.deck[i]]
  }
  const dealt:Pair<number>=[0,0]
  for (const s of seats) {
    const hand = b.hands[s]
    const room=Math.max(0,handLimit(b)-hand.length)
    const count=b.series?room:Math.min(room,b.round===1?3:2)
    dealt[s]=count
    for (let i = 0; i < count; i++) {
      const cards = b.series?seriesPool:b.spentSeal[s] || hand.includes('seal') ? pool.filter(x => x !== 'seal') : pool
      hand.push(cards[Math.floor(rng() * cards.length)])
    }
  }
  const bullets=live+' 发实弹、'+blanks+' 发空弹。'
  if(b.series) {
    const supplies=dealt[0]===dealt[1]?'各补 '+dealt[0]+' 件道具':'双方分别补 '+dealt.join(' / ')+' 件道具'
    const phase='第 '+b.round+' 阶段，'+supplies+'，装入 '+bullets
    record(b,null,b.round===1?'第 '+b.series.duel+' 回合开始，双方各有 '+b.series.maxHp+' 点生命。'+phase:phase)
  } else record(b,null,'第 '+b.round+' 轮开始，'+(b.round===1?'双方生命 '+b.hp[0]+' / '+b.hp[1]:'双方各回复 1 点生命，上限 '+limits[0]+' / '+limits[1]+' 点')+'，'+bullets)
}

export function startBoard(rng: Random = random,level?:AiLevel,aiSeat:Seat=1): Board {
  const starter:Seat=rng()<.5?0:1
  const cap=3+Math.floor(rng()*3)
  const shield:Pair<number>=[0,0]
  if(level) shield[other(aiSeat)]=aiProfile(level).shield
  const board: Board = {
    series:{maxHp:cap,duel:1,wins:[0,0],starter,initialShield:[...shield]}, aiLevel:level, shield,
    turn:starter,hp:[cap,cap],hands:[[],[]],traps:[null,null],
    reading: [null,null], distorted: [false,false], spentSeal: [false,false], sealed: null,
    doubleDamage: [false,false], skipTurns: [0,0], bets: [null,null],
    contract: 0, round: 0, deck: [], winner: null, log: [],
  }
  refill(board, rng)
  return board
}

export function startTableBoard(level?:AiLevel): Board {
  const board=startBoard(random,level)
  board.scene=[]
  recordScene(board,'round',null,null,board.log.slice(-1))
  return board
}

function recordRefill(b:Board,rng:Random) {
  refill(b,rng)
  if(b.scene) recordScene(b,'round',null,null,b.log.slice(-1))
}

function winDuel(b:Board,winner:Seat,rng:Random) {
  const series=b.series
  if(!series) {b.winner=winner;return}
  series.wins[winner]++
  record(b,winner,'赢下第 '+series.duel+' 回合，当前比分 '+series.wins.join(' : ')+'。')
  if(b.scene) recordScene(b,'duel-won',winner,other(winner),b.log.slice(-1))
  if(series.wins[winner]===2) {b.winner=winner;return}
  series.duel++
  series.starter=other(series.starter)
  b.turn=series.starter
  b.turnSerial=(b.turnSerial??0)+1
  b.round=0
  b.hp=[series.maxHp,series.maxHp]
  b.shield=[...series.initialShield]
  b.hands=[[],[]]
  b.traps=[null,null]
  b.reading=[null,null]
  b.distorted=[false,false]
  b.spentSeal=[false,false]
  b.sealed=null
  b.contract=0
  b.doubleDamage=[false,false]
  b.skipTurns=[0,0]
  b.bets=[null,null]
  b.invertNext=false
  recordRefill(b,rng)
}

export function moves(b: Board, s: Seat): Move[] {
  if (b.winner !== null || b.turn !== s) return []
  if (b.contract === 1) return ['self']
  if (b.contract === 2) {
    return b.hands[s].filter(x => x === 'lens').length >= 2 ? ['opponent','redeem'] : ['opponent']
  }
  const legal: Move[] = ['self','opponent']
  if (b.sealed === s) return legal
  for (const item of new Set(b.hands[s])) {
    if (b.series&&!seriesPool.includes(item)) continue
    if (item === 'seal' && (b.spentSeal[s] || b.deck.length < 2)) continue
    if ((item==='serum'||item==='heal')&&b.hp[s]>=hpLimits(b)[s]) continue
    if ((item==='double'||item==='barrel')&&b.doubleDamage?.[s]) continue
    if (item==='probe'&&b.series&&b.deck.length<2) continue
    if (item==='cuffs'&&b.skipTurns?.[other(s)]) continue
    if (item === 'swap' && b.deck.length<2) continue
    if (item === 'invert' && b.invertNext) continue
    if (item === 'steal' && !b.hands[other(s)].length) continue
    if (item === 'pawn' && (b.hp[s]<=1 || b.hands[s].length>3)) continue
    if (item === 'break' && !b.traps[other(s)]) continue
    if (item === 'bet' && b.bets?.[s]!=null) continue
    if (['ward','cancel','mirage','puppet','debt'].includes(item) && b.traps[s]) continue
    if (item === 'mirage') legal.push('mirageLive','mirageBlank')
    else if(item === 'bet') legal.push('betLive','betBlank')
    else legal.push(item)
  }
  return legal
}

function endTurn(b: Board) {
  b.skipTurns ??= [0,0]
  while (true) {
    b.turnSerial=(b.turnSerial??0)+1
    const incoming = other(b.turn)
    const trap = b.traps[incoming]
    if (trap && --trap.turns === 0) {
      b.traps[incoming] = null
      record(b, incoming, '暗置陷阱已过期。')
    }
    if (b.sealed === b.turn) b.sealed = null
    b.turn = incoming
    if (!b.skipTurns[incoming]) return
    b.skipTurns[incoming]--
    record(b,incoming,b.series?'手铐生效，跳过本次行动。':'支付伤害翻倍的代价，跳过本回合。')
  }
}

const reveal = (hit:boolean) => hit ? '实弹' : '空弹'

function moveHints(b:Board,indexAfter:(index:number)=>number) {
  if(!b.hints) return
  for(const seat of seats) {
    const hint=b.hints[seat]
    if(!hint) continue
    const index=indexAfter(hint.index)
    b.hints[seat]=index<0?null:{...hint,index}
  }
}

function takeBullet(b:Board) {
  moveHints(b,index=>index-1)
  return b.deck.shift()!
}
const trapNames = {ward:'防封印陷阱', cancel:'抵消道具陷阱', mirage:'伪造读数陷阱',puppet:'挡伤陷阱',debt:'反缴道具陷阱'}
function trigger(b: Board, owner: Seat) {
  const trap = b.traps[owner]!
  b.traps[owner] = null
  record(b, owner, '陷阱发动：' + trapNames[trap.card] + '！' +
    ({ward:'对手施加的封印被抵消。',cancel:'对手刚打出的道具失效。',mirage:'对手验弹镜的读数已被替换。',puppet:'这次来自对手的伤害减少 1 点。',debt:'对手的偷牌或封印被抵消，并缴纳一张随机手牌。'}[trap.card]),trap.card)
  return trap
}

function reward(b:Board,s:Seat,count:number,rng:Random) {
  for(let i=0;i<count && b.hands[s].length<handLimit(b);i++) {
    const cards=pool.filter(x=>x!=='pawn'&&x!=='bet'&&(x!=='seal'||(!b.spentSeal[s]&&!b.hands[s].includes('seal'))))
    b.hands[s].push(cards[Math.floor(rng()*cards.length)])
  }
}
function transfer(b:Board,from:Seat,to:Seat,rng:Random) {
  if(!b.hands[from].length) return
  const [card]=b.hands[from].splice(Math.floor(rng()*b.hands[from].length),1)
  if(b.hands[to].length<handLimit(b)) b.hands[to].push(card)
  else record(b,to,'手牌已满，缴获的道具被丢弃。')
}

export function play(b: Board, s: Seat, move: Move, rng: Random = random): boolean {
  if (!moves(b,s).includes(move)) return false
  if(b.hints&&!b.phoneReadouts) b.phoneReadouts=[...b.hints]
  const previousLog=b.scene ? b.log.at(-1) : undefined
  let kind: SceneKind='item', target: Seat | null=null
  let duelWinner: Seat|null=null
  b.doubleDamage ??= [false,false]
  b.skipTurns ??= [0,0]
  b.bets ??= [null,null]
  b.shield ??= [0,0]
  const foe = other(s)
  const hand = b.hands[s]
  if (move === 'redeem') {
    for (let i = 0; i < 2; i++) hand.splice(hand.indexOf('lens'),1)
    b.contract = 0
    record(b,s,'交出两张验弹镜，解除自己的连击义务。','redeem')
    return logMove()
  }
  if (move === 'self' || move === 'opponent') {
    target = move === 'self' ? s : foe
    const original=takeBullet(b)
    const hit=b.invertNext?!original:original
    if(b.invertNext) record(b,s,'反转生效，原本的'+reveal(original)+'变成了'+reveal(hit)+'。','invert',hit)
    if(b.series) (b.firedShells??=[]).push(b.invertNext?{live:hit,inverted:true}:{live:hit})
    b.invertNext=false
    kind=hit?'live':'blank'
    b.reading = [null,null]
    b.distorted = [false,false]
    const damage = b.doubleDamage[s] ? 2 : 1
    b.doubleDamage[s] = false
    let received=damage
    if(hit && target===foe && b.traps[foe]?.card==='puppet') {trigger(b,foe);received--}
    if(hit&&target===foe) {
      const absorbed=Math.min(received,b.shield[target]);b.shield[target]-=absorbed;received-=absorbed
      if(absorbed) record(b,target,'初始护盾吸收 '+absorbed+' 点伤害，剩余 '+b.shield[target]+' 点。','shield')
    }
    if (hit) b.hp[target] = Math.max(0,b.hp[target]-received)
    record(b,s,(target === s ? '选自己，' : '选对手，') + reveal(hit) + (damage===2 ? (hit?'，本发实际造成 '+received+' 点伤害。':'，空弹消耗了双倍伤害。') : '。'))
    if(b.bets[s]!==null) {
      const won=b.bets[s]===hit,recipient=won?s:foe
      b.bets[s]=null
      reward(b,recipient,1,rng)
      record(b,s,'押下一发 · '+(won?'押中':'押错')+'，'+(won?'自己':'对手')+'获得一张道具'+(b.series?'。':'（手牌满则作废）。'),'bet-result',hit)
    }
    if (b.hp[target] === 0) duelWinner=other(target)
    else if (b.contract === 2) b.contract = 1
    else if (b.contract === 1 || hit || target !== s) {
      b.contract = 0
      endTurn(b)
    }
  } else {
    const item = move === 'mirageLive' || move === 'mirageBlank' ? 'mirage' : move === 'betLive' || move === 'betBlank' ? 'bet' : move
    hand.splice(hand.indexOf(item),1)
    if (item === 'seal') b.spentSeal[s] = true
    if (b.traps[foe]?.card === 'cancel') {
      trigger(b,foe)
      return logMove()
    }
    if ((item==='steal'||item==='seal') && b.traps[foe]?.card==='debt') {
      trigger(b,foe)
      if(item==='seal') {b.contract=2;record(b,s,'封印被抵消，仍须先选对手再选自己。')}
      transfer(b,s,foe,rng)
      return logMove()
    }
    switch (item) {
      case 'lens':
        b.distorted[s] = b.traps[foe]?.card === 'mirage'
        b.reading[s] = b.distorted[s] ? trigger(b,foe).preset : b.deck[0]
        record(b,s,b.series?'用透镜查看了下一发。':'用验弹镜查看了下一枚弹药。','lens')
        break
      case 'probe': {
        const first=b.series?1:0
        const index=first+Math.floor(rng()*(b.deck.length-first))
        b.hints??=[null,null]
        b.hints[s]={index,live:b.deck[index]}
        b.phoneReadouts??=[null,null]
        b.phoneReadouts[s]={index:index+(b.firedShells?.length??0),live:b.deck[index]}
        record(b,s,b.series?'用电话私下查验了一发非首发弹药。':'用弹序探针私下查验了一发。','probe')
        break
      }
      case 'pass':
        record(b,s,'交出回合，保留当前盘面。','pass')
        endTurn(b)
        break
      case 'seal':
        b.contract = 2
        record(b,s,'使用禁道具令，须先选对手，再选自己。','seal')
        if (b.traps[foe]?.card === 'ward') trigger(b,foe)
        else b.sealed = foe
        break
      case 'heal': {
        const roll=rng()
        const amount=b.series?(roll<.6?-1:roll<.9?1:2):(roll<.78?1:roll<.98?2:roll<.99?3:-1)
        const before=b.hp[s]
        b.hp[s]=Math.min(hpLimits(b)[s],before+amount)
        const delta=b.hp[s]-before
        if(delta<0) record(b,s,'过期的血清反噬，失去 1 点生命。','heal-harm',undefined,delta)
        else record(b,s,'使用过期的血清，恢复 '+delta+' 点生命。','heal',undefined,delta)
        if(b.hp[s]===0) duelWinner=foe
        break
      }
      case 'serum':
        b.hp[s]++
        record(b,s,'使用血清，恢复 1 点生命。','serum',undefined,1)
        break
      case 'cuffs':
        b.skipTurns[foe]=1
        record(b,s,'使用手铐，对手下一次轮到行动时跳过。','cuffs')
        break
      case 'barrel':
        b.doubleDamage[s]=true
        record(b,s,'装上额外的枪管，下一发实弹造成 2 点伤害。','barrel')
        break
      case 'double':
        b.doubleDamage[s] = true
        b.skipTurns[s]++
        record(b,s,'使用伤害翻倍，下一次开枪伤害翻倍（空弹也会消耗），跳过自己的下一个回合。','double')
        break
      case 'swap':
        ;[b.deck[0],b.deck[1]]=[b.deck[1],b.deck[0]]
        moveHints(b,index=>index<2?1-index:index)
        b.reading=[null,null];b.distorted=[false,false]
        record(b,s,'交换了前两发弹药，验弹读数失效。','swap')
        break
      case 'invert':
        b.invertNext=true
        record(b,s,(b.series?'使用逆转器，下一发弹种反转':'反转下一枪：实际弹种反转')+'，按原弹种扣减弹量。','invert')
        break
      case 'steal':
        transfer(b,foe,s,rng)
        record(b,s,b.series?'使用手套，随机偷走对手一件道具。':'偷走了对手一件随机道具。','steal')
        break
      case 'pawn':
        b.hp[s]--
        reward(b,s,2,rng)
        record(b,s,'扣血换两件：付出 1 点生命，获得两张道具。','pawn')
        break
      case 'break':
        b.traps[foe]=null
        record(b,s,'拆除了对手暗置的陷阱，类型未公开。','break')
        break
      case 'bet':
        b.bets[s]=move==='betLive'
        record(b,s,'押下一发：公开押注自己的下一枪是'+reveal(b.bets[s])+'。','bet',b.bets[s])
        break
      case 'eject': {
        const hit=takeBullet(b)
        record(b,s,'丢弃一发'+reveal(hit)+'。','eject',hit)
        b.reading = [null,null]
        b.distorted = [false,false]
        break
      }
      default:
        b.traps[s] = {card:item, turns:2, preset:item === 'mirage' ? move === 'mirageLive' : null}
        record(b,s,'暗置了一张陷阱，有效期为对手的两个回合。','trap-set')
    }
  }
  logMove()
  if(duelWinner!==null) winDuel(b,duelWinner,rng)
  else if(b.deck.length===0) recordRefill(b,rng)
  return true

  function logMove() {
    if (b.scene) recordScene(b,kind,s,target,b.log.slice(previousLog ? b.log.indexOf(previousLog)+1 : 0))
    return true
  }
}

// 旁观者、对手和电脑通过同一个投影视图看牌。暗置类型、伪造读数陷阱预设和牌序都留在服务端。
export function boardView(b: Board, seat: Seat | null) {
  const live = b.deck.filter(Boolean).length
  return {
    seat, turn:b.turn, hp:b.hp, maxHp:b.series?.maxHp??maxHp(b.round),maxHps:hpLimits(b),baseHp:b.baseHp??[3,3],shield:b.shield??[0,0],
    series:b.series??null,round:b.round,live,blanks:b.deck.length-live,
    visibleHands:visibleHands(b),
    hand:seat === null ? [] : b.hands[seat], handSizes:b.hands.map(hand => hand.length),
    traps:b.traps.map((trap,i) => trap && {turns:trap.turns,card:i === seat ? trap.card : null,
      preset:i === seat ? trap.preset : null}),
    next:seat === null ? null : b.reading[seat], distorted:seat !== null && b.distorted[seat],
    hint:seat===null?null:b.hints?.[seat]??null,
    phoneReadout:seat===null?null:(b.phoneReadouts??b.hints)?.[seat]??null,
    firedShells:b.series?b.firedShells??[]:null,
    spentSeal:b.spentSeal, legal:seat === null ? [] : moves(b,seat),
    sealed:b.sealed, doubleDamage:b.doubleDamage??[false,false], skipTurns:b.skipTurns??[0,0],
    aiLevel:b.aiLevel??'keeper', turnSerial:b.turnSerial??0, bets:b.bets??[null,null], invertNext:!!b.invertNext,
    contract:b.contract, winner:b.winner, log:b.log,
  }
}

type View = ReturnType<typeof boardView>

function knownShot(v:View) {
  const raw=v.blanks===0?true:v.live===0?false:v.hint?.index===0?v.hint.live:v.distorted?null:v.next
  return raw===null?null:raw!==v.invertNext
}

export function heuristicMove(view: View, rng: Random): Move {
  const {legal,contract,hp,turn} = view
  const live=view.invertNext?view.blanks:view.live,blanks=view.invertNext?view.live:view.blanks
  if (contract === 1) return 'self'
  if (contract === 2) return legal.includes('redeem') && hp[turn] === 1 ? 'redeem' : 'opponent'
  if (legal.includes('serum')) return 'serum'
  if (!view.series&&legal.includes('heal')) return 'heal'
  if (legal.includes('steal')) return 'steal'
  if (legal.includes('break') && view.traps[other(turn)]) return 'break'
  if (legal.includes('pawn') && hp[turn]>2) return 'pawn'
  if (legal.includes('seal') && live >= blanks && hp[turn] >= hp[other(turn)] && rng() < .6) return 'seal'
  const known=knownShot(view)
  if(legal.includes('invert')&&known===false&&hp[other(turn)]+view.shield[other(turn)]<=(view.doubleDamage[turn]?2:1)) return 'invert'
  if (legal.includes('double') && hp[other(turn)]>=2 && (known===true || (known!==false && live>blanks))) return 'double'
  if(known!==false&&legal.includes('barrel')) return 'barrel'
  if(legal.includes('cuffs')&&known!==false) return 'cuffs'
  if (known !== null) {
    if(legal.includes(known?'betLive':'betBlank')) return known?'betLive':'betBlank'
    return known ? 'opponent' : 'self'
  }
  if (legal.includes('lens')) return 'lens'
  if (legal.includes('probe')&&!view.hint) return 'probe'
  for (const card of ['cancel','ward','puppet','debt','mirageLive'] as const) {
    if (legal.includes(card)) return card === 'mirageLive' && rng() < .5 ? 'mirageBlank' : card
  }
  if (legal.includes('eject') && blanks > live) return 'eject'
  if (legal.includes('pass') && live === blanks && hp[turn] === 1 && rng() < .35) return 'pass'
  return live >= blanks ? 'opponent' : 'self'
}

// 仅从当前玩家可见信息规划连招，模拟中的双方都能使用此策略反击。
function tacticalMove(v:View,rng:Random):Move {
  const {legal,turn,hp}=v,foe=other(turn)
  const known=knownShot(v)
  if(v.contract) return heuristicMove(v,rng)
  if(known===true && hp[foe]+v.shield[foe]<=(v.doubleDamage[turn]?2:1)-(v.traps[foe]?1:0)) return 'opponent'
  if(known===false&&legal.includes('invert')&&hp[foe]+v.shield[foe]<=(v.doubleDamage[turn]?2:1)-(v.traps[foe]?1:0)) return 'invert'
  if(legal.includes('serum')) return 'serum'
  if(!v.series&&legal.includes('heal')) return 'heal'
  if(legal.includes('break')&&v.traps[foe]) return 'break'
  if(known===null&&legal.includes('lens')) return 'lens'
  if(known===null&&legal.includes('probe')&&!v.hint) return 'probe'
  if(legal.includes('steal')) return 'steal'
  if(known!==false&&legal.includes('barrel')) return 'barrel'
  if(known!==false&&legal.includes('cuffs')) return 'cuffs'
  if(known===true&&legal.includes('double')&&(hp[foe]<=2||hp[turn]>2)) return 'double'
  if(known!==null&&legal.includes(known?'betLive':'betBlank')) return known?'betLive':'betBlank'
  if(legal.includes('pawn')&&hp[turn]>=3) return 'pawn'
  for(const card of ['puppet','cancel','debt'] as const) if(legal.includes(card)) return card
  if(known!==null) return known?'opponent':'self'
  return heuristicMove(v,rng)
}

// 推演使用独立随机流；多算一次候选动作不会改变实际盘序或下一盘的发牌。
function simulationRandom(seed: number): Random {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 0x100000000
  }
}

function imaginedBoard(v: View, rng: Random): Board {
  const s = v.turn, foe = other(s)
  const known = v.distorted ? null : v.next
  const knownSlots=new Map<number,boolean>()
  if(known!==null) knownSlots.set(0,known)
  if(v.hint) knownSlots.set(v.hint.index,v.hint.live)
  let live=v.live,blanks=v.blanks
  for(const hit of knownSlots.values()) {
    if(hit) live--
    else blanks--
  }
  const deck=Array.from({length:v.live+v.blanks},(_,index)=>{
    const revealed=knownSlots.get(index)
    if(revealed!==undefined) return revealed
    const hit = rng() * (live + blanks) < live
    if (hit) live--
    else blanks--
    return hit
  })
  const hands: Pair<Item[]> = v.visibleHands?[[...v.visibleHands[0]],[...v.visibleHands[1]]]:[[],[]]
  if(!v.visibleHands) {
    hands[s]=[...v.hand]
    for(let i=0;i<v.handSizes[foe];i++) {
      const possible=v.spentSeal[foe]||hands[foe].includes('seal')?pool.filter(x=>x!=='seal'):pool
      hands[foe].push(possible[Math.floor(rng()*possible.length)])
    }
  }
  const traps: Pair<Trap|null> = [null,null]
  for (const side of seats) {
    const visible = v.traps[side]
    if (!visible) continue
    const card = visible.card ?? (['cancel','ward','mirage','puppet','debt'] as const)[Math.floor(rng()*5)]
    traps[side] = {card,turns:visible.turns,preset:card === 'mirage' ? visible.preset ?? (rng()<.5) : null}
  }
  const board: Board = {
    turn:s, hp:[...v.hp], hands, traps, deck, reading:[null,null], distorted:[false,false],
    sealed:v.sealed, spentSeal:[...v.spentSeal], doubleDamage:[...v.doubleDamage], skipTurns:[...v.skipTurns], bets:[...v.bets], turnSerial:v.turnSerial,invertNext:v.invertNext,
    baseHp:[...v.baseHp],shield:[...v.shield],aiLevel:v.aiLevel, contract:v.contract, round:v.round, winner:null, log:[],
  }
  if(v.series) board.series={...v.series,wins:[...v.series.wins]}
  board.reading[s] = v.next
  board.distorted[s] = v.distorted
  if(v.hint) board.hints=s===0?[v.hint,null]:[null,v.hint]
  return board
}

export function computerMove(v: View, rng: Random = random, level:AiLevel=v.aiLevel): Move {
  const profile=aiProfile(level)
  if (v.legal.length === 1) return v.legal[0]
  const s = v.turn, foe = other(s)
  const certainHit=knownShot(v)===true
  if (certainHit && v.hp[foe]+v.shield[foe] <= (v.doubleDamage[s]?2:1)-(profile.tactical&&v.traps[foe]?1:0) && v.legal.includes('opponent')) return 'opponent'
  const scores = v.legal.map(()=>0)
  for (let trial = 0; trial < profile.trials; trial++) {
    const seed = Math.floor(rng() * 0x100000000)
    // 同一组未知手牌、同一盘序分别试每个合法动作，避免不同抽样偏袒某张牌。
    for (const [i,move] of v.legal.entries()) {
      const simulate = simulationRandom(seed)
      const b = imaginedBoard(v,simulate)
      play(b,s,move,simulate)
      let steps = 0
      while (b.winner === null && steps++ < profile.depth) {
        const action = (profile.tactical&&trial%2?tacticalMove:heuristicMove)(boardView(b,b.turn),simulate)
        play(b,b.turn,action,simulate)
      }
      if(b.winner!==null) scores[i] += (b.winner===s?1:-1)*(1-steps/10000)
      else {
        const limits=hpLimits(b)
        const health=(b.hp[s]+(b.shield?.[s]??0))/limits[s]-(b.hp[foe]+(b.shield?.[foe]??0))/limits[foe]
        const duelScore=b.series?b.series.wins[s]-b.series.wins[foe]:0
        scores[i] += duelScore*.5+health*.25
      }
    }
  }
  return v.legal[scores.indexOf(Math.max(...scores))]
}

export function finishComputerTurn(b: Board, rng: Random = random) {
  while (b.turn === 1 && b.winner === null) play(b,1,computerMove(boardView(b,1),rng),rng)
}
