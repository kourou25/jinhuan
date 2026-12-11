let viewer=null,items=[],active=null,watching=false,reading=false,options={},composing=false
const resolved=new Set()
const el=(tag,text,attrs={})=>Object.assign(document.createElement(tag),{textContent:text,...attrs})
const nonce=()=>crypto.randomUUID().replaceAll('-','')
function styles() {
  if(document.querySelector('link[href*="/abyss-roulette.css"]')) return
  document.head.append(Object.assign(document.createElement('link'),{rel:'stylesheet',href:'/abyss-roulette.css?v=1'}))
}
async function api(path,body) {
  const response=await fetch('/api'+path,{credentials:'same-origin',cache:'no-store',...(body===undefined?{}:
    {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})})
  const data=await response.json()
  if(!response.ok) throw Error(data.error||'请求失败，请重试')
  return data
}
function arena(groupId,tableId,kind) {
  if(viewer!==null&&options.isViewer&&!options.isViewer(viewer)) return
  const event=new CustomEvent('roulette-invitation-'+kind,{cancelable:true,detail:{groupId,tableId}})
  if(window.dispatchEvent(event)) location.assign('/chat/'+groupId+'?roulette='+tableId)
}
function dialog(title) {
  styles()
  const root=el('dialog','',{className:'roulette-invitation'})
  root.setAttribute('aria-label',title)
  root.append(el('h2',title))
  document.body.append(root)
  return root
}
function riskCopy(hell,probation=[]) {
  if(probation.some(p=>p.attempts>0)) return '再次开打将增加五分钟放逐禁言；赢一局取消处罚，三分钟翻盘期限不重置。'
  if(probation.length) return '这次翻盘开打不加时，赢一局取消下地狱；三分钟翻盘期限不重置。'
  return hell?'地狱对局沿用当前胜负规则。':'普通群败者有三分钟翻盘期，未能翻盘则本群禁言十分钟；胜利保护期内免罚。'
}
function dismiss() {
  if(!active) return
  clearInterval(active.clock)
  active.root.close();active.root.remove();active=null
}
function draw() {
  if(active&&!items.some(i=>i.id===active.id&&i.incoming&&i.deadline>Date.now()/1000)) dismiss()
  if(active||document.hidden) return
  const item=items.find(i=>i.incoming&&i.deadline>Date.now()/1000)
  if(!item) return
  const uid=viewer,root=dialog('恶魔轮盘 PK 邀请'),clock=el('p',''),error=el('p','',{className:'roulette-error'})
  error.setAttribute('role','alert');clock.setAttribute('role','timer')
  root.append(el('p',item.host_name+' 邀请你在「'+item.group_name+'」来一局恶魔轮盘。'),clock)
  const check=el('input','',{type:'checkbox'}),label=el('label','',{className:'roulette-risk'})
  label.append(check,document.createTextNode(' 我已了解：'+riskCopy(item.hell,options.probation||[])))
  const actions=el('div','',{className:'roulette-actions'}),accept=el('button','接受并开战',{type:'button',className:'btn abyss-primary',disabled:true})
  const decline=el('button','拒绝邀请',{type:'button',className:'btn btn-ghost'})
  check.onchange=()=>{accept.disabled=!check.checked}
  let busy=false
  async function answer(agree) {
    if(busy||viewer!==uid) return
    busy=true;accept.disabled=true;decline.disabled=true;check.disabled=true;error.textContent=''
    try {
      await api('/chat/groups/'+item.group_id+'/roulette/tables/'+item.id+(agree?'/join':'/decline'),agree?{accept_risk:true,accept_retry:true}:{})
      if(viewer!==uid||options.isViewer&&!options.isViewer(uid)) return
      resolved.add(uid+':'+item.id);items=items.filter(i=>i.id!==item.id);dismiss()
      if(agree) arena(item.group_id,item.id,'accepted')
      draw()
    } catch(e) {if(viewer===uid&&root.isConnected) error.textContent=e.message}
    finally {busy=false;accept.disabled=!check.checked;decline.disabled=false;check.disabled=false;void poll()}
  }
  accept.onclick=()=>void answer(true);decline.onclick=()=>void answer(false)
  root.addEventListener('cancel',e=>{e.preventDefault();void answer(false)})
  actions.append(accept,decline);root.append(label,error,actions)
  const tick=()=>{
    const seconds=Math.max(0,Math.ceil(item.deadline-Date.now()/1000))
    clock.textContent='剩余 '+seconds+' 秒，超时自动撤回'
    if(!seconds) {items=items.filter(i=>i.id!==item.id);dismiss();draw();void poll()}
  }
  active={id:item.id,root,clock:setInterval(tick,250)}
  tick();if(root.isConnected) root.showModal()
}
export function presentRouletteInvitations(next,uid,probation) {
  if(viewer!==uid) {dismiss();items=[]}
  viewer=uid
  items=Array.isArray(next)?next.filter(i=>!resolved.has(uid+':'+i.id)):[]
  if(probation) options.probation=probation
  draw()
}
async function poll() {
  if(reading||document.hidden) return
  reading=true
  try {
    const data=await api('/chat/roulette/invitations')
    if(options.isViewer&&!options.isViewer(data.viewer)) return
    presentRouletteInvitations(data.items,data.viewer,data.probation)
  } catch {} finally {reading=false}
}
export function watchRouletteInvitations(next={}) {
  options={...options,...next}
  if(watching) return
  watching=true
  void poll()
  setInterval(()=>{if(!options.isLive?.()) void poll()},5000)
  document.addEventListener('visibilitychange',()=>{if(!document.hidden) {draw();void poll()}})
}

