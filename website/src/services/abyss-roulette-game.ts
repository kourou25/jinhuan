export type Seat = 0 | 1
type Pair<T> = [T, T]
type TrapCard = 'ward' | 'cancel' | 'mirage' | 'puppet' | 'debt'
type Item = 'lens' | 'pass' | 'seal' | 'eject' | 'heal' | 'double' | 'swap' | 'steal' | 'pawn' | 'break' | 'bet' | TrapCard
export type Move = Exclude<Item,'mirage'|'bet'> | 'mirageLive' | 'mirageBlank' | 'betLive' | 'betBlank' | 'self' | 'opponent' | 'redeem'
type Trap = { card: TrapCard; turns: number; preset: boolean | null }
type Random = () => number
const random: Random = () => crypto.getRandomValues(new Uint32Array(1))[0] / 0x100000000
const other = (seat: Seat): Seat => seat === 0 ? 1 : 0
// 窥镜权重较高，允许同一手牌中有多张，也可成对用于解除契约。
const pool: Item[] = ['lens','lens','lens','pass','seal','eject','heal','double','ward','cancel','mirage','swap','puppet','steal','pawn','break','bet','debt']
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
  aiLevel?: AiLevel
  baseHp?: Pair<number>
  shield?: Pair<number>
  turn: Seat
  hp: Pair<number>
  hands: Pair<Item[]>
  traps: Pair<Trap | null>
  reading: Pair<boolean | null>
  distorted: Pair<boolean>
  spentSeal: Pair<boolean>
  sealed: Seat | null
  // 旧版本已保存的盘面没有这两个字段，读取时按未蓄力、无需跳过处理。
  doubleDamage?: Pair<boolean>
  skipTurns?: Pair<number>
  bets?: Pair<boolean|null>
  turnSerial?: number
  contract: 0 | 1 | 2
  round: number
  deck: boolean[]
  winner: Seat | null
  log: {seat: Seat | null; text: string}[]
}

const hpLimits = (b:Board):Pair<number> => [(b.baseHp?.[0]??3)+b.round-1,(b.baseHp?.[1]??3)+b.round-1]

function record(b: Board, seat: Seat | null, text: string) {
  b.log.push({seat, text})
  if (b.log.length > 40) b.log.shift()
}

function refill(b: Board, rng: Random) {
  b.round++
  const life=maxHp(b.round)
  const live=b.round*3
  const limits=hpLimits(b)
  b.hp=b.round===1?[...limits]:[Math.min(limits[0],b.hp[0]+1),Math.min(limits[1],b.hp[1]+1)]
  // 后续实弹逐轮增加，保留此前伤势，每名玩家只回复一点生命。
  b.deck = [...Array<boolean>(live).fill(true),...Array<boolean>(life).fill(false)]
  for (let i = b.deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[b.deck[i], b.deck[j]] = [b.deck[j], b.deck[i]]
  }
  for (const s of seats) {
    const hand = b.hands[s]
    const count = Math.min(4 - hand.length, b.round === 1 ? 3 : 2)
    for (let i = 0; i < count; i++) {
      const cards = b.spentSeal[s] || hand.includes('seal') ? pool.filter(x => x !== 'seal') : pool
      hand.push(cards[Math.floor(rng() * cards.length)])
    }
  }
  record(b, null, '第 ' + b.round + ' 轮开始，'+(b.round===1?'双方生命 '+b.hp[0]+' / '+b.hp[1]:'双方各回复 1 点生命，上限 '+limits[0]+' / '+limits[1]+' 点')+'，'+live+' 枚咒印、'+life+' 枚空印。')
}

