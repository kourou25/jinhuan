import {bilibiliLink,bilibiliLinks,socialLinks,canSocialPost,socialCaption,webPreviewLinks,dropLinks,DROP_ORIGIN} from './social-links.js?v=ebf3adea'

function bilibiliChatCards(message, { h, api, onRemoval }, available) {
  return bilibiliLinks(message.body || '').slice(0, available).map((link, index) => {
    const frame = playerUrl => h('iframe', {
      src: playerUrl,
      title: '哔哩哔哩视频播放器',
      loading: 'lazy',
      allowfullscreen: true,
      referrerpolicy: 'no-referrer',
      sandbox: 'allow-scripts allow-same-origin allow-presentation',
    })
    // 固定 16:9 的框：读取短链、加载播放器前后高度不变，消息列表不跳
    const area = h('div', { class: 'cm-social-area cm-bili-area' })
    const card = h('section', { class: 'cm-social', 'aria-label': '哔哩哔哩视频预览' }, area)
    let observer, abort
    if (link.playerUrl) {
      area.append(frame(link.playerUrl))
    } else {
      const status = h('p', { class: 'cm-social-status', role: 'status' }, '正在读取 B 站视频…')
      area.append(status)
      const IO = card.ownerDocument.defaultView.IntersectionObserver || IntersectionObserver
      observer = new IO(async entries => {
        if (!entries.some(entry => entry.isIntersecting)) return
        observer.disconnect()
        abort = new AbortController()
        try {
          const data = await api(`/chat/messages/${message.id}/preview/bilibili?index=${index}`, { signal: abort.signal })
          const resolved = data.embed?.provider === 'bilibili' ? bilibiliLink(data.embed.url) : null
          if (!resolved?.playerUrl) throw new Error('B 站短链不可用')
          if (!abort.signal.aborted && card.isConnected) area.replaceChildren(frame(resolved.playerUrl))
        } catch {
          if (!abort.signal.aborted) status.textContent = '暂时无法预览，仍可打开原链接。'
        }
      }, { rootMargin: '100px' })
      observer.observe(card)
    }
    onRemoval(card, () => { observer?.disconnect(); abort?.abort(); area.replaceChildren() })
    return card
  })
}