export async function requestRouletteInvitation({groupId,targetLabel,messageId,rematchId}) {
  if(composing) return
  composing=true
  // 确认框先读取本人的当前缓刑状态；邀请建立前不会开始三十秒计时。
  let context
  try {
    context=await api('/chat/groups/'+groupId+'/roulette')
    if(!context.enabled||!context.eligible) throw Error('本群未开启赌桌，或你当前无法入桌')
    if(context.mine) {composing=false;arena(context.mine.group_id,context.mine.id,'created');return}
  } catch(error) {composing=false;throw error}
  const root=dialog(rematchId?'发起复仇':'邀请 PK')
  root.append(el('p',(rematchId?'向 ':'邀请 ')+targetLabel+(rematchId?' 再战一局。':' 进行恶魔轮盘 PK。')),
    el('p','真人需要对方在三十秒内接受；拒绝、超时或手动取消均撤回。AI 会自动应战。'))
  const check=el('input','',{type:'checkbox'}),label=el('label','',{className:'roulette-risk'})
  label.append(check,document.createTextNode(' 我已了解：'+riskCopy(context.hell,context.probation)))
  const send=el('button',rematchId?'发起复仇':'发送邀请',{type:'button',className:'btn abyss-primary',disabled:true})
  const cancel=el('button','取消',{type:'button',className:'btn btn-ghost'}),error=el('p','',{className:'roulette-error'})
  error.setAttribute('role','alert')
  const actions=el('div','',{className:'roulette-actions'});actions.append(send,cancel);root.append(label,error,actions)
  const body={id:nonce(),accept_risk:true,accept_retry:true,...(rematchId?{rematch_id:rematchId}:{message_id:messageId})}
  let busy=false
  const close=()=>{composing=false;root.close();root.remove()}
  check.onchange=()=>{send.disabled=!check.checked}
  cancel.onclick=()=>{if(!busy) close()}
  root.addEventListener('cancel',e=>{e.preventDefault();if(!busy) close()})
  send.onclick=async()=>{
    if(busy||!check.checked) return
    busy=true;send.disabled=true;cancel.disabled=true;error.textContent=''
    try {const result=await api('/chat/groups/'+groupId+'/roulette/invitations',body);close();arena(groupId,result.id,'created')}
    catch(e) {error.textContent=e.message}
    finally {busy=false;send.disabled=!check.checked;cancel.disabled=false;void poll()}
  }
  root.showModal()
}
