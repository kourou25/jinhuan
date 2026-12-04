// 分类切换只隐藏面板，保留输入、异步状态与事件；搜索只使用显式功能目录。
export function settingsSections({h,sections,label='设置分类',initial,onSelect}){
 const id='settings-'+crypto.randomUUID(),panels=new Map(),buttons=new Map()
 let selected=initial||sections[0]?.id
 const available=s=>s.available?.()!==false
 const search=h('input',{type:'search',class:'input settings-search','aria-label':'查找设置项',placeholder:'查找设置项',autocomplete:'off'})
 const status=h('p',{class:'settings-search-empty',role:'status',hidden:true})
 const nav=h('nav',{class:'settings-category-nav','aria-label':label})
 const body=h('div',{class:'settings-category-body'})
 const element=h('div',{class:'settings-categories'},search,nav,status,body)
 function refresh(){
  const eligible=sections.filter(available)
  if(!eligible.some(s=>s.id===selected))selected=eligible[0]?.id
  const query=search.value.trim().toLocaleLowerCase()
  const matches=eligible.filter(s=>!query||`${s.label} ${s.keywords||''}`.toLocaleLowerCase().includes(query))
  const matchedIds=new Set(matches.map(s=>s.id))
  const showSelected=matchedIds.has(selected)
  for(const s of sections){
   const button=buttons.get(s.id)
   button.hidden=!matchedIds.has(s.id)
   button.setAttribute('aria-pressed',String(s.id===selected))
   panels.get(s.id).hidden=!showSelected||s.id!==selected
  }
  nav.hidden=!matches.length
  body.hidden=!showSelected
  status.hidden=!query&&matches.length>0
  status.textContent=matches.length
   ? `找到 ${matches.length} 个匹配分类，选择分类查看设置。`
   : '没有匹配的设置项，请换个关键词。'
  return matches
 }
 function select(key){if(!sections.some(s=>s.id===key&&available(s)))return;selected=key;search.value='';refresh();onSelect?.(key)}
 for(const s of sections){
  const button=h('button',{type:'button',id:id+'-'+s.id,class:'settings-category-button','aria-controls':id+'-panel-'+s.id,onclick:()=>select(s.id)},s.label)
  const panel=h('section',{id:id+'-panel-'+s.id,class:'settings-category-panel','aria-labelledby':button.id},h('h3',null,s.label),...s.nodes)
  buttons.set(s.id,button);panels.set(s.id,panel);nav.append(button);body.append(panel)
 }
 search.addEventListener('input',refresh)
 search.addEventListener('keydown',e=>{
  if(e.key!=='Enter'||e.isComposing)return
  e.preventDefault()
  if(!search.value.trim())return
  const [first]=refresh()
  if(!first)return
  select(first.id)
  buttons.get(first.id).focus()
 })
 // 原生校验会连续触发 invalid，展开第一个无效字段所在的分类后，留给浏览器聚焦。
 let revealingInvalid=false
 element.addEventListener('invalid',e=>{
  if(revealingInvalid)return
  const section=sections.find(s=>available(s)&&panels.get(s.id).contains(e.target))
  if(!section)return
  revealingInvalid=true
  setTimeout(()=>{revealingInvalid=false},0)
  select(section.id)
 },true)
 refresh()
 return {element,refresh,select}
}
