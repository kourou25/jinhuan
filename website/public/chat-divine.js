import { cards, cardLines, picture, face, cue } from '/chat-divine-cards.js'

const compact = (v,n=32) => {
  const letters=Array.from(String(v||'').replace(/\s+/g,' ').trim())
  return letters.length>n?letters.slice(0,n).join('')+'…':letters.join('')
}

export function mountChatDivine({gid,h,api,avatar,toast,compose,list,allowSave,live,bottom,scroll,find,jump,reply,releaseReply,prepare,image,busy}){
  const doc=compose.ownerDocument, url='/chat/groups/'+gid, endpoint=url+'/divine'
  const memo=new Map(), decorated=new Set(), lifetime=new AbortController()
  const {signal}=lifetime
  const btn=(text,onclick,cls='',attrs={})=>h('button',{type:'button',class:'jd-btn '+cls,onclick,...attrs},text)
  const span=(cls,...nodes)=>h('span',{class:cls},...nodes)
  const bar=h('section',{class:'jd-bar',hidden:true,'aria-label':'本群随机神临'})
  const shell=h('dialog',{class:'jd-dialog','aria-label':'随机神临',onkeydown:e=>e.stopPropagation()})
  const call=compose.querySelector('.jd-call')
  compose.before(bar)
  let state={phase:'idle'},expires=0,timer,changeTimer,expiresTimer,lastRead=0,reading=false,posting=false,rerun=false
  let minimized=false,expanded=false,screen='',select='',returnTo='',stopAsk=false,warning='',epoch=0
  const valid=()=>!signal.aborted&&live()
  const msg=mid=>mid&&(find(mid)||memo.get(mid))||null
  const safe=mid=>{const m=msg(mid);return m&&!m.deleted&&!m.bot_space&&m.user?m:null}
  const name=mid=>{
    const user=safe(mid)?.user
    return compact(user?.anon?.name||user?.name||user?.username||'群友',12)
  }
  const textOf=mid=>safe(mid)?.body||''
  const preview=mid=>compact(textOf(mid)||((safe(mid)?.image||safe(mid)?.media?.length)?'〔图片〕':'这条发言'),46)
  const portrait=mid=>{
    const user=safe(mid)?.user
    if(user?.anon?.owner||user?.anon?.generic)return ''
    const src=user?.avatar||''
    return /^(?:https?:\/\/|\/(?!\/))/i.test(src)&&/\.(?:webp|avif|png|gif|jpe?g)(?:[?#]|$)/i.test(src)?src:''
  }
  const person=(mid,size=22)=>avatar(portrait(mid),name(mid),size)
  const logo=()=>h('img',{class:'jd-mark',src:'/divine/jinhuan-symbol-green.png',alt:''})
  const hint=()=>cue(state,name,textOf(state.source))

  // Limited to id-based reads through the same endpoint used by "jump to message".
  async function fill(s){
    const ids=[s.source,s.previous,s.next,s.hot,...(s.actors||[]).map(a=>a.mid),...(s.proof||[])]
    const missing=[...new Set(ids)].filter(mid=>mid&&!msg(mid))
    if(!missing.length)return
    await Promise.all(missing.map(async mid=>{
      try{
        const {message}=await api(url+'/messages/'+mid,{signal,cache:'no-store'})
        if(valid()&&s===state&&message?.id===mid&&!message.deleted&&!message.bot_space)memo.set(mid,message)
      }catch{/* A message that isn't visible never gets a fallback identity. */}
    }))
    if(valid()&&s===state){render();if(shell.open)drawDialog(false)}
  }
  function close(){
    if(shell.open)shell.close()
    shell.remove()
    shell.replaceChildren()
    screen=select=returnTo=warning=''
    stopAsk=false
  }
  shell.addEventListener('cancel',e=>{e.preventDefault();close()})
  shell.addEventListener('click',e=>{if(e.target===shell)close()})
  function page(kind,id='',from=''){
    screen=kind;select=id;returnTo=from;warning='';stopAsk=false
    if(!shell.isConnected)compose.ownerDocument.body.append(shell)
    drawDialog(true)
    if(!shell.open)shell.showModal()
  }
  function go(mid){close();if(valid()&&mid)void jump(mid)}
  function quote(mid,tag='本局原话'){
    if(!mid)return null
    return btn([tag&&span('jd-qtag',tag),person(mid),h('strong',null,name(mid)),span('jd-snippet',preview(mid))],
      ()=>go(mid),'jd-quote',{title:'跳到这条发言'})
  }
  function roster(){
    const a=state.actors||[]
    return h('div',{class:'jd-people'},a.map(({label,mid})=>btn([person(mid,25),span('jd-id',name(mid)),span('jd-role',label)],
      ()=>go(mid),'jd-player',{title:'查看 '+name(mid)+' 的消息'})))
  }
  function faceButton(id,catalog=false){
    const c=cards[id],actor=c.anchor&&safe(state.source)?name(state.source):''
    return btn(face(h,id,actor),()=>page('detail',id,catalog?'book':'offer'),'jd-card',{'data-card':id,
      'aria-label':c.title+'。'+cardLines(id,actor).join('，')+'。查看玩法'})
  }
  function souvenir(s){
    const featured=s.award?.mid||s.chosen||s.source
    const sample=['hell','ping','pact','court'].includes(s.id)?s.source:s.chosen||s.source
    const line=compact(textOf(sample),11)
    const verdict=s.id==='hell'?compact(name(s.source),4)+(s.votes.reduce((a,b)=>a+b,0)>0?'被捞回来了':'地府续住三句'):s.title
    const lines=[compact(verdict,13),line?'「'+line+'」':compact(name(featured)+' · '+(s.award?.label||'谢幕'),13)]
    const cast=h('span',{class:'jd-portraits','aria-hidden':'true'},
      s.actors.map(a=>span('jd-portrait'+(a.mid===featured?' jd-winner':''), person(a.mid,42))))
    return {cast,lines,featured}
  }
  function canSave(s){
    return allowSave&&s.me>=0&&s.phase==='result'&&
      s.actors.every(a=>safe(a.mid)&&!safe(a.mid).user.anon)&&(!s.chosen||safe(s.chosen)&&!safe(s.chosen).user.anon)
  }
  async function saveCard(e){
    const button=e.currentTarget,s=state
    if(!canSave(s)||button.disabled)return
    button.disabled=true
    try{
      const {renderMoment}=await import('/chat-divine-poster.js')
      if(!valid()||state.token!==s.token||!canSave(s))return
      const {lines,featured}=souvenir(s)
      const players=s.actors.map(a=>({name:name(a.mid),src:portrait(a.mid),star:a.mid===featured}))
      const file=await renderMoment(compose.ownerDocument,cards[s.id],lines,players)
      if(!valid()||state.token!==s.token||!canSave(s)||!button.isConnected)return
      const url=URL.createObjectURL(file)
      const link=h('a',{href:url,download:'尽欢-'+cards[s.id].title+'.png'})
      link.click()
      setTimeout(()=>URL.revokeObjectURL(url),20000)
    }catch{
      if(valid()&&button.isConnected){warning='纪念卡暂时无法保存，请稍后再试';drawDialog(false)}
    }finally{button.disabled=false}
  }
  function drawDialog(focus){
    if(!screen)return
    const offering=state.phase==='offer'
    const available=offering&&state.options.includes(select)
    const current=state.id===select&&!!select
    const book=screen==='book'
    const title=screen==='offer'?'随机神临':book?'神临图鉴':cards[select].title
    const back=returnTo?btn('‹ '+(returnTo==='book'?'图鉴':'三选一'),()=>page(returnTo),'jd-sub'):null
    let body
    if(screen==='offer'){
      body=h('div',{class:'jd-draw'},
        quote(state.previous,'上次的欠条'),quote(state.source),
        h('p',{class:'jd-intro'},'点一张看玩法，确认后全群一起接。谁先确认，谁就出牌。'),
        h('div',{class:'jd-offers'},state.options.map(id=>faceButton(id))),
        h('div',{class:'jd-footer'},btn('全部玩法',()=>page('book'),'jd-sub'),
          state.reroll&&btn('换三张',()=>post('reroll'),'jd-action'),endButton()))
    }else if(book){
      body=h('div',{class:'jd-draw'},h('p',{class:'jd-intro'},'每轮随机发三张。想指定原话，可以先回复那条消息，再点神临。'),
        h('div',{class:'jd-catalog'},Object.keys(cards).map(id=>btn([picture(h,id),span('jd-book-text',h('strong',null,cards[id].title),span('jd-book-copy',cards[id].lines.join('，')))],
          ()=>page('detail',id,'book'),'jd-entry',{'data-entry':id}))))
    }else{
      const c=cards[select],isLive=current&&state.phase==='play',result=current&&state.phase==='result'
      const mid=(available&&c.anchor||current)?state.source:0
      const starters={court:'另一人先回复原话举证',hell:'其他群友先发「捞」或「踩」',mic:'另一人用原话尾字接一句',ping:'其他群友照常发言',pact:'两人分别回复原话说「作证」',line:'另一人先完整复读原话',
        meme:'你先发一张图或表情',paint:'你先发一张图或表情',fake:'你先发「假装撤回」',ai:'你先发一个问题',swap:'你先回复或 @ 想邀请的群友',year:'你先发句拜年话'}
      const transcript=current?(state.proof||[]).filter(x=>x!==mid):[]
      body=h('div',{class:'jd-detail'},h('div',{class:'jd-display'},face(h,select,c.anchor&&safe(mid)?name(mid):'',result?souvenir(state):null)),
        h('div',{class:'jd-rules'},
          result&&h('h3',null,state.title),
          mid&&quote(mid,c.anchor?'原话':'开场'),
          current&&roster(),
          h('strong',{class:'jd-next'},current?hint().line:starters[select]),
          !result&&h('p',null,c.detail),
          transcript.length>0&&h('div',{class:'jd-transcript'},transcript.map(mid=>quote(mid,mid===state.chosen?(state.id==='hell'?'决胜票':state.id==='pact'?'回应':'入选'):''))),
          h('div',{class:'jd-commit'},
            available&&btn('打出这张',()=>post('pick',select),'jd-primary',{'data-pick':select}),
            available&&btn('再看看',()=>page('offer'),'jd-action'),
            (isLive||result)&&btn(result?'回到群聊':'去接话',()=>{close();minimized=false;render()},'jd-primary'),
            result&&canSave(state)&&btn('保存纪念卡',saveCard,'jd-action',{title:'在本机合成本局头像和台词，保存为 PNG'}),
            (isLive||result)&&endButton(),
            !current&&!available&&btn('回到图鉴',()=>page('book'),'jd-action'))))
    }
    const head=h('header',{class:'jd-top'},back||logo(),h('h2',null,title),h('span',{class:'jd-space'}),
      book&&offering&&btn('回到选牌',()=>page('offer'),'jd-sub'),
      !offering&&current&&btn('全部玩法',()=>page('book'),'jd-sub'),
      btn('×',close,'jd-close',{'aria-label':'关闭神临窗口'}))
    const pos=shell.querySelector('.jd-scroll')?.scrollTop||0
    const main=h('div',{class:'jd-scroll'},body)
    shell.replaceChildren(h('div',{class:'jd-box'},head,main,warning&&h('p',{role:'alert',class:'jd-warn'},warning)))
    if(!focus)main.scrollTop=pos
    if(focus&&shell.open)head.querySelector('.jd-close')?.focus({preventScroll:true})
  }
  function endButton(){
    return state.stop&&btn(stopAsk?'确认结束':'结束本局',()=>{
      if(stopAsk)void post('stop')
      else{stopAsk=true;drawDialog(false)}
    },'jd-sub jd-end')
  }
  function actions(list){
    if(!list.length)return null
    return h('div',{class:'jd-actions'},list.map(({label,mid,text,image:upload})=>btn(label,()=>{
      if(!valid())return
      if(upload){image();return}
      const ref=mid?safe(mid):null
      if(mid&&!ref){toast('这条消息暂时不可见，请刷新群聊','info');return}
      prepare(text,ref)
    },'jd-action',{title:upload?'选择图片':'填入输入框，确认后自己发送'})))
  }
  function manualOffer(){
    if(!valid())return
    minimized=false;expanded=false;render();page('offer')
  }
  function render(){
    if(!valid())return
    const stick=bottom()&&list.isConnected
    const s=state,offer=s.phase==='offer',result=s.phase==='result',idle=s.phase==='idle'
    call?.classList.toggle('jd-ready',!idle)
    bar.hidden=idle
    bar.classList.toggle('jd-fold',minimized)
    bar.classList.toggle('jd-expanded',offer&&expanded&&!minimized)
    if(idle)bar.replaceChildren()
    else{
      const toggle=btn(minimized?'展开':'收起',()=>{minimized=!minimized;render()},'jd-sub',{'aria-expanded':String(!minimized)})
      let content
      if(offer){
        const show=expanded&&!minimized
        const deck=show?h('div',{class:'jd-offers'},s.options.map(id=>faceButton(id))):null
        content=h('div',{class:'jd-inlay'},
          h('div',{class:'jd-row'},show?logo():span('jd-fan',s.options.map(id=>picture(h,id))),
            btn(s.previous?'欠条追来了':s.auto?'随机神临！':'随机神临',manualOffer,'jd-label'),
            !minimized&&span('jd-lead',s.source?'接 '+name(s.source)+' 的话':'全群三选一'),
            span('jd-space'),btn('看牌',manualOffer,'jd-primary'),toggle),
          show&&quote(s.source),deck)
      }else{
        const {line,choices}=hint()
        const inspect=()=>page('detail',s.id)
        const text=result?s.title:cards[s.id].title
        content=h('div',{class:'jd-inlay'},
          h('div',{class:'jd-row'},btn([picture(h,s.id),span('jd-headline',text)],inspect,'jd-label'),
            !minimized&&span('jd-cast',s.actors.map(({mid})=>person(mid,22))),span('jd-space'),
            !minimized&&btn(result?'看结果':'玩法',inspect,'jd-sub'),toggle),
          !minimized&&h('div',{class:'jd-prompt'},h('span',{class:'jd-instruction','aria-live':'polite'},line),
            result?btn('再来一局',()=>post('summon'),'jd-action'):actions(choices)),
          !minimized&&!result&&s.source&&['copy','accuse','witness','caption','imitate','guess','greet','sing'].includes(s.step)&&quote(s.source,'原话'))
      }
      bar.replaceChildren(content)
    }
    decorate()
    if(stick&&bottomAllowed())scroll()
  }
  function bottomAllowed(){return !busy()&&list.isConnected&&list.getClientRects().length>0}
  function strip(node){
    node.removeAttribute('data-divine')
    node.querySelectorAll('.jd-stamp,.jd-mask').forEach(el=>el.remove())
    decorated.delete(node)
  }
  function decorate(){
    const map=new Map((state.fx||[]).map(f=>[f.mid,f]))
    for(const node of decorated){
      const f=map.get(Number(node.dataset.msg))
      if(!node.isConnected||!f||node.classList.contains('gone')||!node.querySelector('.jd-stamp')||node.dataset.divine!==f.skin)strip(node)
    }
    for(const f of map.values()){
      const node=list.querySelector('.cm-msg[data-msg="'+f.mid+'"]')
      if(!node||node.classList.contains('gone')||decorated.has(node))continue
      const side=node.querySelector('.cm-side'),main=node.querySelector('.cm-main')
      if(!main||!side)continue
      const target=f.target&&safe(f.target)
      if(f.target&&!target)continue
      const label=f.skin==='call'&&target?'@'+name(f.target):f.skin==='mask'?'扮演 '+name(f.target):f.label||cards[state.id].title
      const stamp=span('jd-stamp',label)
      stamp.title='神临效果 · '+cards[state.id].title
      const head=main.querySelector('.cm-head')
      if(head)head.append(stamp)
      else main.prepend(stamp)
      if(f.skin==='mask'&&target)side.append(span('jd-mask',person(f.target,33)))
      node.dataset.divine=f.skin
      decorated.add(node)
    }
  }
  const repaint=new MutationObserver(()=>{
    if(valid()&&state.fx?.length)decorate()
  })
  repaint.observe(list,{childList:true,subtree:true})
  function install(s,manual=false){
    if(!valid()||!['idle','offer','play','result'].includes(s?.phase))return
    if(s.phase!=='idle'){
      expires=Date.now()+s.remaining*1000
      clearTimeout(expiresTimer)
      expiresTimer=setTimeout(()=>{if(valid()&&expires<=Date.now()+50)install({phase:'idle'})},s.remaining*1000+10)
    }else clearTimeout(expiresTimer)
    if(!manual&&state.phase===s.phase&&s.rev===state.rev&&s.token===state.token&&state.hidden===s.hidden)return
    const fresh=s.token!==state.token, phase=s.phase!==state.phase, earlier=state
    if(fresh||phase){
      if(shell.open&&!(manual&&s.phase==='offer'))close()
      minimized=false;stopAsk=false
      expanded=!manual&&s.phase==='offer'&&!busy()&&bottom()
    }
    if(fresh||s.phase==='idle')memo.clear()
    state=s
    if(s.phase==='idle')close()
    if(earlier.phase==='offer'&&s.phase==='play'&&!manual)minimized=false
    render()
    if(manual&&s.phase==='offer')manualOffer()
    else if(shell.open)drawDialog(false)
    void fill(s)
  }
  function schedule(){
    clearTimeout(timer)
    if(!valid())return
    const delay=state.phase==='offer'?3200:state.phase==='play'?6800:12000
    timer=setTimeout(()=>void read(),delay+Math.random()*700)
  }
  async function read(){
    if(!valid())return
    if(posting||reading){rerun=true;return}
    if(!list.isConnected||compose.ownerDocument.hidden||!compose.getClientRects().length){schedule();return}
    reading=true;lastRead=Date.now()
    const stamp=epoch
    try{
      const s=await api(endpoint,{signal,cache:'no-store'})
      if(stamp===epoch&&valid())install(s)
    }catch(e){
      if(valid()&&[401,403,404].includes(e.status))install({phase:'idle'})
    }finally{
      reading=false
      schedule()
      if(rerun&&!posting){rerun=false;changed()}
    }
  }
  function changed(){
    if(!valid()||changeTimer)return
    const wait=state.phase==='idle'?3200:300
    changeTimer=setTimeout(()=>{changeTimer=0;void read()},Math.max(80,lastRead+wait-Date.now()))
  }
  async function post(op,id){
    if(!valid()||posting)return
    posting=true;epoch++;warning=''
    const token=state.token
    try{
      const body=op==='summon'?{do:op,mid:reply()?.id||0}:{do:op,token,id}
      const data=await api(endpoint,{signal,method:'POST',body})
      if(!valid())return
      install(data,true)
      if(op==='summon'&&body.mid&&reply()?.id===body.mid&&!busy())releaseReply()
    }catch(e){
      if(!valid())return
      if(e.status===409&&op==='summon'){
        const latest=await api(endpoint,{signal,cache:'no-store'}).catch(()=>null)
        if(latest&&latest.phase!=='idle'&&latest.phase!=='result'&&valid()){
          install(latest,true)
          if(latest.phase==='play')page('detail',latest.id)
          return
        }
      }
      warning=e.message||'暂时没连上，请再试一次'
      if(shell.open)drawDialog(false)
      else toast(warning,'info')
      rerun=true
    }finally{
      posting=false
      schedule()
      if(rerun){rerun=false;void read()}
    }
  }
  async function open(){
    if(!valid()||posting)return
    if(state.phase==='idle'||expires<=Date.now()){
      if(state.hidden){toast('这轮从你入群前的消息开始，请等下轮','info');return}
      await post('summon')
      if(valid()&&state.phase==='offer'&&!shell.open)manualOffer()
    }else if(state.phase==='offer')manualOffer()
    else{minimized=false;render();page('detail',state.id)}
  }
  const visible=()=>{if(!compose.ownerDocument.hidden)void read()}
  doc.addEventListener('visibilitychange',visible,{signal})
  queueMicrotask(()=>void read())
  return {open,changed,destroy(){
    lifetime.abort();clearTimeout(timer);clearTimeout(changeTimer);clearTimeout(expiresTimer)
    repaint.disconnect();decorated.forEach(strip);memo.clear();close();bar.remove();call?.classList.remove('jd-ready')
  }}
}
