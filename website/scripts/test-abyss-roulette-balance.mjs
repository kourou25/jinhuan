import assert from 'node:assert/strict'
import {AI_LEVELS,isAiLevel,startBoard,boardView,computerMove,play} from '../src/services/abyss-roulette-game.ts'
const rng=seed=>()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32}
const pairs=Number(process.env.BALANCE_PAIRS||60)
const results=[]
const playerLevel=process.env.BALANCE_PLAYER||'keeper'
assert.ok(isAiLevel(playerLevel));assert.ok(Number.isInteger(pairs)&&pairs>0)
for(let i=1;i<AI_LEVELS.length;i++) assert.ok(AI_LEVELS[i].hp/(3+AI_LEVELS[i].shield)>=AI_LEVELS[i-1].hp/(3+AI_LEVELS[i-1].shield),'objective health pressure must not decrease; equal health pressure uses stronger search')
const levels=AI_LEVELS.filter(p=>!process.env.BALANCE_LEVELS||process.env.BALANCE_LEVELS.split(',').includes(p.id))
for(const level of levels){
 let playerWins=0,stepsTotal=0,maxMs=0
 for(let seed=1;seed<=pairs;seed++)for(const aiSeat of [0,1]){
  const deal=rng(Math.imul(seed,2654435761)),think=rng(seed^0xff123),human=rng(seed^0xabc123)
  const b=startBoard(deal,level.id,aiSeat),player=1-aiSeat
  assert.equal(b.hp[aiSeat],level.hp);assert.equal(b.hp[player],3)
  assert.equal(b.shield[player],level.shield);assert.equal(b.shield[aiSeat],0)
  let steps=0
  while(b.winner===null&&steps++<400){
   const s=b.turn,v=boardView(b,s),at=Date.now()
   const move=computerMove(v,s===aiSeat?think:human,s===aiSeat?level.id:playerLevel)
   maxMs=Math.max(maxMs,Date.now()-at)
   assert.ok(play(b,s,move,deal))
   assert.ok(b.hp.every((hp,i)=>hp>=0&&hp<=boardView(b,null).maxHps[i]))
   assert.ok(b.shield.every((n,i)=>n>=0&&n<=(i===player?level.shield:0)))
  }
  assert.notEqual(b.winner,null,'matches must finish')
  playerWins+=b.winner===player;stepsTotal+=steps
 }
 const row={playerPolicy:playerLevel,id:level.id,name:level.name,aiHp:level.hp,playerShield:level.shield,playerWins,games:2*pairs,winRate:playerWins/(2*pairs),averageActions:Math.round(stepsTotal/(2*pairs)),maxDecisionMs:maxMs}
 results.push(row);console.log(JSON.stringify(row))
}
console.log('Player policy: '+playerLevel+'; fixed deals, swapped seats, independent thinking streams.')
