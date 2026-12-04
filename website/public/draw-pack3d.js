// 「抽一下」3D 金属箔卡包渲染引擎 —— 直接移植 100bcards.com 的 WebGL 卡包实现。
// 来源：100bcards app.js 6831-6914（着色器）、6920-7094（渲染循环）、7035-7081（袋口光束）。
// 保留原站的枕形鼓起、压纹封口、锯齿撕口、卷曲撕条、环境高光与袋口星尘，仅替换贴图来源。

const PACK_VS = `
attribute vec3 aP;
uniform mat3 uM;uniform float uTear,uPass,uFly,uAspect,uKappa,uScale;
varying vec2 vUV;varying float vSide,vTheta;
const float HH=1.4423;const float V0=.118;
float pillow(vec2 uv){float x=abs(uv.x*2.-1.);float fu=pow(max(1.-x*x*x,0.),.7);float gv=smoothstep(.085,.22,uv.y)*smoothstep(.915,.78,uv.y);return .17*fu*gv+.004;}
void main(){
  vec2 uv=aP.xy;
  vec3 p=vec3(uv.x*2.-1.,(1.-2.*uv.y)*HH,aP.z*pillow(uv));
  float th=0.;
  if(uPass>.5){
    float px=uTear*2.-1.,yl=(1.-2.*V0)*HH,d=max(0.,px-p.x),k=max(uKappa,.001),h=p.y-yl;
    th=k*d;
    if(d>0.){p.xy=vec2(px,yl)+vec2(-sin(th)/k,(1.-cos(th))/k)+h*vec2(sin(th),cos(th));p.z+=d*.24;}
    p.xy+=uFly*vec2(1.5,2.4);p.z+=uFly*.9;
  }
  vTheta=th;vUV=uv;vSide=aP.z;
  vec3 q=uM*(p*uScale);
  float w=9.-q.z;
  gl_Position=vec4(q.x*4.333/uAspect,q.y*4.333,-q.z*.3,w);
}`

const PACK_FS = `
precision highp float;
uniform sampler2D uTex,uTexB,uTexE;uniform mat3 uM;uniform float uTear,uPass,uTime,uAlpha,uSpin;uniform vec3 uGlow;
varying vec2 vUV;varying float vSide,vTheta;
const float HH=1.4423;const float V0=.118;
float tri(float x){return abs(fract(x)-.5)*2.;}
float pillow(vec2 uv){float x=abs(uv.x*2.-1.);float fu=pow(max(1.-x*x*x,0.),.7);float gv=smoothstep(.085,.22,uv.y)*smoothstep(.915,.78,uv.y);return .17*fu*gv+.004;}
vec2 globe(vec2 uv){return (vec2(uv.x*2.-1.,(1.-2.*uv.y)*HH)-vec2(0.,.2))/.46;}
float height(vec2 uv,float side){
  float h=pillow(uv);
  float seal=1.-smoothstep(.083,.092,uv.y)*smoothstep(.917,.908,uv.y);
  h+=seal*.0055*sin(uv.x*276.46);
  float dS=min(abs(uv.y-.09),abs(uv.y-.91));
  h+=(1.-seal)*.0024*sin(uv.x*58.+sin(uv.y*9.)*1.6)*exp(-dS*11.);
  h+=.0035*sin(uv.x*7.+uv.y*5.+sin(uv.y*11.)*2.);
  if(side>0.&&uSpin>-1500.){float r2=dot(globe(uv),globe(uv));if(r2<1.)h+=.21*sqrt(1.-r2);}
  return h;
}
void main(){
  vec2 uv=vUV;
  float zz=.011*tri(uv.x*26.);
  if(uv.y<zz||uv.y>1.-zz)discard;
  float jag=V0+.008*(tri(uv.x*23.7)-.5)+.005*(tri(uv.x*61.3+.3)-.5);
  bool strip=uv.y<jag;
  if(uPass<.5){if(strip&&uv.x<uTear)discard;}else{if(!strip||uv.x>uTear)discard;}
  float e=.0022;
  float hx=(height(uv+vec2(e,0.),vSide)-height(uv-vec2(e,0.),vSide))/(4.*e);
  float hy=-(height(uv+vec2(0.,e),vSide)-height(uv-vec2(0.,e),vSide))/(4.*e*HH);
  vec3 N=normalize(vec3(-hx,-hy,1.));
  if(uPass>.5){float c=cos(vTheta),s=sin(vTheta);N.xy=vec2(N.x*c+N.y*s,-N.x*s+N.y*c);}
  if(vSide<0.)N=-N;
  vec3 Nw=normalize(uM*N);
  bool inner=Nw.z<0.;
  if(inner)Nw=-Nw;
  vec3 alb=vSide>0.?texture2D(uTex,uv).rgb:texture2D(uTexB,vec2(1.-uv.x,uv.y)).rgb;
  vec3 L1=normalize(vec3(-.5,.75,.8)),L2=normalize(vec3(.75,.15,.5)),V=vec3(0.,0.,1.);
  float diff=.5+.5*max(dot(Nw,L1),0.)+.12*max(dot(Nw,L2),0.);
  float sp=pow(max(dot(Nw,normalize(L1+V)),0.),70.)*1.1+pow(max(dot(Nw,normalize(L2+V)),0.),22.)*.22;
  vec3 R=reflect(-V,Nw);
  float env=pow(.5+.5*sin(R.y*7.+R.x*3.5+1.2),7.)*.27+pow(.5+.5*sin(R.x*5.-R.y*2.+3.),10.)*.12;
  float fres=pow(1.-Nw.z,3.);
  vec3 col=alb*diff+(sp+env)*vec3(1.,.97,.92)+fres*vec3(.62,.68,1.)*.38;
  if(inner)col=vec3(.74,.76,.9)*(.3+.45*diff)+uGlow*.75+sp*.3;
  float edge=smoothstep(.0055,.0,abs(uv.y-jag))*step(uv.x,uTear+.004);
  col=mix(col,vec3(.96,.95,1.),edge*.85);
  gl_FragColor=vec4(col*uAlpha,uAlpha);
}`

