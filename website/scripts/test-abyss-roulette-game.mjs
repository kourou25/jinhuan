import assert from 'node:assert/strict'
import {performance} from 'node:perf_hooks'
import {boardView, computerMove, heuristicMove, moves, play, startBoard} from '../src/services/abyss-roulette-game.ts'

function random(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 2**32
  }
}
function fixture(hostHand, guestHand) {
  const b = startBoard(random(10))
  Object.assign(b, {turn:0, hands:[hostHand, guestHand], deck:[true,false,true,false,true,false]})
  return b
}
function act(b,s,m) { assert.ok(play(b,s,m,random(29)), 'expected legal action ' + m) }

for (const fake of [true,false]) {
  const b = fixture(['mirage'], ['lens'])
  b.deck[1] = !fake
  act(b,0,fake?'mirageLive':'mirageBlank')
  for (const viewer of [1,null]) {
    const v = boardView(b,viewer)
    assert.equal(v.traps[0].card,null)
    assert.equal(v.traps[0].preset,null)
    assert.equal(v.next,null)
    assert.ok(!('deck' in v))
  }
  act(b,0,'opponent')
  act(b,1,'lens')
  assert.equal(boardView(b,1).next,fake)
  assert.equal(boardView(b,1).distorted,true)
  assert.equal(boardView(b,0).next,null)
  assert.equal(boardView(b,null).next,null)
  assert.ok(b.log.some(e=>e.text.includes('陷阱发动：假镜')))
  act(b,1,'opponent')
  assert.equal(boardView(b,1).next,null)
  assert.equal(b.hp[0],fake?3:2)
}

