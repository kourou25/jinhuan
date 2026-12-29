// Composed on demand from the visible round. No upload, server-side image
// generation or remote avatar fetch. Missing portraits use the display initial.
import { parseAvatar } from '/avatar-view.js'

const palette={
  jade:['#062f2a','#81f4c5'],amber:['#371a0e','#ffdc72'],ink:['#091e3a','#8adcff'],
  rose:['#3b1223','#ffbaca'],red:['#411019','#ffc27a'],violet:['#180e32','#a4ffe6']
}
async function bitmap(doc,src){
  if(!src)return null
  const u=new URL(src,doc.baseURI)
  if(u.origin!==doc.location.origin)return null
  const img=doc.createElement('img')
  img.crossOrigin='anonymous'
  img.src=u.href
  try{await img.decode();return img}catch{return null}
}
export async function renderMoment(doc,card,lines,people){
  const scene=card.art.slice(0,-1),index=Number(card.art.at(-1))
  const font=scene==='film'?'JHDivineScene':scene==='stage'?'JHDivineInk':'JHDivineByte'
  const [art,logo,actors]=await Promise.all([
    bitmap(doc,'/divine/'+scene+'.webp'),bitmap(doc,'/divine/jinhuan-lockup-white.png'),
    Promise.all(people.map(async p=>({...p,geometry:parseAvatar(p.src),image:await bitmap(doc,p.src)}))),
    doc.fonts.load('100px '+font,card.title).catch(()=>{})
  ])
  if(!art||!logo)throw Error('插图没有加载完成')
  const [base,accent]=palette[card.tint]
  const canvas=doc.createElement('canvas')
  canvas.width=900;canvas.height=1260
  const ctx=canvas.getContext('2d')
  ctx.fillStyle=base;ctx.fillRect(0,0,900,1260)
  const w=art.naturalWidth/2,h=art.naturalHeight/2
  ctx.imageSmoothingEnabled=scene!=='arcade'
  ctx.drawImage(art,(index%2)*w+4,Math.floor(index/2)*h+4,w-8,h-8,0,-16,900,900)
  ctx.imageSmoothingEnabled=true
  const fade=ctx.createLinearGradient(0,0,0,884)
  fade.addColorStop(0,'#030a1b88');fade.addColorStop(.24,'#0000');fade.addColorStop(.5,'#0000')
  fade.addColorStop(.86,base+'e6');fade.addColorStop(1,base)
  ctx.fillStyle=fade;ctx.fillRect(0,0,900,884)
  ctx.drawImage(logo,48,46,164,164*logo.naturalHeight/logo.naturalWidth)
  ctx.textAlign='center';ctx.textBaseline='middle'
  const sans='"Microsoft YaHei","PingFang SC",sans-serif'
  function print(text,x,y,size,color,max,weight=600,face=sans){
    ctx.fillStyle=color;ctx.font=weight+' '+size+'px '+face
    ctx.fillText(text,x,y,max)
  }
  ctx.save();ctx.translate(450,677)
  if(scene!=='arcade')ctx.rotate(-.054)
  ctx.shadowColor='#100516';ctx.shadowBlur=18;ctx.shadowOffsetY=10
  print(card.title,0,0,146,'#fff6db',794,400,font)
  ctx.restore()
  print(lines[0],450,815,57,accent,810,700)
  print(lines[1],450,897,45,'#fffff5',824,500)
  const step=Math.min(210,810/actors.length)
  actors.forEach(({image,name,star,geometry:g},i)=>{
    const x=450+(i-(actors.length-1)/2)*step,y=1060,r=star?78:66
    ctx.save();ctx.translate(x,y)
    ctx.beginPath();ctx.arc(0,0,r,0,Math.PI*2);ctx.closePath()
    ctx.save();ctx.clip()
    ctx.fillStyle=accent;ctx.fillRect(-r,-r,r*2,r*2)
    if(image){
      const w=image.naturalWidth,h=image.naturalHeight
      const scale=2*r*(g?.zoom||1)/Math.min(w,h)
      if(g){ctx.translate(2*r*g.tx,2*r*g.ty);ctx.rotate(g.rotation*Math.PI/180)}
      ctx.drawImage(image,-w*scale/2,-h*scale/2,w*scale,h*scale)
    }else print([...name][0]||'欢',0,0,66,base,110)
    ctx.restore()
    ctx.strokeStyle=star?accent:'#fffcf5'
    ctx.lineWidth=star?9:5;ctx.stroke()
    print([...name].slice(0,6).join(''),0,120,30,star?accent:'#fff',step-10)
    ctx.restore()
  })
  return new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('PNG')), 'image/png'))
}
