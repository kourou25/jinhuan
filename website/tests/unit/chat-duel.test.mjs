// 牌局规则检查：摆好局面，替真人作答，看结算结果。运行：node --test tests/unit/chat-duel.test.mjs
import test from 'node:test'
import * as R from '../../public/chat-duel-rules.js'

const tick = () => new Promise((done) => setImmediate(done))
let D, script = [], labels = []
const C = (suit, rank, name) => ({ suit: { s: 'spade', h: 'heart', d: 'diamond', c: 'club' }[suit], rank, name })
// 除 0 号位外都是电脑。script 依次回答 0 号位遇到的询问，没写的按超时处理。
async function setup(heroes, { five = false, role = '主公', mode = '', teams = [] } = {}) {
  D?.stop()
  setting = true
  script = []
  labels = []
  const g = R.createDuel({
    identity: five, mode, roles: [role], sleep: tick, random: R.seeded(++seed),
    seats: heroes.map((name, i) => ({ name: 'P' + i, role: name, human: i === 0, team: teams[i] })),
  })
  D = { ...g, ...g.inner, heroByName: R.heroByName, room: g.room }
  if (five) g.room.next = 0
  g.start()
  const r = g.room
  for (let n = 0; r.players[0].pending?.kind !== 'play'; n++) {
    if (n > 5000) throw Error('没进入出牌 ' + labels.slice(-2))
    await tick()
    const P = r.players[0].pending
    if (P && P.kind !== 'play') g.expire(r.players[0])
    if (r.ended) return setup(heroes, { five, role, mode, teams })
  }
  // 出牌阶段的询问一直挂着，由测试直接调用结算函数。
  const hold = r.players[0].pending
  r.players[0].pending = null
  D.hold = hold
  for (const p of r.players) {
    p.hand = []; p.cargo = []; p.judge = []; p.fields = []; p.wounds = []
    p.weapon = p.armor = p.offense = p.defense = p.treasure = null
    p.hp = p.maxHp
    p.stars = []; p.marks = { nu: 0, ren: 0, yan: 0 }; p.gale = []; p.fog = []; p.lent = []
    p.sure = p.loose = p.extra = p.roomy = 0; p.stripped = p.slain = false
    p.wary = p.starred = p.linked = p.facedown = p.drunk = p.luoyi = p.dead = p.slashed = false
    p.used = {}; p.limited = {}; p.attacks = 0; p.tianyi = ''; p.shuangxiong = ''
  }
  // 开局第一回合没发动壮誓会使命失败，这里还原。
  for (const p of r.players) if (p.role === '势魏延') p.skills = D.heroByName(p.role).skills.slice()
  r.turn = 0
  r.discard = []
  r.stance = {}
  r.pile = Array.from({ length: 60 }, () => C('c', 3, 'taoyuan'))
  script = []
  labels = []
  setting = false
  return r.players
}
let live = true
let seed = 0
let setting = false
async function answering() {
  while (live) {
    await tick()
    const p = D?.room.players[0]
    const P = p?.pending
    if (!P || setting) continue
    labels.push(P.label)
    if (P.kind === 'pick') { P.done(P.choices[0]); continue }
    const a = script.length ? script.shift() : undefined
    const v = typeof a === 'function' ? a(P) : a
    if (v === undefined) D.expire(p)
    else P.done(v)
  }
}
const top = (...cs) => D.room.pile.push(...cs.reverse())
const go = async (p, cards, t, name, skill) => D.use(p, D.make(p, [].concat(cards), name, skill), t ? [].concat(t) : [])
const eq = (a, b, m) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw Error((m || '') + ' 期望' + JSON.stringify(b) + ' 实际' + JSON.stringify(a))
}
const first = (P) => [P.choices[0]], yes = () => true

