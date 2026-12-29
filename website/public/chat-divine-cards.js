// The two lines are the actual rules printed on the card. The prompts below
// explain just the current step, using each viewer's normal chat identities.
const anchored = (title,art,tint,lens,lines,detail) => ({title,art,tint,lens,lines,detail,anchor:true})
const free = (...args) => ({...anchored(...args),anchor:false})
export const cards = {
  court:anchored('群聊法庭','film0','amber','blind',
    ['回复原话举证，第三人帮或怼','败方挂三句法庭称号'],
    '原话之外的两位先后回复。第一位举证，第二位写「辩护」帮忙，或直接补刀。原主发「认了」结案，发「翻供」则由举证人发「坚持」或「撤诉」定输赢。'),
  hell:anchored('地府捞人','arcade0','violet','wisps',
    ['两人各发「捞」或「踩」','踩多，原主挂三句地府气泡'],
    '原话作者先挂地府气泡，仍能照常聊天。其他两人各发「捞」或「踩」。平票再来一人。捞多换还阳气泡，踩多留在地府，效果跟随后三句。'),
  mic:anchored('麦给你了','stage0','ink','blind',
    ['接尾字，再传麦给第三人','接上全群亮三句音符'],
    '从原话最后一个字接一句，至少两个字。接唱的人再回复或 @ 一位新群友传麦，也可以直接发「传麦」让别人抢。第三人接上新尾字就开唱。'),
  ping:anchored('全群喊你','film1','red','sparks',
    ['发言自动挂 @ 原话作者','再传两棒，末位高亮三句'],
    '两位群友正常聊天，消息会自动显示 @ 原主。被点名的人再回复或 @ 还没接过棒的群友，把焦点传下去。连续传两次，末位获得「全群焦点」。自动加的 @ 只在群里显示，不发提醒。'),
  meme:free('斗图对波','arcade1','ink','wisps',
    ['你和群友各发一张图','第三人回谁，谁当图王'],
    '你先发图或表情，另一人发图迎战。第三人回复其中一张图并说句话，获选的人接下来三句都戴「本群图王」。'),
  pact:anchored('赛博欠条','stage1','jade','vapor',
    ['两人回复原话说「作证」','原主说下次就挂画饼王'],
    '两位群友分别回复原话并写「作证」。原主发「兑现」得「说到做到」，发「下次」挂三句「画饼王」。短时间内再提下次，还会翻出这笔旧账。'),
  fake:free('假装撤回','film3','rose','sparks',
    ['发「假装撤回」，两人编原话','你回谁，谁当群聊编剧'],
    '你发「假装撤回」演一场。两位群友分别回复这句话，编出你可能撤回的台词。你再回复最离谱的一条，让对方挂三句编剧称号。真实消息照常保留。'),
  line:anchored('队形叛徒','arcade2','jade','wisps',
    ['一人复读，第三人接或拆','拆台挂三句叛徒气泡'],
    '先由另一人完整复读原话。第三位群友的下一句文字决定结果。一样就给全群三句复读特效，不一样就给拆台的人三句「队形叛徒」。'),
  paint:free('群友配字','stage2','amber','sparks',
    ['你发图，两人回图配字','你选的那位挂神配字'],
    '先发一张图或表情。两位群友分别回复这张图，各配一句台词。你再回复最妙的一句，作者接下来三句都戴「神配字」。'),
  ai:free('人机鉴定','film2','jade','blind',
    ['你提问，两人模仿 AI 回复','你选的人换三句代码字体'],
    '你先问一个问题，两位群友分别回复，模仿 AI 的口吻。你再回复最像机器人的那句，让对方挂「人机本机」和代码字体。全程由群友表演。'),
  swap:free('谁顶我号','arcade3','violet','wisps',
    ['@ 群友，同意后换头像演戏','第三人回谁，谁当影帝'],
    '你先回复或 @ 一位群友邀请换头。对方发「同意」后，两人各发一句模仿对方，只有这两句互换头像，保留原名。第三人回复更像的一句，获选者挂三句「换头影帝」。对方也能发「不换」。'),
  year:free('这也群发','stage3','red','sparks',
    ['发句拜年话，两人回祝福','照抄的那句挂群发王'],
    '你先发一句拜年话。两位群友分别回复，也可以用家乡话。原样复制你的祝福会被当场标上「群发王」。集齐两份回礼，全群接下来三句亮起新年气泡。')
}