export function startBoard(rng: Random = random,level?:AiLevel,aiSeat:Seat=1): Board {
  const board: Board = {
    turn: rng() < .5 ? 0 : 1, hp: [3,3], hands: [[],[]], traps: [null,null],
    reading: [null,null], distorted: [false,false], spentSeal: [false,false], sealed: null,
    doubleDamage: [false,false], skipTurns: [0,0], bets: [null,null],
    contract: 0, round: 0, deck: [], winner: null, log: [],
  }
  if(level) {
    const profile=aiProfile(level)
    board.aiLevel=level;board.baseHp=[3,3];board.shield=[0,0]
    board.baseHp[aiSeat]=profile.hp;board.shield[other(aiSeat)]=profile.shield
  }
  refill(board, rng)
  return board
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
    if (item === 'seal' && (b.spentSeal[s] || b.deck.length < 2)) continue
    if (item === 'heal' && b.hp[s] >= hpLimits(b)[s]) continue
    if (item === 'double' && b.doubleDamage?.[s]) continue
    if (item === 'swap' && b.deck.length<2) continue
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
    record(b,incoming,'狂咒反噬，跳过本回合。')
  }
}

const reveal = (hit:boolean) => hit ? '咒印' : '空印'
const trapNames = {ward:'护幕', cancel:'断咒', mirage:'假镜',puppet:'替身纸人',debt:'血债陷阱'}
function trigger(b: Board, owner: Seat) {
  const trap = b.traps[owner]!
  b.traps[owner] = null
  record(b, owner, '陷阱发动：' + trapNames[trap.card] + '！' +
    ({ward:'对手施加的封印被抵消。',cancel:'对手刚打出的道具失效。',mirage:'对手窥镜的读数已被替换。',puppet:'这次来自对手的伤害减少 1 点。',debt:'对手的偷牌或封印被抵消，并缴纳一张随机手牌。'}[trap.card]))
  return trap
}

function reward(b:Board,s:Seat,count:number,rng:Random) {
  for(let i=0;i<count && b.hands[s].length<4;i++) {
    const cards=pool.filter(x=>x!=='pawn'&&x!=='bet'&&(x!=='seal'||(!b.spentSeal[s]&&!b.hands[s].includes('seal'))))
    b.hands[s].push(cards[Math.floor(rng()*cards.length)])
  }
}
function transfer(b:Board,from:Seat,to:Seat,rng:Random) {
  if(!b.hands[from].length) return
  const [card]=b.hands[from].splice(Math.floor(rng()*b.hands[from].length),1)
  if(b.hands[to].length<4) b.hands[to].push(card)
  else record(b,to,'手牌已满，缴获的道具被丢弃。')
}

