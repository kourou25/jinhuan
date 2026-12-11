// 保留同一块赌桌 DOM 和监听。缩小时原生对话框关闭，但节点仍连接在文档中。
export function createRouletteWindow({h,onClose,onAccepted,onCancel}) {
  const host=h('div',{class:'roulette'})
  const closeButton=h('button',{type:'button',class:'btn-icon ghost','aria-label':'关闭',onclick:requestClose},'×')
  const dialog=h('dialog',{class:'abyss-modal roulette-window','aria-label':'恶魔轮盘'},
    h('header',{class:'abyss-modal-heading'},h('h2',null,'恶魔轮盘'),closeButton),host)
  const caption=h('span',null,'等待玩家应战…')
  const expand=h('button',{type:'button',class:'btn abyss-primary',onclick:restore},'展开赌桌')
  const cancel=h('button',{type:'button',class:'btn btn-ghost',onclick:async()=>{
    if(!waiting||!latest) return
    cancel.disabled=true
    try {await onCancel?.(latest)}finally {cancel.disabled=false}
  }},'撤回赌局')
  const mini=h('aside',{class:'roulette-mini',hidden:true,'aria-label':'恶魔轮盘等待小窗'},
    h('strong',null,'恶魔轮盘 · 等待应战'),caption,expand,cancel)
  let waiting=false,minimized=false,disposed=false,latest=null
  function restore() {
    if(disposed) return
    minimized=false
    mini.hidden=true
    if(!dialog.open) dialog.showModal()
    closeButton.focus({preventScroll:true})
  }
  function minimize() {
    if(disposed||!waiting) return
    minimized=true
    mini.hidden=false
    dialog.close()
    expand.focus({preventScroll:true})
  }
  function close() {
    if(disposed) return
    disposed=true
    dialog.close()
    dialog.remove()
    mini.remove()
    onClose?.()
  }
  function requestClose() {if(waiting) minimize();else close()}
  dialog.addEventListener('cancel',e=>{e.preventDefault();requestClose()})
  dialog.addEventListener('close',()=>{if(!minimized&&!dialog.open) close()})
  document.body.append(dialog,mini)
  restore()
  return {host,restore,minimize,close,state(data) {
    if(disposed) return
    latest=data
    waiting=data?.status==='waiting'&&data.seat===0&&data.mode==='pvp'
    closeButton.setAttribute('aria-label',waiting?'缩成小窗':'关闭')
    if(waiting) caption.textContent=data.invitation?'等待 '+data.names[1]+' 接受，三十秒超时自动撤回。':(data.names?.[0]||'你')+' 已开桌，等待玩家应战…'+
      (data.probation?.length?' 翻盘截止 '+new Date(data.probation[0].deadline*1000).toLocaleTimeString('zh-CN',{hour12:false}):'')
    if(minimized&&!waiting) {
      restore()
      if(data?.status==='playing') onAccepted?.()
    }
  }}
}
