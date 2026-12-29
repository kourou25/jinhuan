// One short-lived scene per group on the site process. Only committed, ordinary
// chat messages can advance it. Never return user ids, message bodies or URLs.
export const decks = ['court','hell','mic','ping','meme','pact','fake','line','paint','ai','swap','year']
const anchored = new Set(['court','hell','mic','ping','pact','line'])
const leadLabels = {court:'当事人',hell:'在地府',mic:'起唱',ping:'被点名',pact:'立约',line:'领队',meme:'出图',paint:'出图',fake:'演撤回',ai:'出题',swap:'邀请',year:'拜年'}
const promise = /下次|改天|一定|兑现|交稿|保证|明天|不鸽/
const words = s => Array.from(s.replace(/[@＠][^\s，。！？、]+/gu, '')).filter(x => /[\p{L}\p{N}]/u.test(x))
const valid = n => Number.isSafeInteger(n) && n > 0
const ref = m => m && { mid:m.mid, uid:m.uid, at:m.at }
const slot = (m,label) => ({...ref(m), label})
const hasSource = m => m && m.body && m.body.length<=2048 && words(m.body).length && !m.body.startsWith('/')
const img = m => m.photo || /^\[[^\]\r\n]{1,72}\]$/u.test(m.body) || /^\p{Extended_Pictographic}[\p{Extended_Pictographic}\uFE0F\u200d]{0,10}$/u.test(m.body)
const trigger = m => m.photo ? 'meme' : promise.test(m.body) ? 'pact' :
  /唱|开麦|歌/.test(m.body) ? 'mic' : /撤回|发错群/.test(m.body) ? 'fake' :
  /AI|人机|模型/i.test(m.body) ? 'ai' : /拜年|恭喜发财|过年/.test(m.body) ? 'year' :
  /捞|地府|救命/.test(m.body) ? 'hell' : /[@＠]/.test(m.body) ? 'ping' : ''
