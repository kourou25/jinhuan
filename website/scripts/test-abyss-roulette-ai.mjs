import assert from 'node:assert/strict'
import {startBoard,boardView,computerMove,play,AI_LEVELS} from '../src/services/abyss-roulette-game.ts'
function rng(seed){return()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32}}
for(const profile of AI_LEVELS) {
 const b=startBoard(rng(21));delete b.series;b.turn=0;b.hands=[['lens','break','double'],['lens','ward','swap']];b.reading[0]=null
 b.traps[1]={card:'mirage',turns:2,preset:true}
 const twin=structuredClone(b);twin.deck.reverse();twin.hands[1]=['heal','pawn','pass'];twin.traps[1]={card:'puppet',turns:2,preset:null}
 const view=boardView(b,0),before=structuredClone(view)
 assert.deepEqual(boardView(twin,0),view)
 assert.equal(computerMove(view,rng(42),profile.id),computerMove(boardView(twin,0),rng(42),profile.id))
 assert.deepEqual(view,before,'search cannot mutate a delivered view')
 const lethal=startBoard(rng(21));delete lethal.series;lethal.turn=0;lethal.hp=[1,1];lethal.hands[0]=['break'];lethal.reading[0]=true
 lethal.deck=[true,false];lethal.traps[1]={card:'puppet',turns:2,preset:null}
 if(profile.id!=='keeper') assert.equal(computerMove(boardView(lethal,0),rng(12),profile.id),'break','advanced AI secures a lethal hit against a possible damage trap')
}
console.log('Passed all AI levels: private-world invariance, immutable views and advanced trap-safe lethal planning.')
const pairs=Number(process.env.AI_TEST_PAIRS||60)
assert.ok(Number.isInteger(pairs)&&pairs>0)
for(const level of AI_LEVELS.slice(1)) {
 let wins=0,total=0,ms=0
 for(let seed=1;seed<=pairs;seed++)for(const seat of [0,1]){
  const deal=rng(seed*2654435761),think=rng(seed^0xff123),base=rng(seed^0xabc123),b=startBoard(deal)
  let steps=0
  while(b.winner===null&&steps++<300){const s=b.turn,t=Date.now();const m=computerMove(boardView(b,s),s===seat?think:base,s===seat?level.id:'keeper');ms=Math.max(ms,Date.now()-t);if(!play(b,s,m,deal))throw Error('illegal')}
  if(b.winner===null)throw Error('unfinished')
  assert.ok(b.hp.every(h=>h>=0&&h<=b.series.maxHp))
  assert.equal(b.series.wins[b.winner],2)
  total++;wins+=b.winner===seat
 }
 console.log(level.id,{wins,total,maxMs:ms})
}