// 点击后先核对消息，嵌入页再按需申请一次短时凭证。外部文件始终留在跨源框架内。
function dropCards(message, { h, api, onRemoval }, available) {
  return dropLinks(message.body || '').slice(0, available).map((link, index) => {
    const card = h('section', { class: 'cm-social cm-drop', 'aria-label': '寄存柜文件' })
    const status = h('p', { class: 'cm-social-status', role: 'status' })
    const button = h('button', { type: 'button', class: 'btn btn-primary sm', 'aria-expanded': 'false', onclick: toggle }, '点开预览')
    const fallback = h('a', { href: link.url, target: '_blank', rel: 'noopener noreferrer', referrerpolicy: 'no-referrer' },
      '在 ' + new URL(DROP_ORIGIN).host + ' 打开 ↗')
    card.append(h('div', { class: 'cm-drop-head' },
      h('div', { class: 'cm-drop-copy' }, h('strong', {}, '寄存柜文件'), fallback), button), status)

    let controller, frame, timer
    function close(text = '') {
      clearTimeout(timer)
      controller?.abort()
      controller = null
      frame?.remove()
      frame = null
      card.classList.remove('is-open')
      button.textContent = '点开预览'
      button.setAttribute('aria-expanded', 'false')
      status.textContent = text
    }
    async function toggle() {
      if (controller) return close()
      const view = card.ownerDocument.defaultView
      if (!view || view.location.origin === DROP_ORIGIN) return close('请在寄存柜打开文件')
      controller = new AbortController()
      const { signal } = controller
      const current = () => !signal.aborted && card.isConnected
      const path = `/chat/messages/${message.id}/preview/drop?index=${index}&file=${encodeURIComponent(link.id)}`
      const failed = error => {
        if (!current()) return
        if ([400, 403, 404, 409].includes(error.status)) {
          fallback.hidden = true
          return close('消息已变化或无权查看，请刷新消息')
        }
        close(fallback.hidden ? '无法确认访问权限，请稍后重试' : '预览暂不可用，可在寄存柜打开')
      }
      button.textContent = '取消'
      status.textContent = '正在检查文件…'
      timer = setTimeout(() => close('预览超时，请稍后重试'), 15000)
      try {
        const check = await api(path + '&check=1', { signal, cache: 'no-store' })
        if (!current()) return
        if (check.file !== link.id) return failed({ status: 409 })
        fallback.hidden = false
        let requested = false
        const receive = async event => {
          if (!current() || !frame?.isConnected || event.source !== frame.contentWindow ||
              event.origin !== DROP_ORIGIN || event.data?.file !== link.id) return
          if (event.data.type === 'drop:login') return close('请在寄存柜登录后查看')
          if (event.data.type !== 'drop:need-token' || requested) return
          requested = true
          try {
            const { file, token } = await api(path, { signal, cache: 'no-store' })
            if (!current() || !frame?.isConnected || event.source !== frame.contentWindow) return
            if (file !== link.id) return failed({ status: 409 })
            if (typeof token !== 'string' || !token) return failed({})
            event.source.postMessage({ type: 'drop:token', file, token }, DROP_ORIGIN)
            clearTimeout(timer)
            status.textContent = ''
          } catch (error) { failed(error) }
        }
        view.addEventListener('message', receive, { signal })
        // 保留对方的真实来源以校验 postMessage，禁止弹窗、顶层跳转和全屏。
        frame = h('iframe', {
          title: '寄存柜文件预览', sandbox: 'allow-scripts allow-same-origin',
          referrerpolicy: 'no-referrer', credentialless: true,
          src: link.embedUrl + '?theme=' + (card.ownerDocument.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'),
        })
        status.textContent = '正在加载外部预览…'
        button.textContent = '收起预览'
        button.setAttribute('aria-expanded', 'true')
        card.classList.add('is-open')
        card.append(frame)
      } catch (error) { failed(error) }
    }
    onRemoval(card, () => close())
    return card
  })
}

function webLinkCards(message, { h, api, onRemoval, imageLink }, available) {
  const directImage = imageLink ? new URL(imageLink, location.origin) : null
  if (directImage) directImage.hash = ''
  return webPreviewLinks(message.body || '', location.hostname).map((link,index)=>({link,index}))
    .filter(({link})=>link.url!==directImage?.href).slice(0,available).map(({link,index})=>{
    const source=h('span',{class:'cm-link-summary-source'},link.host)
    const title=h('strong',{class:'cm-link-summary-title'},link.host)
    const description=h('span',{class:'cm-link-summary-description',hidden:true})
    const card=h('a',{class:'cm-social cm-link-summary',href:link.url,target:'_blank',rel:'noopener noreferrer'},
      h('span',{class:'cm-link-summary-content'},source,title,description))
    const abort=new AbortController()
    const IO=card.ownerDocument.defaultView.IntersectionObserver || IntersectionObserver
    const observer=new IO(async entries=>{
      if(!entries.some(entry=>entry.isIntersecting))return
      observer.disconnect()
      try{
        const data=await api(`/chat/messages/${message.id}/preview/link?index=${index}`,{signal:abort.signal})
        if(!abort.signal.aborted && card.isConnected){
          title.textContent=data.title||link.host
          description.textContent=data.description||''
          description.hidden=!data.description
          const host=data.host||link.host
          source.textContent=[data.siteName,host,data.published].filter(Boolean).filter((item,i,all)=>all.indexOf(item)===i).join(' · ')
          source.title=source.textContent
          const cover=`/api/chat/messages/${message.id}/preview/link/cover?index=${index}`
          if(data.cover===cover){
            const image=h('img',{class:'cm-link-summary-cover',alt:'',decoding:'async',referrerpolicy:'no-referrer'})
            image.addEventListener('load',()=>{if(!abort.signal.aborted&&card.isConnected)card.append(image)},{once:true})
            image.src=cover
          }
        }
      }catch{/* 原链接始终可用。 */}
    },{rootMargin:'100px'})
    observer.observe(card)
    onRemoval(card,()=>{observer.disconnect();abort.abort()})
    return card
  })
}

const scripts=new WeakMap()
function loadScript(doc,provider){
 let cache=scripts.get(doc);if(!cache){cache=new Map();scripts.set(doc,cache)}
 if(cache.has(provider))return cache.get(provider)
 const work=new Promise((resolve,reject)=>{
  const script=doc.createElement('script');script.async=true;script.referrerPolicy='no-referrer'
  script.src=provider==='x'?'https://platform.x.com/widgets.js':'https://www.instagram.com/embed.js'
  const timer=setTimeout(()=>{script.remove();reject(Error('加载超时'))},12000)
  script.onload=()=>{clearTimeout(timer);resolve()};script.onerror=()=>{clearTimeout(timer);script.remove();reject(Error('无法连接原站'))}
  doc.head.append(script)
 }).catch(error=>{cache.delete(provider);throw error})
 cache.set(provider,work);return work
}
export function socialCards(message,{h,api,onRemoval,onPost,onOpenMedia,renderVideo,post=false,imageLink}){
 if(message.redpack||!message.id||message.deleted)return []
 const cards=socialLinks(message.body||'').map((link,index)=>{
  const shell=h('section',{class:'cm-social'+(post?' social-post':''),'aria-label':'分享内容预览'})
  const status=h('p',{class:'cm-social-status',role:'status'},'进入视野后加载内容')
  const origin=h('a',{href:link.url,target:'_blank',rel:'noopener noreferrer',hidden:true},'打开原链接 ↗')
  const area=h('div',{class:'cm-social-area is-pending'})
  let state='idle',version=0,abort,timeout,observer,visibleObserver,disposePlayer=()=>{},busyTries=0,busyTimer
  const clear=()=>{version++;abort?.abort();clearTimeout(timeout);clearTimeout(busyTimer);observer?.disconnect();disposePlayer();disposePlayer=()=>{};area.querySelectorAll('video').forEach(v=>{v.pause();v.removeAttribute('src');v.load()});area.replaceChildren()}
  const retry=h('button',{type:'button',class:'btn sm',hidden:true,onclick:()=>{if(state==='error'){state='idle';return load()}}},'重试加载')
  async function load(){
   if(state!=='idle'||shell.classList.contains('blur'))return
   clear();state='loading';const run=++version;retry.hidden=true;origin.hidden=true;status.textContent='正在加载内容…'
   const current=()=>run===version&&shell.isConnected
   const failed=()=>{if(current()){clear();state='error';area.classList.remove('is-pending');status.textContent='内容暂未加载或原站限制访问';origin.hidden=false;retry.hidden=false}}
   const loaded=()=>{if(current()){clearTimeout(timeout);state='ready';area.classList.remove('is-pending');status.textContent=''}}
   // 短链解析与备用公开端点串行时可能超过15秒；不可在服务端预算内提前销毁播放器。
   timeout=setTimeout(failed,link.provider==='douyin'?35000:20000)
   try{
    const doc=shell.ownerDocument,win=doc.defaultView
    if(['x','douyin','weibo','instagram'].includes(link.provider)){
     abort=new AbortController();const data=await api(post?'/social/preview?share='+encodeURIComponent(link.url):`/chat/messages/${message.id}/preview?index=${index}`,{signal:abort.signal})
     if(!current())return;clearTimeout(timeout)
     area.classList.add('is-summary');area.replaceChildren();const caption=socialCaption(data.description);if(caption)area.append(h('p',{},caption))
     if(data.available&&data.media?.length){
      const mediaBox=h('div',{class:'cm-social-media'})
      const gallery=data.media.map((it,i)=>{const url=post?it.url:`/api/chat/messages/${message.id}/preview/media/${i}?index=${index}`;return {u:it.kind==='video'?(it.poster?(post?it.poster:url+'&poster=1'):null):url,...(it.kind==='video'?{k:'v',v:url}:{}),w:it.width,h:it.height}})
      for(const [i,it]of(data.media||[]).entries()){
       const src=post?it.url:`/api/chat/messages/${message.id}/preview/media/${i}?index=${index}`,poster=it.poster?(post?it.poster:src+'&poster=1'):undefined
       const mediaFailed=()=>{if(current()){state='error';status.textContent='媒体暂未加载，可重试';retry.hidden=false;origin.hidden=false}}
       const picture=it.kind==='image'?h('img',{src,alt:'分享图片 '+(i+1),loading:'lazy',onerror:mediaFailed}):null
       mediaBox.append(it.kind==='video'?(renderVideo?renderVideo({k:'v',v:src,u:poster,w:it.width,h:it.height}):h('video',{src,poster,controls:true,playsinline:true,preload:'metadata',onerror:mediaFailed})):(onOpenMedia?h('button',{type:'button',class:'cm-social-image','aria-label':'查看分享大图',onclick:e=>onOpenMedia(gallery,i,e.currentTarget.ownerDocument)},picture):picture))
      }
      area.append(mediaBox)
      loaded();return
     }
     if(data.embed&&link.provider==='instagram'){area.replaceChildren();area.classList.remove('is-summary');timeout=setTimeout(failed,15000)}else{
     if(data.image){const img=h('img',{src:data.image,alt:'分享封面',loading:'lazy',referrerpolicy:'no-referrer',onerror:e=>e.currentTarget.remove()});area.append(img)}
     if(!data.available&&data.reason==='login'){clear();state='error';area.classList.remove('is-pending');status.textContent=data.description||'原站需要登录才能查看，可以打开原链接。';origin.hidden=false;retry.hidden=true;return}
     if(!data.available){failed();return}
     loaded();if(data.image){origin.hidden=false;status.textContent='原站仅返回封面，未提供可播放媒体'}return
     }
    }
    area.classList.add('is-embed')
    if(link.provider==='tiktok'){
     const frame=doc.createElement('iframe');frame.src=`https://www.tiktok.com/player/v1/${link.id}?autoplay=0&description=0&music_info=0&rel=0`;frame.title='分享视频';frame.allow='fullscreen';frame.referrerPolicy='no-referrer';frame.setAttribute('sandbox','allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox');frame.addEventListener('load',loaded);frame.addEventListener('error',failed)
     const receive=e=>{if(e.source!==frame.contentWindow||e.origin!=='https://www.tiktok.com'||!e.data?.['x-tiktok-player'])return;if(e.data.type==='onPlayerError')failed();else if(e.data.type==='onPlayerReady')loaded()}
     win.addEventListener('message',receive);disposePlayer=()=>win.removeEventListener('message',receive);area.append(frame)
    }else{
     await loadScript(doc,link.provider);if(!current())return
     if(link.provider==='x'){
      if(!win.twttr?.widgets?.createTweet)throw Error('暂不可用')
      const result=await win.twttr.widgets.createTweet(link.id,area,{theme:doc.documentElement.dataset.theme==='dark'?'dark':'light',dnt:true,width:320,conversation:'none'})
      if(result)loaded();else failed()
     }else{
      if(!win.instgrm?.Embeds?.process)throw Error('暂不可用')
      const quote=doc.createElement('blockquote');quote.className='instagram-media';quote.dataset.instgrmPermalink=link.url;quote.dataset.instgrmVersion='14';area.append(quote)
      observer=new win.MutationObserver(()=>{if(area.querySelector('iframe')){observer.disconnect();loaded()}});observer.observe(area,{childList:true,subtree:true});win.instgrm.Embeds.process()
     }
    }
   }catch(error){
    if(error.name==='AbortError')return
    if(error.status===429&&busyTries<4&&current()){
     busyTries++;clearTimeout(timeout);state='idle';status.textContent='预览排队中，稍后自动加载…'
     busyTimer=setTimeout(()=>{if(shell.isConnected)load()},6000+Math.random()*6000*busyTries);return
    }
    failed()
   }
  }
  const postButton=canSocialPost(link.provider)&&onPost?h('button',{type:'button',class:'btn sm cm-social-post-action',onclick:e=>onPost(e.currentTarget,index)},message.meme_id?'查看帖子':'转成帖子'):null
  shell.append(area,status,h('div',{class:'cm-social-head'},postButton,retry,origin))
  if(post){shell._onMask=()=>{clear();state='idle'};shell._onReveal=()=>load()}
  {
   status.textContent='进入视野后自动读取内容'
   const IO=shell.ownerDocument.defaultView.IntersectionObserver||IntersectionObserver
   visibleObserver=new IO(entries=>{if(entries.some(e=>e.isIntersecting)&&!shell.classList.contains('blur')){visibleObserver.disconnect();load()}},{rootMargin:'100px'})
   visibleObserver.observe(shell)
  }
  onRemoval(shell,()=>{state='disposed';visibleObserver?.disconnect();clear()});return shell
 })
 if(!post){
  cards.push(...bilibiliChatCards(message, { h, api, onRemoval }, 2-cards.length))
  cards.push(...dropCards(message, { h, api, onRemoval }, 2-cards.length))
  cards.push(...webLinkCards(message, { h, api, onRemoval, imageLink }, 2-cards.length))
 }
 return cards
}