export function createDivineHub({ clock = () => Math.floor(Date.now()/1000), random = Math.random } = {}){
  const rooms = new Map()
  let seq=0, lastSweep=0
  const revision=()=>++seq
  const pick=items=>items[Math.floor(random()*items.length)]
  function get(gid,create=false){
    const t=clock()
    if(t-lastSweep>=90){
      lastSweep=t
      for(const [k,v] of rooms){
        if(v.last+1200<=t)rooms.delete(k)
        else if(v.round&&v.round.until<=t){v.round=null;v.rev=revision()}
      }
    }
    let r=rooms.get(gid)
    if(r && r.last+1200<=t){rooms.delete(gid);r=null}
    if(!r && create){
      if(rooms.size>=768){
        for(const [key,v] of rooms)if(v.last+1200<=t)rooms.delete(key)
        if(rooms.size>=768)return
      }
      r={last:t,rev:0,count:0,auto:0,manual:0,seen:0,recent:[],round:null}
      rooms.set(gid,r)
    }
    if(r?.round && r.round.until<=t){r.round=null;r.rev=revision()}
    return r
  }
  function makeOffer(r,uid,source,mode,prior=[]){
    const t=clock(), pool=decks.filter(k=>!prior.includes(k)&&(!anchored.has(k)||hasSource(source)))
    const suggested=source && trigger(source)
    const take=()=>{const c=pick(pool);pool.splice(pool.indexOf(c),1);return c}
    const first=pool.includes(suggested)?pool.splice(pool.indexOf(suggested),1)[0]:take()
    const options=[take(),first,take()]
    r.round={token:crypto.randomUUID(),phase:'offer',mode,owner:uid,options,source:ref(source),prior,
      phrase:hasSource(source)?source.body.slice(0,2048):'',created:t,until:t+90,actors:[],fx:[],proof:[]}
    r.rev=revision();r.last=t;r.auto=t+600;r.count=0;r.manual=t+25
  }
  function begin(a,id,uid){
    a.id=id;a.owner=uid;a.phase='play';a.created=clock();a.until=a.created+240
    a.step='first'
    if(anchored.has(id)){
      a.actors=[slot(a.source,leadLabels[id])]
      a.step=({court:'accuse',hell:'vote',mic:'sing',pact:'witness',line:'copy',ping:'call'})[id]
      if(id==='ping'){a.hot=a.source;a.chain=[a.source.uid]}
      if(id==='mic')a.tail=words(a.phrase).at(-1)
    }else a.source=null
    if(id!=='line')a.phrase=''
    a.proof=a.source?[a.source]:[]
    a.votes=[]
  }
  function visible(a,bound){
    return !a || [a.source,...a.proof,...a.actors,a.next,a.hot].filter(Boolean).every(m=>m.mid>=bound.history_floor&&m.at>=bound.joined_at)
  }
  function view(gid,uid,bound,manage=false){
    const r=get(gid),a=r?.round
    const idle={phase:'idle',rev:r?.rev||0}
    if(!a)return idle
    if(!visible(a,bound))return {...idle,hidden:true}
    const base={phase:a.phase,rev:r.rev,token:a.token,remaining:Math.max(0,a.until-clock()),mine:a.owner===uid,
      stop:a.owner===uid||manage,source:a.source?.mid||0}
    if(a.phase==='offer')return {...base,options:a.options.slice(),auto:a.mode==='auto',previous:a.previous?.mid>=bound.history_floor&&a.previous.at>=bound.joined_at?a.previous.mid:0,reroll:!a.prior.length && (!a.owner||a.owner===uid||manage)}
    const me=a.actors.findIndex(x=>x.uid===uid)
    const award=a.effect?{label:a.effect.label,left:a.effect.left,mid:a.actors.find(x=>x.uid===a.effect.uid)?.mid||0}:null
    return {...base,id:a.id,step:a.step,me,award,acted:!!a.acts?.[me],actors:a.actors.map(x=>({mid:x.mid,label:x.label})),
      proof:a.proof.map(x=>x.mid),next:a.next?.mid||0,called:a.next?.uid===uid,hot:a.hot?.mid||0,tagged:a.hot?.uid===uid,passes:(a.chain?.length||1)-1,
      tail:a.tail||'',votes:a.votes.slice(),title:a.title||'',chosen:a.chosen||0,fx:a.fx.filter(x=>x.mid>=bound.history_floor&&x.at>=bound.joined_at).map(({mid,skin,label,target})=>({mid,skin,label,target}))}
  }
  function act(gid,uid,action,bound,source=null,manage=false){
    const r=get(gid,true)
    if(!r)return '同时开局太多，稍后再试'
    const a=r.round,t=clock()
    if(!visible(a,bound))return '本轮开始于你入群前，请等下一轮'
    if(action.do==='summon'){
      if(a && a.phase!=='result')return '群里已经有一局了'
      if(r.manual>t)return '让群友先聊几句，'+(r.manual-t)+' 秒后可以再召唤'
      makeOffer(r,uid,source,'manual')
      return
    }
    if(!a || action.token!==a.token)return '这轮已经换牌或结束了'
    if(action.do==='stop'){
      if(!manage&&a.owner!==uid)return '仅发起者或管理员可以结束本局'
      r.round=null;r.rev=revision();return
    }
    if(a.phase!=='offer')return '有群友先选好了，快来接话'
    if(action.do==='reroll'){
      if(a.prior.length||a.owner&&a.owner!==uid&&!manage)return '这轮不能再换了'
      makeOffer(r,uid,a.source?{...a.source,body:a.phrase} : null,a.mode,a.options)
      r.round.previous=a.previous
      return
    }
    if(action.do!=='pick'||!a.options.includes(action.id))return '请从本轮的三张牌中选择'
    begin(a,action.id,uid);r.last=t;r.rev=revision()
  }
  function paint(a,m,skin,label='',target=0){
    if(a.fx.length>=35)a.fx.shift()
    a.fx.push({mid:m.mid,at:m.at,skin,label,target})
  }
  function finish(a,title,winner,skin,label,choice=0){
    a.phase='result';a.step='done';a.title=title;a.chosen=choice
    a.until=clock()+120;a.phrase=''
    if(skin)a.effect={uid:winner,skin,label,left:3}
    a.next=null;a.hot=null
  }
  function follow(r,a,m){
    const e=a.effect
    if(e&&e.left>0&&(!e.uid||e.uid===m.uid)){
      paint(a,m,e.skin,e.label)
      e.left--;r.rev=revision()
    }
  }
  function advance(a,m,target){
    const {id,actors,step,proof}=a, n=actors.length,lead=actors[0], used=actors.some(x=>x.uid===m.uid)
    const owner=a.owner===m.uid, atStart=lead?.uid===m.uid
    const replying=x=>x&&x.mid===m.reply
    const text=m.body.trim(), vote=text.match(/^(捞|踩)(?:[！!。~～\s]|$)/)?.[1]
    const join=(label)=>actors.push(slot(m,label))
    const remember=()=>proof.push(ref(m))
    const end=(...args)=>finish(a,...args)
    const newTarget=target && target.uid!==m.uid && !actors.some(v=>v.uid===target.uid)
    if(step==='first'){
      if(!owner)return false
      if((id==='paint'||id==='meme')&&!img(m))return false
      if(id==='swap'&&!newTarget)return false
      if(id==='fake'&&!/假装撤回|演个撤回/.test(text))return false
      if(((id==='ai'||id==='year')&&!text)||(id==='year'&&text.length>2048))return false
      join(leadLabels[id]);remember();a.source=ref(m)
      if(id==='year'){a.phrase=text.slice(0,2048);paint(a,m,'gift')}
      if(id==='swap')a.next=ref(target)
      a.step=({paint:'caption',meme:'counter',fake:'guess',ai:'imitate',year:'greet',swap:'consent'})[id]
      return true
    }
    switch(id){
      case 'court':{
        if(step==='accuse'&&!used&&replying(lead)&&text){join('举证');remember();a.step='testify';return true}
        if(step==='testify'&&!used&&(replying(actors[1])||replying(lead))&&text){
          join(/辩护|无罪|放过/.test(text)?'辩护':'补刀');remember();a.step='plea';return true
        }
        if(step==='plea'&&atStart&&/^(翻供|我认|认了|认账)/.test(text)){
          remember()
          if(text.startsWith('翻供'))a.step='appeal'
          else if(actors[2].label==='辩护')end('辩护成功，当庭释放',lead.uid,'crown','有人撑腰',actors[2].mid)
          else end('当庭认账',lead.uid,'ink','当庭认账',actors[1].mid)
          return true
        }
        if(step==='appeal'&&m.uid===actors[1].uid&&/^(坚持|撤诉|不撤)/.test(text)){
          remember()
          const drop=text.startsWith('撤诉')
          end(drop?'举证人撤诉了':'翻供失败，证据确凿',drop?m.uid:lead.uid,'ink',drop?'心虚证人':'嘴硬冠军',actors[1].mid)
          return true
        }
        return false
      }
      case 'hell':{
        if(atStart)paint(a,m,'pit','地府连线')
        if(a.votes.length===2&&!a.next&&used&&newTarget){remember();a.next=ref(target);a.step='jury';return true}
        if(used||!vote||(a.next&&a.next.uid!==m.uid))return atStart
        const up=vote==='捞'
        join(up?'捞':'踩');remember();a.votes.push(up?1:-1)
        paint(a,m,up?'lift':'pit',up?'拉绳':'填土')
        const score=a.votes.reduce((x,y)=>x+y,0)
        if(n>=2&&score)end(score>0?'捞上来了！':'地府续住三句',lead.uid,score>0?'lift':'pit',score>0?'还阳成功':'地府连线',m.mid)
        else if(n===2)a.step='tie'
        return true
      }
      case 'mic':{
        if(step==='pass'){
          if(actors[1].uid!==m.uid||(!newTarget&&!/^传麦/.test(text)))return false
          if(newTarget)a.next=ref(target)
          remember();a.step='last';return true
        }
        const tokens=words(text)
        if(used||a.next&&a.next.uid!==m.uid||tokens[0]!==a.tail||tokens.length<2)return false
        join(n===1?'接麦':'收尾');paint(a,m,'song','麦在手');remember()
        if(n===2)end('三人合唱成功',0,'song','群聊歌房',m.mid)
        else{a.tail=tokens.at(-1);a.step='pass'}
        return true
      }
      case 'ping':{
        if(m.uid!==a.hot.uid)paint(a,m,'call','',a.hot.mid)
        if(step==='call'&&!used){join('喊人');remember();if(n===2)a.step='relay';return true}
        if(step==='relay'&&m.uid===a.hot.uid&&target&&!a.chain.includes(target.uid)){
          // A caller can receive a pass, so three people can finish the round.
          remember();a.hot=ref(target);a.chain.push(target.uid)
          const mark=a.chain.length===2?'接锅':'终点'
          const present=actors.find(x=>x.uid===target.uid)
          if(present)Object.assign(present,slot(target,mark))
          else actors.push(slot(target,mark))
          if(a.chain.length===3)end('最后一棒接住了',a.hot.uid,'call','全群焦点',a.hot.mid)
          return true
        }
        return m.uid!==a.hot.uid
      }
      case 'meme':{
        if(step==='counter'&&!used&&img(m)){join('反击');remember();a.step='judge';return true}
        if(step==='judge'&&!used&&text){
          const winner=actors.find(replying)
          if(!winner)return false
          join('裁判');remember();end('斗图封神',winner.uid,'crown','本群图王',winner.mid);return true
        }
        return false
      }
      case 'pact':{
        if(step==='witness'&&!used&&replying(lead)&&/作证|按爪|见证|留证|截[图屏]/.test(text)){
          join('见证人');remember();paint(a,m,'ink','见证人');if(n===2)a.step='promise';return true
        }
        if(step==='promise'&&atStart&&/兑现|下次|改天|延期|今晚|明天/.test(text)){
          const later=/下次|改天|延期/.test(text)
          remember();end(later?'欠条已签，下次再追问':'群友为证，说到做到',lead.uid,'ink',later?'画饼王':'说到做到',m.mid)
          if(later)a.debt={...ref(lead),signed:m.mid,since:m.at}
          return true
        }
        return false
      }
      case 'line':{
        if(used||!text)return false
        const echo=text===a.phrase
        if(n===1&&!echo)return false
        join(echo?'跟队':'拆台');remember();paint(a,m,echo?'echo':'pit',echo?'复读':'打破队形')
        if(n===2)end(echo?'全群队形整齐':'有人带头拆台',echo?0:m.uid,echo?'echo':'pit',echo?'复读机':'队形叛徒',m.mid)
        return true
      }
      case 'paint':
      case 'fake':
      case 'ai':{
        if(step!=='choose'&&!used&&replying(lead)&&text){
          join(({paint:'配字',fake:'编台词',ai:'模仿'})[id]);remember()
          if(n===2)a.step='choose'
          return true
        }
        if(step==='choose'&&owner&&text){
          const winner=actors.slice(1).find(replying)
          if(!winner)return false
          const label=({paint:'神配字',fake:'群聊编剧',ai:'人机本机'})[id]
          end(({paint:'这图有声音了',fake:'即兴台词入选',ai:'最像 AI 的群友'})[id],winner.uid,id==='ai'?'code':'crown',label,winner.mid)
          return true
        }
        return false
      }
      case 'swap':{
        if(step==='consent'&&m.uid===a.next.uid&&/^(同意|好啊|换吧|拒绝|不换)/.test(text)){
          const yes=/^(同意|好啊|换吧)/.test(text)
          join(yes?'同意换头':'谢绝');remember();a.next=null
          if(!yes)end('对方婉拒，头像不变')
          else{a.step='imitatePeer';a.acts=[null,null]}
          return true
        }
        if(step==='imitatePeer'&&used&&text){
          const i=atStart?0:1
          if(a.acts[i])return false
          a.acts[i]=ref(m);remember();paint(a,m,'mask','扮演中',actors[1-i].mid)
          if(a.acts.every(Boolean))a.step='judge'
          return true
        }
        if(step==='judge'&&!used&&text){
          const winner=a.acts.find(replying)
          if(!winner)return false
          join('裁判');remember();end('演得最像，头像已归还',winner.uid,'crown','换头影帝',winner.mid)
          a.fx=a.fx.filter(x=>x.skin!=='mask')
          return true
        }
        return false
      }
      case 'year':{
        if(used||!text||!replying(lead))return false
        const copy=text===a.phrase
        join(copy?'原样群发':'新祝福');paint(a,m,'gift',copy?'群发王':'拜年啦');remember()
        if(n===2)end(actors.some(x=>x.label==='原样群发')?'复制粘贴被抓包':'三份祝福各有各的好',0,'gift','新年快乐',m.mid)
        return true
      }
      default:return false
    }
  }
  function observe(gid,m,target=null){
    if(!valid(gid)||!valid(m?.mid)||!valid(m.uid)||!valid(m.at)||typeof m.body!=='string'||m.body.startsWith('/'))return
    const r=get(gid,true),t=clock()
    if(!r||m.mid<=r.seen)return
    r.seen=m.mid;r.last=t
    r.recent=[...r.recent.filter(x=>x.uid!==m.uid&&x.at>t-600),ref(m)].slice(-18)
    if(r.debt&&r.debt.since<t-900)r.debt=null
    const a=r.round
    if(a?.phase==='play'){
      if(advance(a,m,target)){
        if(a.debt)r.debt=a.debt
        r.rev=revision()
      }
      return
    }
    if(!a || a.phase==='result'){
      if(r.debt?.uid===m.uid && /下次|改天/.test(m.body)){
        const old=r.debt;r.debt=null
        makeOffer(r,0,m,'auto')
        r.round.previous=old
        return
      }
      if(a)follow(r,a,m)
      if(a&&t<a.until-80)return
      if(r.auto>t)return
      if(!r.recent.some(x=>x.uid!==m.uid))return
      r.count++
      if(r.count>=8&&(random()<(trigger(m)?0.14:0.035)||r.count>=65))makeOffer(r,0,m,'auto')
    }
  }
  function invalidate(gid,mid){
    const r=get(gid)
    if(!r)return
    if(r.debt?.mid===mid||r.debt?.signed===mid)r.debt=null
    if(r.round?.previous?.mid===mid||r.round?.previous?.signed===mid){r.round.previous=null;r.rev=revision()}
    const a=r.round
    if(!a)return
    if([a.source,...a.actors,...a.proof,a.hot,a.next].some(x=>x?.mid===mid)){
      r.round=null;r.rev=revision()
    }else if(a.fx.some(f=>f.mid===mid)){
      a.fx=a.fx.filter(f=>f.mid!==mid);r.rev=revision()
    }
  }
  function wantsTarget(gid){
    const a=get(gid)?.round
    return a?.phase==='play'&&(['relay','pass','tie'].includes(a.step)||a.id==='swap'&&a.step==='first')
  }
  return {act,view,observe,invalidate,wantsTarget}
}