const RARITY_LIST = ['N', 'R', 'SR', 'SSR', 'UR']
const PACK_GLOW = [[0.72, 0.78, 0.9], [0.25, 0.5, 1], [0.6, 0.35, 1], [1, 0.62, 0.15], [1, 0.55, 0.8]]
const MOUTH_COLORS = [
  ['#c9d3e6', '#e6ecf6', '#a9b7d0'],
  ['#2f7bff', '#6fb0ff', '#9ccbff'],
  ['#8b4dff', '#b98cff', '#ff6fd0'],
  ['#ff9f0a', '#ffc93c', '#ff7a1a'],
  ['#ff3d7f', '#ff9f0a', '#ffd60a', '#22d39a', '#2f9bff', '#a855f7'],
]
const RARITY_BG = { N: '#7d8b99', R: '#3584e4', SR: '#8f46db', SSR: '#de4b8d', UR: '#e59d18' }
const TAU = Math.PI * 2

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function seedFrom(str) {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) }
  return h >>> 0
}
function roundRect(g, x, y, w, h, r) {
  g.beginPath()
  g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r)
  g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r)
  g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y); g.closePath()
}

// 卡包正面贴图：沿用「抽一下」的主题配色与铭牌，按原站 832×1200 的版面重绘。
function renderPackArtwork(pack) {
  const W = 300, H = 430
  const off = document.createElement('canvas')
  off.width = 832; off.height = 1200
  const g = off.getContext('2d')
  g.scale(off.width / W, off.height / H)
  const [cTop, cBot, cFoil] = pack.colors || ['#263973', '#161b3e', '#6cb4ff']
  const rand = mulberry32(seedFrom(pack.id))

  const bg = g.createRadialGradient(W * 0.5, H * 0.44, 18, W * 0.5, H * 0.48, H * 0.65)
  bg.addColorStop(0, cTop); bg.addColorStop(0.58, cBot); bg.addColorStop(1, '#090914')
  g.fillStyle = bg; g.fillRect(0, 0, W, H)

  const pillow = g.createLinearGradient(0, 0, W, 0)
  pillow.addColorStop(0, 'rgba(0,0,0,0.42)')
  pillow.addColorStop(0.06, 'rgba(255,255,255,0.28)')
  pillow.addColorStop(0.14, 'rgba(255,255,255,0.06)')
  pillow.addColorStop(0.32, 'rgba(255,255,255,0)')
  pillow.addColorStop(0.68, 'rgba(0,0,0,0)')
  pillow.addColorStop(0.86, 'rgba(0,0,0,0.16)')
  pillow.addColorStop(0.94, 'rgba(255,255,255,0.2)')
  pillow.addColorStop(1, 'rgba(0,0,0,0.46)')
  g.fillStyle = pillow; g.fillRect(0, 0, W, H)

  for (let i = 0; i < 42; i++) {
    const sx = rand() * W, sy = 56 + rand() * (H - 110), r = 0.6 + rand() * 1.5
    g.fillStyle = rand() > 0.65 ? cFoil : '#ffffff'
    g.globalAlpha = 0.25 + rand() * 0.55
    g.beginPath(); g.arc(sx, sy, r, 0, TAU); g.fill()
  }
  g.globalAlpha = 0.72; g.fillStyle = '#ffffff'
  for (let i = 0; i < 8; i++) {
    const sx = 24 + rand() * (W - 48), sy = 76 + rand() * (H - 150), sz = 3 + rand() * 5
    g.fillRect(sx - sz, sy - 0.6, sz * 2, 1.2); g.fillRect(sx - 0.6, sy - sz, 1.2, sz * 2)
  }
  g.globalAlpha = 1

  const drawCrimp = (y0, h) => {
    const cg = g.createLinearGradient(0, y0, 0, y0 + h)
    cg.addColorStop(0, 'rgba(255,255,255,0.24)'); cg.addColorStop(0.5, 'rgba(0,0,0,0.18)'); cg.addColorStop(1, 'rgba(255,255,255,0.14)')
    g.fillStyle = cg; g.fillRect(0, y0, W, h)
    for (let x = 2; x < W; x += 6) {
      g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(x, y0 + 2, 2, h - 4)
      g.fillStyle = 'rgba(0,0,0,0.26)'; g.fillRect(x + 2, y0 + 2, 2, h - 4)
    }
    g.fillStyle = 'rgba(255,255,255,0.28)'; g.fillRect(0, y0 === 0 ? y0 + h - 2 : y0, W, 1.5)
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, y0 === 0 ? y0 + h : y0 - 1.5, W, 1.5)
  }
  drawCrimp(0, 48)
  drawCrimp(H - 36, 36)

  const qtyText = `${pack.count}张`
  g.save()
  g.fillStyle = 'rgba(255,255,255,0.94)'
  roundRect(g, W - 66, 62, 48, 24, 7); g.fill()
  g.fillStyle = '#1b1929'
  g.font = '800 13px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
  g.textAlign = 'center'; g.textBaseline = 'middle'
  g.fillText(qtyText, W - 42, 74.5)
  g.restore()

  // 中央主题宝珠（原站用着色器画球体；这里把球体烘焙进贴图，保留同款受光）
  const cx = W / 2, cy = 198, R = 68
  const outerGlow = g.createRadialGradient(cx, cy, R * 0.45, cx, cy, R * 1.48)
  outerGlow.addColorStop(0, cFoil + '99'); outerGlow.addColorStop(0.55, cFoil + '28'); outerGlow.addColorStop(1, 'transparent')
  g.fillStyle = outerGlow; g.fillRect(cx - R * 1.5, cy - R * 1.5, R * 3, R * 3)

  const themePal = {
    all: ['#1853b8', '#48a8ff', '#5fd98c', '#fff3c4'],
    jinhuan: ['#0d5c45', '#2ab88a', '#f2cf78', '#fff8de'],
    china: ['#6e1318', '#c73a32', '#f7cf6e', '#ffecc2'],
    world: ['#163b70', '#3d7cc9', '#ebd28a', '#ffffff'],
    tech: ['#0a2e3d', '#198ea1', '#66ffe0', '#d4fff8'],
    anime: ['#4f1b61', '#c74ba0', '#ffc2ec', '#fff0fa'],
    game: ['#232069', '#5e65e0', '#9ee6ff', '#ffffff'],
    myth: ['#592b0c', '#c77220', '#ffe078', '#fff8d6'],
  }[pack.theme] || ['#1853b8', '#48a8ff', '#5fd98c', '#fff3c4']
  if (pack.tier === 'gold') { themePal[0] = '#6e450a'; themePal[1] = '#d99e26'; themePal[2] = '#ffe999'; themePal[3] = '#ffffff' }
  else if (pack.tier === 'legend') { themePal[0] = '#381254'; themePal[1] = '#d6459e'; themePal[2] = '#5fffe0'; themePal[3] = '#ffe680' }

  g.save()
  g.beginPath(); g.arc(cx, cy, R, 0, TAU); g.clip()
  const base = g.createRadialGradient(cx - 22, cy - 24, 6, cx, cy, R * 1.12)
  base.addColorStop(0, themePal[1]); base.addColorStop(0.62, themePal[0]); base.addColorStop(1, '#070812')
  g.fillStyle = base; g.fillRect(cx - R, cy - R, R * 2, R * 2)
  for (let i = 0; i < 10; i++) {
    g.fillStyle = i % 2 === 0 ? themePal[2] : themePal[3]
    g.globalAlpha = i % 2 === 0 ? 0.52 : 0.26
    g.beginPath()
    g.ellipse(cx + (rand() - 0.5) * R * 1.35, cy + (rand() - 0.5) * R * 1.2, 15 + rand() * 26, 8 + rand() * 17, rand() * Math.PI, 0, TAU)
    g.fill()
  }
  g.globalAlpha = 1
  const hi = g.createRadialGradient(cx - 25, cy - 26, 3, cx - 18, cy - 20, 42)
  hi.addColorStop(0, 'rgba(255,255,255,0.92)'); hi.addColorStop(0.42, 'rgba(255,255,255,0.22)'); hi.addColorStop(1, 'transparent')
  g.fillStyle = hi; g.fillRect(cx - R, cy - R, R * 2, R * 2)
  const rim = g.createRadialGradient(cx, cy, R * 0.72, cx, cy, R)
  rim.addColorStop(0, 'transparent'); rim.addColorStop(1, themePal[2] + 'cc')
  g.fillStyle = rim; g.fillRect(cx - R, cy - R, R * 2, R * 2)
  g.restore()

  g.save()
  g.strokeStyle = 'rgba(255,255,255,0.34)'; g.lineWidth = 1.6
  g.beginPath(); g.ellipse(cx, cy, R * 1.24, R * 0.34, -0.28, -0.15, Math.PI + 0.15); g.stroke()
  g.restore()

  const label = pack.name || '基础包'
  g.save()
  g.font = '900 24px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
  const tw = Math.min(W - 44, g.measureText(label).width + 38)
  g.fillStyle = 'rgba(12,12,28,0.46)'
  roundRect(g, (W - tw) / 2, 294, tw, 40, 10); g.fill()
  g.strokeStyle = 'rgba(255,255,255,0.22)'; g.lineWidth = 1.2; g.stroke()
  g.fillStyle = '#ffffff'
  g.shadowColor = 'rgba(0,0,0,0.45)'; g.shadowBlur = 6; g.shadowOffsetY = 2
  g.textAlign = 'center'; g.textBaseline = 'middle'
  g.fillText(label, W / 2, 315)
  g.restore()

  const minRank = pack.ratePreset === 'legend' ? 3 : pack.ratePreset === 'gold' ? 2 : 0
  const chipW = 30, chipGap = 6
  const totalW = RARITY_LIST.length * chipW + (RARITY_LIST.length - 1) * chipGap
  let bx = (W - totalW) / 2
  const by = 348
  RARITY_LIST.forEach((r, idx) => {
    g.save()
    g.globalAlpha = idx < minRank ? 0.22 : 0.96
    if (r === 'UR') {
      const ug = g.createLinearGradient(bx, by, bx + chipW, by + 18)
      ug.addColorStop(0, '#f2b830'); ug.addColorStop(0.5, '#e54c9b'); ug.addColorStop(1, '#44a8e5')
      g.fillStyle = ug
    } else g.fillStyle = RARITY_BG[r]
    roundRect(g, bx, by, chipW, 18, 5); g.fill()
    g.fillStyle = '#ffffff'
    g.font = '900 10px ui-monospace, SFMono-Regular, monospace'
    g.textAlign = 'center'; g.textBaseline = 'middle'
    g.fillText(r, bx + chipW / 2, by + 9.5)
    g.restore()
    bx += chipW + chipGap
  })
  return off
}

