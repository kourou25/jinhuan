export const cards = {
  lens: ['透镜', '私下查看下一发的原始弹种。'],
  probe: ['电话', '私下随机得知一发非首发弹药的位置和原始弹种，至少剩两发才可使用。'],
  pass: ['交出回合', '盘面不动，把回合交给对手。'],
  seal: ['禁道具令', '封住对手下回合的道具。你须先选对手，再选自己。每局限一次，盘中至少要有两枚弹药。'],
  eject: ['丢弃一发', '公开移走下一枚弹药，继续你的回合。'],
  heal: ['过期的血清', '60% 扣 1 点、30% 回 1 点、10% 回 2 点生命。回血受本局上限限制。'],
  serum: ['血清', '回复 1 点生命，满血时不能使用。'],
  cuffs: ['手铐', '让对手下一次轮到行动时跳过。'],
  double: ['伤害翻倍', '下一次开枪伤害翻倍，空弹也会消耗。使用后跳过自己的下一个回合；同一发不能叠加。'],
  barrel: ['额外的枪管', '下一发实弹造成 2 点伤害；如果打出空弹，消耗效果且不造成伤害。'],
  swap: ['交换前两发', '交换下一发与下下发，不揭示弹种。例如实弹→空弹变为空弹→实弹；两发相同则不变。已有窥视读数作废，至少剩两发才能使用。'],
  invert: ['逆转器', '把下一发的实弹和空弹效果对调，弹量依旧按原弹种扣减。'],
  puppet: ['挡伤陷阱', '陷阱：下一次被对手实弹击中，伤害减少 1 点。双倍伤害减为 1 点，自射不受保护。'],
  steal: ['手套', '随机偷取对手的一件道具。'],
  pawn: ['扣血换两件', '付出 1 点生命，随机获得两张道具。至少 2 血、使用前至多 3 张手牌。奖励不会再抽到扣血换两件或押下一发。'],
  break: ['拆除陷阱', '摧毁对手暗置的陷阱，不揭示类型。对手没有陷阱时无法使用，抵消道具陷阱可以拦下这次拆除。'],
  bet: ['押下一发', '公开押注自己下一枪的弹种，猜中自己获得一张道具，猜错对手获得一张。手牌满则奖励作废，不能重复下注。'],
  debt: ['反缴道具陷阱', '陷阱：抵消对手下一次偷牌或封印，并缴获对手一张随机手牌；无牌只抵消，自己手牌满则缴获牌丢弃。封印者仍须履行连击。'],
  ward: ['防封印陷阱', '陷阱：抵消对手下一次施加的封印，对手仍须履行连击。'],
  cancel: ['抵消道具陷阱', '陷阱：使对手下一张道具整张失效。'],
  mirage: ['伪造读数陷阱', '陷阱：对手下次使用验弹镜时，只看到你预设的读数。'],
}
export const tableItems=['lens','probe','serum','heal','cuffs','barrel','steal','invert']

export function itemIcon(h,item,className) {
  if(!tableItems.includes(item)) return null
  return h('img',{class:className,src:'/roulette-art/items/'+item+'.webp',alt:'',width:120,height:120,draggable:'false'})
}

export function itemStatuses(state,seat) {
  const trap=state.traps?.[seat]
  const skip=state.skipTurns?.[seat]
  const bet=state.bets?.[seat]
  return [
    trap&&{kind:'trap',text:(trap.card?cards[trap.card][0]:'暗置陷阱')+' · 剩余 '+trap.turns+' 回合'},
    state.doubleDamage?.[seat]&&{kind:'barrel',text:'下一发伤害翻倍'},
    skip>0&&{kind:'cuffs',text:'待跳过 '+skip+' 次行动'},
    bet!=null&&{kind:'bet',text:'公开押注 · 下一枪'+(bet?'实弹':'空弹')},
    state.sealed===seat&&{kind:'seal',text:'道具已封印'},
  ].filter(Boolean)
}

export function itemReadouts(state) {
  const suffix=state.invertNext?'（原弹种）':''
  const type=live=>live?'实弹':'空弹'
  const phone=state.phoneReadout
  return [
    state.next!=null&&{live:state.next,text:'你的透镜：'+type(state.next)+suffix+(state.distorted?' · 伪造读数陷阱已发动':'')},
    phone&&{live:phone.live,text:'你的电话：第 '+(phone.index+1)+' 发是'+type(phone.live)},
  ].filter(Boolean)
}

const itemProps={
  pass:['➤'], seal:['⊓','▤'], eject:['shell'], double:['×2'],
  swap:['shell','shell'], pawn:['−1','▣','▣'], break:['◢','◤'], bet:['chip'],
  ward:['▰','↶'], cancel:['▣','×'], mirage:['◎','◉'], puppet:['◈','◈'], debt:['↶','▣'],
  'trap-set':['▧'], redeem:['◎','◎'], shield:['⬟'], 'bet-result':['chip','▣'], item:['▣'],
}
const specialLabels={'trap-set':'暗置陷阱',redeem:'解除连击',shield:'护盾吸收','bet-result':'押注结算',item:'道具行动','heal-harm':'血清反噬'}

export function createRouletteItemEffect(h,kind,mark,delta,receivedItem) {
  const iconClass='roulette-item-object roulette-effect-icon'
  const icon=itemIcon(h,kind==='heal-harm'?'heal':kind,iconClass)
  const props=itemProps[kind]
  if(!icon&&!props) return null
  const objects=icon?[icon,itemIcon(h,receivedItem,iconClass)]:props.map(prop=>h('i',{
    class:'roulette-item-object'+(prop==='shell'?' roulette-stage-shell':prop==='chip'?' roulette-item-chip':''),
  },prop==='shell'||prop==='chip'?'':prop))
  if(icon&&delta!=null) objects.push(h('i',{class:'roulette-item-object roulette-effect-delta','data-negative':delta<0},delta<0?'−'+(-delta):'+'+delta))
  return h('div',{class:'roulette-item-effect','data-item-effect':kind,'data-mark':mark},
    h('div',{class:'roulette-item-objects'},objects),
    h('strong',null,receivedItem?'偷走了'+cards[receivedItem][0]:cards[kind]?.[0]??specialLabels[kind]))
}
