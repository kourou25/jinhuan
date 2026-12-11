;(() => {
if (window.siteConfirm) return
const css = '.site-ask{max-width:min(380px,calc(100vw - 32px));width:380px;border:1px solid var(--line,#d9dfd5);border-radius:16px;padding:20px 18px 16px;background:var(--surface,#fff);color:var(--text,#172d25);box-shadow:0 24px 64px rgba(0,0,0,.22);font:inherit;font-family:var(--font,system-ui,sans-serif)}'
  + '.site-ask::backdrop{background:rgba(10,20,16,.42)}.site-ask p{margin:0 0 14px;font-size:14px;line-height:1.65;white-space:pre-line;word-break:break-word}'
  + '.site-ask input{display:block;width:100%;box-sizing:border-box;margin:0 0 14px;padding:9px 11px;border:1px solid var(--line,#d9dfd5);border-radius:10px;background:var(--surface-2,#f3f4f0);color:inherit;font:inherit;font-size:14px}'
  + '.site-ask .site-ask-acts{display:flex;justify-content:flex-end;gap:8px}.site-ask button{min-width:72px;padding:8px 14px;border-radius:10px;border:1px solid var(--line,#d9dfd5);background:transparent;color:inherit;font:inherit;font-size:13px;font-weight:600;cursor:pointer}'
  + '.site-ask button.site-ask-ok{border-color:transparent;background:var(--primary,#1f6b4f);color:var(--primary-ink,#fff)}.site-ask button:focus-visible{outline:2px solid var(--primary,#1f6b4f);outline-offset:2px}'
let styled = false
function ask(text, mode, value) {
  return new Promise((resolve) => {
    if (!styled) { styled = true; const s = document.createElement('style'); s.textContent = css; document.head.append(s) }
    const d = document.createElement('dialog'); d.className = 'site-ask'; d.setAttribute('aria-label', '确认')
    const p = document.createElement('p'); p.textContent = String(text ?? '')
    const input = mode === 'prompt' ? Object.assign(document.createElement('input'), { type: 'text', value: value == null ? '' : String(value) }) : null
    const acts = document.createElement('div'); acts.className = 'site-ask-acts'
    const ok = Object.assign(document.createElement('button'), { type: 'button', className: 'site-ask-ok', textContent: mode === 'alert' ? '知道了' : '确定' })
    const no = mode === 'alert' ? null : Object.assign(document.createElement('button'), { type: 'button', textContent: '取消' })
    let done = false
    const prev = document.activeElement
    const end = (v) => { if (done) return; done = true; try { d.close() } catch {} d.remove(); try { prev && prev.focus && prev.focus() } catch {} resolve(v) }
    const cancel = () => end(mode === 'confirm' ? false : mode === 'prompt' ? null : undefined)
    ok.onclick = () => end(mode === 'confirm' ? true : mode === 'prompt' ? input.value : undefined)
    if (no) no.onclick = cancel
    d.addEventListener('cancel', (e) => { e.preventDefault(); cancel() })
    d.addEventListener('click', (e) => { if (e.target !== d) return; const r = d.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) cancel() })
    if (input) input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); ok.click() } })
    if (no) acts.append(no); acts.append(ok)
    d.append(p); if (input) d.append(input); d.append(acts)
    document.body.append(d)
    try { d.showModal() } catch { d.setAttribute('open', '') }
    ;(input || ok).focus(); if (input) input.select()
  })
}
window.siteConfirm = (text) => ask(text, 'confirm')
window.sitePrompt = (text, value) => ask(text, 'prompt', value)
window.siteAlert = (text) => { void ask(text, 'alert') }
})();
import {refreshMessageReference} from '/message-reference.js?v=472f7fbf'
// 一对一私信：仅在页面可见时轮询，离开页面即释放定时器和请求。
// 打开会话从第一条未读开始；看到哪条读到哪条，但页面没有焦点或 2 分钟没有操作（idle）时不自动已读。
export function renderDmPage(root,{path,me,navigate,onLeave,sidebarHost,muteHost,muteControl,onRead,compose,renderText,renderMedia,idle=()=>false}) {
  const state={threadId:Number(path.match(/^\/dm\/(\d+)$/)?.[1]||0),peer:null,draft:null,newest:0,history:false,loading:false,closed:false,since:0,lastRead:0,readingThrough:0,reply:null,edit:null,sending:false,muted:false,unreadFrom:0}
  const maxRows=200
  let view=new AbortController(),pollRequest=null,editDraft=null
  const isCurrent=request=>!state.closed&&request===view
  function stopPoll(){pollRequest?.abort();pollRequest=null}
  const node=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e}
  const button=(label,cls,fn)=>{const e=node('button',cls,label);e.type='button';e.addEventListener('click',fn);return e}
  const api=async(path,options={})=>{
    const response=await fetch('/api'+path,{credentials:'same-origin',cache:'no-store',...options,headers:{'content-type':'application/json',...(options.headers||{})}})
    const data=await response.json().catch(()=>({}))
    if(!response.ok)throw new Error(data.error||'请求失败')
    return data
  }
  const post=(path,body,method='POST',signal)=>api(path,{method,body:JSON.stringify(body),signal})
  const report=(error)=>{notice.textContent=error?.message||String(error);notice.hidden=false}
  const shell=node('section','dm-page'),top=node('header','dm-top'),layout=node('div','dm-layout')
  const back=node('a','dm-back','← 群聊');back.href='/chat';back.dataset.link=''
  const title=node('h1','','私信'),notice=node('p','dm-notice');notice.hidden=true
  top.append(back,title)
  const side=node('aside','dm-side'),search=node('input','dm-search'),results=node('div','dm-search-results'),threads=node('div','dm-threads')
  search.type='search';search.placeholder='找人发私信';search.autocomplete='off';search.setAttribute('aria-label','搜索私信对象')
  side.append(node('h2','','会话'),search,results,threads)
  const pane=node('section','dm-pane'),head=node('header','dm-pane-head'),feed=node('div','dm-feed')
  const older=button('查看更早的消息','dm-older',()=>loadMessages(true)),latest=button('回到最新','dm-older dm-latest',()=>loadMessages())
  const composer=compose?.(),form=composer?.form||node('form','dm-compose'),input=composer?.input||node('textarea','dm-input'),send=composer?.send||button('发送','dm-send',()=>form.requestSubmit())
  const context=node('div','dm-compose-context');context.hidden=true
  function setInput(value){input.value=value;input.dispatchEvent(new Event('input'))}
  function setContext(message,edit=false,focus=true){
    if(focus&&state.sending)return
    if(edit){
      if(composer?.hasMedia()){report(Error('请先发送或移除待发附件，再编辑消息'));return}
      if(!state.edit)editDraft={body:input.value,reply:state.reply}
      const changed=state.edit?.id!==message.id
      state.edit=message;state.reply=null
      if(changed)setInput(message.body)
    }else{
      state.edit=null;state.reply=message??editDraft?.reply??null
      if(editDraft){setInput(editDraft.body);editDraft=null}
    }
    composer?.setEditing(!!state.edit)
    const target=state.edit||state.reply
    context.hidden=!target;context.replaceChildren()
    if(target)context.append(node('span','',(state.edit?'编辑文字：':'回复：')+(target.body||'[附件]')),button('取消','btn-text',()=>setContext(null)))
    if(focus)input.focus()
  }
  if(!composer){input.placeholder='发一条私信';input.maxLength=2000;input.rows=2;input.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();form.requestSubmit()}});form.append(input,send)}
  form.prepend(context);pane.append(head,older,feed,latest,form)
  const enable=value=>{if(composer)composer.setEnabled(value);else input.disabled=!value;send.disabled=!value}
  if(sidebarHost){shell.classList.add('dm-embedded');sidebarHost.replaceChildren(side);layout.append(pane);shell.append(notice,layout)}
  else{layout.append(side,pane);shell.append(top,notice,layout)}
  root.replaceChildren(shell)
  const fit=()=>{if(sidebarHost||!shell.isConnected)return;const vh=visualViewport?.height||innerHeight
    const bottom=innerWidth<=760?(document.querySelector('.mobile-nav')?.getBoundingClientRect().height||0):0
    shell.style.height=Math.max(260,vh-shell.getBoundingClientRect().top-bottom-8)+'px'}
  visualViewport?.addEventListener('resize',fit);addEventListener('resize',fit);requestAnimationFrame(fit)
  let searchTimer=0,searchAbort=null,threadTimer=0,listTimer=0,nonce=null,nonceBody='',nonceBodyKey='',readFrame=0,posting=null
  // 换会话、离开私信：没发的字、图和文件按会话收进草稿（编辑消息时收编辑前的草稿）；已交给服务端的那条不收，免得发出去了又放回输入框
  function keepDraft(){if(me&&!state.closed&&state.threadId&&posting!==view)composer?.keep(me.id+':'+state.threadId,state.edit?editDraft?.body||'':input.value)}
  function cleanup(){keepDraft();state.closed=true;view.abort();stopPoll();composer?.destroy();clearTimeout(searchTimer);clearInterval(threadTimer);clearInterval(listTimer);searchAbort?.abort();document.removeEventListener('visibilitychange',onVisible);visualViewport?.removeEventListener('resize',fit);removeEventListener('resize',fit)
    removeEventListener('focus',onActive);removeEventListener('jh-chat-active',onActive);removeEventListener('jh-dm-changed',onDmChanged);cancelAnimationFrame(readFrame);muteHost?.replaceChildren()}
  onLeave(cleanup)
  if(!me){side.replaceChildren(node('p','dm-empty','登录后可以与其他成员私信'));pane.replaceChildren();return cleanup}
  function label(peer){return peer?.name||peer?.username||'成员'}
  const dayKey=t=>new Date((t+8*3600)*1000).toISOString().slice(0,10)
  function refreshDates(){let previous='';for(const row of feed.children){const day=row.dataset.day,old=row.querySelector(':scope > .dm-date');if(day!==previous){if(!old)row.prepend(node('div','dm-date',day.replaceAll('-',' / ')))}else old?.remove();previous=day}}
  const rowMessages=new WeakMap()
  const quoteText=r=>(r.sender_id===me.id?'我':label(state.peer))+'：'+r.body
  function messageRow(m){const row=node('article','dm-message'+(m.sender_id===me.id?' mine':''));rowMessages.set(row,m);row.dataset.id=m.id;row.dataset.day=dayKey(m.created_at);row.dataset.version=JSON.stringify(m)
    if(m.id===state.unreadFrom)row.append(node('div','dm-new-mark','以下是新消息'))
    const bubble=node('div','dm-bubble'),time=node('small','dm-time',new Date(m.created_at*1000).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Shanghai'}))
    time.title=new Date(m.created_at*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})
    if(m.reply_to)bubble.append(button(quoteText(m.reply_to),'dm-quote',()=>feed.querySelector(`[data-id="${m.reply_to.id}"]`)?.scrollIntoView({block:'center'})))
    if(renderText&&!m.deleted)bubble.append(...[renderText(m.body||'')].flat(Infinity).filter(x=>x!=null));else bubble.append(m.body)
    if(m.media?.length&&renderMedia)bubble.append(renderMedia(m.media))
    row.append(bubble,time)
    if(!m.deleted){const tools=node('div','dm-message-tools');tools.append(button('回复','btn-text',()=>setContext(m)))
      if(m.sender_id===me.id){tools.append(button('编辑','btn-text',()=>setContext(m,true)),button('撤回','btn-text',async()=>{
        const request=view
        if(!await window.siteConfirm('撤回这条私信？')||!isCurrent(request))return
        try{await post('/dm/messages/'+m.id,{},'DELETE');if(!isCurrent(request))return;updateMessage({...m,deleted:true,body:'消息已撤回',media:[],reply_to:null});loadThreads();onRead?.()}catch(error){if(isCurrent(request))report(error)}
      }))}
      row.append(tools)}return row}
  function updateMessage(m){
    const old=feed.querySelector(`[data-id="${m.id}"]`)
    if(old&&old.dataset.version!==JSON.stringify(m)){old.replaceWith(messageRow(m));refreshDates()}
    for(const row of feed.children){
      const previous=rowMessages.get(row);if(!previous)continue
      const next=refreshMessageReference(previous,m,'dm');if(next===previous)continue
      rowMessages.set(row,next);row.dataset.version=JSON.stringify(next)
      const quote=row.querySelector('.dm-quote');if(quote)quote.textContent=quoteText(next.reply_to)
    }
    if(state.reply?.id===m.id&&m.thread_id===state.threadId)setContext(m.deleted?null:m,false,false)
    if(editDraft?.reply?.id===m.id&&m.thread_id===state.threadId)editDraft.reply=m.deleted?null:m
  }
  function showPeer(peer){state.peer=peer;notice.hidden=true;enable(true);drawHead();shell.classList.add('thread-open')}
  // 免打扰：这个会话的未读数显示为灰色、不计入总数，也不推送到设备。
  // muteControl：页面提供的通知下拉（铃铛），每个会话建一次，之后只更新状态，打开着的下拉不会因为重画顶栏而丢失位置。
  let muteEl=null
  function drawHead(){
    if(!state.peer)return
    head.replaceChildren(button('←','dm-pane-back',()=>navigate('/dm')),node('strong','',label(state.peer)))
    muteHost?.replaceChildren()
    if(!state.threadId)return
    if(muteControl){
      if(muteEl?.threadId!==state.threadId){muteEl=muteControl({toggle:toggleMute});muteEl.threadId=state.threadId}
      muteEl.update?.(state.muted)
      ;(muteHost||head).append(muteEl)
      return
    }
    const mute=button(state.muted?'已免打扰':'免打扰','dm-mute'+(state.muted?' on':''),toggleMute)
    mute.setAttribute('aria-pressed',String(state.muted));mute.title=state.muted?'未读数显示为灰色、不计入总数、不推送通知；点击恢复':'开启后未读数显示为灰色、不计入总数、不推送通知'
    ;(muteHost||head).append(mute)
  }
  async function toggleMute(){
    const request=view,id=state.threadId;if(!id)return
    try{const data=await post(`/dm/threads/${id}/mute`,{muted:!state.muted},'PUT');if(!isCurrent(request)||state.threadId!==id)return
      state.muted=!!data.muted;drawHead();loadThreads();onRead?.()}
    catch(error){if(isCurrent(request))report(error)}
    return state.muted
  }
  function setHistory(value){state.history=value;latest.hidden=!value}
  function clearPeer(){
    keepDraft();view.abort();view=new AbortController();stopPoll()
    state.peer=null;state.draft=null;state.threadId=0;state.newest=0;state.since=0;state.lastRead=0;state.readingThrough=0;state.muted=false;state.unreadFrom=0;muteHost?.replaceChildren()
    state.loading=false;state.sending=false;state.edit=null;editDraft=null
    composer?.clear();setInput('');nonce=null;nonceBody='';nonceBodyKey='';setContext(null,false,false)
    shell.classList.remove('thread-open');head.replaceChildren(node('strong','','选一个会话，或搜索成员'))
    feed.replaceChildren();setHistory(false);older.hidden=true;older.disabled=latest.disabled=false;enable(false)
  }
  function nearBottom(){return feed.scrollHeight-feed.scrollTop-feed.clientHeight<90}
  function scrollAnchor(){
    const top=feed.getBoundingClientRect().top
    const row=Array.from(feed.children).find(row=>row.getBoundingClientRect().bottom>top)
    return row&&{id:row.dataset.id,offset:row.getBoundingClientRect().top-top}
  }
  function restoreAnchor(anchor){
    const row=anchor&&feed.querySelector(`[data-id="${anchor.id}"]`)
    if(row)feed.scrollTop+=row.getBoundingClientRect().top-feed.getBoundingClientRect().top-anchor.offset
    return !!row
  }
  function appendMessages(items,prepend=false){
    const rows=Array.from(feed.children),seen=new Set(rows.map(row=>Number(row.dataset.id)))
    items=items.filter(m=>!seen.has(m.id))
    if(!items.length)return
    const atBottom=nearBottom(),anchor=prepend||!atBottom?scrollAnchor():null
    const overflow=feed.children.length+items.length-maxRows
    // 保留正在阅读的消息，被裁掉的最新端由「回到最新」重新加载。
    if(!prepend&&overflow>0&&rows.slice(0,overflow).some(row=>row.dataset.id===anchor?.id)){
      setHistory(true);return
    }
    if(prepend)feed.prepend(...items.map(messageRow))
    else{
      let next=Number(rows.at(-1)?.dataset.id)>items[0].id?feed.firstElementChild:null
      for(const m of items){
        while(next&&Number(next.dataset.id)<m.id)next=next.nextElementSibling
        feed.insertBefore(messageRow(m),next)
      }
    }
    while(feed.children.length>maxRows){if(prepend)feed.lastChild.remove();else feed.firstChild.remove()}
    if(overflow>0){if(prepend)setHistory(true);else older.hidden=false}
    refreshDates()
    if(!restoreAnchor(anchor)&&(prepend||atBottom))feed.scrollTop=feed.scrollHeight
  }
  // entry：刚打开会话，从第一条未读开始显示（「以下是新消息」）；未读多于一页时从那里往后加载，更新的点「回到最新」。
  async function loadMessages(prepend=false,entry=false){
    const id=state.threadId,request=view,before=feed.firstElementChild?.dataset.id
    if(!isCurrent(request)||!id||state.loading||(prepend&&!before))return
    stopPoll();state.loading=true;older.disabled=latest.disabled=true;notice.hidden=true
    try{
      let data=await api(`/dm/threads/${id}/messages`+(prepend?'?before='+before:''),{signal:request.signal}),jumped=false
      if(!isCurrent(request))return
      const from=entry?data.thread.first_unread||0:0
      if(from&&data.has_more&&from<(data.messages[0]?.id||0)){
        const next=await api(`/dm/threads/${id}/messages?after=${from-1}`,{signal:request.signal})
        if(!isCurrent(request))return
        if(next.messages.length){data={...data,messages:next.messages,has_more:true};jumped=next.messages.length>=100}
      }
      if(!prepend){
        if(entry)state.unreadFrom=from
        state.muted=!!data.thread.muted
        if(!state.peer)showPeer(data.thread.peer);else drawHead()
        feed.replaceChildren();setHistory(jumped)
        state.newest=data.messages.at(-1)?.id||0;state.since=data.server_now||0
        state.lastRead=Math.max(state.lastRead,data.thread.last_read||0)
      }
      const top=feed.getBoundingClientRect().top
      appendMessages(data.messages,prepend);older.hidden=!data.has_more
      if(prepend)feed.scrollTop+=feed.getBoundingClientRect().top-top
      if(!prepend){
        const mark=entry&&from&&feed.querySelector(`[data-id="${from}"]`)
        if(mark)feed.scrollTop+=mark.getBoundingClientRect().top-feed.getBoundingClientRect().top-12
        else feed.scrollTop=feed.scrollHeight
        loadThreads()
      }
    }catch(error){if(isCurrent(request)){if(!state.peer)clearPeer();report(error)}}
    finally{if(isCurrent(request)){state.loading=false;older.disabled=latest.disabled=false;markRead()}}
  }
  // 屏幕上已经完整显示过（或已经滚过去）的最后一条
  function seenThrough(){
    const box=feed.getBoundingClientRect()
    for(let row=feed.lastElementChild;row;row=row.previousElementSibling){
      const r=row.getBoundingClientRect()
      if(r.top<box.bottom&&(r.bottom<=box.bottom+8||r.top<box.top))return Number(row.dataset.id)||0
    }
    return 0
  }
  function queueRead(){if(!readFrame)readFrame=requestAnimationFrame(()=>{readFrame=0;markRead()})}
  async function markRead(){
    if(state.closed||!state.threadId||state.loading||document.visibilityState!=='visible'||!document.hasFocus()||idle())return
    const through=Math.min(state.newest,seenThrough())
    if(through<=Math.max(state.lastRead,state.readingThrough))return
    const request=view;state.readingThrough=through
    try{
      const data=await post(`/dm/threads/${state.threadId}/read`,{through},'PUT',request.signal)
      if(isCurrent(request)){state.lastRead=Math.max(state.lastRead,data.last_read||through);onRead?.();loadThreads()}
    }catch{}finally{if(isCurrent(request)&&state.readingThrough===through)state.readingThrough=0}
  }
  feed.addEventListener('scroll',queueRead,{passive:true})
  async function pollThread(){
    if(state.closed||!state.threadId||!state.peer||state.loading||pollRequest||document.visibilityState!=='visible')return
    const request=pollRequest=new AbortController()
    try{
      const data=await api(`/dm/threads/${state.threadId}/messages?after=${state.newest}&since=${state.since}`,{signal:request.signal})
      if(pollRequest!==request)return
      if(data.updates?.length){
        const atBottom=!state.history&&nearBottom(),anchor=atBottom?null:scrollAnchor()
        for(const m of data.updates)updateMessage(m)
        if(atBottom)feed.scrollTop=feed.scrollHeight;else restoreAnchor(anchor)
      }
      state.since=data.server_now||state.since
      const fresh=data.messages.filter(m=>m.id>state.newest)
      if(!state.history)appendMessages(fresh)
      state.newest=Math.max(state.newest,data.messages.at(-1)?.id||0)
      markRead();if(fresh.length)loadThreads()
    }catch(error){if(pollRequest===request)report(error)}
    finally{if(pollRequest===request)pollRequest=null}
  }
  async function loadThreads(){if(state.closed||document.visibilityState!=='visible')return
    try{const data=await api('/dm/threads');if(state.closed)return
      threads.replaceChildren(...(data.threads.length?data.threads.map(t=>{
        const row=button('', 'dm-thread'+(t.id===state.threadId?' on':''),()=>navigate('/dm/'+t.id))
        row.append(node('strong','',t.peer_name||t.peer_username),node('span','dm-thread-last',t.last_body||'开始聊天'))
        if(t.muted){row.classList.add('muted');row.title='免打扰'}
        if(t.unread){const n=node('i','dm-unread'+(t.muted?' muted':''),String(t.unread));if(t.muted)n.setAttribute('aria-label',t.unread+' 条未读（免打扰，不计入总数）');row.append(n)}
        return row}):[node('p','dm-empty','还没有私信，搜索一个成员开始聊天')]))}
    catch(error){report(error)}}
  search.addEventListener('input',()=>{clearTimeout(searchTimer);searchAbort?.abort();const q=search.value.trim();if(!q){results.replaceChildren();return}
    searchTimer=setTimeout(async()=>{searchAbort=new AbortController();try{const data=await api('/dm/users?q='+encodeURIComponent(q),{signal:searchAbort.signal});if(state.closed||search.value.trim()!==q)return
      results.replaceChildren(...data.users.map(u=>button(label(u)+' · @'+u.username,'dm-user',()=>{if(sidebarHost){navigate('/dm/new/'+u.id);return}clearPeer();state.draft=u;showPeer(u);results.replaceChildren();search.value='';input.focus()})))}catch(error){if(!state.closed&&error.name!=='AbortError')report(error)}},220)})
  input.addEventListener('input',()=>{if(!state.edit&&input.value.trim()!==nonceBody)nonce=null})
  form.addEventListener('submit',async e=>{e.preventDefault();const body=input.value.trim();if(state.sending||(!body&&!composer?.hasMedia())||(!state.threadId&&!state.draft))return
    if([...body].length>2000){report(Error('私信文字不能超过2000字'));return}
    const request=view,{threadId,draft,edit,reply}=state
    state.sending=true;enable(false)
    try{
      if(edit){
        const result=await post('/dm/messages/'+edit.id,{body},'PATCH')
        if(!isCurrent(request))return
        updateMessage(result.message);setContext(null,false,false);notice.hidden=true;loadThreads();return
      }
      const media=await composer?.media()||[]
      if(!isCurrent(request))return
      const payload=JSON.stringify([body,media,reply?.id||0]);if(nonceBodyKey!==payload){nonce=null;nonceBodyKey=payload}
      nonceBody=body
      const key=nonce||(nonce=crypto.randomUUID().replaceAll('-',''))
      posting=request
      const data=await post(threadId?`/dm/threads/${threadId}/messages`:`/dm/users/${draft.id}/messages`,{body,media,reply_to:reply?.id||0,nonce:key}).finally(()=>{if(posting===request)posting=null})
      if(!isCurrent(request))return
      composer?.clear();setInput('');nonce=null;setContext(null,false,false);notice.hidden=true
      if(!threadId){navigate('/dm/'+data.thread_id);return}
      // 立即显示已确认的发送结果，保留原轮询游标以补齐同时抵达的其他消息。
      if(!state.loading&&!state.history&&data.message.id>state.newest)appendMessages([data.message])
      stopPoll();pollThread();loadThreads()
    }catch(error){if(isCurrent(request))report(error)}
    finally{if(isCurrent(request)){state.sending=false;enable(!!state.peer)}}})
  function onVisible(){if(document.visibilityState==='visible'){loadThreads();pollThread()}}
  document.addEventListener('visibilitychange',onVisible)
  // 回到窗口、结束空闲时补记已读；实时连接说私信有变化时立即刷新，不等轮询。
  function onActive(){markRead()}
  function onDmChanged(){loadThreads();pollThread()}
  addEventListener('focus',onActive);addEventListener('jh-chat-active',onActive);addEventListener('jh-dm-changed',onDmChanged)
  const initialThread=state.threadId,draftId=Number(path.match(/^\/dm\/new\/(-?\d+)$/)?.[1]||0)
  clearPeer();loadThreads();if(initialThread){state.threadId=initialThread;composer?.restore(me.id+':'+initialThread);loadMessages(false,true)}
  else if(draftId){const request=view;api('/dm/users/'+draftId,{signal:request.signal})
    .then(data=>{if(isCurrent(request)){state.draft=data.user;showPeer(data.user);input.focus()}})
    .catch(error=>{if(isCurrent(request))report(error)})}
  threadTimer=setInterval(pollThread,5000);listTimer=setInterval(loadThreads,15000)
  return cleanup
}