// 卡包背面贴图：深色箔纸 + 烫金框 + 竖排字标。
function renderPackBack(pack) {
  const W = 832, H = 1200
  const off = document.createElement('canvas')
  off.width = W; off.height = H
  const g = off.getContext('2d')
  const [cTop, cBot, cFoil] = pack.colors || ['#263973', '#161b3e', '#6cb4ff']
  const bg = g.createLinearGradient(0, 0, W * 0.4, H)
  bg.addColorStop(0, cBot); bg.addColorStop(0.55, '#10142a'); bg.addColorStop(1, '#07070f')
  g.fillStyle = bg; g.fillRect(0, 0, W, H)
  const glow = g.createRadialGradient(W * 0.5, H * 0.46, 20, W * 0.5, H * 0.46, W * 0.7)
  glow.addColorStop(0, cFoil + '2e'); glow.addColorStop(1, 'transparent')
  g.fillStyle = glow; g.fillRect(0, 0, W, H)

  const rand = mulberry32(seedFrom(pack.id + ':back'))
  g.strokeStyle = 'rgba(255,255,255,0.05)'
  for (let i = 0; i < 26; i++) {
    const y = rand() * H
    g.lineWidth = 1 + rand() * 2
    g.beginPath(); g.moveTo(0, y); g.lineTo(W, y + (rand() - 0.5) * 40); g.stroke()
  }

  const gold = g.createLinearGradient(0, 0, W, H)
  gold.addColorStop(0, '#8a6428'); gold.addColorStop(0.35, '#f6e6bd'); gold.addColorStop(0.6, '#b98e4c'); gold.addColorStop(1, '#e5c684')
  g.strokeStyle = gold; g.lineWidth = 6
  roundRect(g, 52, 52, W - 104, H - 104, 26); g.stroke()
  g.lineWidth = 2; g.globalAlpha = 0.6
  roundRect(g, 76, 76, W - 152, H - 152, 18); g.stroke()
  g.globalAlpha = 1

  g.save()
  g.translate(W / 2, H / 2)
  g.textAlign = 'center'; g.textBaseline = 'middle'
  g.fillStyle = gold
  g.font = '900 150px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'
  g.fillText('抽', 0, -170)
  g.font = '900 110px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'
  g.fillText('一', 0, -40)
  g.fillText('下', 0, 90)
  g.globalAlpha = 0.85
  g.fillStyle = '#f6e6bd'
  g.font = '800 30px ui-monospace, SFMono-Regular, monospace'
  g.letterSpacing = '8px'
  g.fillText('JINHUAN', 0, 250)
  g.restore()
  return off
}