export function play(b: Board, s: Seat, move: Move, rng: Random = random): boolean {
  if (!moves(b,s).includes(move)) return false
  b.doubleDamage ??= [false,false]
  b.skipTurns ??= [0,0]
  b.bets ??= [null,null]
  b.shield ??= [0,0]
  const foe = other(s)
  const hand = b.hands[s]
  if (move === 'redeem') {
    for (let i = 0; i < 2; i++) hand.splice(hand.indexOf('lens'),1)
    b.contract = 0
    record(b,s,'交出两张窥镜，解除自己的连击义务。')
    return true
  }
  if (move === 'self' || move === 'opponent') {
    const target = move === 'self' ? s : foe
    const hit = b.deck.shift()!
    b.reading = [null,null]
    b.distorted = [false,false]
    const damage = b.doubleDamage[s] ? 2 : 1
    b.doubleDamage[s] = false
    let received=damage
    if(hit && target===foe && b.traps[foe]?.card==='puppet') {trigger(b,foe);received--}
    if(hit&&target===foe) {
      const absorbed=Math.min(received,b.shield[target]);b.shield[target]-=absorbed;received-=absorbed
      if(absorbed) record(b,target,'初始护盾吸收 '+absorbed+' 点伤害，剩余 '+b.shield[target]+' 点。')
    }
    if (hit) b.hp[target] = Math.max(0,b.hp[target]-received)
    record(b,s,(target === s ? '选自己，' : '选对手，') + reveal(hit) + (damage===2 ? (hit?'，狂咒实际造成 '+received+' 点伤害。':'，空印消耗了狂咒。') : '。'))
    if(b.bets[s]!==null) {
      const won=b.bets[s]===hit,recipient=won?s:foe
      b.bets[s]=null
      reward(b,recipient,1,rng)
      record(b,s,'赌命筹码'+(won?'押中':'押错')+'，'+(won?'自己':'对手')+'获得一张道具（手牌满则作废）。')
    }
    if (b.hp[target] === 0) b.winner = other(target)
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
      return true
    }
    if ((item==='steal'||item==='seal') && b.traps[foe]?.card==='debt') {
      trigger(b,foe)
      if(item==='seal') {b.contract=2;record(b,s,'封印被抵消，仍须先选对手再选自己。')}
      transfer(b,s,foe,rng)
      return true
    }
    switch (item) {
      case 'lens':
        b.distorted[s] = b.traps[foe]?.card === 'mirage'
        b.reading[s] = b.distorted[s] ? trigger(b,foe).preset : b.deck[0]
        record(b,s,'查看了下一枚印记。')
        break
      case 'pass':
        record(b,s,'让渡回合，保留当前盘面。')
        endTurn(b)
        break
      case 'seal':
        b.contract = 2
        record(b,s,'立下契约，须先选对手，再选自己。')
        if (b.traps[foe]?.card === 'ward') trigger(b,foe)
        else b.sealed = foe
        break
      case 'heal':
        b.hp[s]++
        record(b,s,'使用血瓶，恢复 1 点生命。')
        break
      case 'double':
        b.doubleDamage[s] = true
        b.skipTurns[s]++
        record(b,s,'使用狂咒，下一次开枪伤害翻倍（空印也会消耗），跳过自己的下一个回合。')
        break
      case 'swap':
        ;[b.deck[0],b.deck[1]]=[b.deck[1],b.deck[0]]
        b.reading=[null,null];b.distorted=[false,false]
        record(b,s,'用调包手套交换了接下来两发印记，已有窥视读数作废。')
        break
      case 'steal':
        transfer(b,foe,s,rng)
        record(b,s,'顺手牵羊，随机偷取对手一张手牌。')
        break
      case 'pawn':
        b.hp[s]--
        reward(b,s,2,rng)
        record(b,s,'典当契约：付出 1 点生命，获得两张道具。')
        break
      case 'break':
        b.traps[foe]=null
        record(b,s,'拆咒锤摧毁了对手的暗置陷阱，类型未公开。')
        break
      case 'bet':
        b.bets[s]=move==='betLive'
        record(b,s,'赌命筹码：公开押注自己的下一枪是'+reveal(b.bets[s])+'。')
        break
      case 'eject':
        record(b,s,'用退印符移走一枚' + reveal(b.deck.shift()!) + '。')
        b.reading = [null,null]
        b.distorted = [false,false]
        break
      default:
        b.traps[s] = {card:item, turns:2, preset:item === 'mirage' ? move === 'mirageLive' : null}
        record(b,s,'暗置了一张陷阱，有效期为对手的两个回合。')
    }
  }
  if (b.deck.length === 0 && b.winner === null) refill(b,rng)
  return true
}

// 旁观者、对手和电脑通过同一个投影视图看牌。暗置类型、假镜预设和牌序都留在服务端。
export function boardView(b: Board, seat: Seat | null) {
  const live = b.deck.filter(Boolean).length
  return {
    seat, turn:b.turn, hp:b.hp, maxHp:maxHp(b.round),maxHps:hpLimits(b),baseHp:b.baseHp??[3,3],shield:b.shield??[0,0], round:b.round, live, blanks:b.deck.length-live,
    hand:seat === null ? [] : b.hands[seat], handSizes:b.hands.map(hand => hand.length),
    traps:b.traps.map((trap,i) => trap && {turns:trap.turns,card:i === seat ? trap.card : null,
      preset:i === seat ? trap.preset : null}),
    next:seat === null ? null : b.reading[seat], distorted:seat !== null && b.distorted[seat],
    spentSeal:b.spentSeal, legal:seat === null ? [] : moves(b,seat),
    sealed:b.sealed, doubleDamage:b.doubleDamage??[false,false], skipTurns:b.skipTurns??[0,0],
    aiLevel:b.aiLevel??'keeper', turnSerial:b.turnSerial??0, bets:b.bets??[null,null], contract:b.contract, winner:b.winner, log:b.log,
  }
}

type View = ReturnType<typeof boardView>