for (const trap of ['cancel','ward']) {
  const b = fixture([trap], ['seal'])
  act(b,0,trap); act(b,0,'opponent'); act(b,1,'seal')
  assert.equal(b.traps[0],null)
  assert.equal(b.sealed,null)
  assert.equal(b.contract,trap==='ward'?2:0)
  assert.ok(b.log.some(e=>e.text.includes('陷阱发动')))
}
{
  const b = fixture(['ward'],[])
  act(b,0,'ward'); act(b,0,'opponent'); act(b,1,'opponent')
  assert.equal(b.traps[0].turns,1)
  act(b,0,'opponent'); act(b,1,'opponent')
  assert.equal(b.traps[0],null)
  assert.ok(b.log.some(e=>e.text.includes('已过期')))
}
for (const redeem of [false,true]) {
  const b = fixture(['seal','lens','lens'],['pass'])
  act(b,0,'seal')
  assert.deepEqual(moves(b,0),['opponent','redeem'])
  if (redeem) {
    act(b,0,'redeem'); assert.deepEqual(b.hands[0],[])
    act(b,0,'opponent')
  } else {
    act(b,0,'opponent'); assert.deepEqual(moves(b,0),['self']); act(b,0,'self')
  }
  assert.equal(b.turn,1)
  assert.equal(play(b,1,'pass'),false)
  act(b,1,'opponent')
  assert.equal(b.sealed,null)
}
{
  const b = fixture(['lens','heal'],['pass'])
  const view = boardView(b,0)
  const twin = structuredClone(b)
  twin.deck.reverse()
  twin.hands[1] = ['cancel']
  assert.deepEqual(boardView(twin,0),view)
  assert.equal(computerMove(boardView(twin,0),random(42)),computerMove(view,random(42)))
  b.hp[1]=1
  act(b,0,'lens')
  assert.equal(computerMove(boardView(b,0),random(42)),'opponent')
}
{
  const b=fixture(['lens','heal','heal','double'],['pass'])
  b.hp[0]=1
  act(b,0,'lens'); act(b,0,'heal'); act(b,0,'heal'); act(b,0,'double')
  assert.equal(b.hp[0],3)
  assert.equal(b.doubleDamage[0],true)
  assert.deepEqual(b.skipTurns,[1,0])
  act(b,0,'opponent')
  assert.equal(b.hp[1],1)
  assert.equal(b.turn,1,'boost does not skip the opponent turn')
  act(b,1,'pass')
  assert.equal(b.turn,1,'the next caster turn is skipped')
  assert.deepEqual(b.skipTurns,[0,0])
  assert.ok(b.log.some(e=>e.text.includes('跳过本回合')))
}
{
  const b=fixture(['double','double'],[])
  b.deck=[false,false,true,false,true,false]
  act(b,0,'double')
  assert.equal(play(b,0,'double'),false,'one shot cannot stack multipliers')
  act(b,0,'self')
  assert.equal(b.turn,0)
  assert.equal(b.doubleDamage[0],false,'blank shot consumes the boost')
  act(b,0,'double'); act(b,0,'self')
  assert.deepEqual(b.skipTurns,[2,0],'each successful use owes a skipped turn')
  act(b,0,'opponent')
  assert.equal(b.hp[1],2,'a later unboosted shot deals one damage')
  act(b,1,'opponent'); assert.equal(b.turn,1)
  act(b,1,'opponent'); assert.equal(b.turn,1)
  assert.deepEqual(b.skipTurns,[0,0])
  act(b,1,'opponent'); assert.equal(b.turn,0)
}
for(const target of ['self','opponent']) {
  const b=fixture(['double'],[])
  b.hp[target==='self'?0:1]=1
  act(b,0,'double'); act(b,0,target)
  assert.equal(b.hp[target==='self'?0:1],0,'overkill clamps life to zero')
  assert.equal(b.winner,target==='self'?1:0)
}
{
  const b=fixture(['double','lens'],[])
  b.traps[1]={card:'cancel',turns:2,preset:null}
  act(b,0,'double')
  assert.deepEqual(b.doubleDamage,[false,false])
  assert.deepEqual(b.skipTurns,[0,0],'cancelled boost has no benefit or penalty')
  act(b,0,'lens')
  assert.ok(b.log.some(e=>e.text.includes('陷阱发动：断咒')))
}
for(const redeem of [false,true]) {
  const b=fixture(['double','seal','lens','lens'],['pass'])
  act(b,0,'double'); act(b,0,'seal')
  if(redeem) act(b,0,'redeem')
  act(b,0,'opponent')
  assert.equal(b.hp[1],1)
  if(!redeem) {assert.equal(b.turn,0);act(b,0,'self')}
  assert.equal(b.turn,1)
  assert.equal(play(b,1,'pass'),false,'seal still disables all opponent items')
  act(b,1,'opponent')
  assert.equal(b.turn,1,'contract/redemption cannot erase the owed skip')
  assert.equal(b.sealed,null,'a skipped sealed turn still expires')
}
{
  const b=fixture([],[])
  b.turn=1;b.deck=[false,false,true,false]
  b.skipTurns=[1,0];b.sealed=0
  b.traps[0]={card:'ward',turns:2,preset:null}
  act(b,1,'opponent')
  assert.equal(b.turn,1)
  assert.equal(b.sealed,null)
  assert.equal(b.traps[0].turns,1)
  act(b,1,'opponent')
  assert.equal(b.turn,0)
  assert.equal(b.traps[0],null,'extra opponent turns age traps normally')
}
{
  const b=fixture([],[])
  b.skipTurns=[1,1]
  act(b,0,'opponent')
  assert.equal(b.turn,1)
  assert.deepEqual(b.skipTurns,[0,0])
}
{
  const old=fixture(['lens','heal'],[])
  delete old.doubleDamage;delete old.skipTurns
  old.usedItem=true;old.hp[0]=2
  assert.ok(moves(old,0).includes('lens'),'old saved item cap is ignored')
  assert.deepEqual(boardView(old,null).doubleDamage,[false,false])
  act(old,0,'lens');act(old,0,'heal')
  assert.equal(old.hp[0],3)
}
{
  const b=fixture([],[])
  for(const round of [2,3,4]) {
    b.hp=[1,2];b.deck=[false]
    act(b,0,'self')
    assert.equal(b.round,round)
    assert.deepEqual(b.hp,[2,3],'new round adds one health to each remaining total, preserving injuries')
    assert.equal(b.deck.filter(Boolean).length,round*3)
    assert.equal(b.deck.filter(x=>!x).length,round+2)
    assert.equal(boardView(b,null).maxHp,round+2)
    assert.ok(b.hands.every(hand=>hand.length<=4))
    assert.equal(b.turn,0,'self blank retains the turn across the reload')
  }
  b.hands[0]=['heal','heal'];b.hp[0]=5
  act(b,0,'heal')
  assert.equal(b.hp[0],6)
  assert.equal(play(b,0,'heal'),false,'healing uses the current round limit')
}
{
  const b=fixture([],[])
  b.hp=[1,3];b.deck=[false]
  act(b,0,'self')
  assert.deepEqual(b.hp,[2,4])
  b.deck=[false]
  act(b,0,'self')
  assert.deepEqual(b.hp,[3,5],'unhurt next round also adds only one, never erasing the existing gap')
}
{
  const b=fixture(['double','eject'],[])
  b.hp=[1,2];b.deck=[false]
  act(b,0,'double');act(b,0,'eject')
  assert.deepEqual(b.hp,[2,3],'ejecting the last shell only restores one health')
  assert.equal(b.deck.length,10)
  assert.deepEqual(b.doubleDamage,[true,false])
  assert.deepEqual(b.skipTurns,[1,0],'reloading cannot erase a boost penalty')
}
{
  const b=fixture([],[])
  b.deck=[true];b.hp[1]=1
  act(b,0,'opponent')
  assert.equal(b.winner,0)
  assert.equal(b.hp[1],0)
  assert.equal(b.round,1,'a lethal final shell ends the game before reloading')
}
// Seven additional cards: hidden information, resource limits and trap interactions.
{
  const b=fixture(['lens','swap'],['lens'])
  act(b,0,'lens');b.reading[1]=false
  const counts=boardView(b,null)
  act(b,0,'swap')
  assert.deepEqual(b.deck.slice(0,2),[false,true])
  assert.deepEqual(b.reading,[null,null]);assert.deepEqual(b.distorted,[false,false])
  assert.equal(boardView(b,null).live,counts.live)
  assert.ok(!b.log.at(-1).text.includes('空印'))
  b.hands[0]=['swap'];b.deck=[true]
  assert.equal(play(b,0,'swap'),false)
}
for(const boost of [false,true]) {
  const b=fixture(boost?['double']:[],[])
  b.traps[1]={card:'puppet',turns:2,preset:null}
  if(boost) act(b,0,'double')
  act(b,0,'opponent')
  assert.equal(b.hp[1],boost?2:3)
  assert.equal(b.traps[1],null)
  assert.ok(b.log.some(e=>e.text.includes('陷阱发动：替身纸人')))
}
{
  const b=fixture([],[]);b.traps[0]={card:'puppet',turns:2,preset:null}
  act(b,0,'self');assert.equal(b.hp[0],2);assert.ok(b.traps[0])
}
{
  const b=fixture(['steal'],['heal'])
  act(b,0,'steal');assert.deepEqual(b.hands,[['heal'],[]])
  assert.ok(!b.log.at(-1).text.includes('血瓶'))
  b.hands[0]=['steal'];assert.equal(play(b,0,'steal'),false)
}
{
  for(let i=0;i<100;i++) {
    const b=fixture(['pawn'],[])
    assert.ok(play(b,0,'pawn',random(i)))
    assert.equal(b.hp[0],2);assert.equal(b.hands[0].length,2)
    assert.ok(!b.hands[0].some(x=>x==='pawn'||x==='bet'))
  }
  const b=fixture(['pawn'],[]);b.hp[0]=1
  assert.equal(play(b,0,'pawn'),false)
  b.hp[0]=3;b.hands[0]=['pawn','lens','heal','pass']
  assert.equal(play(b,0,'pawn'),false)
}
for(const trap of ['ward','mirage','puppet','debt','cancel']) {
  const b=fixture(['break'],[]);b.traps[1]={card:trap,turns:2,preset:true}
  act(b,0,'break');assert.equal(b.traps[1],null)
  assert.ok(b.log.some(e=>e.text.includes(trap==='cancel'?'陷阱发动：断咒':'类型未公开')))
}
for(const guess of [true,false]) {
  const b=fixture(['bet','bet'],[])
  act(b,0,guess?'betLive':'betBlank')
  assert.deepEqual(boardView(b,null).bets,[guess,null])
  assert.equal(moves(b,0).includes('betLive'),false)
  act(b,0,'opponent')
  assert.equal(b.hands[guess?0:1].length,guess?2:1)
  assert.deepEqual(b.bets,[null,null])
}
for(const action of ['seal','steal']) {
  const b=fixture([action,'heal'],['lens'])
  b.traps[1]={card:'debt',turns:2,preset:null}
  act(b,0,action)
  assert.equal(b.traps[1],null);assert.deepEqual(b.hands,[[],['lens','heal']])
  assert.equal(b.sealed,null);assert.equal(b.contract,action==='seal'?2:0)
  assert.ok(b.log.some(e=>e.text.includes('陷阱发动：血债陷阱')))
}
{
  const b=fixture(['steal'],['lens','lens','heal','pass'])
  b.traps[1]={card:'debt',turns:2,preset:null}
  act(b,0,'steal');assert.deepEqual(b.hands[0],[]);assert.equal(b.hands[1].length,4)
}
// Asymmetric boss health and one-time player shields.
{
 const b=startBoard(random(10),'death')
 assert.deepEqual(b.hp,[3,10]);assert.deepEqual(boardView(b,0).maxHps,[3,10]);assert.deepEqual(b.shield,[3,0])
 b.turn=1;b.deck=[true,false,true];b.hands=[[],['double']]
 act(b,1,'double');act(b,1,'opponent')
 assert.equal(b.hp[0],3);assert.equal(b.shield[0],1)
 b.turn=1;b.deck=[true,false];act(b,1,'opponent')
 assert.equal(b.hp[0],3);assert.equal(b.shield[0],0)
 b.turn=1;b.deck=[true,false];act(b,1,'opponent');assert.equal(b.hp[0],2)
 b.turn=0;b.shield[0]=3;b.deck=[true,false];act(b,0,'self')
 assert.equal(b.hp[0],1);assert.equal(b.shield[0],3,'self shots bypass shields')
 b.hands[0]=['pawn'];assert.equal(play(b,0,'pawn'),false)
 b.hp[0]=2;act(b,0,'pawn');assert.equal(b.hp[0],1);assert.equal(b.shield[0],3)
 b.turn=0;b.hp=[1,7];b.deck=[false];b.shield=[1,0];act(b,0,'self')
 assert.deepEqual(b.hp,[2,8]);assert.deepEqual(boardView(b,null).maxHps,[4,11]);assert.deepEqual(b.shield,[1,0])
 b.turn=1;b.hp[1]=10;b.hands[1]=['heal','heal'];act(b,1,'heal');assert.equal(b.hp[1],11);assert.equal(play(b,1,'heal'),false)
}
{
 const b=startBoard(random(10),'death');b.turn=1;b.deck=[true,false];b.hands[1]=['double']
 b.traps[0]={card:'puppet',turns:2,preset:null}
 act(b,1,'double');act(b,1,'opponent')
 assert.equal(b.hp[0],3);assert.equal(b.shield[0],2,'paper reduces damage before shield absorption')
 const old=fixture([],[]);old.aiLevel='death'
 assert.deepEqual(boardView(old,0).maxHps,[3,3]);assert.deepEqual(boardView(old,0).shield,[0,0],'old matches do not gain new stats mid-game')
}
console.log('Passed seven-card mechanics, no private-card leaks, hand and health costs, no reward recursion, public wagers, traps, damage reduction and debt contracts.')
console.log('Passed private readings, public traps, contracts, unlimited items, double damage/skips, legacy boards, one-health recovery per round, larger chambers and dynamic healing caps.')