const T = {
    async 杀与闪(){const[a,b]=await setup(['关羽','张飞','马超']);const s=C('c',5,'sha');a.hand=[s,C('c',5,'jiu')];b.hand=[C('h',2,'shan')];await go(a,s,b);eq([b.hp,a.attacks,b.hand.length],[4,1,0]);eq(D.legal(a,D.make(a,[C('s',7,'sha')])),false,'次数')},
    async 酒加伤且每回合一次(){const[a,b]=await setup(['许褚','张飞','马超']);const j=C('s',3,'jiu'),s=C('s',5,'sha');a.hand=[j,s,C('c',9,'jiu')];await go(a,j);eq(D.uses(a,a.hand[1]).length,0,'二次酒');await go(a,s,b);eq([b.hp,a.drunk],[2,false])},
    async 武圣装备牌(){const[a,b]=await setup(['关羽','张飞','马超']);a.offense=C('h',5,'chitu');const u=D.uses(a,a.offense);eq(u.map(x=>x.name),['sha']);await go(a,a.offense,b,'sha','武圣');eq([b.hp,a.offense],[3,null])},
    async 仁王盾挡黑雷杀(){const[a,b]=await setup(['许褚','张飞','马超']);b.armor=C('c',2,'renwang');const s=C('s',4,'leisha');a.hand=[s];await go(a,s,b);eq(b.hp,4);const f=C('h',4,'huosha');a.hand=[f];await go(a,f,b);eq(b.hp,3)},
    async 藤甲(){const[a,b]=await setup(['许褚','张飞','马超']);b.armor=C('s',2,'tengjia');let s=C('s',4,'sha');a.hand=[s];await go(a,s,b);eq(b.hp,4);s=C('h',4,'huosha');a.hand=[s];await go(a,s,b);eq(b.hp,2)},
    async 白银狮子(){const[a,b]=await setup(['许褚','张飞','马超']);b.armor=C('c',1,'baiyin');a.drunk=true;const s=C('s',4,'sha');a.hand=[s];await go(a,s,b);eq(b.hp,3);await D.shed(b,[b.armor]);eq(b.hp,4)},
    async 青釭无视防具(){const[a,b]=await setup(['许褚','张飞','马超']);b.armor=C('c',2,'renwang');a.weapon=C('s',6,'qinggang');const s=C('s',4,'sha');a.hand=[s];await go(a,s,b);eq(b.hp,3)},
    async 铁索传导并复位(){const[a,b,c]=await setup(['许褚','张飞','马超']);b.linked=c.linked=true;await D.hurt(b,{source:a,nature:'fire'});eq([b.hp,c.hp,b.linked,c.linked],[3,3,false,false])},
    async 藤甲加伤一起传导(){const[a,b,c]=await setup(['许褚','张飞','马超']);b.linked=c.linked=true;b.armor=C('s',2,'tengjia');await D.hurt(b,{source:a,nature:'fire'});eq([b.hp,c.hp],[2,2])},
    async 古锭刀(){const[a,b]=await setup(['许褚','张飞','马超']);a.weapon=C('s',1,'guding');const s=C('s',4,'sha');a.hand=[s];await go(a,s,b);eq(b.hp,2)},
    async 方天多目标(){const[a,b,c]=await setup(['许褚','张飞','马超']);a.weapon=C('d',12,'fangtian');const s=C('s',4,'sha');a.hand=[s];const p=D.make(a,[s]);script=[P=>P.choices[0]];const t=await D.aimMore(a,p,b);eq(t.length,2);await D.use(a,p,t);eq([b.hp,c.hp],[3,3])},
    async 贯石斧(){const[a,b]=await setup(['许褚','张飞','马超']);a.weapon=C('d',5,'guanshi');const s=C('s',4,'sha');a.hand=[s,C('s',2,'shan'),C('s',3,'shan')];b.hand=[C('d',2,'shan')];script=[P=>P.choices.slice(0,2)];await go(a,s,b);eq([b.hp,a.hand.length],[3,0])},
    async 青龙连杀(){const[a,b]=await setup(['许褚','张飞','马超']);a.weapon=C('s',5,'qinglong');const s=C('s',4,'sha'),s2=C('c',4,'sha');a.hand=[s,s2];b.hand=[C('d',2,'shan')];script=[first];await go(a,s,b);eq([b.hp,a.attacks],[3,1])},
    async 丈八(){const[a,b]=await setup(['许褚','张飞','马超']);a.weapon=C('s',12,'zhangba');a.hand=[C('s',2,'shan'),C('h',3,'tao')];script=[P=>P.choices.slice(0,2),P=>b];await D.skills.zhangba.run(a);eq([b.hp,a.hand.length],[3,0])},
    async 借刀(){const[a,b,c]=await setup(['许褚','张飞','马超']);b.weapon=C('c',1,'zhuge');const j=C('c',12,'jiedao');a.hand=[j];const p=D.make(a,[j]);script=[P=>c];const t=await D.aimMore(a,p,b);await D.use(a,p,t);eq([a.hand[0]?.name,b.weapon],['zhuge',null])},
    // 手里有无懈的人，对每一名受影响的角色都要单独问到；自己用的群体锦囊也一样。
    async 无懈逐个目标都问(){
      const n=()=>labels.filter(l=>l.includes('要抵消吗')).length
      const nulls=C('s',11,'wuxie')
      for(const [name,mine,other] of [['wugu',2,3],['taoyuan',2,3],['nanman',2,2],['wanjian',2,2]]){
        for(const own of [true,false]){
          const p=await setup(['许褚','赵云','关羽']);for(const q of p)q.hp=2
          const w=C('h',1,name);p[0].hand=[nulls];p[own?0:1].hand.push(w);labels=[];await go(p[own?0:1],w)
          eq(n(),own?mine:other,name+(own?' 自己用':' 别人用'))
        }
      }
      for(const kind of ['lebu','bingliang','shandian']) for(const who of [0,1]){const p=await setup(['许褚','赵云','关羽']);p[0].hand=[nulls];p[who].judge=[C('s',3,kind)];top(C('h',5,'sha'));top(C('h',5,'sha'));labels=[];await D.judgment(p[who]);eq(n(),1,kind+who)}
      for(const kind of ['guohe','shunshou','juedou','huogong']){const p=await setup(['许褚','赵云','关羽']);const w=C('h',3,kind);p[0].hand=[nulls];p[1].hand=[w];p[2].hand=[C('s',4,'shan')];labels=[];await go(p[1],w,p[2]);eq(n(),1,kind)}
      const p=await setup(['许褚','赵云','关羽']);const w=C('h',3,'wugu');p[0].cargo=[nulls];p[0].treasure=C('d',5,'muniu');p[1].hand=[w];labels=[];await go(p[1],w);eq(n(),3,'木牛里的无懈')
    },
    async 无懈可被反制(){const[a,b]=await setup(['许褚','张飞','马超']);const w=C('h',7,'wuzhong');const g=C('s',3,'guohe');a.hand=[g,C('c',12,'wuxie')];b.hand=[C('s',11,'wuxie'),C('d',2,'shan')];script=[first];await go(a,g,b);eq([a.hand.length,b.hand.length],[0,0])},
    async 帷幕含群体(){const[a,b]=await setup(['许褚','贾诩','马超']);const n=C('s',7,'nanman');a.hand=[n];await go(a,n);eq(b.hp,3);eq(D.canTarget(a,D.make(a,[C('s',3,'guohe')]),Object.assign(b,{hand:[C('h',2,'shan')]})),false)},
    async 祸首来源(){const[a,b,c]=await setup(['许褚','孟获','夏侯惇']);top(C('s',9,'sha'));const n=C('s',7,'nanman');a.hand=[n];await go(a,n);eq([b.hp,c.hp,b.hp+a.hp<8],[3,3,true],'刚烈反伤应落在孟获')},
    async 巨象(){const[a,b]=await setup(['许褚','祝融','马超']);const n=C('s',7,'nanman');a.hand=[n];await go(a,n);eq([b.hp,b.hand.includes(n)],[4,true])},
    async 奸雄(){const[a,b]=await setup(['许褚','曹操','马超']);const s=C('s',7,'sha');a.hand=[s];await go(a,s,b);eq([b.hand.includes(s),D.room.discard.includes(s)],[true,false])},
    async 护驾(){const p=await setup(['曹操','张辽','马超','张飞','赵云'],{five:true});p[1].hand=[C('d',2,'shan')];D.room.stance[1]=-2;p[1].identity='忠臣';script=[()=>'call'];const r=await D.respond(p[0],'shan',{label:'x'});eq(Boolean(r),true)},
    async 反馈(){const[a,b]=await setup(['许褚','司马懿','马超']);const s=C('s',7,'sha');a.hand=[s,C('d',1,'tao')];await go(a,s,b);eq([b.hand.length,a.hand.length],[1,0])},
    async 鬼才换判定(){const[a,b]=await setup(['司马懿','张飞','马超']);const h=C('h',9,'tao');a.hand=[h];top(C('s',2,'sha'));script=[first];const r=await D.judge(b,'乐');eq([r.suit,a.hand.length],['heart',0])},
    async 鬼道得原判定牌(){const[a,b]=await setup(['张角','张飞','马超']);const h=C('s',9,'tao'),o=C('h',2,'sha');a.hand=[h];top(o);script=[first];const r=await D.judge(b,'乐');eq([r.suit,a.hand.includes(o)],['spade',true])},
    async 天妒(){const[a]=await setup(['郭嘉','张飞','马超']);const o=C('h',2,'sha');top(o);await D.judge(a,'x');eq(a.hand.includes(o),true)},
    async 遗计按点触发(){const[a,b]=await setup(['郭嘉','张飞','马超']);await D.hurt(a,{source:b,num:2});eq([a.hp,a.hand.length],[1,4])},
    async 裸衣决斗(){const[a,b]=await setup(['许褚','张飞','马超']);a.luoyi=true;const s=C('s',7,'juedou');a.hand=[s];await go(a,s,b);eq(b.hp,2)},
    async 倾国(){const[a,b]=await setup(['甄姬','张飞','马超']);a.hand=[C('s',7,'guohe')];script=[first];const r=await D.respond(a,'shan',{label:'x'});eq(r.name,'shan')},
    async 仁德满二回血(){const[a,b]=await setup(['刘备','张飞','马超']);a.hp=2;a.hand=[C('s',1,'sha'),C('s',2,'sha'),C('s',3,'sha')];script=[P=>P.choices.slice(0,1),()=>b,P=>P.choices.slice(0,2),()=>b];await D.skills.rende.run(a);eq(a.hp,2);await D.skills.rende.run(a);eq([a.hp,b.hand.length],[3,3])},
    async 咆哮(){const[a]=await setup(['张飞','关羽','马超']);a.attacks=5;eq(D.legal(a,D.make(a,[C('s',7,'sha')])),true)},
    async 观星牌底也按排好的次序(){const[a]=await setup(['诸葛亮','关羽','马超']);const x=C('h',1,'tao'),y=C('h',2,'shan'),z=C('h',3,'sha');top(x,y,z);script=[{top:[],rest:[y,z,x]}];await D.begin(a);eq(D.room.pile.slice(0,3).reverse().map(c=>c.name),['shan','sha','tao'])},
    async 观星顺序(){const[a]=await setup(['诸葛亮','关羽','马超']);const x=C('h',1,'tao'),y=C('h',2,'shan'),z=C('h',3,'sha');top(x,y,z);script=[{top:[z,x],rest:[y]}];await D.begin(a);eq(a.hand.slice(0,2).map(c=>c.name),['sha','tao'])},
    async 空城(){const[a,b]=await setup(['许褚','诸葛亮','马超']);eq(D.canTarget(a,D.make(a,[C('s',7,'sha')]),b),false);b.hand=[C('s',1,'sha')];eq(D.canTarget(a,D.make(a,[C('s',7,'sha')]),b),true)},
    async 龙胆两向(){const[a]=await setup(['赵云','诸葛亮','马超']);const s=C('s',1,'huosha'),d=C('d',2,'shan');a.hand=[s,d];eq(D.forms(a,s).map(f=>f.name),['huosha','shan']);D.others(a)[0].hand=[C('s',1,'sha')];eq(D.uses(a,d).map(f=>f.name),['sha'])},
    async 铁骑(){const[a,b]=await setup(['马超','张飞','赵云']);const s=C('s',7,'sha');a.hand=[s];b.hand=[C('d',2,'shan')];top(C('h',2,'tao'));await go(a,s,b);eq([b.hp,b.hand.length],[3,1])},
    async 集智与奇才(){const[a,b,c,d]=await setup(['黄月英','张飞','赵云','马超','关羽'],{five:true});const s=C('h',7,'wuzhong');a.hand=[s];await go(a,s);eq(a.hand.length,3);c.hand=[C('s',1,'sha')];eq(D.canTarget(a,D.make(a,[C('d',3,'shunshou')]),c),true)},
    async 制衡逐张(){const[a]=await setup(['孙权','张飞','赵云']);a.hand=[C('s',1,'sha'),C('s',2,'sha'),C('h',2,'tao')];a.weapon=C('c',1,'zhuge');script=[P=>[P.choices[0],a.weapon]];await D.skills.zhiheng.run(a);eq([a.hand.length,a.weapon,a.hand.some(c=>c.name==='tao')],[4,null,true]);eq(D.canSkill(a,'zhiheng'),false)},
    async 救援(){const p=await setup(['孙权','甘宁','马超','张飞','赵云'],{five:true});p[1].identity='忠臣';p[1].hand=[C('d',2,'tao')];p[0].hp=1;await D.hurt(p[0],{});eq(p[0].hp,2)},
    async 奇袭(){const[a,b]=await setup(['甘宁','张飞','赵云']);const s=C('s',2,'shan');a.hand=[s];b.hand=[C('s',1,'sha')];eq(D.uses(a,s).map(f=>f.name),['guohe'])},
    async 克己(){const[a]=await setup(['吕蒙','张飞','赵云']);a.hand=Array.from({length:7},()=>C('s',1,'shan'));await D.discardPhase(a);eq(a.hand.length,7);a.slashed=true;await D.discardPhase(a);eq(a.hand.length,4)},
    async 苦肉濒死获救仍摸牌(){const[a]=await setup(['黄盖','张飞','赵云']);a.hp=1;a.hand=[C('h',1,'tao')];script=[yes,first];await D.skills.kurou.run(a);eq([a.hp,a.hand.length],[1,2])},
    async 反间(){const[a,b]=await setup(['周瑜','张飞','赵云']);const s=C('s',2,'sha');a.hand=[s];script=[()=>b];await D.skills.fanjian.run(a);const right=D.room.log.some(e=>e.text?.includes('猜对了'));eq([b.hand.includes(s),b.hp],[true,right?4:3])},
    async 流离(){const[a,b,c]=await setup(['大乔','张飞','赵云']);const s=C('s',2,'sha');b.hand=[s];a.hand=[C('s',9,'shan')];script=[first,()=>c];await go(b,s,a);eq([a.hp,c.hp,a.hand.length],[3,3,0])},
    async 国色(){const[a,b]=await setup(['大乔','张飞','赵云']);const s=C('d',9,'shan');a.hand=[s];await go(a,s,b,'lebu','国色');eq(b.judge[0]?.viewedAs,'lebu');const g=C('s',3,'guohe');a.hand=[g];await go(a,g,b);eq([b.judge.length,s.viewedAs],[0,undefined])},
    async 谦逊连营(){const[a,b]=await setup(['许褚','陆逊','赵云']);b.hand=[C('d',9,'shan')];eq(D.canTarget(a,D.make(a,[C('d',3,'shunshou')]),b),false);await D.shed(b,b.hand.slice());eq(b.hand.length,1)},
    async 枭姬换装(){const[a]=await setup(['孙尚香','张飞','赵云']);a.weapon=C('c',1,'zhuge');const w=C('s',6,'qinggang');a.hand=[w];await go(a,w);eq([a.weapon.name,a.hand.length],['qinggang',2])},
    async 结姻(){const[a,b]=await setup(['孙尚香','张飞','赵云']);a.hp=1;b.hp=1;a.hand=[C('s',1,'sha'),C('s',2,'sha')];script=[()=>b,P=>P.choices.slice(0,2)];await D.skills.jieyin.run(a);eq([a.hp,b.hp,a.hand.length],[2,2,0])},
    async 青囊急救(){const[a,b]=await setup(['华佗','张飞','赵云']);b.hp=1;a.hand=[C('s',1,'sha'),C('h',5,'shan')];script=[()=>b,first];await D.skills.qingnang.run(a);eq(b.hp,2);eq(D.forms(a,a.hand[0]).map(f=>f.name),['shan'],'回合内');D.room.turn=1;eq(D.forms(a,a.hand[0]).map(f=>f.name),['shan','tao'])},
    async 无双(){const[a,b]=await setup(['吕布','张飞','赵云']);const s=C('s',7,'sha');a.hand=[s];b.hand=[C('d',2,'shan')];await go(a,s,b);eq([b.hp,b.hand.length],[3,0])},
    async 离间(){const[a,b,c]=await setup(['貂蝉','张飞','赵云']);a.hand=[C('s',1,'sha')];script=[()=>b,()=>c,first];await D.skills.lijian.run(a);eq([b.hp,c.hp],[4,3])},
    async 闭月在弃牌后(){const[a]=await setup(['貂蝉','张飞','赵云']);a.hand=Array.from({length:5},()=>C('s',1,'shan'));await D.finish(a);eq(a.hand.length,4)},
    async 烈弓(){const[a,b,c]=await setup(['黄忠','张飞','赵云']);let s=C('s',7,'sha');a.hand=[s];b.hand=[C('d',2,'shan')];await go(a,s,b);eq([b.hp,b.hand.length],[4,0],'手牌多于自己可闪')},
    async 烈弓不可闪(){const[a,b]=await setup(['黄忠','张飞','赵云']);const s=C('s',7,'sha');a.hand=[s,C('s',7,'sha')];b.hand=[C('d',2,'shan')];await go(a,s,b);eq([b.hp,b.hand.length],[2,1])},
    async 断粮(){const p=await setup(['徐晃','张飞','赵云','马超','关羽'],{five:true});const[a,,c]=p;const s=C('s',7,'sha');a.hand=[s];eq(D.uses(a,s).some(f=>f.name==='bingliang'),true);c.hand=[C('s',1,'sha')];eq(D.canTarget(a,D.make(a,[s],'bingliang'),c),true);eq(D.canTarget(a,D.make(a,[C('s',7,'bingliang')]),Object.assign(c,{hand:[]})),false)},
    async 鞬出(){const[a,b]=await setup(['庞德','张飞','赵云']);let s=C('s',7,'sha');a.hand=[s];b.hand=[C('d',2,'shan')];await go(a,s,b);eq([b.hp,b.hand.includes(s)],[3,true],'非装备');s=C('c',7,'sha');a.hand=[s];b.hand=[C('d',2,'shan')];b.offense=C('h',5,'chitu');await go(a,s,b);eq([b.hp,b.hand.length],[2,1],'装备')},
    async 狂骨(){const[a,b]=await setup(['魏延','张飞','赵云']);a.hp=2;script=['heal','heal'];await D.hurt(b,{source:a,num:2});eq([a.hp,b.hp],[4,2])},
    async 奇谋(){const[a,b]=await setup(['魏延','张飞','赵云']);script=[()=>2];await D.skills.qimou.run(a);a.attacks=2;eq([a.hp,D.legal(a,D.make(a,[C('s',7,'sha')]))],[2,true])},
    async 天香(){const[a,b,c]=await setup(['小乔','张飞','赵云']);a.hand=[C('s',9,'shan')];script=[first,()=>c,()=>'hurt'];await D.hurt(a,{source:b,num:2});eq([a.hp,c.hp,c.hand.length,D.room.discard.at(-1)?.suit],[3,3,1,'spade'])},
    async 雷击(){const[a,b]=await setup(['张角','张飞','赵云']);a.hand=[C('d',2,'shan')];a.hp=2;top(C('c',2,'sha'));script=[first,()=>b];await D.respond(a,'shan',{label:'x'});eq([a.hp,b.hp],[3,3])},
    async 八阵火计看破(){const[a]=await setup(['卧龙','张飞','赵云']);const s=C('h',7,'sha'),k=C('s',7,'sha');a.hand=[s,k];top(C('h',2,'tao'));const n=a.hand.length;const x=D.forms(a,s).map(f=>f.name),y=D.forms(a,k).map(f=>f.name);eq([x,y],[['sha','huogong'],['sha','wuxie']])},
    async 涅槃(){const[a]=await setup(['庞统','张飞','赵云']);a.hand=[C('s',7,'sha')];a.linked=true;script=[yes];await D.hurt(a,{num:3});eq([a.hp,a.hand.length,a.linked,a.dead],[3,3,false,false])},
    async 驱虎(){const[a,b,c]=await setup(['荀彧','张飞','赵云']);a.hp=2;a.hand=[C('s',13,'sha')];b.hand=[C('s',2,'sha')];script=[()=>b,first,()=>c];await D.skills.quhu.run(a);eq([a.hp,c.hp],[2,3])},
    async 节命(){const[a,b]=await setup(['荀彧','张飞','赵云']);script=[()=>a];await D.hurt(a,{source:b});eq(a.hand.length,3)},
    async 强袭(){const[a,b,c]=await setup(['典韦','张飞','赵云']);script=[()=>b,()=>null];await D.skills.qiangxi.run(a);eq([a.hp,b.hp],[3,3]);a.hand=[C('c',1,'zhuge')];script=[P=>{eq(P.choices.includes(b),false);return c},first];await D.skills.qiangxi.run(a);eq([a.hp,c.hp,D.canSkill(a,'qiangxi')],[3,3,false])},
    async 天义(){const[a,b,c]=await setup(['太史慈','张飞','赵云']);a.hand=[C('s',13,'sha')];b.hand=[C('s',2,'sha')];script=[()=>b,first];await D.skills.tianyi.run(a);a.attacks=1;eq([a.tianyi,D.legal(a,D.make(a,[C('s',7,'sha')]))],['win',true]);a.tianyi='lose';a.attacks=0;eq(D.legal(a,D.make(a,[C('s',7,'sha')])),false)},
    async 双雄(){const[a]=await setup(['颜良文丑','张飞','赵云']);top(C('h',2,'tao'));script=[yes];await D.draw(a);const s=C('s',7,'shan');a.hand.push(s);eq([a.hand.length,D.uses(a,s).map(f=>f.name)],[2,['juedou']])},
    async 乱击(){const[a,b,c]=await setup(['袁绍','张飞','赵云']);a.hand=[C('s',1,'sha'),C('s',2,'shan'),C('h',2,'shan')];script=[first,first];await D.skills.luanji.run(a);eq([b.hp,c.hp,a.hand.length],[3,3,1])},
    async 血裔仅主公(){const[a]=await setup(['袁绍','张角','吕布']);a.hand=Array.from({length:9},()=>C('s',1,'shan'));await D.discardPhase(a);eq(a.hand.length,4)},
    async 再起(){const[a]=await setup(['孟获','张飞','赵云']);a.hp=2;top(C('h',2,'tao'),C('h',3,'tao'),C('s',3,'sha'));script=[yes];await D.draw(a);eq([a.hp,a.hand.length],[4,1])},
    async 烈刃(){const[a,b]=await setup(['祝融','张飞','赵云']);const s=C('s',7,'sha');a.hand=[s,C('s',13,'shan')];b.hand=[C('d',3,'tao'),C('d',4,'tao')];script=[yes,first];await go(a,s,b);eq([b.hp,a.hand.length,b.hand.length],[3,1,0])},
    async 行殇放逐(){const[a,b,c]=await setup(['曹丕','张飞','赵云']);script=[()=>b];await D.hurt(a,{source:c});eq([b.facedown,b.hand.length],[true,1]);c.hp=1;c.hand=[C('s',1,'sha')];c.weapon=C('c',1,'zhuge');await D.hurt(c,{source:a});eq([c.dead,a.hand.length],[true,2])},
    async 好施(){const[a,b,c]=await setup(['鲁肃','张飞','赵云']);a.hand=[C('s',1,'sha'),C('s',1,'sha')];b.hand=[C('s',1,'sha')];script=[yes];await D.draw(a);eq([a.hand.length,c.hand.length],[3,3])},
    async 缔盟(){const[a,b,c]=await setup(['鲁肃','张飞','赵云']);a.hand=[C('s',1,'sha'),C('s',1,'sha')];b.hand=[C('h',1,'tao'),C('h',1,'tao')];script=[()=>b,()=>c,P=>P.choices.slice(0,2)];await D.skills.dimeng.run(a);eq([a.hand.length,b.hand.length,c.hand.length],[0,0,2])},
    async 缔盟触发连营(){const[a,b,c]=await setup(['鲁肃','陆逊','赵云']);b.hand=[C('h',1,'tao')];c.hand=[C('s',1,'sha')];script=[()=>b,()=>c];await D.skills.dimeng.run(a);eq([b.hand.length,b.hand.some(x=>x.name==='sha'),c.hand.map(x=>x.name)],[2,true,['tao']])},
    async 缔盟触发屯田(){const[a,b,c]=await setup(['鲁肃','邓艾','赵云']);b.hand=[C('h',1,'tao')];c.hand=[C('s',1,'sha')];script=[()=>b,()=>c];await D.skills.dimeng.run(a);eq([b.fields.length,b.hand.length],[1,1])},
    async 英魂(){const[a,b]=await setup(['孙坚','张飞','赵云']);a.hp=1;script=[()=>b,()=>true];await D.begin(a);eq(b.hand.length,2)},
    async 肉林酒池(){const[a,b]=await setup(['董卓','孙尚香','赵云']);const s=C('s',7,'sha');a.hand=[s];b.hand=[C('d',2,'shan')];eq(D.forms(a,s).map(f=>f.name),['sha','jiu']);await go(a,s,b);eq([b.hp,b.hand.length],[2,0])},
    async 崩坏(){const[a,b]=await setup(['董卓','孙尚香','赵云']);script=[()=>false];await D.endPhase(a);eq([a.hp,a.maxHp],[7,7])},
    async 完杀(){const[a,b,c]=await setup(['贾诩','赵云','华佗'],{});const p=D.room.players;p[0].identity='主公';c.hand=[C('h',2,'tao')];b.hp=1;await D.hurt(b,{source:a});eq([b.dead,c.hand.length],[true,1])},
    async 乱武(){const[a,b,c]=await setup(['贾诩','赵云','张飞']);script=[yes];await D.skills.luanwu.run(a);eq([b.hp,c.hp,D.canSkill(a,'luanwu')],[3,3,false])},
    async 挑衅(){const[a,b]=await setup(['姜维','赵云','张飞']);b.hand=[C('d',2,'tao')];script=[()=>b];await D.skills.tiaoxin.run(a);eq(b.hand.length,0)},
    async 志继(){const[a]=await setup(['姜维','赵云','张飞']);await D.begin(a);eq([a.maxHp,D.has(a,'界观星')],[3,true])},
    async 享乐(){const[a,b]=await setup(['许褚','刘禅','张飞']);const s=C('s',7,'sha');a.hand=[s];await go(a,s,b);eq(b.hp,3)},
    async 放权(){const[a,b]=await setup(['刘禅','赵云','张飞']);script=[yes];eq(await D.begin(a),'rest');a.hand=[C('s',1,'sha')];script=[()=>b,first];await D.endPhase(a);eq(D.room.queue.includes(b),true)},
    async 若愚(){const p=await setup(['刘禅','赵云','张飞','马超','关羽'],{five:true});p[0].maxHp=4;p[0].skills=p[0].skills.filter(x=>x.name!=='激将');p[0].hp=1;script=[];await D.begin(p[0]);eq([p[0].maxHp,p[0].hp,D.has(p[0],'界激将')],[5,2,true])},
    async 屯田凿险急袭(){const[a,b]=await setup(['邓艾','赵云','张飞']);D.room.turn=1;a.hand=[C('s',1,'sha')];top(C('s',5,'shan'));await D.shed(a,a.hand.slice());eq(a.fields.length,1);a.fields.push(C('s',1,'sha'),C('s',1,'sha'));await D.begin(a);eq([a.maxHp,D.has(a,'急袭')],[3,true]);b.hand=[C('s',1,'sha')];eq(D.uses(a,a.fields[0]).map(f=>f.name),['shunshou'])},
    async 激昂魂姿(){const[a,b]=await setup(['孙策','赵云','张飞']);const s=C('h',7,'sha');a.hand=[s];await go(a,s,b);eq(a.hand.length,1);a.hp=1;await D.begin(a);eq([a.maxHp,D.has(a,'界英姿'),D.has(a,'英魂')],[3,true,true])},
    async 直谏(){const[a,b]=await setup(['张昭张纮','赵云','张飞']);const w=C('c',1,'zhuge');a.hand=[w];script=[first,()=>b];await D.skills.zhijian.run(a);eq([b.weapon===w,a.hand.length],[true,1])},
    async 固政(){const[a,b]=await setup(['张昭张纮','赵云','张飞']);b.hand=Array.from({length:7},()=>C('s',1,'shan'));script=[first];await D.discardPhase(b);eq([b.hand.length,a.hand.length],[5,2])},
    async 悲歌断肠(){const[a,b,c]=await setup(['蔡文姬','赵云','张飞']);const s=C('s',7,'sha');b.hand=[s];a.hand=[C('s',2,'shan')];top(C('s',5,'sha'));script=[()=>null,first];await go(b,s,a);eq([a.hp,b.facedown],[2,true]);await D.hurt(a,{source:b,num:5});eq([a.dead,b.skills.length],[true,0])},
    async 不屈(){const[a]=await setup(['周泰','赵云','张飞']);a.hp=1;top(C('s',5,'sha'));await D.hurt(a,{});eq([a.dead,a.hp,a.wounds.length],[false,1,1]);a.hp=0;top(C('s',6,'sha'));a.hp=1;await D.hurt(a,{num:3});eq([a.dead,a.hp,a.wounds.length,D.handLimit(a)],[false,1,2,2]);top(C('s',5,'sha'));await D.hurt(a,{});eq([a.dead,a.wounds.length],[true,0])},
    async 奋激(){const[a,b,c]=await setup(['周泰','赵云','张飞']);b.hand=[C('s',1,'sha')];script=[yes];await D.takeFrom(c,b,{title:'测试'});eq([a.hp,b.hand.length],[3,2]);c.weapon=C('c',1,'zhuge');script=[yes];await D.takeFrom(b,c,{title:'测试'});eq([a.hp,c.hand.length],[3,0])},
    async 据守翻面(){const[a]=await setup(['曹仁','赵云','张飞']);for(let i=0;i<4;i++)top(C('s',i+2,'sha'));script=[yes,first];await D.endPhase(a);eq([a.hand.length,a.facedown],[3,true]);eq(await D.begin(a),'over');eq(a.facedown,false)},
    async 据守装上装备(){const[a]=await setup(['曹仁','赵云','张飞']);for(const c of [C('s',2,'sha'),C('s',3,'sha'),C('s',4,'sha'),C('c',1,'zhuge')])top(c);script=[yes,(p)=>p.choices.filter((c)=>c.name==='zhuge')];await D.endPhase(a);eq([a.hand.length,a.weapon?.name,a.facedown],[3,'zhuge',true])},
    async 解围移牌(){const[a,b,c]=await setup(['曹仁','赵云','张飞']);b.weapon=C('c',1,'zhuge');a.facedown=true;a.hand=[C('s',1,'sha')];script=[first,()=>b,()=>c];eq(await D.begin(a),'over');eq([a.hand.length,b.weapon,c.weapon?.name],[0,null,'zhuge'])},
    async 解围当无懈(){const[a,b]=await setup(['曹仁','赵云','张飞']);const w=C('s',3,'guohe');a.weapon=C('c',1,'zhuge');a.hand=[C('h',2,'tao')];b.hand=[w];script=[first];await go(b,w,a);eq([a.hand.length,a.weapon],[1,null])},
    async 神速(){const[a,b]=await setup(['夏侯渊','赵云','张飞']);script=[()=>b];a.judge=[C('s',1,'lebu')];const s=await D.begin(a);eq([s,b.hp,a.hand.length,a.judge.length],['play',3,0,1])},
    async 突袭(){const[a,b,c]=await setup(['张辽','赵云','张飞']);b.hand=[C('s',1,'sha')];c.hand=[C('s',1,'sha')];script=[()=>b,()=>c];await D.draw(a);eq([a.hand.length,b.hand.length,c.hand.length],[2,0,0])},
    async 巧变移动(){const[a,b,c]=await setup(['张郃','赵云','张飞']);b.weapon=C('c',1,'zhuge');a.hand=[C('s',1,'sha')];script=[()=>null,first,()=>b,()=>c];await D.begin(a);eq([b.weapon,c.weapon?.name],[null,'zhuge'])},
    async 桃园五谷跳过(){const[a,b]=await setup(['许褚','赵云','张飞']);a.hp=1;b.hp=1;const s=C('h',1,'taoyuan');a.hand=[s];await go(a,s);eq([a.hp,b.hp],[2,2])},
    async 兵粮跳过摸牌与截辎(){const[a,b]=await setup(['许褚','徐晃','张飞']);a.judge=[C('s',4,'bingliang')];top(C('h',4,'sha'));script=[];await D.begin(a);eq([a.hand.length,b.hand.length],[0,1])},
    async 闪电三点(){const[a]=await setup(['许褚','赵云','张飞']);a.judge=[C('s',1,'shandian')];top(C('s',4,'sha'));await D.judgment(a);eq([a.hp,a.judge.length],[1,0])},
    async 木牛移动(){const[a,b]=await setup(['许褚','赵云','张飞']);a.treasure=C('d',5,'muniu');const s=C('s',1,'sha');a.hand=[s];script=[first,()=>b];await D.skills.muniu.run(a);eq([a.treasure,b.treasure?.name,b.cargo.includes(s)],[null,'muniu',true]);eq(D.uses(b,s).length>0,true)},
    async 濒死不乱救(){const[a,b,c]=await setup(['许褚','赵云','张飞']);c.hand=[C('h',2,'tao')];b.hp=1;await D.hurt(b,{source:a});eq([b.dead,c.hand.length],[true,1])},
    async 忠勇给杀(){const p=await setup(['周仓','关羽','吕布','张角','孙权'],{five:true});const[a,b,c,d]=p;b.identity='忠臣';const s=C('h',7,'sha'),s2=C('s',8,'sha');a.hand=[s];b.hand=[s2];script=[()=>b];await go(a,s,p[4]);eq([p[4].hp,b.hand.length+b.attacks>0,D.room.discard.includes(s)&&b.hand.includes(s)],[2,true,false])},
    async 忠勇给闪(){const p=await setup(['周仓','赵云','吕布','张角','孙权'],{five:true});const[a,b,c,d,e]=p;const s=C('s',7,'sha'),f=C('d',2,'shan');a.hand=[s];e.hand=[f];b.identity='忠臣';script=[()=>b,P=>P.choices[1][0]];await go(a,s,e);eq([e.hp,b.hand.includes(f)||D.room.discard.includes(f),D.room.discard.includes(s),labels.some(l=>l.includes('哪张'))],[3,true,true,true])},
    async 忠勇不能给目标(){const[a,b,c]=await setup(['周仓','赵云','张飞']);const s=C('s',7,'sha');a.hand=[s];let opts;script=[P=>{opts=P.choices.slice();return null}];await go(a,s,b);eq([opts.length,opts[0]===c,D.room.discard.includes(s)],[1,true,true])},
    async 化身开局(){const[a]=await setup(['左慈','赵云','张飞']);eq([a.masks.length,!!a.morph,D.has(a,a.morph.name),D.has(a,'化身')],[2,true,true,true]);const h=D.heroByName(a.morph.role);eq([a.group,a.sex],[h.group,h.sex==='女'?'female':'male'])},
    async 化身更换(){const[a]=await setup(['左慈','赵云','张飞']);const old=a.morph.name;a.masks=['貂蝉'];await D.begin(a);eq([a.morph.role,a.sex,a.group,D.has(a,old)&&!['离间','闭月'].includes(old),a.skills.length],['貂蝉','female','群',false,3])},
    async 新生(){const[a,b]=await setup(['左慈','赵云','张飞']);const n=a.masks.length;await D.hurt(a,{source:b,num:2});eq([a.masks.length,new Set(a.masks).size],[n+2,n+2])},
    async 电脑化身(){const[a,b]=await setup(['赵云','左慈','张飞']);eq([b.masks.length,!!b.morph],[2,true]);b.masks=['孙权','貂蝉'];await D.begin(b);eq(b.morph.name,'制衡');await D.finish(b);eq(b.morph.name,'闭月')},
    async 黄天制霸(){const p=await setup(['张角','吕布','马超','张飞','赵云'],{five:true});p[1].hand=[C('d',2,'shan'),C('d',3,'shan')];p[1].identity='忠臣';await D.skills.huangtian.run(p[1]);eq(p[0].hand.length,1)},
    async 激将(){const p=await setup(['刘备','关羽','吕布','张角','孙权'],{five:true});p[1].identity='忠臣';const s=C('s',2,'sha');p[1].hand=[s];script=[()=>p[4]];await D.skills.jijiang.run(p[0]);eq([p[4].hp,p[0].attacks],[3,1])},
    async 蛊惑被识破(){const[a,b]=await setup(['张飞','于吉','赵云']);D.room.players[2].dead=true;const x=C('c',9,'shandian');b.hand=[x];script=[true];await go(b,x,a,'juedou','蛊惑');eq([a.hp,D.room.discard.includes(x),b.used.bluff,D.has(a,'缠怨')],[4,true,true,false])},
    async 蛊惑是真的(){const[a,b]=await setup(['张飞','于吉','赵云']);D.room.players[2].dead=true;const x=C('c',9,'juedou');b.hand=[x];script=[true];await go(b,x,a,'juedou','蛊惑');eq([a.hp,D.has(a,'缠怨'),D.has(a,'咆哮')],[3,true,true]);a.hp=1;eq(D.has(a,'咆哮'),false);a.hp=2;eq(D.has(a,'咆哮'),true)},
    async 蛊惑没人质疑(){const[a,b]=await setup(['张飞','于吉','赵云']);D.room.players[2].dead=true;const x=C('c',9,'shandian');b.hand=[x];script=[null];await go(b,x,a,'juedou','蛊惑');eq([a.hp,D.has(a,'缠怨'),D.room.discard.includes(x)],[3,false,true])},
    async 蛊惑扣着时看不到(){const[a,b]=await setup(['张飞','于吉','赵云']);D.room.players[2].dead=true;const x=C('c',9,'shandian');b.hand=[x];let seen;script=[()=>{seen=JSON.stringify(D.view(0));return null}];await go(b,x,a,'juedou','蛊惑');eq([seen.includes('shandian'),seen.includes('masked')],[false,true])},
    // ---- 逐项核对时补的
    async 突袭取消照常摸牌(){const[a,b]=await setup(['张辽','赵云','张飞']);b.hand=[C('s',1,'sha')];script=[null];await D.draw(a);eq([a.hand.length,b.hand.length],[2,1])},
    async 木牛下的牌能用不能付代价(){const[a,b]=await setup(['孙权','张飞','赵云']);a.treasure=C('d',5,'muniu');const s=C('s',7,'sha');a.cargo=[s];eq([D.uses(a,s).length,D.ownOf(a).includes(s),D.usable(a).includes(s)],[1,false,true]);await go(a,s,b);eq([b.hp,a.cargo.length],[3,0])},
    async 木牛被拆里面的牌一起弃掉(){const[a,b]=await setup(['孙权','张飞','赵云']);b.treasure=C('d',5,'muniu');b.cargo=[C('s',7,'sha')];await go(a,C('s',3,'guohe'),b).catch(()=>{});b.treasure&&await D.shed(b,[b.treasure]);eq([b.cargo.length,D.room.discard.some(c=>c.name==='sha')],[0,true])},
    async 行殇不拿判定区(){const[a,b,c]=await setup(['曹丕','张飞','赵云']);c.hp=1;c.hand=[C('s',1,'sha')];const l=C('h',6,'lebu');c.judge=[l];c.treasure=C('d',5,'muniu');const k=C('s',9,'shandian');c.cargo=[k];script=[null];b.hand=[];await D.hurt(c,{source:a});eq([c.dead,a.hand.length,D.room.discard.includes(l),D.room.discard.includes(k)],[true,2,true,true])},
    async 克己只看出牌阶段(){const[a,b]=await setup(['吕蒙','张飞','赵云']);D.room.playPhase=false;const s=C('s',7,'sha');a.hand=[s,...Array.from({length:6},()=>C('s',1,'shan'))];await go(a,s,b);eq(a.slashed,false);await D.discardPhase(a);eq(a.hand.length,6);D.room.playPhase=true;const t=C('s',8,'sha');a.hand.push(t);await go(a,t,b);eq(a.slashed,true)},
    async 不屈回复不丢创(){const[a]=await setup(['周泰','张飞','赵云']);a.hp=1;a.wounds=[C('s',5,'sha')];await D.recover(a);eq([a.hp,a.wounds.length,D.handLimit(a)],[2,1,1])},
    async 火攻能对自己(){const[a]=await setup(['周瑜','张飞','赵云']);const f=C('h',2,'huogong'),k=C('h',3,'shan');a.hand=[f];eq(D.canTarget(a,D.make(a,[f]),a),false);a.hand=[f,k];eq(D.canTarget(a,D.make(a,[f]),a),true);script=[()=>[k],()=>[k]];await go(a,f,a);eq([a.hp,a.hand.length],[2,0])},
    async 悲歌管铁索传导(){const[a,b,c]=await setup(['蔡文姬','张飞','赵云']);b.linked=c.linked=true;a.hand=[C('s',1,'shan'),C('s',2,'shan')];b.hp=c.hp=3;script=[first,first];top(C('h',2,'tao'),C('h',3,'tao'));const s=C('h',4,'huosha');await D.hurt(b,{source:c,nature:'fire',card:D.make(c,[s])});eq([a.hand.length,b.hp],[0,3])},
    async 巧变跳过摸牌触发截辎(){const[a,b]=await setup(['张郃','徐晃','赵云']);a.hand=[C('s',1,'shan')];b.hand=[];script=[first,null];await D.draw(a);eq([a.hand.length,b.hand.length],[0,1])},
    async 巧变没牌可移也能跳过出牌(){const[a]=await setup(['张郃','张飞','赵云']);a.hand=[C('s',1,'shan')];script=[null,first];const r=await D.begin(a);eq([r,labels.some(l=>l.includes('跳过出牌'))],['rest',true])},
    async 多目标先定好再结算(){const[a,b,c]=await setup(['太史慈','刘禅','大乔']);const s=C('s',7,'sha');a.hand=[s];b.hand=[];c.hand=[];const log=[];await go(a,s,[c,b]);eq([b.hp,c.hp,a.hand.length],[3,2,0])},
    async 肉林无双叠加(){const[a,b]=await setup(['貂蝉','董卓','赵云']);a.skills.push(...R.heroByName('吕布').skills);b.hand=[C('h',2,'shan'),C('h',3,'shan')];const s=C('s',7,'sha');a.hand=[s];const hp=b.hp;await go(a,s,b);eq([b.hp,b.hand.length],[hp-1,0])},
    async 方天要手牌最后一张(){const[a,b,c]=await setup(['关羽','张飞','赵云']);a.weapon=C('d',12,'fangtian');a.armor=C('h',1,'renwang');a.hand=[];const s=a.armor;script=[()=>c];eq((await D.aimMore(a,D.make(a,[s],'sha','武圣'),b)).length,1);const t=C('s',7,'sha');a.hand=[t];script=[()=>c];eq((await D.aimMore(a,D.make(a,[t]),b)).length,2)},
    async 急袭不多算一张田(){const[a,b,c,d]=await setup(['邓艾','张飞','赵云','关羽','马超']);const f=C('s',1,'sha');a.fields=[f];a.skills.push(R.gained.find(s=>s.name==='急袭'));c.hand=[C('s',2,'sha')];eq([D.distanceTo(a,c),D.canTarget(a,D.make(a,[f],'shunshou','急袭'),c)],[1,false])},
    async 护驾的人先用八卦阵(){const p=await setup(['曹操','夏侯惇','吕布','张角','孙权'],{five:true});p[1].identity='忠臣';p[1].armor=C('s',2,'bagua');top(C('h',5,'tao'));const s=C('c',7,'sha');p[3].hand=[s];script=['call'];await go(p[3],s,p[0]);eq([p[0].hp,p[0].maxHp],[p[0].maxHp,p[0].maxHp])},
    async 借刀能用激将(){const p=await setup(['刘备','关羽','吕布','张角','孙权'],{five:true});p[0].weapon=C('c',1,'zhuge');p[1].identity='忠臣';p[1].hand=[C('s',2,'sha')];const k=C('c',12,'jiedao');p[4].hand=[k];const play=D.make(p[4],[k]);play.victim=p[4];script=['call'];await D.use(p[4],play,[p[0]]);eq([p[4].hp,!!p[0].weapon],[3,true])},
    async 界激将让主公摸牌(){const p=await setup(['刘禅','关羽','吕布','张角','孙权'],{five:true});p[0].skills.push(R.gained.find(s=>s.name==='界激将'));p[1].identity='忠臣';const s=C('s',2,'sha');p[1].hand=[s,C('s',3,'sha')];await go(p[1],s,p[2]);eq(p[0].hand.length,1);await go(p[1],p[1].hand[0],p[2]);eq(p[0].hand.length,1,'每回合一次')},
    async 界观星放底再看(){const[a]=await setup(['姜维','赵云','张飞','关羽']);a.skills.push(R.gained.find(s=>s.name==='界观星'));a.limited['志继']=true;script=[P=>({top:[],rest:P.choices})];await D.begin(a);eq(a.starred,true);const n=labels.length;script=[P=>({top:[],rest:P.choices})];await D.endPhase(a);eq(labels.slice(n).some(l=>l.includes('观星')),true)},
    async 界英姿手牌上限(){const[a]=await setup(['孙策','赵云','张飞']);a.skills.push(R.gained.find(s=>s.name==='界英姿'));a.hp=1;a.hand=Array.from({length:4},()=>C('s',1,'shan'));await D.discardPhase(a);eq(a.hand.length,4);a.hand=[];await D.draw(a);eq(a.hand.length,3)},
    async 固政可以不拿其余(){const[a,b]=await setup(['张昭张纮','赵云','张飞']);a.wary=true;b.hand=Array.from({length:7},()=>C('s',1,'shan'));script=[first,null];await D.discardPhase(b);eq([b.hand.length,a.hand.length,D.room.discard.length],[5,0,2])},
    async 挑衅要对方有牌(){const[a,b,c]=await setup(['姜维','赵云','张飞']);a.hand=[];eq(D.canSkill(a,'tiaoxin'),false);b.hand=[C('s',1,'shan')];eq(D.canSkill(a,'tiaoxin'),true)},
    async 裸衣只管本回合(){const[a]=await setup(['许褚','赵云','张飞']);a.luoyi=true;await D.finish(a);eq(a.luoyi,false)},
    async 结算顺序按座次(){const[a,b,c]=await setup(['关羽','张飞','赵云']);const s=C('s',7,'sha');a.hand=[s];await go(a,s,[c,b]);const hits=D.room.log.filter(e=>/受到 1 点/.test(e.text||'')).map(e=>e.text.slice(0,2));eq(hits.slice(-2),['P1','P2'])},
    // ---- 每种牌
    async 五谷丰登按顺序拿(){const[a,b,c]=await setup(['关羽','张飞','赵云']);const w=C('h',3,'wugu');a.hand=[w];await go(a,w);eq([a,b,c].map(p=>p.hand.length),[1,1,1])},
    async 不问自己要不要抵消自己的好牌(){const[a]=await setup(['关羽','张飞','赵云']);const w=C('h',7,'wuzhong');a.hand=[w,C('s',11,'wuxie')];await go(a,w);eq([labels.some(l=>l.includes('抵消')),a.hand.length],[false,3])},
    async 别人的好牌仍可抵消(){const[a,b]=await setup(['关羽','张飞','赵云']);const w=C('h',7,'wuzhong');b.hand=[w];a.hand=[C('s',11,'wuxie')];script=[first];await go(b,w);eq([labels.some(l=>l.includes('抵消')),b.hand.length],[true,0])},
    async 响应再多群体锦囊也留在桌上(){const p=await setup(['关羽','张飞','赵云','马超','孙权'],{five:true});const w=C('s',7,'nanman');p[0].hand=[w];for(const q of p.slice(1))q.hand=[C('s',7,'sha')];await go(p[0],w);const t=D.room.table;eq([t[0].card.name,t.length<=3],['nanman',true])},
    async 五谷只剩一张时自动拿(){const[a,b,c]=await setup(['关羽','张飞','赵云']);const w=C('h',3,'wugu'),n=C('s',11,'wuxie');b.hand=[w];a.hand=[n];labels=[];script=[()=>null];await go(b,w);eq([a.hand.length,b.hand.length,c.hand.length],[2,1,1]);eq([labels.some(l=>l.includes('挑一张')),D.room.spread],[false,null]);eq(labels.length>0,true)},
    async 驱虎不偏向靠前的座位(){const hit=new Set();for(let i=0;i<30;i++){const[a,b,c]=await setup(['张飞','荀彧','赵云']);b.hp=1;b.hand=[C('s',13,'sha')];a.hand=[C('s',2,'sha')];c.hand=[C('s',3,'sha')];const ah=a.hand[0],ch=c.hand[0];await D.skills.quhu.run(b);if(!a.hand.includes(ah))hit.add('a');if(!c.hand.includes(ch))hit.add('c')}eq(hit.size,2)},
    async 五谷亮出的牌全桌可见(){const[a]=await setup(['关羽','张飞','赵云']);const w=C('h',3,'wugu');a.hand=[w];let over=false,seen=0;const done=go(a,w).then(()=>{over=true});while(!over){const n=[0,1,2,null].map(i=>D.view(i).spread?.length);if(n.every(x=>x===3))seen++;await tick()}await done;eq([seen>0,D.room.spread],[true,null])},
    async 无中生有(){const[a]=await setup(['关羽','张飞','赵云']);const w=C('h',7,'wuzhong');a.hand=[w];await go(a,w);eq(a.hand.length,2)},
    async 桃园结义(){const p=await setup(['关羽','张飞','赵云']);for(const q of p)q.hp=2;const w=C('h',1,'taoyuan');p[0].hand=[w];await go(p[0],w);eq(p.map(q=>q.hp),[3,3,3])},
    async 桃和满血(){const[a]=await setup(['张飞','关羽','赵云']);const t=C('h',7,'tao');a.hand=[t];eq(D.uses(a,t).length,0);a.hp=2;await go(a,t);eq(a.hp,3)},
    async 过河拆桥(){const[a,b]=await setup(['关羽','张飞','赵云']);b.judge=[C('h',6,'lebu')];const g=C('s',3,'guohe');a.hand=[g];await go(a,g,b);eq([b.judge.length,a.hand.length],[0,0])},
    async 顺手牵羊距离(){const[a,b,c]=await setup(['关羽','张飞','赵云','马超','黄忠']);b.hand=[C('s',1,'sha')];c.hand=[C('s',1,'sha')];const g=C('s',3,'shunshou');a.hand=[g];const play=D.make(a,[g]);eq([D.canTarget(a,play,b),D.canTarget(a,play,c)],[true,false]);await go(a,g,b);eq([a.hand.length,b.hand.length],[1,0])},
    async 决斗轮流出杀(){const[a,b]=await setup(['关羽','张飞','赵云']);const d=C('s',1,'juedou');a.hand=[d,C('s',7,'sha')];b.hand=[C('s',8,'sha')];script=[first];await go(a,d,b);eq([a.hp,b.hp],[4,3]);eq(a.hand.length+b.hand.length,0)},
    async 南蛮要杀万箭要闪(){const[a,b,c]=await setup(['关羽','张飞','赵云']);b.hand=[C('s',8,'sha')];c.hand=[];const n=C('s',7,'nanman');a.hand=[n];const h=c.hp;await go(a,n);eq([b.hp,c.hp],[4,h-1]);b.hand=[C('h',8,'shan')];const w=C('h',1,'wanjian');a.hand=[w];await go(a,w);eq([b.hp,c.hp],[4,h-2])},
    async 火攻弃同花色(){const[a,b]=await setup(['关羽','张飞','赵云']);b.hand=[C('d',8,'shan')];const f=C('h',2,'huogong');a.hand=[f,C('d',3,'shan')];script=[first];await go(a,f,b);eq([b.hp,a.hand.length,b.hand.length],[3,0,1])},
    async 铁索横置和重铸(){const[a,b]=await setup(['关羽','张飞','赵云']);const t=C('c',10,'tiesuo');a.hand=[t];await go(a,t,[a,b]);eq([a.linked,b.linked],[true,true])},
    async 乐不思蜀(){const[a]=await setup(['关羽','张飞','赵云']);a.judge=[C('h',6,'lebu')];top(C('s',5,'sha'));eq((await D.judgment(a)).play,true);a.judge=[C('h',6,'lebu')];top(C('h',5,'sha'));eq((await D.judgment(a)).play,false)},
    async 兵粮寸断距离(){const[a,b,c]=await setup(['关羽','张飞','赵云','马超','黄忠']);const g=C('c',4,'bingliang');a.hand=[g];const play=D.make(a,[g]);eq([D.canTarget(a,play,b),D.canTarget(a,play,c)],[true,false])},
    async 闪电没中往下传(){const[a,b]=await setup(['关羽','张飞','赵云']);const l=C('s',1,'shandian');a.judge=[l];top(C('h',5,'sha'));await D.judgment(a);eq([a.judge.length,b.judge.includes(l)],[0,true])},
    async 诸葛连弩不限次数(){const[a]=await setup(['关羽','张飞','赵云']);eq(D.shaLimit(a),1);a.weapon=C('c',1,'zhuge');eq(D.shaLimit(a),Infinity)},
    async 八卦阵红色当闪(){const[a,b]=await setup(['关羽','张飞','赵云']);b.armor=C('s',2,'bagua');const s=C('s',7,'sha');a.hand=[s];top(C('h',5,'tao'));await go(a,s,b);eq(b.hp,4);const t=C('s',7,'sha');a.hand=[t];top(C('s',5,'tao'));await go(a,t,b);eq(b.hp,3)},
    async 雌雄双股剑(){const[a,b]=await setup(['关羽','孙尚香','赵云']);a.weapon=C('s',2,'cixiong');const s=C('s',7,'sha');a.hand=[s];await go(a,s,b);eq([a.hand.length,b.hp],[1,2])},
    async 寒冰剑(){const[a,b]=await setup(['关羽','张飞','赵云']);a.weapon=C('s',2,'hanbing');b.hand=[C('s',9,'tao'),C('s',9,'jiu')];const s=C('s',7,'sha');a.hand=[s];script=[true];await go(a,s,b);eq([b.hp,b.hand.length],[4,0])},
    async 麒麟弓(){const[a,b]=await setup(['关羽','张飞','赵云']);a.weapon=C('h',5,'qilin');b.defense=C('s',5,'jueying');const s=C('s',7,'sha');a.hand=[s];script=[()=>b.defense];await go(a,s,b);eq([b.hp,b.defense],[3,null])},
    async 朱雀羽扇(){const[a,b]=await setup(['关羽','张飞','赵云']);a.weapon=C('d',1,'zhuque');b.armor=C('s',2,'tengjia');const s=C('s',7,'sha');a.hand=[s];script=[true];await go(a,s,b);eq(b.hp,2)},
    async 红颜黑桃当红桃(){const[a]=await setup(['小乔','赵云','张飞']);a.judge=[C('s',1,'shandian')];top(C('s',4,'sha'));await D.judgment(a);eq(a.hp,3,'黑桃判定当红桃，闪电不中');a.judge=[C('h',6,'lebu')];top(C('s',5,'sha'));eq((await D.judgment(a)).play,false,'乐不思蜀也当红桃');eq(D.suitOf(a,C('s',3,'sha')),'heart');eq(D.suitOf(a,C('c',3,'sha')),'club')},
    async 借刀能用丈八和蛊惑(){let [a,b,c]=await setup(['许褚','张飞','赵云']);a.weapon=C('s',12,'zhangba');a.hand=[C('s',2,'shan'),C('h',3,'tao')];const k=C('c',12,'jiedao');b.hand=[k];let play=D.make(b,[k]);play.victim=c;script=['pair',P=>P.choices.slice(0,2)];await D.use(b,play,[a]);eq([c.hp,a.hand.length,a.weapon?.name],[3,0,'zhangba'],'丈八');
      ;[a,b,c]=await setup(['于吉','张飞','赵云']);b.dead=false;a.weapon=C('c',1,'zhuge');a.hand=[C('s',9,'sha')];b.hand=[k];play=D.make(b,[k]);play.victim=c;labels=[];script=['bluff',first];await D.use(b,play,[a]);eq([a.hand.length,labels.some(l=>l.startsWith('蛊惑'))],[0,true],'蛊惑')},
    async 放权要有手牌(){const[a]=await setup(['刘禅','赵云','张飞']);a.judge=[C('c',4,'bingliang')];top(C('s',5,'sha'));labels=[];await D.begin(a);eq(labels.some(l=>l.startsWith('放权')),false)},
    async 巧变移判定牌不看帷幕(){const[a,b,c]=await setup(['张郃','赵云','贾诩']);const l=C('s',6,'lebu');b.judge=[l];a.hand=[C('s',1,'sha')];script=[()=>null,first,()=>b,()=>c];await D.begin(a);eq([b.judge.length,c.judge.length],[0,1])},
    async 烈刃不管铁索传导(){const[a,b,c]=await setup(['祝融','张飞','赵云']);b.linked=c.linked=true;const s=C('s',7,'leisha');a.hand=[s,C('s',13,'shan')];b.hand=[C('d',3,'tao')];c.hand=[C('d',4,'tao')];labels=[];await go(a,s,b);eq([b.hp,c.hp,labels.filter(l=>l.startsWith('烈刃')).length],[3,3,1])},
    async 坐骑改距离(){const[a,b,c]=await setup(['关羽','张飞','赵云','黄忠','孙权']);for(const n of ['chitu','dawan','zixin']){a.offense=C('h',5,n);eq(D.distanceTo(a,c),1,n)}a.offense=null;for(const n of ['jueying','dilu','zhuahuang','hualiu']){b.defense=C('s',5,n);eq(D.distanceTo(a,b),2,n)}},
    async 武器射程(){const[a,b,c,d]=await setup(['关羽','张飞','赵云','黄忠','孙权','周瑜','许褚','甘宁','吕蒙','黄盖']);const p=D.room.players;for(const[n,r]of Object.entries({zhuge:1,qinggang:2,cixiong:2,hanbing:2,guding:2,qinglong:3,zhangba:3,guanshi:3,fangtian:4,zhuque:4,qilin:5})){a.weapon=C('s',5,n);eq(p.slice(1).filter(q=>D.canTarget(a,D.make(a,[],'sha'),q)&&p.indexOf(q)<6).length,r,n)}},
    async 装备顶掉旧的(){const[a]=await setup(['关羽','张飞','赵云']);const x=C('s',5,'qinglong'),y=C('c',1,'zhuge');a.hand=[x,y];await go(a,x);await go(a,y);eq([a.weapon.name,D.room.discard.includes(x)],['zhuge',true])},
    // ---- 只靠别的检查带过、没单独验过的技能
    async 刚烈(){const[a,b]=await setup(['夏侯惇','张飞','赵云']);b.hand=[];script=[true];top(C('s',5,'sha'));await D.hurt(a,{source:b});eq([a.hp,b.hp],[3,3]);script=[true];top(C('h',5,'sha'));await D.hurt(a,{source:b});eq(b.hp,3)},
    async 洛神(){const[a]=await setup(['甄姬','张飞','赵云']);top(C('s',5,'sha'),C('c',6,'sha'),C('h',7,'sha'));await D.begin(a);eq(a.hand.slice(0,2).map(c=>c.rank),[5,6])},
    async 英姿(){const[a]=await setup(['周瑜','张飞','赵云']);await D.draw(a);eq(a.hand.length,3)},
    async 马术(){const[a,b,c]=await setup(['马超','张飞','赵云','黄忠','孙权']);eq(D.distanceTo(a,c),1)},
    async 制衡后摸同样多(){const[a]=await setup(['孙权','张飞','赵云']);a.hand=[C('s',1,'sha'),C('s',2,'sha'),C('s',3,'sha')];script=[P=>P.choices.slice(0,2)];await D.skills.zhiheng.run(a);eq([a.hand.length,D.canSkill(a,'zhiheng')],[3,false])},
    async 颂威(){const p=await setup(['曹丕','张辽','吕布','张角','孙权'],{five:true});p[1].identity='忠臣';top(C('s',5,'sha'));await D.judge(p[1],'闪电');eq(p[0].hand.length,1)},
    async 放逐(){const[a,b,c]=await setup(['曹丕','张飞','赵云']);script=[()=>b];await D.hurt(a,{source:c,num:2});eq([b.hand.length,b.facedown],[2,true])},
    async 暴虐(){const p=await setup(['董卓','吕布','赵云','张角','孙权'],{five:true});p[1].identity='忠臣';p[0].hp=3;top(C('s',5,'sha'));await D.hurt(p[2],{source:p[1]});eq(p[0].hp,4)},
    async 连环(){const[a]=await setup(['庞统','张飞','赵云']);const c=C('c',4,'shan');a.hand=[c];eq(D.forms(a,c).some(f=>f.name==='tiesuo'),true)},
    async 激昂成为目标(){const[a,b]=await setup(['关羽','孙策','赵云']);const d=C('s',1,'juedou');a.hand=[d];b.hand=[];await go(a,d,b);eq(b.hand.length,1)},
    async 祸首免疫南蛮(){const[a,b]=await setup(['关羽','孟获','赵云']);const n=C('s',7,'nanman');a.hand=[n];const h=b.hp;await go(a,n);eq(b.hp,h)},
    async 鬼道换判定(){const[a,b]=await setup(['张角','赵云','张飞']);const k=C('s',5,'shan');a.hand=[k];const o=C('h',5,'tao');top(o);script=[()=>[k]];const r=await D.judge(b,'乐不思蜀');eq([r.suit,a.hand.includes(o)],['spade',true])},
    // ---- 自动发动关掉后逐次询问
    async 逐次询问(){
      const ask=async(names,run,label)=>{const p=await setup(names);p[0].wary=true;labels=[];script=[null];await run(p[0],p[1],p[2]);if(!labels.some(l=>l.startsWith(label)))throw Error('没问 '+label+' '+labels);return p}
      let p
      const sha=C('s',7,'sha')
      p=await ask(['曹操','张飞','赵云'],(a,b)=>D.hurt(a,{source:b,card:D.make(b,[sha])}),'奸雄');eq(p[0].hand.length,0,'奸雄')
      p=await ask(['郭嘉','张飞','赵云'],(a)=>D.judge(a,'乐不思蜀'),'天妒');eq(p[0].hand.length,0,'天妒')
      p=await ask(['郭嘉','张飞','赵云'],(a,b)=>D.hurt(a,{source:b}),'遗计');eq(p[0].hand.length,0,'遗计')
      p=await ask(['周瑜','张飞','赵云'],(a)=>D.draw(a),'英姿');eq(p[0].hand.length,2,'英姿')
      p=await ask(['貂蝉','张飞','赵云'],(a)=>D.endPhase(a),'闭月');eq(p[0].hand.length,0,'闭月')
      p=await ask(['陆逊','张飞','赵云'],async(a)=>{a.hand=[C('s',1,'shan')];await D.shed(a,a.hand.slice())},'连营');eq(p[0].hand.length,0,'连营')
      p=await ask(['孙尚香','张飞','赵云'],async(a)=>{a.weapon=C('c',1,'zhuge');await D.shed(a,[a.weapon])},'枭姬');eq(p[0].hand.length,0,'枭姬')
      p=await ask(['黄月英','张飞','赵云'],async(a)=>{const w=C('h',7,'taoyuan');a.hand=[w];await go(a,w)},'集智');eq(p[0].hand.length,0,'集智')
      p=await ask(['马超','张飞','赵云'],async(a,b)=>{b.hand=[C('h',2,'shan')];a.hand=[sha];await go(a,sha,b)},'铁骑');eq(p[1].hp,4,'铁骑')
      p=await ask(['黄忠','张飞','赵云'],async(a,b)=>{b.hand=[C('h',2,'shan')];a.hand=[sha];a.hp=2;await go(a,sha,b)},'烈弓');eq(p[1].hp,4,'烈弓')
      p=await ask(['甄姬','张飞','赵云'],(a)=>D.begin(a),'洛神');eq(p[0].hand.length,2,'洛神')
      p=await ask(['诸葛亮','张飞','赵云'],(a)=>D.begin(a),'观星')
      p=await ask(['吕蒙','张飞','赵云'],async(a)=>{a.hand=Array.from({length:6},()=>C('s',1,'shan'));await D.discardPhase(a)},'克己');eq(p[0].hand.length,4,'克己')
      p=await ask(['魏延','张飞','赵云'],(a,b)=>D.hurt(b,{source:a}),'狂骨');eq(p[0].hand.length,0,'狂骨')
      p=await ask(['孙策','张飞','赵云'],async(a,b)=>{const d=C('s',1,'juedou');a.hand=[d];b.hand=[];await go(a,d,b)},'激昂');eq(p[0].hand.length,0,'激昂')
      p=await ask(['左慈','张飞','赵云'],(a,b)=>D.hurt(a,{source:b}),'新生');eq(p[0].masks.length,2,'新生')
      p=await ask(['曹丕','张飞','赵云'],async(a,b,c)=>{c.hp=1;c.hand=[C('s',1,'sha')];await D.hurt(c,{source:b})},'行殇');eq(p[0].hand.length,0,'行殇')
      p=await ask(['邓艾','张飞','赵云'],async(a)=>{D.room.turn=1;a.hand=[C('s',1,'shan'),C('s',2,'shan')];await D.shed(a,[a.hand[0]])},'屯田');eq(p[0].fields.length,0,'屯田')
      p=await ask(['关羽','张飞','赵云'],async(a,b)=>{a.armor=C('s',2,'bagua');b.hand=[sha];await go(b,sha,a)},'八卦阵');eq(p[0].hp,3,'八卦阵')
      p=await ask(['关羽','孙尚香','赵云'],async(a,b)=>{a.weapon=C('s',2,'cixiong');a.hand=[sha];await go(a,sha,b)},'雌雄双股剑');eq(p[0].hand.length,0,'雌雄')
    },
    // ---- 强将
    async 武神(){
      const[a,b,c,d,e]=await setup(['神关羽','张飞','马超','赵云','许褚']);const h=C('h',4,'shan');a.hand=[h,C('s',3,'shan')];b.hand=[C('d',2,'shan')]
      eq(D.uses(a,h).map(u=>u.name),['sha'],'红桃闪只能当杀');a.attacks=3;eq(D.canTarget(a,D.make(a,[h],'sha','武神'),c),true,'不限距离次数')
      labels=[];await go(a,h,b,'sha','武神');eq([b.hp,b.hand.length,a.attacks],[3,1,3],'不能响应、不占次数')
      eq(D.uses(a,a.hand[0]).length,0);a.hand=[C('h',3,'tao')];a.hp=1;eq(D.answers(a,'tao',a).length,0,'红桃桃也不能当桃')
      const q=C('h',9,'chitu');a.offense=q;eq(D.uses(a,q).length,0,'装备区不算手牌')
    },
    async 武魂(){
      const[c,a,b]=await setup(['张飞','神关羽','马超','赵云']);await D.hurt(a,{source:b,num:2});await D.hurt(a,{source:c});eq([b.marks.yan,c.marks.yan],[2,1]);top(C('s',4,'sha'));await D.hurt(a,{source:c,num:5});eq([a.dead,b.dead,c.dead],[true,true,false],'只能选最多的')
      const p=await setup(['张飞','神关羽','马超','赵云']);await D.hurt(p[1],{source:p[0],num:4});top(C('h',4,'tao'));await D.hurt(p[1],{source:p[0]});eq([p[1].dead,p[0].dead],[true,false],'判到桃没事')
    },
    async 涉猎(){const[a]=await setup(['神吕蒙','张飞','马超']);top(C('s',4,'sha'),C('s',9,'tao'),C('h',4,'shan'),C('d',4,'sha'),C('h',5,'tao'));await D.drawPhase(a);eq([a.hand.length,new Set(a.hand.map(c=>c.suit)).size,D.room.discard.length],[3,3,2])},
    async 攻心(){
      const[a,b]=await setup(['神吕蒙','张飞','马超']);const t=C('h',4,'tao');b.hand=[C('s',4,'sha'),t];script=[()=>b,()=>true];await D.skills.gongxin.run(a);eq([b.hand.length,D.room.pile.at(-1)===t,a.used.gongxin],[1,true,true],'放到牌堆顶')
      eq(D.canSkill(a,'gongxin'),false)
    },
    async 小业炎(){const[a,b,c,d]=await setup(['神周瑜','张飞','马超','赵云']);script=[()=>b,()=>c,()=>d];await D.skills.yeyan.run(a);eq([b.hp,c.hp,d.hp,D.canSkill(a,'yeyan')],[3,3,3,false])},
    async 大业炎(){
      let[a,b,c]=await setup(['神周瑜','张飞','马超','赵云']);a.hand=['s','h','d','c'].map((x,i)=>C(x,i+2,'sha'));script=[()=>'big',()=>b,()=>null,()=>3];await D.skills.yeyan.run(a);eq([a.hp,a.hand.length,b.hp],[1,0,1])
      ;[a,b,c]=await setup(['神周瑜','张飞','马超','赵云']);a.hand=['s','h','d','c'].map((x,i)=>C(x,i+2,'sha'));script=[()=>'big',()=>c,()=>b];await D.skills.yeyan.run(a);eq([a.hp,b.hp,c.hp],[1,3,2],'先选的受 2 点')
    },
    async 琴音(){const[a,b,c]=await setup(['神周瑜','张飞','马超']);a.hp=2;b.hp=2;a.hand=Array.from({length:4},(_,i)=>C('s',i+2,'sha'));script=[P=>P.choices.slice(0,2),()=>'heal'];await D.discardPhase(a);eq([a.hp,b.hp,c.hp],[3,3,4])},
    async 七星换牌(){
      const[a]=await setup(['神诸葛亮','张飞','马超']);const s=C('h',1,'tao'),h=C('s',4,'sha');a.stars=[s,C('c',4,'sha')];a.hand=[h];script=[P=>({top:[h,P.choices[1]],rest:[s]})];await D.swapStars(a);eq([a.hand[0]===s,a.stars[0]===h,a.stars.length],[true,true,2])
      eq([D.view(1).players[0].stars,D.view(0).players[0].stars.length],[2,2],'别人只看到张数')
    },
    async 狂风大雾(){
      const[a,b,c]=await setup(['神诸葛亮','张飞','马超']);a.stars=[C('h',1,'sha'),C('c',4,'sha'),C('c',5,'sha')];script=[()=>a,()=>null,first,()=>b,first];await D.weather(a);eq([a.fog.length,b.gale.length,a.stars.length],[1,1,1])
      await D.hurt(a,{source:b});eq(a.hp,3,'大雾防普通');await D.hurt(a,{source:b,nature:'thunder'});eq(a.hp,2,'雷电有效');await D.hurt(b,{source:a,nature:'fire'});eq(b.hp,2,'火焰 +1');await D.hurt(b,{source:a});eq(b.hp,1);await D.begin(a);eq([a.fog.length,b.gale.length],[0,0],'到自己下回合')
    },
    async 归心(){const[a,b,c]=await setup(['神曹操','张飞','马超']);b.hand=[C('s',2,'sha')];c.weapon=C('s',6,'qinggang');script=[()=>'hand'];await D.hurt(a,{source:b});eq([a.hand.length,b.hand.length,c.weapon,a.facedown],[2,0,null,true])},
    async 飞影(){const[a,b]=await setup(['张飞','神曹操','马超','赵云']);eq([D.distanceTo(a,b),D.distanceTo(b,a)],[2,1])},
    async 狂暴无谋(){
      const[a,b]=await setup(['神吕布','张飞','马超']);await D.hurt(b,{source:a,num:2});await D.hurt(a,{source:b});eq(a.marks.nu,3)
      const w=C('h',7,'wuzhong');a.hand=[w];script=[()=>true];await go(a,w);eq([a.marks.nu,a.hp,a.hand.length],[2,4,2]);const x=C('h',8,'wuzhong');a.hand=[x];script=[()=>false];await go(a,x);eq([a.marks.nu,a.hp],[2,3])
      const l=C('s',6,'lebu');a.hand=[l];await go(a,l,b);eq([a.marks.nu,a.hp],[2,3],'延时锦囊不算')
    },
    async 无前(){const[a,b]=await setup(['神吕布','张飞','马超']);a.marks.nu=2;b.armor=C('c',2,'renwang');b.hand=[C('d',2,'shan')];script=[()=>b];await D.skills.wuqian.run(a);const s=C('s',4,'sha');a.hand=[s];await go(a,s,b);eq([b.hp,D.has(a,'无双'),a.marks.nu],[3,true,1],'仁王盾失效，一张闪不够');await D.finish(a);eq([D.has(a,'无双'),b.stripped],[false,false])},
    async 神愤(){const[a,b,c]=await setup(['神吕布','张飞','马超']);a.marks.nu=6;b.armor=C('c',2,'renwang');b.hand=Array.from({length:6},(_,i)=>C('s',i+2,'sha'));c.hand=[C('s',2,'sha')];script=[()=>true];await D.skills.shenfen.run(a);eq([b.hp,c.hp,b.hand.length,c.hand.length,b.armor,a.facedown,a.marks.nu],[3,3,2,0,null,true,2])},
    async 龙魂一张(){const[a,b]=await setup(['神赵云','张飞','马超']);const f=C('d',4,'shan');a.hand=[f];a.weapon=C('c',5,'zhuge');eq(D.uses(a,f).map(u=>u.name),['huosha']);eq(D.answers(a,'shan').length,2,'装备也能当闪');a.hp=1;a.hand=[C('h',4,'sha')];eq(D.answers(a,'tao',a).length,1)},
    async 龙魂两张(){
      let[a,b]=await setup(['神赵云','张飞','马超']);a.hand=[C('d',4,'shan'),C('d',5,'shan')];script=[()=>'huosha',P=>P.choices,()=>b];await D.skills.longhun.run(a);eq([b.hp,a.hand.length],[2,0],'火杀 +1')
      a.hp=1;a.maxHp=3;a.hand=[C('h',4,'sha'),C('h',5,'sha')];script=[()=>'tao',P=>P.choices];await D.skills.longhun.run(a);eq(a.hp,3,'回复 2')
      ;[a,b]=await setup(['神赵云','张飞','马超']);D.room.turn=1;a.hand=[C('c',4,'sha'),C('c',5,'sha')];b.hand=[C('d',9,'tao')];script=[()=>'twin',P=>P.choices];const r=await D.respond(a,'shan',{label:'x'});eq([r?.name,b.hand.length],['shan',0],'两张黑牌拆当前回合的人')
    },
    async 绝境(){const[a,b]=await setup(['神赵云','张飞','马超']);eq(D.handLimit(a),4);a.hp=1;top(C('s',3,'taoyuan'),C('h',4,'sha'));a.hand=[C('h',5,'sha')];script=[first];await D.hurt(a,{source:b});eq([a.dead,a.hp,a.hand.length],[false,1,2],'进出濒死各摸一张')},
    async 忍戒拜印(){const[a,b]=await setup(['神司马懿','张飞','马超']);await D.hurt(a,{source:b,num:2});eq(a.marks.ren,2);a.hand=Array.from({length:4},(_,i)=>C('s',i+2,'sha'));script=[P=>P.choices.slice(0,2)];await D.discardPhase(a);eq(a.marks.ren,4);await D.begin(a);eq([a.maxHp,D.has(a,'极略')],[3,true])},
    async 极略(){
      const[a,b]=await setup(['神司马懿','张飞','马超']);D.grant(a,'极略');a.marks.ren=5;a.hand=[C('s',2,'sha'),C('s',3,'sha')];script=[P=>P.choices];await D.skills.jilueZhiheng.run(a);eq([a.hand.length,a.marks.ren,D.canSkill(a,'jilueZhiheng')],[3,4,false],'全换多摸一张')
      script=[()=>true];await D.skills.jilueWansha.run(a);eq([D.has(a,'完杀'),a.marks.ren],[true,3]);a.hp=3;script=[()=>b];await D.hurt(a,{source:b});eq([b.facedown,b.hand.length,a.marks.ren],[true,2,3],'放逐：受伤 +1 忍，再弃 1')
      const g=C('s',3,'wuzhong');a.hand=[g];script=[()=>true,()=>false];top(C('s',9,'sha'));await go(a,g);eq([a.marks.ren,a.hand.length],[2,3],'集智')
      a.hand=[C('h',4,'sha')];script=[first];top(C('s',5,'sha'));const v=await D.judge(b,'乐不思蜀',c=>c.suit==='heart');eq([v.suit,a.marks.ren],['heart',1],'鬼才')
    },
    async 连破(){const[a,b]=await setup(['神司马懿','张飞','马超']);b.hp=1;await D.hurt(b,{source:a});eq([b.dead,a.slain],[true,true])},
    async 忠傲成功(){const[a,b]=await setup(['势魏延','张飞','马超','赵云']);D.grant(a,'狂骨·势');a.sure=1;a.loose=1;a.hp=2;b.hp=1;script=[()=>null];await D.hurt(b,{source:a});eq([D.has(a,'狂骨·二级'),D.has(a,'狂骨·势'),a.hp,a.hand.length,D.has(a,'壮誓')],[true,false,3,1,true])},
    async 忠傲失败(){
      const[a,b]=await setup(['势魏延','张飞','马超']);a.hp=1;a.hand=[C('h',5,'tao')];script=[first];await D.hurt(a,{source:b});eq([D.has(a,'壮誓'),D.has(a,'困奋'),a.hp],[false,true,1]);a.hp=3;const n=a.hand.length;await D.endPhase(a);eq([a.hp,a.hand.length],[2,n+2])
      const p=await setup(['势魏延','张飞','马超']);script=[()=>null,()=>null];await D.vow(p[0]);eq([D.has(p[0],'壮誓'),D.has(p[0],'困奋')],[false,true],'没发动壮誓')
    },
    async 壮誓(){
      const[a,b,c]=await setup(['势魏延','张飞','马超','赵云','许褚']);D.room.playPhase=true;const s=C('s',4,'sha'),t=C('s',5,'sha');a.hand=[C('s',2,'shan'),s,t];c.hand=[C('d',2,'shan')];script=[P=>[P.choices[0]],()=>1];await D.vow(a);eq([a.sure,a.loose,a.hp,a.hand.length],[1,1,3,2])
      eq(D.canTarget(a,D.make(a,[s]),c),true,'无距离');await go(a,s,c);eq([c.hp,c.hand.length,a.attacks,a.sure,a.loose],[2,0,0,0,0],'闪不了，饮战加伤并拿走一张');eq(D.canTarget(a,D.make(a,[t]),c),false);D.room.playPhase=false
    },
    async 饮战(){
      const[a,b]=await setup(['势魏延','张飞','马超']);const s=C('s',4,'sha');a.hp=2;a.hand=[s];b.hand=[C('s',9,'sha')];await go(a,s,b);eq([b.hp,b.hand.length,a.hp,a.hand.length],[2,0,3,1],'乘势：加伤、拿牌、回血')
      const p=await setup(['势魏延','张飞','马超']);const x=C('s',4,'sha');p[1].hp=2;p[0].hand=[x,C('s',5,'shan'),C('s',6,'shan')];p[1].hand=[C('s',9,'sha')];await go(p[0],x,p[1]);eq([p[1].hp,p[1].hand.length],[1,1],'都不满足')
    },
    async 狂骨二级(){const[a,b]=await setup(['势魏延','张飞','马超']);D.grant(a,'狂骨·二级');D.room.playPhase=true;a.hp=2;a.hand=[C('s',2,'shan')];const n=D.shaLimit(a);script=[()=>'both',first];await D.hurt(b,{source:a,num:2});eq([a.hp,a.hand.length,D.shaLimit(a)],[3,1,n+1],'每次伤害一回');D.room.playPhase=false},
    async 主公点名与强将不超额() {
      const seats = Array.from({length: 5}, (_, i) => ({name: 'P'+i, human: true, want: '张辽'}))
      const g = R.createDuel({seats, identity: true, strong: true, choices: 3, random: R.seeded(3), sleep: tick})
      try {
        void g.start()
        const names = g.room.players.find(p => p.identity === '主公').pending.choices
        eq([names.length, names.includes('张辽'), names.some(n => R.heroByName(n).strong)], [3, true, true])
      } finally { g.inner.stop() }
    },
    async 八人局每席预留强将() {
      for (const choices of [3, 5, 8]) for (const want of ['', '神吕布', '张飞']) {
        const seats = Array.from({length: 8}, (_, i) => ({name: 'P'+i, human: true, want: i ? '' : want}))
        const g = R.createDuel({seats, strong: true, choices, random: R.seeded(5), sleep: tick})
        try {
          void g.start()
          const hands = g.room.players.map(p => p.pending.choices)
          eq(hands.every(list => list.length === choices && list.some(n => R.heroByName(n).strong)), true)
          eq(new Set(hands.flat()).size, 8 * choices, '候选不能跨座重复')
          if (want) eq(hands[0].includes(want), true, '保留点名武将')
        } finally { g.inner.stop() }
      }
    },
    async 强将开关(){
      const names=strong=>{const g=R.createDuel({strong,random:R.seeded(5),sleep:tick,seats:Array.from({length:8},(_,i)=>({name:'P'+i,human:true,want:i?'':'神吕布'}))});g.start();const out=g.room.players.map(p=>p.pending.choices);g.inner.stop();return out}
      const isStrong=n=>R.heroByName(n).strong;await tick();eq(names(false).flat().some(isStrong),false,'默认没有，点名也没用');const on=names(true);eq([on.every(l=>l.some(isStrong)),on[0].includes('神吕布'),on.every(l=>l.length===5)],[true,true,true])
    },
    async 自动发动默认不问(){const[a,b]=await setup(['曹操','张飞','赵云']);labels=[];const s=C('s',7,'sha');await D.hurt(a,{source:b,card:D.make(b,[s])});eq([a.hand.length,labels.length],[1,0])},
    async 斗地主开局(){const[a,b,c]=await setup(['关羽','张飞','马超'],{mode:'landlord',role:'地主'});eq([a.identity,b.identity,c.identity,a.maxHp,b.maxHp],['地主','农民','农民',5,4]);eq([D.has(a,'飞扬'),D.has(a,'跋扈'),D.has(b,'跋扈'),D.shaLimit(a),D.shaLimit(c)],[true,true,false,2,1]);eq([D.hostility(b,c)<0,D.hostility(b,a)>0,D.hostility(a,c)>0],[true,true,true]);eq(D.view(1).players.map(p=>p.identity),['地主','农民','农民'],'身份公开');eq(D.view(null).mode,'landlord')},
    async 斗地主魏延奇谋与狂骨(){
      for(const role of ['地主','农民']){
        const [a,b]=await setup(['魏延','张飞','赵云'],{mode:'landlord',role})
        b.defense=C('s',5,'jueying')
        const limit=role==='地主'?2:1
        eq([D.distanceTo(a,b),D.shaLimit(a)],[2,limit])
        script=[()=>null]
        await D.skills.qimou.run(a)
        eq(D.canSkill(a,'qimou'),true,'取消不消耗限定技')
        script=[()=>1]
        await D.skills.qimou.run(a)
        eq([D.distanceTo(a,b),D.shaLimit(a),D.canSkill(a,'qimou')],[1,limit+1,false])
        script=['heal']
        await D.hurt(b,{source:a})
        eq(a.hp,a.maxHp,'距离缩短后狂骨可以回血')
      }
    },
    async 斗地主点名当农民(){for(let i=0;i<6;i++){const[a]=await setup(['关羽','张飞','马超'],{mode:'landlord',role:'农民'});eq(a.identity,'农民')}},
    async 跋扈多摸飞扬弃判定区(){const[a]=await setup(['关羽','张飞','马超'],{mode:'landlord',role:'地主'});a.judge=[C('s',3,'lebu'),C('c',3,'bingliang')];a.hand=[C('s',2,'shan'),C('s',4,'shan'),C('h',4,'tao')];script=[P=>P.choices.slice(0,2)];const state=await D.begin(a);eq([state,a.judge.length,a.hand.length],['play',0,4],'留一张，跋扈一张，摸牌两张');eq(labels.some(l=>l.includes('飞扬')),true)},
    async 飞扬可以不发动(){const[a]=await setup(['关羽','张飞','马超'],{mode:'landlord',role:'地主'});a.judge=[C('c',3,'bingliang')];a.hand=[C('s',2,'shan'),C('s',4,'shan')];top(C('h',2,'shan'),C('s',9,'sha'));script=[()=>null];await D.begin(a);eq([a.judge.length,a.hand.length],[0,3],'兵粮生效不摸牌，只有跋扈的一张')},
    async 断肠夺不走地主技能(){const[a,b]=await setup(['关羽','蔡文姬','马超'],{mode:'landlord',role:'地主'});b.hp=1;await D.hurt(b,{source:a});eq([b.dead,a.skills.map(s=>s.name)],[true,['飞扬','跋扈']])},
    async 农民离场同伴补牌或回血(){
      let[a,b,c]=await setup(['关羽','张飞','马超'],{mode:'landlord',role:'地主'});b.hp=1;c.hp=2;await D.hurt(b,{source:a});eq([b.dead,c.hp,c.hand.length,D.room.ended],[true,3,0,false],'残血回血')
      c.hp=1;await D.hurt(c,{source:a});eq([D.room.ended,D.room.result.winners,D.room.result.text],[true,[0],'地主获胜'])
      ;[a,b,c]=await setup(['关羽','张飞','马超'],{mode:'landlord',role:'地主'});b.hp=1;await D.hurt(b,{source:a});eq([c.hp,c.hand.length],[4,2],'满血摸牌')
      a.hp=1;await D.hurt(a,{source:c});eq([D.room.result.winners,D.room.result.text],[[1,2],'农民获胜'],'离场的农民也算赢')
    },
    async 组队打到只剩一队(){const p=await setup(['关羽','张飞','马超','赵云','许褚'],{mode:'team',teams:[0,1,0,1,2]});eq(p.map(x=>x.identity),['红队','蓝队','红队','蓝队','绿队']);eq([D.hostility(p[0],p[2])<0,D.hostility(p[0],p[1])>0],[true,true]);eq(D.view(null).players.map(x=>x.identity),['红队','蓝队','红队','蓝队','绿队'],'队伍公开');for(const i of [1,4,2]){p[i].hp=1;await D.hurt(p[i],{source:p[0]})}eq(D.room.ended,false);p[3].hp=1;await D.hurt(p[3],{source:p[0]});eq([D.room.result.winners,D.room.result.text],[[0,2],'红队获胜'],'离场的队友也算赢')},
    async 新手助手给出能照做的建议(){const[a,b,c]=await setup(['关羽','张飞','马超']);const s=C('s',7,'sha');a.hand=[s];let plan=D.advise(a);eq([plan.play.name,plan.play.raws[0]===s,[b,c].includes(plan.target)],['sha',true,true]);eq(D.legal(a,plan.play,plan.target),true,'建议的出法合法');a.hand=[C('h',2,'shan')];eq(D.advise(a),null,'没牌可出就不建议');a.hp=3;a.hand=[C('h',3,'tao')];plan=D.advise(a);eq([plan.play.name,plan.target],['tao',null]);eq(typeof D.view(0).stance,'object');eq(D.leaning(a,a)<0,true)},
    async 新手助手不看别人的手牌和身份(){const p=await setup(['曹操','张辽','马超','张飞','赵云'],{five:true});const s=C('s',7,'sha');p[0].hand=[s];const seen=[];for(const q of p.slice(1)){q.hand=new Proxy([C('h',2,'shan')],{get(t,k){if(k!=='length'&&k!=='filter'&&k!=='some'&&typeof k==='string'&&/^\d+$/.test(k))seen.push(k);return t[k]}})}const ids=p.map(q=>q.identity);for(const q of p.slice(1))q.identity='';const plan=D.advise(p[0]);p.forEach((q,i)=>q.identity=ids[i]);eq([!!plan,seen.length],[true,0],'只数张数，不翻牌')},
}
answering()
for (const [name, run] of Object.entries(T)) test(name, run)
test.after(() => { live = false; D?.stop() })