export function picture(h,id,extra=''){
  const {art}=cards[id],file=art.slice(0,-1)
  return h('span',{class:'jd-picture jd-tile'+art.at(-1)+' jd-'+file+' '+extra,'aria-hidden':'true'},
    h('img',{draggable:'false',alt:'',src:'/divine/'+file+'.webp'}))
}
export function cardLines(id,actor=''){
  return cards[id].lines.map(line=>actor&&[...actor].length<=3?line.replace(/原主|原话作者/g,()=>actor):line)
}
export function face(h,id,actor='',moment=null){
  const lines=moment?.lines||cardLines(id,actor)
  const c=cards[id], style=c.art.startsWith('arcade')?'bits':c.art.startsWith('film')?'movie':'drawn'
  return h('span',{class:'jd-paper jd-'+c.tint+' jd-'+style+' jd-card-'+id},
    h('span',{class:'jd-face'},
      picture(h,id,'jd-painting'),
      h('span',{class:'jd-lens jd-'+c.lens,'aria-hidden':'true'},Array.from({length:5},()=>h('i'))),
      h('img',{alt:'尽欢',class:'jd-brandMark',src:'/divine/jinhuan-lockup-white.png',draggable:'false'}),
      moment?.cast,
      h('span',{class:'jd-caption'},
        h('span',{class:'jd-title',style:{'--len':c.title.length}},[...c.title].map((s,i)=>h('span',{style:{'--n':i}},s))),
        h('span',{class:'jd-rule','aria-label':lines.join('，')},lines.map(line=>h('span',null,line))))))
}