// Swap seats for each seed. The deal, simulated hidden worlds, and opponent decisions use separate streams.
function benchmark(label, opponent, pairs) {
  let wins=0, firstWins=0, firstGames=0, slowest=0
  for (let i=0;i<pairs;i++) {
    for (const keeper of [0,1]) {
      const seed = Math.imul(i+1,2654435761) >>> 0
      const deal = random(seed), search=random(seed^0xabc123), opponentRng=random(seed^0xfa903)
      const b=startBoard(deal), first=b.turn
      let steps=0
      while(b.winner===null) {
        assert.ok(++steps<300,'game must finish')
        const s=b.turn, v=boardView(b,s)
        const started=performance.now()
        const move=s===keeper?computerMove(v,search):opponent(v,opponentRng)
        if(s===keeper) slowest=Math.max(slowest,performance.now()-started)
        assert.ok(v.legal.includes(move))
        assert.ok(play(b,s,move,deal))
        assert.ok(b.hp.every(x=>x>=0 && x<=b.round+2))
      }
      if(first===keeper) firstGames++
      if(b.winner===keeper){wins++;if(first===keeper)firstWins++}
    }
  }
  const games=2*pairs
  console.log(label, {games,wins,asFirst:firstWins+'/'+firstGames,asSecond:(wins-firstWins)+'/'+(games-firstGames),maxDecisionMs:Math.round(slowest)})
  return wins/games
}
const old = benchmark('heuristic opponent',heuristicMove,100)
const basic = benchmark('probability-only opponent',v=>{
  if(v.legal.length===1) return v.legal[0]
  return v.live>=v.blanks?'opponent':'self'
},100)
assert.ok(old>.55 && basic>.65, 'keeper must outperform both reference strategies')