function packToSquare(label) {
  const square = document.createElement('canvas')
  square.width = square.height = 1024
  square.getContext('2d').drawImage(label, 0, 0, 1024, 1024)
  return square
}

export function createPack3D(canvas, shadowEl, initialPack, opts = {}) {
  const pouch = opts.pouchEl || canvas.parentElement
  let pack = initialPack
  let front = packToSquare(renderPackArtwork(pack))
  let back = packToSquare(renderPackBack(pack))

  // 袋口光束画布（原站 #ribbons），由宿主插入到卡包容器里
  const ribbons = document.createElement('canvas')
  ribbons.className = 'dr-ribbons-canvas'
  ribbons.setAttribute('aria-hidden', 'true')
  const rctx = ribbons.getContext('2d')

  const state = {
    ok: false, gl: null, tex: [], u: null, count: 0,
    face: 0, spin: 1, fly: 0, flyStart: 0, glow: PACK_GLOW[0], last: 0, raf: 0,
    progress: 0, tearFrom: 0, tearStart: 0, tearing: false, openCb: null, peakFired: false,
    spring: null, destroyed: false, rarity: 'SSR',
  }
  let dpr = Math.min(window.devicePixelRatio || 1, 2)
  let motes = [], moteLast = 0, moteBurst = 0

  // 指针倾斜的弹簧状态
  let rotY = 0, rotX = 0, targetY = 0, targetX = 0, velY = 0, velX = 0, pointerActive = false
  const spring = (dt) => {
    const k = 110, damp = 14
    velY += ((targetY - rotY) * k - velY * damp) * dt
    velX += ((targetX - rotX) * k - velX * damp) * dt
    rotY += velY * dt; rotX += velX * dt
  }

  const tierIndex = (r) => Math.max(0, RARITY_LIST.indexOf(r || 'SSR'))
  function setRarity(r) {
    if (!r) return
    state.rarity = r
    state.glow = PACK_GLOW[tierIndex(r)]
  }

  function initGL() {
    try {
      const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true })
      if (!gl) return false
      const compile = (type, src) => {
        const sh = gl.createShader(type)
        gl.shaderSource(sh, src); gl.compileShader(sh)
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh))
        return sh
      }
      const prog = gl.createProgram()
      gl.attachShader(prog, compile(gl.VERTEX_SHADER, PACK_VS))
      gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, PACK_FS))
      gl.bindAttribLocation(prog, 0, 'aP'); gl.linkProgram(prog)
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog))
      gl.useProgram(prog)
      const NU = 44, NV = 72, verts = []
      for (const side of [1, -1]) for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
        const u0 = i / NU, u1 = (i + 1) / NU, v0 = j / NV, v1 = (j + 1) / NV
        verts.push(u0, v0, side, u1, v0, side, u1, v1, side, u0, v0, side, u1, v1, side, u0, v1, side)
      }
      state.count = verts.length / 3
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW)
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0)
      state.u = {}
      for (const name of ['uM', 'uTear', 'uPass', 'uFly', 'uAspect', 'uKappa', 'uScale', 'uTime', 'uAlpha', 'uGlow', 'uTex', 'uTexB', 'uTexE', 'uSpin']) state.u[name] = gl.getUniformLocation(prog, name)
      state.tex = [gl.createTexture(), gl.createTexture(), gl.createTexture()]
      gl.uniform1i(state.u.uTex, 0); gl.uniform1i(state.u.uTexB, 1); gl.uniform1i(state.u.uTexE, 2)
      const dummy = document.createElement('canvas'); dummy.width = dummy.height = 2
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, state.tex[2])
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, dummy)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.enable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.clearColor(0, 0, 0, 0)
      state.gl = gl; state.ok = true
      uploadTextures()
      canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); state.ok = false })
      canvas.addEventListener('webglcontextrestored', () => { if (initGL()) wake() })
      return true
    } catch (e) {
      state.ok = false
      return false
    }
  }

  function uploadTextures() {
    const gl = state.gl
    ;[front, back].forEach((source, i) => {
      gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, state.tex[i])
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
      gl.generateMipmap(gl.TEXTURE_2D)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    })
  }

  function size() {
    const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr)
    if (w && h && (canvas.width !== w || canvas.height !== h)) { canvas.width = w; canvas.height = h }
  }

  function matrix(yaw, pitch, roll) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cx = Math.cos(pitch), sx = Math.sin(pitch), cz = Math.cos(roll), sz = Math.sin(roll)
    return [cy * cz + sy * sx * sz, cx * sz, -sy * cz + cy * sx * sz, -cy * sz + sy * sx * cz, cx * cz, sy * sz + cy * sx * cz, sy * cx, -sx, cy * cx]
  }

  function draw(now) {
    if (!state.ok) return
    const gl = state.gl, u = state.u, c = canvas
    size()
    if (!c.width || !c.height) return
    const t = now / 1000
    const dt = Math.min(0.05, Math.max(0, (now - state.last) / 1000)); state.last = now
    spring(dt)
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    const progress = state.progress
    const target = state.tearing || progress > 0 ? 1 : 0
    state.face += (target - state.face) * (still ? 1 : 1 - Math.exp(-dt * 11))
    state.spin *= still ? 0 : Math.exp(-dt * 3.4)
    if (state.spin < 0.001) state.spin = 0
    const loose = 1 - state.face
    const baseYaw = (still ? 0 : 0.44 * Math.sin(t * 0.85)) * loose - 6.2 * state.spin * state.spin
    const pitch = (still ? 0 : 0.09 * Math.sin(t * 0.6 + 1) - 0.05) * loose + rotX
    const roll = -0.07 * loose
    const yaw = baseYaw + rotY
    if (state.flyStart) state.fly = Math.min(1, Math.pow((now - state.flyStart) / 430, 1.4))
    const m = matrix(yaw, pitch, roll)
    gl.viewport(0, 0, c.width, c.height); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    gl.uniformMatrix3fv(u.uM, false, m)
    gl.uniform1f(u.uAspect, c.width / c.height)
    gl.uniform1f(u.uTear, progress)
    gl.uniform1f(u.uKappa, 0.55 + 1.25 * progress)
    gl.uniform1f(u.uScale, 1 - 0.45 * state.spin)
    gl.uniform1f(u.uTime, t)
    gl.uniform1f(u.uSpin, -2000) // 球体由贴图承担，关闭着色器球体分支
    const shine = Math.min(1, progress * 3)
    gl.uniform3f(u.uGlow, state.glow[0] * shine, state.glow[1] * shine, state.glow[2] * shine)
    gl.uniform1f(u.uPass, 0); gl.uniform1f(u.uFly, 0); gl.uniform1f(u.uAlpha, 1)
    gl.drawArrays(gl.TRIANGLES, 0, state.count)
    if (progress > 0 && state.fly < 1) {
      gl.uniform1f(u.uPass, 1); gl.uniform1f(u.uFly, state.fly); gl.uniform1f(u.uAlpha, 1 - state.fly)
      gl.drawArrays(gl.TRIANGLES, 0, state.count)
    }
  }

  // 袋口光束 + 星尘（含撕裂时向上喷出的细碎光点）
  function drawMouth(now) {
    const dprNow = Math.min(window.devicePixelRatio || 1, 2)
    const w = Math.round(innerWidth * dprNow), h = Math.round(innerHeight * dprNow)
    if (ribbons.width !== w || ribbons.height !== h) { ribbons.width = w; ribbons.height = h }
    rctx.setTransform(dprNow, 0, 0, dprNow, 0, 0)
    rctx.clearRect(0, 0, innerWidth, innerHeight)
    const dt = Math.min(0.05, Math.max(0, (now - moteLast) / 1000)); moteLast = now
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || (state.progress <= 0 && !motes.length)) return
    const pouchRect = pouch.getBoundingClientRect()
    const colors = MOUTH_COLORS[tierIndex(state.rarity)]
    const p = state.progress
    const burst = state.flyStart ? Math.min(1, (now - state.flyStart) / 420) : 0
    const eb = 1 - Math.pow(1 - burst, 3)
    const x0 = pouchRect.x + pouchRect.width * 0.04
    const x1 = pouchRect.x + pouchRect.width * Math.max(0.1, p * 0.97)
    const y = pouchRect.y + pouchRect.height * 0.135
    if (p > 0) {
      const shine = Math.min(1, p * 3) * (1 - burst * 0.5), rays = 11, span = Math.max(1, x1 - x0)
      for (let i = 0; i < rays; i++) {
        const f = (i + 0.5) / rays, bx = x0 + span * f, color = colors[i % colors.length]
        const angle = -Math.PI / 2 + (f - 0.5) * (0.55 + eb * 1.5) + Math.sin(now * 0.0014 + i * 2.1) * 0.07
        const length = pouchRect.height * (0.3 + 0.55 * p) * (1 + 0.25 * Math.sin(now * 0.003 + i * 1.7)) + eb * innerHeight * 0.9
        const dx = Math.cos(angle), dy = Math.sin(angle), near = span / rays * 0.6, far = near + length * (0.07 + eb * 0.05)
        const g = rctx.createLinearGradient(bx, y, bx + dx * length, y + dy * length)
        g.addColorStop(0, hexA(color, 0.62 * shine)); g.addColorStop(0.35, hexA(color, 0.3 * shine)); g.addColorStop(1, hexA(color, 0))
        rctx.fillStyle = g; rctx.beginPath()
        rctx.moveTo(bx + dy * near, y - dx * near)
        rctx.lineTo(bx + dx * length + dy * far, y + dy * length - dx * far)
        rctx.lineTo(bx + dx * length - dy * far, y + dy * length + dx * far)
        rctx.lineTo(bx - dy * near, y + dx * near)
        rctx.closePath(); rctx.fill()
      }
      const cxm = (x0 + x1) / 2
      const glow = rctx.createRadialGradient(cxm, y, 0, cxm, y, span * 0.7 + 20)
      glow.addColorStop(0, `rgba(255,255,255,${0.9 * shine})`)
      glow.addColorStop(0.3, hexA(colors[0], 0.5 * shine))
      glow.addColorStop(1, hexA(colors[0], 0))
      rctx.fillStyle = glow; rctx.fillRect(x0 - 60, y - 70, span + 120, 110)
      let spawn = dt * (30 + 90 * p) * (state.tearing || state.flyStart ? 1 : 0.4)
      if (state.flyStart && moteBurst !== state.flyStart) { moteBurst = state.flyStart; spawn += 110 }
      for (let n = Math.floor(spawn) + (Math.random() < spawn % 1 ? 1 : 0); n > 0; n--) {
        const fast = !!state.flyStart, a = -Math.PI / 2 + (Math.random() - 0.5) * (fast ? 2.2 : 1), v = (fast ? 260 : 70) + Math.random() * (fast ? 620 : 170)
        motes.push({
          x: x0 + Math.random() * span, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
          age: 0, life: 0.5 + Math.random() * 0.9, size: 1.2 + Math.random() * 3.4,
          color: colors[Math.floor(Math.random() * colors.length)], star: Math.random() < 0.22,
        })
      }
    }
    motes = motes.filter((m) => (m.age += dt) < m.life)
    if (motes.length > 230) motes.splice(0, motes.length - 230)
    for (const m of motes) {
      m.vx *= Math.exp(-1.6 * dt); m.vy = m.vy * Math.exp(-1.6 * dt) + 60 * dt; m.x += m.vx * dt; m.y += m.vy * dt
      const q = m.age / m.life, alpha = q < 0.15 ? q / 0.15 : 1 - (q - 0.15) / 0.85, r = m.size * (1.2 - 0.5 * q)
      rctx.globalAlpha = alpha; rctx.fillStyle = m.color; rctx.beginPath()
      if (m.star) {
        const k = r * 2.4
        rctx.moveTo(m.x, m.y - k); rctx.quadraticCurveTo(m.x, m.y, m.x + k, m.y); rctx.quadraticCurveTo(m.x, m.y, m.x, m.y + k)
        rctx.quadraticCurveTo(m.x, m.y, m.x - k, m.y); rctx.quadraticCurveTo(m.x, m.y, m.x, m.y - k)
      } else rctx.arc(m.x, m.y, r, 0, TAU)
      rctx.fill()
    }
    rctx.globalAlpha = 1
  }

  let lastDraw = 0
  function frame(now) {
    state.raf = 0
    if (state.destroyed) return
    // 撕包动画时间线
    if (state.tearing) {
      const p0 = state.tearFrom
      const dur = (matchMedia('(prefers-reduced-motion: reduce)').matches ? 240 : 760) * (1 - p0)
      const linear = dur > 0 ? Math.min(1, Math.max(0, (now - state.tearStart) / dur)) : 1
      const step = linear < 0.5 ? 2 * linear * linear : 1 - Math.pow(-2 * linear + 2, 2) / 2
      state.progress = p0 + (1 - p0) * step
      if (linear >= 1) {
        state.progress = 1; state.tearing = false
        state.flyStart = now
        if (state.openCb) { const cb = state.openCb; state.openCb = null; cb() }
      }
    } else if (state.spring) {
      const { start, distance } = state.spring
      const time = Math.max(0, (now - start) / 1000)
      const left = distance * (1 + 16 * time) * Math.exp(-16 * time)
      if (left < 0.0015 || time > 0.56) { state.spring = null; state.progress = 0 }
      else state.progress = left
    }
    const idle = state.progress <= 0 && !state.tearing && !motes.length
    if (idle && now - lastDraw < 40) { state.raf = requestAnimationFrame(frame); return }
    lastDraw = now
    if (state.ok) draw(now)
    else drawFallback(now)
    if (state.progress > 0 || motes.length) drawMouth(now)
    state.raf = requestAnimationFrame(frame)
  }

  // WebGL 不可用时的降级：静态贴图 + 轻微倾斜，保证开包流程不断
  function drawFallback(now) {
    const g = canvas.getContext('2d')
    if (!g) return
    if (!canvas.width) { canvas.width = 460; canvas.height = 560 }
    const cw = canvas.width, ch = canvas.height
    g.clearRect(0, 0, cw, ch)
    const t = now / 1000
    const yaw = Math.sin(t * 0.85) * 0.18 + rotY
    g.save()
    g.translate(cw / 2, ch / 2)
    g.rotate(yaw * 0.12)
    g.scale(Math.max(0.05, Math.abs(Math.cos(yaw))), 1)
    const w = cw * 0.6, h = ch * 0.72
    g.drawImage(front, -w / 2, -h / 2, w, h)
    g.restore()
  }

  function wake() {
    state.last = performance.now()
    if (!state.raf) state.raf = requestAnimationFrame(frame)
  }

  initGL()
  canvas.width = 460; canvas.height = 560
  wake()

  return {
    ribbons,
    get progress() { return state.progress },
    get rarity() { return state.rarity },
    setPack(next) {
      pack = next
      front = packToSquare(renderPackArtwork(pack))
      back = packToSquare(renderPackBack(pack))
      if (state.ok) uploadTextures()
      state.progress = 0; state.tearing = false; state.spring = null; state.fly = 0; state.flyStart = 0
      state.openCb = null; motes = []
      wake()
    },
    setPointer(nx, ny, active) {
      pointerActive = active
      if (active) { targetY = (nx - 0.5) * 0.56; targetX = (0.5 - ny) * 0.36 }
      else { targetY = 0; targetX = 0 }
      wake()
    },
    setTear(p) {
      state.tearing = false
      state.openCb = null
      state.spring = null
      state.progress = Math.max(0, Math.min(1, p))
      wake()
    },
    snapBack() {
      if (state.tearing) return
      const distance = state.progress
      if (distance <= 0) { state.progress = 0; wake(); return }
      state.spring = { start: performance.now(), distance }
      wake()
    },
    playOpen(onPeak, rarityHint = 'SR') {
      if (state.tearing) return
      setRarity(rarityHint)
      state.openCb = onPeak
      state.spring = null
      state.tearFrom = state.progress
      state.tearStart = performance.now()
      state.tearing = true
      state.fly = 0; state.flyStart = 0
      wake()
    },
    setRarityHint(r) { setRarity(r) },
    reset() {
      state.progress = 0; state.tearing = false; state.spring = null; state.fly = 0; state.flyStart = 0
      state.openCb = null; motes = []
      rctx.setTransform(1, 0, 0, 1, 0, 0); rctx.clearRect(0, 0, ribbons.width, ribbons.height)
      wake()
    },
    destroy() {
      state.destroyed = true
      if (state.raf) cancelAnimationFrame(state.raf)
      state.raf = 0
      ribbons.remove()
    },
  }
}

