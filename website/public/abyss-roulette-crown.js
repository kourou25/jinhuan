import {watchRouletteInvitations} from '/abyss-roulette-invitations.js?v=1'
const pending=new Map()
const displayed=new Set()
let running=false

function remembered(key) {
  try {
    const list=JSON.parse(localStorage.getItem(key)||'[]')
    return Array.isArray(list)?list:[]
  } catch { return [] }
}
function ensureStyles() {
  if(document.querySelector('link[href*="/abyss-roulette.css"]')) return
  const sheet=document.createElement('link')
  sheet.rel='stylesheet'
  sheet.href='/abyss-roulette.css?v=1'
  document.head.append(sheet)
}
function displayCrown(body) {
  ensureStyles()
  const dialog=document.createElement('dialog')
  dialog.className='roulette-crown'
  dialog.setAttribute('aria-label','五连胜出狱公告')
  const panel=document.createElement('div'),heading=document.createElement('h2')
  const copy=document.createElement('p'),dismiss=document.createElement('button')
  heading.textContent='十殿易主'
  copy.textContent=body.replace(/^十殿易主｜/,'')
  dismiss.type='button'
  dismiss.textContent='收起公告'
  dismiss.onclick=()=>dialog.close()
  panel.append(heading,copy,dismiss)
  dialog.append(panel)
  document.body.append(dialog)
  dialog.showModal()
  const timer=setTimeout(()=>dialog.close(),8000)
  return new Promise(resolve=>dialog.addEventListener('close',()=>{
    clearTimeout(timer)
    dialog.remove()
    resolve()
  },{once:true}))
}

async function drain() {
  if(running||document.hidden) return
  running=true
  try {
    while(pending.size&&!document.hidden) {
      const [key,{item,uid,current}]=pending.entries().next().value
      pending.delete(key)
      const show=async()=>{
        if(!current()||item.expires_at<=Date.now()/1000) return
        if(document.hidden) { pending.set(key,{item,uid,current}); return }
        const historyKey='rouletteCrowns:'+uid,history=remembered(historyKey)
        let closed
        if(!displayed.has(key)&&!history.includes(item.id)) {
          closed=displayCrown(item.body)
          displayed.add(key)
          try { localStorage.setItem(historyKey,JSON.stringify([...history,item.id].slice(-100))) } catch {}
        }
        // 先显示再确认。刷新或断线后重投同一条时，只补确认。
        void fetch('/api/chat/roulette/crowns/'+item.id+'/seen',{method:'POST',credentials:'same-origin',keepalive:true}).catch(()=>{})
        await closed
      }
      if(navigator.locks) await navigator.locks.request('roulette-crown:'+key,show)
      else await show()
    }
  } finally { running=false }
}

export function presentRouletteCrowns(items,uid,current) {
  if(!uid||!Array.isArray(items)) return
  const delivered=new Set(items.map(item=>item.id))
  for(const [key,entry] of pending) if(entry.uid===uid&&!delivered.has(entry.item.id)) pending.delete(key)
  for(const item of items) pending.set(uid+':'+item.id,{item,uid,current})
  void drain()
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden) void drain()})

// 主站通过群列表推送；独立页面只轮询本账号待显示的公告。
let watching=false
export function watchRouletteCrowns() {
  watchRouletteInvitations()
  if(watching||window!==window.top) return
  watching=true
  let reading=false,viewer=null
  const poll=async()=>{
    if(reading||document.hidden) return
    reading=true
    try {
      const response=await fetch('/api/chat/roulette/crowns',{credentials:'same-origin',cache:'no-store'})
      if(!response.ok) { viewer=null; return }
      const data=await response.json()
      viewer=data.viewer
      presentRouletteCrowns(data.items,viewer,()=>viewer===data.viewer)
    } catch {} finally { reading=false }
  }
  void poll()
  setInterval(poll,30000)
  document.addEventListener('visibilitychange',poll)
}
if(document.querySelector('script[data-roulette-crowns]')) watchRouletteCrowns()
