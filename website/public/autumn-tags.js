export function createAutumnTagPicker({h,api,toast,confirm,initial=[],visible=true}) {
  const selected=new Set(initial.map(x=>typeof x==='string'?x:x.id))
  const title=h('strong',null,'秋叶细分标签')
  const tags=h('div',{class:'tag-pick','aria-label':'秋叶细分标签'})
  const mine=h('div',{class:'autumn-tag-mine'})
  const status=h('p',{class:'muted sm',role:'status'})
  const name=h('input',{class:'input',maxlength:48,placeholder:'输入标签名称','aria-label':'新的细分标签'})
  const submit=h('button',{class:'btn btn-primary sm',type:'button',onclick:apply},'提交群审核')
  const info=h('p',{class:'muted sm'},'「天上人间」投票审核，十分钟后结算。至少四票赞成，且赞成多于反对即可通过。')
  const menu=h('details',null,h('summary',null,'申请或管理我的标签'),info,h('div',{class:'autumn-tag-apply'},name,submit),mine)
  const el=h('section',{class:'autumn-tag-picker',hidden:!visible},title,tags,menu,status)
  let loaded=false,busy=false,seq=0
  name.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();apply()}})
  async function refresh() {
    const revision=++seq
    try {
      const d=await api('/autumn/tags')
      if(revision!==seq)return
      loaded=true;status.textContent=''
      const known=new Set(d.tags.map(x=>x.id))
      for(const id of selected)if(!known.has(id))selected.delete(id)
      const render=()=>tags.replaceChildren(...d.tags.map(x=>h('button',{
        class:'chip'+(selected.has(x.id)?' on':''),type:'button','aria-pressed':String(selected.has(x.id)),onclick:()=>{
          if(selected.has(x.id))selected.delete(x.id)
          else if(selected.size<12)selected.add(x.id)
          else return toast('最多选择 12 个细分标签','err')
          render();tags.children[[...d.tags].findIndex(t=>t.id===x.id)]?.focus()
        }},x.name)))
      render()
      mine.replaceChildren(...d.mine.map(t=>h('div',null,h('span',null,t.name,' · ',t.state==='pending'?'审核中':t.state==='approved'?'已通过':'未通过'),t.state!=='rejected'&&h('button',{type:'button',class:'btn btn-ghost sm',onclick:async e=>{
        const pending=t.state==='pending',button=e.currentTarget
        if(!await confirm(pending?`撤回「${t.name}」的审核？`:`删除「${t.name}」？已有帖子会保留，但不会再显示此标签。`))return
        button.disabled=true
        try{await api(`/autumn/tags/${t.id}`,{method:'DELETE'});selected.delete(t.id);await refresh()}
        catch(err){toast(err.message,'err');button.disabled=false}
      }},t.state==='pending'?'撤回':'删除'))),h('button',{type:'button',class:'btn btn-ghost sm',onclick:refresh},'刷新审核状态'))
    } catch(e) {
      if(revision===seq){status.replaceChildren(document.createTextNode(e.message+' '),h('button',{type:'button',class:'btn btn-ghost sm',onclick:refresh},'重试'))}
    }
  }
  async function apply() {
    if(busy||!name.value.trim())return
    busy=submit.disabled=true
    try{await api('/autumn/tags',{method:'POST',body:{name:name.value}});name.value='';await refresh();toast('已发往「天上人间」审核','ok')}
    catch(e){toast(e.message,'err')}
    finally{busy=submit.disabled=false}
  }
  if(visible)refresh()
  return {el,value:()=>el.hidden?[]:[...selected],show(on){const was=el.hidden;el.hidden=!on;if(on&&was&&!loaded)refresh()}}
}