export function heuristicMove(view: View, rng: Random): Move {
  const {live,blanks,next,legal,contract,hp,turn} = view
  if (contract === 1) return 'self'
  if (contract === 2) return legal.includes('redeem') && hp[turn] === 1 ? 'redeem' : 'opponent'
  if (legal.includes('heal')) return 'heal'
  if (legal.includes('steal')) return 'steal'
  if (legal.includes('break') && view.traps[other(turn)]) return 'break'
  if (legal.includes('pawn') && hp[turn]>2) return 'pawn'
  if (legal.includes('seal') && live >= blanks && hp[turn] >= hp[other(turn)] && rng() < .6) return 'seal'
  const known = blanks === 0 ? true : live === 0 ? false : view.distorted ? null : next
  if (legal.includes('double') && hp[other(turn)]>=2 && (known===true || (known!==false && live>blanks))) return 'double'
  if (known !== null) {
    if(legal.includes(known?'betLive':'betBlank')) return known?'betLive':'betBlank'
    return known ? 'opponent' : 'self'
  }
  if (legal.includes('lens')) return 'lens'
  for (const card of ['cancel','ward','puppet','debt','mirageLive'] as const) {
    if (legal.includes(card)) return card === 'mirageLive' && rng() < .5 ? 'mirageBlank' : card
  }
  if (legal.includes('eject') && blanks > live) return 'eject'
  if (legal.includes('pass') && live === blanks && hp[turn] === 1 && rng() < .35) return 'pass'
  return live >= blanks ? 'opponent' : 'self'
}

// 仅从当前玩家可见信息规划连招，模拟中的双方都能使用此策略反击。
function tacticalMove(v:View,rng:Random):Move {
  const {legal,turn,hp,live,blanks}=v,foe=other(turn)
  const known=blanks===0?true:live===0?false:v.distorted?null:v.next
  if(v.contract) return heuristicMove(v,rng)
  if(known===true && hp[foe]+v.shield[foe]<=(v.doubleDamage[turn]?2:1)-(v.traps[foe]?1:0)) return 'opponent'
  if(legal.includes('heal')) return 'heal'
  if(legal.includes('break')&&v.traps[foe]) return 'break'
  if(known===null&&legal.includes('lens')) return 'lens'
  if(legal.includes('steal')) return 'steal'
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
  const deck: boolean[] = []
  let live = v.live - Number(known === true), blanks = v.blanks - Number(known === false)
  if (known !== null) deck.push(known)
  while (live + blanks > 0) {
    const hit = rng() * (live + blanks) < live
    deck.push(hit)
    if (hit) live--
    else blanks--
  }
  const hands: Pair<Item[]> = [[],[]]
  hands[s] = [...v.hand]
  for (let i = 0; i < v.handSizes[foe]; i++) {
    const possible = v.spentSeal[foe] || hands[foe].includes('seal') ? pool.filter(x => x !== 'seal') : pool
    hands[foe].push(possible[Math.floor(rng() * possible.length)])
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
    sealed:v.sealed, spentSeal:[...v.spentSeal], doubleDamage:[...v.doubleDamage], skipTurns:[...v.skipTurns], bets:[...v.bets], turnSerial:v.turnSerial,
    baseHp:[...v.baseHp],shield:[...v.shield],aiLevel:v.aiLevel, contract:v.contract, round:v.round, winner:null, log:[],
  }
  board.reading[s] = v.next
  board.distorted[s] = v.distorted
  return board
}

export function computerMove(v: View, rng: Random = random, level:AiLevel=v.aiLevel): Move {
  const profile=aiProfile(level)
  if (v.legal.length === 1) return v.legal[0]
  const s = v.turn, foe = other(s)
  const certainHit = v.blanks === 0 || (v.next === true && !v.distorted)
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
      scores[i] += b.winner === null ? ((b.hp[s]+(b.shield?.[s]??0))/hpLimits(b)[s]-(b.hp[foe]+(b.shield?.[foe]??0))/hpLimits(b)[foe])/4
        : (b.winner === s ? 1 : -1) * (1 - steps / 10000)
    }
  }
  return v.legal[scores.indexOf(Math.max(...scores))]
}

export function finishComputerTurn(b: Board, rng: Random = random) {
  while (b.turn === 1 && b.winner === null) play(b,1,computerMove(boardView(b,1),rng),rng)
}
