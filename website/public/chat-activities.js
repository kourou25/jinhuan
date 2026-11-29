const LABEL={polls:'投票',rollcalls:'接龙'}
const localDate=(seconds)=>new Date(seconds*1000).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})
const isoLocal=(d)=>new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)
export function createChatActivities({pane,chat,scroller,openers,group,h,icon,api,toast,confirm,onSent}) {
  const win=pane.ownerDocument.defaultView
  const content=h('div',{class:'gr-current ca-body'}), head=h('strong',null)
  const collapse=h('button',{class:'gr-tool',type:'button',title:'收起侧栏','aria-label':'收起侧栏',onclick:()=>close(true)},icon('close'))
  const panel=h('section',{class:'gr-panel ca-panel',hidden:true,onkeydown:e=>{if(e.key==='Escape'){e.preventDefault();close(true)}}},h('header',{class:'gr-head'},head,h('span',{class:'grow'}),collapse),content)
  const gutter=h('div',{class:'gr-divider ca-gap','aria-hidden':'true',hidden:true})
  pane.append(gutter,panel)
  let kind='',timer=0,version=0,closedByUser=false,dead=false,prior=null
  const button=(label,fn,primary=false)=>h('button',{type:'button',class:'btn '+(primary?'btn-primary':'btn-ghost')+' sm',onclick:fn},label)
  function layout() {
    if(!kind)return
    const wide=pane.clientWidth>=720
    if(!wide&&!chat.inert)prior=scroller.scrollTop
    if(wide&&chat.inert&&prior!==null){chat.inert=false;scroller.scrollTop=prior;prior=null}
    chat.inert=!wide
    pane.classList.add('gr-open','ca-open');pane.classList.toggle('gr-wide',wide)
    pane.style.setProperty('--guess-w',Math.min(420,Math.max(320,pane.clientWidth-320))+'px')
    panel.hidden=false;gutter.hidden=!wide
  }
  const observer=new ResizeObserver(layout);observer.observe(pane)
  function close(focus=false) {
    if(!kind)return
    const opener=openers[kind]
    kind='';closedByUser=focus;version++;clearTimeout(timer)
    pane.classList.remove('gr-open','gr-wide','ca-open');pane.style.removeProperty('--guess-w');chat.inert=false
    panel.hidden=gutter.hidden=true;content.replaceChildren();opener.setAttribute('aria-expanded','false')
    if(prior!==null){scroller.scrollTop=prior;prior=null}
    if(focus)opener.focus({preventScroll:true})
  }
  const replace=rev=>!dead&&kind&&version===rev
  const err=(rev,e,again)=>{if(replace(rev))content.replaceChildren(h('p',{role:'alert'},e.message),button('重试',again))}
  const loading=()=>content.replaceChildren(h('p',{class:'muted',role:'status'},'正在加载…'))
  function setKind(next) {
    if(kind&&kind!==next) close()
    kind=next;closedByUser=false
    openers[kind].setAttribute('aria-expanded','true');head.textContent='群'+LABEL[kind];panel.setAttribute('aria-label',head.textContent);layout()
  }
  function open(next,mid) {
    if(dead)return
    if(!mid&&kind===next){close(true);return}
    setKind(next)
    if(mid)detail(mid)
    else list()
    collapse.focus({preventScroll:true})
  }
  async function list() {
    const rev=++version;clearTimeout(timer);loading()
    try {
      const d=await api(`/chat/groups/${group.id}/activities?kind=${kind}`)
      if(!replace(rev))return
      content.replaceChildren(h('div',{class:'ca-actions'},button('刷新',list),!d.rollcall_in_progress&&button('发起'+LABEL[kind],()=>create(d.anonymous_only),true)),
        d.rollcall_in_progress&&h('p',{class:'muted'},'每个群同一时间只能有一个接龙，等当前接龙结束后可发起新的。'),d.items.length?h('ul',{class:'ca-list'},d.items.map(x=>h('li',null,button(x.title,()=>detail(x.id)),h('small',{class:'muted'},x.closed?'已结束':x.ends_at?'截止 '+localDate(x.ends_at):'进行中')))):h('p',{class:'muted'},'这个群还没有'+LABEL[kind]))
    } catch(e){err(rev,e,list)}
  }
  function create(anonymousOnly) {
    ++version;clearTimeout(timer)
    const poll=kind==='polls', request=crypto.randomUUID(), title=h('input',{class:'input',required:true,maxlength:120,placeholder:poll?'例如：下次活动安排在哪天':'例如：周六活动报名'})
    const deadline=h('input',{class:'input',type:'datetime-local',required:poll,value:isoLocal(new Date(Date.now()+(poll?10:60)*60000))})
    const count=h('input',{class:'input',type:'number',min:1,max:10000,step:1,placeholder:'留空不限'})
    const mode=h('select',{class:'input','aria-label':'投票身份'},h('option',{value:'anonymous'},'匿名投票'),!anonymousOnly&&h('option',{value:'named'},'实名投票'))
    const fields=h('div',{class:'ca-options'}), status=h('p',{class:'muted',role:'status'})
    const send=h('button',{type:'submit',class:'btn btn-primary sm'},'发布'+LABEL[kind])
    const field=(label,input)=>h('label',{class:'ca-field'},label,input)
    const options=[]
    function drawOptions(){fields.replaceChildren(...options.map((x,i)=>h('div',{class:'ca-option-input'},field('选项 '+(i+1),x),options.length>2&&button('移除',()=>{options.splice(i,1);drawOptions()}))),...(options.length<10?[button('添加选项',()=>addOption(true))]:[]))}
    function addOption(focus){const input=h('input',{class:'input',maxlength:60,required:true});options.push(input);drawOptions();if(focus)input.focus()}
    if(poll){addOption();addOption()}
    const form=h('form',{class:'ca-form',onsubmit:async e=>{
      e.preventDefault();if(send.disabled)return
      send.disabled=true;status.textContent='正在发布…'
      const rev=version,k=kind,ends_at=deadline.value?Math.floor(new Date(deadline.value).getTime()/1000):null
      try {
        const d=await api(`/chat/groups/${group.id}/${k}`,{method:'POST',body:poll?{request_id:request,question:title.value,options:options.map(x=>x.value),anonymous:mode.value==='anonymous',ends_at}:{request_id:request,topic:title.value,capacity:count.value?Number(count.value):null,ends_at}})
        onSent?.();if(replace(rev))detail(d.message_id)
      }catch(e){status.textContent=e.message}
      finally{send.disabled=false}
    }},h('div',{class:'ca-actions'},button('返回列表',list)),field(poll?'投票命题':'接龙主题',title),poll&&fields,field(poll?'投票截止时间':'接龙截止时间（可留空）',deadline),
      poll?field('投票方式',mode):field('人数上限（可留空）',count),poll&&h('p',{class:'muted'},anonymousOnly?'这个群使用匿名投票。结果只显示票数。':'发布后会在本群发一条公告，每位群成员收到一条站内待办。'),
      h('div',{class:'ca-actions'},send),status)
    content.replaceChildren(form);title.focus()
  }
  async function detail(id,offset=0,{quiet=false,selected=null,note='',editing=false}={}) {
    const rev=++version,k=kind,url=`/chat/${k}/${id}`
    clearTimeout(timer);if(!quiet)loading()
    try {
      const d=await api(url+(offset?'?offset='+offset:''))
      if(!replace(rev))return
      const poll=k==='polls',status=h('p',{class:'muted',role:'status'}),actions=h('div',{class:'ca-actions'}),stats=h('div',{class:'ca-meta'})
      const contentNodes=[h('div',{class:'ca-actions'},button('返回列表',list),button('刷新',()=>detail(id,offset,{quiet:true,selected,note,editing}))),
        h('h3',null,poll?d.question:d.topic),stats]
      let pending=false
      const change=async(path,method,body,after={})=>{
        if(pending||!replace(rev))return
        pending=true;clearTimeout(timer);actions.querySelectorAll('button').forEach(el=>el.disabled=true)
        try{await api(url+path,{method,...(body?{body}:{})});if(replace(rev))await detail(id,after.offset??offset,{quiet:true})}
        catch(e){if(replace(rev)){status.textContent=e.message;actions.querySelectorAll('button').forEach(el=>el.disabled=false)}}
        finally{pending=false}
      }
      const cutoff=d.ends_at?'截止 '+localDate(d.ends_at):'无截止时间'
      stats.append(h('span',null,d.closed?(d.ended_early?'已提前结束':'已结束'):'进行中'),h('span',null,cutoff))
      if(poll){
        const show=d.options.some(x=>x.count!==undefined),total=d.options.reduce((n,x)=>n+(x.count||0),0)
        const opts=h('div',{class:'ca-options',role:'group','aria-label':'投票选项'})
        stats.append(h('span',null,d.anonymous?'匿名投票':'实名投票'))
        if(d.kind==='autumn_tag')contentNodes.push(h('p',{class:'muted'},({approved:'审核通过',rejected:'审核未通过',deleted:'标签已撤回或删除'})[d.tag_state]||'十分钟后结算：至少四票赞成，且赞成多于反对。'))
        if(show)stats.append(h('span',null,`${total} 票`))
        if(d.can_vote||(editing&&d.can_change_vote)){
          const revising=editing&&d.can_change_vote
          const vote=button(revising?'保存改票':'确认投票',()=>change('/vote',revising?'PATCH':'POST',{choice:selected}),true)
          const canSave=()=>selected!==null&&(!revising||selected!==d.my_vote)
          vote.disabled=!canSave()
          opts.append(...d.options.map((x,i)=>h('label',{class:'ca-choice'},h('input',{type:'radio',name:'chat-poll-'+id,checked:i===selected,onchange:()=>{selected=i;vote.disabled=!canSave()}}),x.name)))
          actions.append(vote)
          if(revising)actions.append(button('保留原票',()=>detail(id,offset,{quiet:true})))
        }else if(show){
          opts.append(...d.options.map((x,i)=>h('div',{class:'ca-result'},h('div',null,h('strong',null,x.name,i===d.my_vote?' · 你的选择':''),h('span',null,`${x.count} 票`)),
            h('progress',{value:x.count,max:total||1,'aria-label':x.name+'票数'}),x.voters?.length&&h('small',{class:'muted'},x.voters.map(v=>v.name===v.username?v.name:`${v.name} (@${v.username})`).join('、')))))
          if(d.can_change_vote)actions.append(button('修改投票（仅一次）',()=>detail(id,offset,{quiet:true,editing:true,selected:d.my_vote})))
        }else contentNodes.push(h('p',{class:'muted'},d.kind==='autumn_tag'?'申请人及不在参与名单内的群友不能投票，结束后可看结果。':'你不在参与名单中，投票结束后可看结果。'))
        contentNodes.push(opts)
      }else{
        stats.append(h('span',null,`${d.count}${d.capacity===null?'':' / '+d.capacity} 人`))
        if(d.my_order)stats.append(h('span',null,`你是第 ${d.my_order} 位`))
        const rows=h('ol',{class:'ca-list ca-rollcall-list',start:offset+1},d.entries.map(x=>h('li',{class:x.mine?'mine':null},h('b',{'aria-hidden':'true'},String(x.position).padStart(2,'0')),h('span',null,h('strong',null,x.name,x.mine?'（你）':''),x.text&&h('small',null,x.text)))))
        contentNodes.push(h('div',{class:'ca-rollcall-motion','data-count':d.count},d.entries.length?rows:h('p',{class:'muted'},'当前这页还没有接龙。')))
        if(d.prev!==null||d.next!==null)contentNodes.push(h('div',{class:'ca-actions'},d.prev!==null&&button('上一页',()=>detail(id,d.prev)),d.next!==null&&button('下一页',()=>detail(id,d.next))))
        if(d.can_join){
          const input=h('input',{class:'input',maxlength:100,placeholder:'接龙内容（选填）',value:note,oninput:e=>{note=e.target.value}})
          contentNodes.push(h('label',{class:'ca-field'},'接龙内容（会带上你的群内名字）',input))
          actions.append(button('加入接龙',()=>change('/join','POST',{text:input.value},{offset:0}),true))
        }else if(d.can_leave)actions.append(button('取消我的接龙',async()=>{if(await confirm('取消你的接龙？未结束且有空位时，可以重新加入。'))change('/join','DELETE',null,{offset:0})}))
        else if(!d.closed)contentNodes.push(h('p',{class:'muted'},'人数已满'))
      }
      if(d.can_end)actions.append(button('提前结束'+LABEL[k],async()=>{if(await confirm('提前结束后，群友将无法继续参与。确认结束？'))change('/end','POST')}))
      const oldCount=content.querySelector('.ca-rollcall-motion')?.dataset.count
      content.replaceChildren(...contentNodes,actions,status)
      if(!poll&&oldCount!==undefined&&Number(oldCount)<d.count){const slot=content.querySelector('.ca-rollcall-motion');slot.classList.add('ca-new-entry');slot.dispatchEvent(new CustomEvent('chat-rollcall-entry',{bubbles:true,detail:{count:d.count}}))}
      if(!d.closed){
        const wait=d.ends_at?Math.max(300,Math.min(15000,d.ends_at*1000-Date.now()+300)):15000
        const tick=()=>{
          if(!replace(rev)||pending||closedByUser)return
          if((!d.ends_at||Date.now()<d.ends_at*1000)&&content.contains(pane.ownerDocument.activeElement)){timer=setTimeout(tick,wait);return}
          detail(id,offset,{quiet:true,selected,note,editing})
        }
        timer=setTimeout(tick,wait)
      }
    } catch(e){err(rev,e,()=>detail(id,offset))}
  }
  return {open,close,destroy(){close();dead=true;observer.disconnect();panel.remove();gutter.remove()}}
}