// 货架/市场用的平面卡包缩略图（原站 packThumb），按卡包缓存
const thumbCache = new Map()
export function packThumbDataUrl(pack) {
  const key = pack.id || pack.key || 'pack'
  if (thumbCache.has(key)) return thumbCache.get(key)
  const art = renderPackArtwork(pack)
  const url = art.toDataURL('image/png')
  thumbCache.set(key, url)
  return url
}

function hexA(hex, a) {
  const s = hex.replace('#', '')
  const v = s.length === 3 ? s.split('').map((c) => c + c).join('') : s
  return `rgba(${parseInt(v.slice(0, 2), 16)},${parseInt(v.slice(2, 4), 16)},${parseInt(v.slice(4, 6), 16)},${a})`
}

// ── 市场货架 3D 小卡包（原站 mountMiniPack 的轻量版）──
// 所有货架共用一块离屏 WebGL 画布，画完把像素拷到各自的 2D canvas；
// 悬浮/摆动交给 CSS（.offer-pack 上的 offer-float），不会每帧占用 GPU。
const miniPack = { tried: false, ok: false, gl: null, canvas: null, u: null, count: 0, tex: new Map() }

function initMiniPack() {
  if (miniPack.tried) return miniPack.ok
  miniPack.tried = true
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 300; canvas.height = 400
    const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true, preserveDrawingBuffer: true })
    if (!gl) return false
    const compile = (type, src) => {
      const sh = gl.createShader(type)
      gl.shaderSource(sh, src); gl.compileShader(sh)
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh))
      return sh
    }
    const prog = gl.createProgram()
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, PACK_VS))
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, PACK_FS))
    gl.bindAttribLocation(prog, 0, 'aP'); gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog))
    gl.useProgram(prog)
    const NU = 30, NV = 48, verts = []
    for (const side of [1, -1]) for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
      const u0 = i / NU, u1 = (i + 1) / NU, v0 = j / NV, v1 = (j + 1) / NV
      verts.push(u0, v0, side, u1, v0, side, u1, v1, side, u0, v0, side, u1, v1, side, u0, v1, side)
    }
    miniPack.count = verts.length / 3
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0)
    miniPack.u = {}
    for (const name of ['uM', 'uTear', 'uPass', 'uFly', 'uAspect', 'uKappa', 'uScale', 'uTime', 'uAlpha', 'uGlow', 'uTex', 'uTexB', 'uTexE', 'uSpin']) miniPack.u[name] = gl.getUniformLocation(prog, name)
    gl.uniform1i(miniPack.u.uTex, 0); gl.uniform1i(miniPack.u.uTexB, 1); gl.uniform1i(miniPack.u.uTexE, 2)
    const dummy = document.createElement('canvas'); dummy.width = dummy.height = 2
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, dummy)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.clearColor(0, 0, 0, 0)
    Object.assign(miniPack, { ok: true, gl, canvas })
    return true
  } catch (e) { miniPack.ok = false; return false }
}