// A proposed action can only prepare the ordinary composer. A human still
// sends the message and the server decides which, if any, step it satisfies.
export function cue(s,name,sourceText){
  const {id,step,actors:a,me,mine,source,proof}=s
  const who=i=>name(a[i]?.mid), lead=who(0), other=me<0
  const choices=[]
  const put=(label,text=label,mid=0)=>choices.push({label,text,mid})
  const answer=(label='回复原话',text='')=>put(label,text,source)
  const options=(...labels)=>labels.forEach(l=>put(l))
  const pick=(ids,verb)=>ids.forEach(mid=>put(verb+' '+name(mid),'就你了！',mid))
  const wait='等选牌的人'
  let line=''
  if(s.phase==='result'){
    const x=s.award
    line=x?(x.mid?name(x.mid):'全群')+(x.left?' 接下来 '+x.left+' 句显示「'+x.label+'」':' 的「'+x.label+'」已用完'):'这局结束，头像保持原样'
  }else if(step==='first'){
    const task={meme:'发一张图或表情，群友再发图反击',paint:'发图或表情，等两人回复配字',swap:'回复或 @ 一位最近发过言的群友，邀请换头',
      fake:'发「假装撤回」，群友回复编台词',year:'发一句拜年话，等两位群友回礼',ai:'提个问题，等两人回复模仿 AI'}[id]
    line=(mine?'轮到你，先':wait+'先')+task
    if(mine){
      if(id==='meme'||id==='paint')choices.push({label:'选图片',image:true})
      if(id==='fake')put('假装撤回')
      if(id==='year')put('写祝福','新年快乐，愿你今年只加薪不加班！')
      if(id==='ai')put('用示例提问','如何用一句话证明你是真人？')
      if(id==='swap')put('去邀请','@')
    }
  }else if(step==='choose'){
    line=mine?'回复你选中的那句，给对方加上特效':'等 '+lead+' 回复选中的那句'
    if(mine)pick(a.slice(1).map(x=>x.mid),'选')
  }else if(step==='judge'){
    line=other?(id==='swap'?'回复演得更像的那句，选出影帝':'回复你选的图，选出图王'):'等第三人回复选出胜者'
    if(other)pick(id==='swap'?proof.slice(2,4):a.slice(0,2).map(x=>x.mid),'选')
  }else switch(id){
    case 'court':
      if(step==='accuse'){
        line=other?'回复 '+lead+' 的原话举证':'等另一人回复你的原话举证'
        if(other)answer('我要举证')
      }else if(step==='testify'){
        line=other?'回复举证说「辩护」或补刀':'等第三人回复，替原主辩护或补刀'
        if(other){put('辩护','辩护，我觉得这话没毛病',a[1].mid);put('补刀','补刀，我也听见了',a[1].mid)}
      }else if(step==='plea'){
        line=(me===0?'轮到你':'等 '+lead)+' 发「认了」或「翻供」'
        if(me===0)options('认了','翻供')
      }else{
        line=(me===1?'你举的证，请':'等 '+who(1))+' 发「坚持」或「撤诉」'
        if(me===1)options('坚持','撤诉')
      }
      break
    case 'hell':{
      const can=other&&(!s.next||s.called)
      line=step==='vote'?'还差 '+(2-s.votes.length)+' 人发「捞」或「踩」决定 '+lead+' 的命运':
        step==='tie'?'平票！新群友发「捞」或「踩」决胜，也可 @ 一人来判':(s.called?'轮到你':'点名 '+name(s.next))+' 发「捞」或「踩」决胜'
      if(can)options('捞','踩')
      break
    }
    case 'mic':
      if(step==='pass'){
        line=(me===1?'轮到你':'等 '+who(1))+' 回复或 @ 新群友，也可发「传麦」让大家抢'
        if(me===1)put('传麦')
      }else{
        line=(s.next?name(s.next):step==='last'?'第三人':'下一位')+' 用「'+s.tail+'」开头接一句，至少两个字'
        if(other&&(!s.next||s.called))put('接「'+s.tail+'」',s.tail)
      }
      break
    case 'ping':
      line=step==='call'?'还差 '+(3-a.length)+' 位群友正常发言，自动显示 @'+name(s.hot):
        (s.tagged?'轮到你了':'轮到 '+name(s.hot))+'，回复或 @ 没接过棒的群友，还差 '+(2-s.passes)+' 棒'
      if(step==='relay'&&s.tagged)put('点名传棒','@')
      break
    case 'meme':
      line=other?'发一张图或表情反击 '+lead:'等另一人发图反击'
      if(other)choices.push({label:'选图片',image:true})
      break
    case 'pact':
      if(step==='witness'){
        line='还差 '+(3-a.length)+' 人回复 '+lead+' 的原话说「作证」'
        if(other)answer('作证','作证')
      }else{
        line=(me===0?'轮到你':'等 '+lead)+' 发「兑现」或「下次」'
        if(me===0)options('兑现','下次')
      }
      break
    case 'line':
      line=step==='copy'?'另一位群友完整复读原话，开始排队':'第三人发同一句就跟队，发别的就拆台'
      if(other&&sourceText)put('复读原话',sourceText)
      if(other&&step!=='copy')put('拆台',sourceText==='我偏不！'?'打破队形！':'我偏不！')
      break
    case 'paint':
    case 'fake':
    case 'ai':
    case 'year':{
      const task={paint:'回复图片配字',fake:'回复撤回消息编台词',ai:'回复问题模仿 AI',year:'回复原话拜年'}[id]
      line='还差 '+(3-a.length)+' 位群友'+task
      if(other){answer(task);if(id==='year'&&sourceText)answer('原样群发',sourceText)}
      break
    }
    case 'swap':
      if(step==='consent'){
        line=(s.called?'对方向你发来换头邀请，请':'等 '+name(s.next))+' 发「同意」或「不换」'
        if(s.called)options('同意','不换')
      }else{
        line=other?'等两人各说一句，模仿对方':s.acted?'等对方模仿你':'说一句模仿 '+who(1-me)+'，这句会换上对方头像'
      }
      break
  }
  return {line,choices}
}