function miniTextures(pack) {
  const key = `${pack.id || 'pack'}|${pack.name || ''}|${pack.count || 1}|${(pack.colors || []).join(',')}|${pack.min_rarity || pack.guarantee || ''}`
  if (miniPack.tex.has(key)) return miniPack.tex.get(key)
  const gl = miniPack.gl
  if (miniPack.tex.size >= 48) {
    const oldest = miniPack.tex.keys().next().value
    const oldPair = miniPack.tex.get(oldest)
    if (oldPair) oldPair.forEach((t) => gl.deleteTexture(t))
    miniPack.tex.delete(oldest)
  }
  const square = (label) => {
    const c = document.createElement('canvas'); c.width = c.height = 512
    c.getContext('2d').drawImage(label, 0, 0, 512, 512)
    return c
  }
  const pair = [renderPackArtwork(pack), renderPackBack(pack)].map((label) => {
    const t = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, square(label))
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return t
  })
  miniPack.tex.set(key, pair)
  return pair
}

export function renderMiniPack(canvas, pack, phase = 0, roll = 0) {
  if (!initMiniPack() || !miniPack.ok) return false
  const gl = miniPack.gl, u = miniPack.u
  try {
    const [front, back] = miniTextures(pack)
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, front)
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, back)
    gl.viewport(0, 0, 300, 400); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    const yaw = 0.34, pitch = -0.04, cy = Math.cos(yaw), sy = Math.sin(yaw), cx = Math.cos(pitch), sx = Math.sin(pitch), cz = Math.cos(roll), sz = Math.sin(roll)
    gl.uniformMatrix3fv(u.uM, false, [cy * cz + sy * sx * sz, cx * sz, -sy * cz + cy * sx * sz, -cy * sz + sy * sx * cz, cx * cz, sy * sz + cy * sx * cz, sy * cx, -sx, cy * cx])
    gl.uniform1f(u.uAspect, 300 / 400)
    gl.uniform1f(u.uTear, 0); gl.uniform1f(u.uKappa, 0.55); gl.uniform1f(u.uScale, 1.32)
    gl.uniform1f(u.uTime, phase); gl.uniform3f(u.uGlow, 0, 0, 0)
    gl.uniform1f(u.uPass, 0); gl.uniform1f(u.uFly, 0); gl.uniform1f(u.uAlpha, 1)
    gl.uniform1f(u.uSpin, -2000)
    gl.drawArrays(gl.TRIANGLES, 0, miniPack.count)
    const w = Math.round(canvas.clientWidth * 2), h = Math.round(canvas.clientHeight * 2)
    if (!w || !h) return false
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
    const ctx = canvas.getContext('2d')
    ctx.clearRect(0, 0, w, h)
    ctx.drawImage(miniPack.canvas, 0, 0, w, h)
    return true
  } catch (e) { return false }
}
