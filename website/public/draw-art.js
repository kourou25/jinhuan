// 「抽一下」高精细度像素角色立绘层 + 纸张纹理生成器
// 背景由 7 套 16-bit 等距微缩世界 WebP (/draw-bg/{theme}.webp) 负责，
// 本模块在透明画布前景绘制高辨识度、带明暗层次与高光的 16-bit Q 版角色精灵 + 稀有度光效。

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

// 简单颜色调亮/调暗，给 16-bit 角色增加明暗三层体积感
function shadeHex(hex, amt) {
  if (!hex || hex[0] !== '#' || (hex.length !== 7 && hex.length !== 4)) return hex || '#888888'
  let r, g, b
  if (hex.length === 4) {
    r = parseInt(hex[1] + hex[1], 16); g = parseInt(hex[2] + hex[2], 16); b = parseInt(hex[3] + hex[3], 16)
  } else {
    r = parseInt(hex.slice(1, 3), 16); g = parseInt(hex.slice(3, 5), 16); b = parseInt(hex.slice(5, 7), 16)
  }
  const cl = (v) => Math.max(0, Math.min(255, Math.round(v + amt)))
  return `rgb(${cl(r)},${cl(g)},${cl(b)})`
}

// 一次性生成 128×128 可平铺细腻亚麻纸张噪点纹理（缓存复用，零网络请求、零滤镜卡顿）
let cachedGrainUrl = null
export function getPaperGrainDataUrl() {
  if (cachedGrainUrl) return cachedGrainUrl
  const S = 128
  const c = document.createElement('canvas')
  c.width = S; c.height = S
  const g = c.getContext('2d')
  const img = g.createImageData(S, S)
  const d = img.data
  const rand = mulberry32(20261203)
  for (let i = 0; i < S * S; i++) {
    const v = 230 + Math.floor((rand() - 0.5) * 34)
    const idx = i * 4
    d[idx] = v
    d[idx + 1] = v - 3
    d[idx + 2] = v - 9
    d[idx + 3] = 28
  }
  g.putImageData(img, 0, 0)
  cachedGrainUrl = c.toDataURL('image/png')
  return cachedGrainUrl
}

const VALID_THEMES = new Set(['jinhuan', 'china', 'world', 'tech', 'anime', 'game', 'myth'])
export function getThemeBackdropUrl(theme) {
  const key = VALID_THEMES.has(theme) ? theme : 'world'
  return `/draw-bg/${key}.webp`
}

// 为核心知名人物定制辨识度极高的像素外貌特征（发型/胡须/帽饰/衣色/披风/手持道具）
const CHAR_LOOKS = {
  // 华夏群星
  'china:qinshihuang': { hair: '#1d1c22', hat: 'emperor', robe: '#1f1b28', trim: '#f2c85b', cape: '#7d1e28', prop: 'sword', beard: 'short' },
  'china:libai': { hair: '#1b1d26', hat: 'topknot', robe: '#f2f0e6', trim: '#6ea4d9', cape: '#dce6f2', prop: 'gourd' },
  'china:zhugeliang': { hair: '#20222b', hat: 'guan', robe: '#ebe6d6', trim: '#4b7a68', cape: '#c9d4cc', prop: 'fan', beard: 'short' },
  'china:sushi': { hair: '#252220', hat: 'dongpo', robe: '#c8b898', trim: '#4b6b63', prop: 'scroll', beard: 'short' },
  'china:wuzetian': { hair: '#1a1820', hat: 'empress', robe: '#9e1f3d', trim: '#f7d16a', cape: '#6b1228', prop: 'orb', female: true },
  'china:caocao': { hair: '#262328', hat: 'crown', robe: '#3a2c4f', trim: '#e0b458', cape: '#241a33', prop: 'sword', beard: 'short' },
  'china:hanwudi': { hair: '#1c1b22', hat: 'emperor', robe: '#7a221c', trim: '#f2c85b', cape: '#4a1210', prop: 'sword' },
  'china:liqingzhao': { hair: '#1a1a24', hat: 'hairpin', robe: '#d9c8e6', trim: '#8a5ca8', prop: 'scroll', female: true },
  'china:luxun': { hair: '#1c1c1e', hat: 'short', robe: '#474540', trim: '#8a8272', prop: 'scroll', beard: 'mustache' },
  'china:yuanlongping': { hair: '#8c8c90', hat: 'straw', robe: '#e8e4d4', trim: '#4d8a4b', prop: 'wheat' },
  // 世界先贤
  'world:davinci': { hair: '#d8d4ca', hat: 'beret', robe: '#7a422b', trim: '#e3b864', cape: '#4f281a', prop: 'scroll', beard: 'long' },
  'world:einstein': { hair: '#eceae4', hat: 'wild', robe: '#59554d', trim: '#b8af9e', prop: 'orb', beard: 'mustache' },
  'world:newton': { hair: '#d8d3c8', hat: 'wig', robe: '#3d2f4d', trim: '#e0c47a', cape: '#281e33', prop: 'apple' },
  'world:darwin': { hair: '#e8e4dc', hat: 'none', robe: '#3d362c', trim: '#9e8966', cape: '#2b251e', prop: 'book', beard: 'long' },
  'world:tesla': { hair: '#1e1d24', hat: 'slick', robe: '#262b38', trim: '#6ef0ff', prop: 'bolt', beard: 'mustache' },
  'world:curie': { hair: '#5c4432', hat: 'bun', robe: '#2d3538', trim: '#7ff5c5', prop: 'orb', female: true },
  'world:napoleon': { hair: '#382c24', hat: 'bicorne', robe: '#1e3059', trim: '#f2c86b', cape: '#7d1e28', prop: 'sword' },
  'world:vangogh': { hair: '#cc6428', hat: 'straw', robe: '#2c4d82', trim: '#ffe066', prop: 'brush', beard: 'short' },
  'world:mozart': { hair: '#f0ece3', hat: 'wig', robe: '#8c2838', trim: '#f5d489', prop: 'note' },
  'world:cleopatra': { hair: '#14141c', hat: 'egypt', robe: '#f2e8cf', trim: '#f2c85b', cape: '#2a6b73', prop: 'orb', female: true },
  'world:shakespeare': { hair: '#4a3525', hat: 'none', robe: '#3b2430', trim: '#e8d8b8', prop: 'scroll', beard: 'short' },
  // 硅谷代码
  'tech:turing': { hair: '#3b2d22', hat: 'slick', robe: '#3c4a57', trim: '#66ffe0', prop: 'laptop' },
  'tech:linus': { hair: '#5c4632', hat: 'glasses', robe: '#2e4a3e', trim: '#7ef7b2', prop: 'laptop' },
  'tech:satoshi': { hair: '#14141c', hat: 'hood', robe: '#1e1d28', trim: '#ffd56b', cape: '#12111a', prop: 'orb' },
  'tech:jobs': { hair: '#3b3b40', hat: 'glasses', robe: '#1e1e22', trim: '#9a9aa6', prop: 'phone' },
  'tech:jensen': { hair: '#bcc0c9', hat: 'glasses', robe: '#1b1d21', trim: '#8cff57', prop: 'gpu' },
  'tech:musk': { hair: '#2e2a26', hat: 'short', robe: '#242938', trim: '#8ab8ff', prop: 'rocket' },
  'tech:lovelace': { hair: '#3b2620', hat: 'bun', robe: '#592d63', trim: '#e8b3ff', prop: 'scroll', female: true },
  'tech:karpathy': { hair: '#382d26', hat: 'short', robe: '#1f4a4f', trim: '#7ff5e8', prop: 'laptop' },
  // 二次元精选
  'anime:frieren': { hair: '#edf1fa', hat: 'twintails', robe: '#f7f6f2', trim: '#deb864', cape: '#e2e6f0', prop: 'staff', female: true, elf: true },
  'anime:gojo': { hair: '#f2f6ff', hat: 'blindfold', robe: '#1a1e2e', trim: '#6be0ff', prop: 'orb' },
  'anime:miku': { hair: '#45d9cb', hat: 'twintails', robe: '#2c303a', trim: '#5fffe8', prop: 'note', female: true },
  'anime:luffy': { hair: '#1c1c22', hat: 'straw_red', robe: '#c92a2a', trim: '#ffe066', cape: '#8c1b1b', prop: 'fist' },
  'anime:makima': { hair: '#d95d55', hat: 'long', robe: '#f2f2f5', trim: '#222228', prop: 'orb', female: true },
  'anime:bocchi': { hair: '#f7a1c7', hat: 'bocchi', robe: '#f280b3', trim: '#ffe066', prop: 'guitar', female: true },
  'anime:goku': { hair: '#16161d', hat: 'spiky', robe: '#eb6c1a', trim: '#1d4ea8', prop: 'orb' },
  'anime:naruto': { hair: '#f7d24c', hat: 'headband', robe: '#eb6f24', trim: '#22242c', prop: 'orb' },
  'anime:lelouch': { hair: '#191926', hat: 'long', robe: '#1f1636', trim: '#d28aff', cape: '#3b1c5c', prop: 'orb' },
  'anime:yukino': { hair: '#181b28', hat: 'long', robe: '#223154', trim: '#e8eefc', prop: 'book', female: true },
  'anime:reze': { hair: '#48346e', hat: 'bun', robe: '#f0eef5', trim: '#b078ff', prop: 'orb', female: true },
  'anime:anya': { hair: '#f5a6bd', hat: 'anya', robe: '#22242e', trim: '#f2c85b', prop: 'star', female: true },
  'anime:rei': { hair: '#8ec8f7', hat: 'bob', robe: '#f2f6fc', trim: '#4b86d4', prop: 'orb', female: true },
  'anime:levi': { hair: '#1c1d22', hat: 'short', robe: '#2b4738', trim: '#e8e4d8', cape: '#1d3629', prop: 'sword' },
  'anime:jotaro': { hair: '#1a1c24', hat: 'cap_black', robe: '#1d2238', trim: '#ffe075', cape: '#141729', prop: 'star' },
  'anime:kanna': { hair: '#dcd6f7', hat: 'horns', robe: '#f5e8f2', trim: '#d6a4ff', prop: 'bolt', female: true },
  'anime:chitanda': { hair: '#1a1a26', hat: 'long', robe: '#233259', trim: '#f2f4fa', prop: 'star', female: true },
  // 游戏传奇
  'game:link': { hair: '#f0d36e', hat: 'green_cap', robe: '#256e52', trim: '#96f2d7', cape: '#194d39', prop: 'sword' },
  'game:mario': { hair: '#4a2e1a', hat: 'red_cap', robe: '#d42c2c', trim: '#2856b8', prop: 'star', beard: 'mustache' },
  'game:pikachu': { hair: '#ffd83d', hat: 'pika', robe: '#ffd83d', trim: '#d93829', prop: 'bolt', creature: 'pika' },
  'game:destinedone': { hair: '#59361e', hat: 'crown_gold', robe: '#4a2b18', trim: '#f7cf72', cape: '#7d2020', prop: 'staff' },
  'game:twob': { hair: '#eef0f5', hat: 'blindfold', robe: '#1a1a22', trim: '#dcdce6', prop: 'sword', female: true },
  'game:tifa': { hair: '#1d181e', hat: 'long', robe: '#f2f2f5', trim: '#222228', prop: 'fist', female: true },
  'game:geralt': { hair: '#e8eaef', hat: 'long', robe: '#2b2d36', trim: '#c7cdd6', cape: '#1e2026', prop: 'sword', beard: 'short' },
  'game:kratos': { hair: '#d8b49c', hat: 'bald_red', robe: '#592020', trim: '#d4b483', prop: 'sword', beard: 'short' },
  'game:malenia': { hair: '#b83c2a', hat: 'helm_gold', robe: '#5c2c18', trim: '#f2c86b', cape: '#7d1e1e', prop: 'sword', female: true },
  'game:steve': { hair: '#4a321e', hat: 'square', robe: '#28a4b8', trim: '#3b4a9c', prop: 'sword' },
  'game:knight': { hair: '#f5f6fa', hat: 'horns', robe: '#2d3447', trim: '#d6deff', cape: '#3a4259', prop: 'sword', creature: 'knight' },
  'game:sans': { hair: '#f5f6fa', hat: 'skull', robe: '#3574c4', trim: '#ffffff', prop: 'bolt', creature: 'skull' },
  // 神话演义
  'myth:wukong': { hair: '#7a441e', hat: 'fillet', robe: '#b83222', trim: '#ffda66', cape: '#9e1c1c', prop: 'staff' },
  'myth:nezha': { hair: '#181822', hat: 'nezha', robe: '#cc2b36', trim: '#ffbe6b', cape: '#eb5246', prop: 'spear' },
  'myth:yangjian': { hair: '#1b1e29', hat: 'crown_silver', robe: '#2b4a78', trim: '#a8d8ff', cape: '#1c3357', prop: 'spear', thirdEye: true },
  'myth:nuwa': { hair: '#1b1a24', hat: 'empress', robe: '#246b5c', trim: '#f7df88', cape: '#479482', prop: 'orb', female: true },
  'myth:guanyu': { hair: '#1a1c20', hat: 'green_cap', robe: '#1f5e34', trim: '#f2cf6d', cape: '#134022', prop: 'spear', beard: 'long' },
  'myth:lvbu': { hair: '#1a1a22', hat: 'lu_crown', robe: '#7a1f32', trim: '#f7c56e', cape: '#4a121e', prop: 'spear' },
  'myth:daiyu': { hair: '#1a1a24', hat: 'hairpin', robe: '#d4e8dc', trim: '#f5b8cc', prop: 'flower', female: true },
  'myth:athena': { hair: '#593b22', hat: 'helm_gold', robe: '#f2efe6', trim: '#f5de8a', cape: '#2c4f8c', prop: 'spear', female: true },
  'myth:odin': { hair: '#dedbd2', hat: 'eyepatch', robe: '#26344f', trim: '#b8d0ff', cape: '#192338', prop: 'spear', beard: 'long' },
  'myth:zeus': { hair: '#e8e6e0', hat: 'laurel', robe: '#f2efe6', trim: '#ffe475', cape: '#d9c68a', prop: 'bolt', beard: 'long' },
  'myth:loki': { hair: '#1a2024', hat: 'horns_gold', robe: '#1b543b', trim: '#9eff8a', cape: '#123827', prop: 'orb' },
  'myth:change': { hair: '#1b1d28', hat: 'hairpin', robe: '#f5eefc', trim: '#ffe8a3', cape: '#d9c6f2', prop: 'orb', female: true },
}

function getCharacterLook(card, rand) {
  if (CHAR_LOOKS[card.char_key]) return CHAR_LOOKS[card.char_key]
  const [, c2, acc] = card.palette || ['#243b4a', '#48708a', '#f2cf78']
  const hatsByTheme = {
    china: ['topknot', 'guan', 'hairpin'],
    world: ['beret', 'wig', 'none'],
    tech: ['glasses', 'short', 'hood'],
    anime: ['spiky', 'long', 'twintails'],
    game: ['helm_gold', 'green_cap', 'hood'],
    myth: ['crown_gold', 'laurel', 'hairpin'],
    jinhuan: ['short', 'glasses', 'crown_gold'],
  }
  const propsByTheme = {
    china: ['scroll', 'fan', 'sword'],
    world: ['book', 'orb', 'brush'],
    tech: ['laptop', 'gpu', 'orb'],
    anime: ['star', 'orb', 'staff'],
    game: ['sword', 'staff', 'bolt'],
    myth: ['staff', 'orb', 'spear'],
    jinhuan: ['star', 'laptop', 'orb'],
  }
  const hats = hatsByTheme[card.theme] || ['short']
  const props = propsByTheme[card.theme] || ['orb']
  const hairs = ['#241e1a', '#4a3525', '#1b1d28', '#8a5a32', '#d4cfc4']
  return {
    hair: hairs[Math.floor(rand() * hairs.length)],
    hat: hats[Math.floor(rand() * hats.length)],
    robe: c2,
    trim: acc,
    cape: shadeHex(c2, -26),
    prop: props[Math.floor(rand() * props.length)],
  }
}

// 绘制 16-bit RPG 级精致分层像素角色立绘（带明暗三阶色、发丝高光、眼眸反光点、披风/衣襟与底座光环）
function drawDetailedChibi(g, cx, cy, look, rarity) {
  const px = (x, y, w, h, color) => { g.fillStyle = color; g.fillRect(Math.round(cx + x), Math.round(cy + y), w, h) }
  const skin = look.creature === 'pika' ? '#ffd83d' : look.creature === 'knight' || look.creature === 'skull' ? '#f5f6fa' : '#f9dac0'
  const skinMid = look.creature === 'pika' ? '#f0be26' : look.creature === 'knight' || look.creature === 'skull' ? '#dce1ed' : '#e6b898'
  const skinHi = look.creature === 'pika' ? '#fff099' : '#fff0e0'
  const hairBase = look.hair || '#262220'
  const hairHi = shadeHex(hairBase, 38)
  const hairDk = shadeHex(hairBase, -26)
  const robeBase = look.robe || '#3c5a78'
  const robeHi = shadeHex(robeBase, 26)
  const robeDk = shadeHex(robeBase, -28)
  const trim = look.trim || '#f2cf78'

  // 0) 脚下柔化椭圆形接触阴影 + 高稀有度脚下魔法光环
  g.fillStyle = 'rgba(10,12,18,0.48)'
  g.beginPath(); g.ellipse(cx, cy + 16, 15, 4.5, 0, 0, Math.PI * 2); g.fill()
  if (rarity === 'SR' || rarity === 'SSR' || rarity === 'UR') {
    const auraCol = rarity === 'UR' ? 'rgba(255,224,102,0.55)' : rarity === 'SSR' ? 'rgba(255,112,175,0.52)' : 'rgba(176,105,255,0.48)'
    g.strokeStyle = auraCol
    g.lineWidth = 1.4
    g.beginPath(); g.ellipse(cx, cy + 15.5, 18, 5.5, 0, 0, Math.PI * 2); g.stroke()
  }

  // 1) 后层披风 / 飘带
  if (look.cape) {
    px(-11, -1, 22, 15, '#191614')
    px(-10, 0, 20, 13, look.cape)
    px(-10, 10, 20, 3, shadeHex(look.cape, -20))
  }

  // 2) 长发后层（带明暗发尾）
  if (look.hat === 'long' || look.hat === 'twintails' || look.hat === 'bocchi') {
    px(-11, -15, 22, 22, '#191614')
    px(-10, -14, 20, 20, hairBase)
    px(-10, 2, 20, 4, hairDk)
  }
  if (look.hat === 'twintails') {
    px(-16, -12, 6, 20, '#191614'); px(-15, -11, 4, 18, hairBase); px(-15, -9, 2, 5, hairHi)
    px(10, -12, 6, 20, '#191614'); px(11, -11, 4, 18, hairBase); px(11, -9, 2, 5, hairHi)
  }

  // 3) 躯干与分层服饰（1px 墨线轮廓 + 肩部高光 + 腰带 + 靴子）
  px(-8, -1, 16, 15, '#191614')
  px(-7, 0, 14, 13, robeBase)
  px(-7, 0, 14, 2, robeHi)
  px(-7, 10, 14, 3, robeDk)
  // 中缝衣襟 / 装饰领口
  px(-2, 0, 4, 12, trim)
  px(-1, 1, 2, 3, '#fff9e6')
  // 腰带
  px(-7, 7, 14, 2, '#241e1a')
  px(-2, 7, 4, 2, trim)
  // 双臂与袖口
  px(-10, 1, 4, 8, '#191614'); px(-9, 2, 2, 4, robeBase); px(-9, 6, 2, 2, skin)
  px(6, 1, 4, 8, '#191614'); px(7, 2, 2, 4, robeBase); px(7, 6, 2, 2, skin)
  // 双脚与靴子
  px(-6, 13, 5, 4, '#191614'); px(-5, 14, 3, 2, '#3d2f28')
  px(1, 13, 5, 4, '#191614'); px(2, 14, 3, 2, '#3d2f28')

  // 4) 头部（更圆润的 18×16 精致 Q 版头型 + 脸颊立体阴影）
  px(-9, -18, 18, 17, '#191614')
  px(-8, -17, 16, 15, skin)
  px(-8, -5, 16, 3, skinMid)
  px(-6, -15, 4, 2, skinHi) // 额头微高光
  if (look.elf) {
    px(-12, -10, 4, 3, '#191614'); px(-11, -9, 3, 1, skin)
    px(8, -10, 4, 3, '#191614'); px(8, -9, 3, 1, skin)
  }

  // 5) 精致发型与发丝高光带
  if (look.hat !== 'bald_red' && !look.creature) {
    px(-10, -20, 20, 7, '#191614')
    px(-9, -19, 18, 6, hairBase)
    px(-7, -18, 14, 2, hairHi) // 天使圈发丝高光！
    px(-9, -14, 4, 5, hairBase); px(5, -14, 4, 5, hairBase)
    px(-4, -15, 3, 3, hairBase); px(1, -15, 2, 2, hairBase) // 层次刘海
  }
  if (look.hat === 'wild' || look.hat === 'spiky') {
    px(-12, -21, 5, 6, hairBase); px(7, -21, 5, 6, hairBase); px(-4, -23, 8, 5, hairBase); px(-2, -22, 4, 2, hairHi)
  }
  if (look.hat === 'bocchi') {
    px(5, -16, 3, 2, '#ffe066'); px(5, -14, 3, 2, '#5caeff')
  }
  if (look.hat === 'wig') {
    px(-11, -16, 4, 12, hairBase); px(7, -16, 4, 12, hairBase); px(-10, -14, 2, 4, hairHi)
  }

  // 6) 灵动五官（带白色高光点的动漫/像素大眼 + 腮红 + 微笑）
  if (look.hat === 'blindfold') {
    px(-8, -12, 16, 5, '#161822')
    px(-5, -10, 4, 1, trim); px(2, -10, 3, 1, trim)
  } else if (look.creature === 'knight') {
    px(-5, -12, 4, 5, '#141620'); px(1, -12, 4, 5, '#141620')
  } else {
    // 左眼 & 右眼（3×4 + 左上白色高光点 + 下沿彩瞳点）
    px(-6, -11, 3, 4, '#1b1817'); px(-6, -11, 1, 1, '#ffffff'); px(-4, -8, 1, 1, trim)
    px(3, -11, 3, 4, '#1b1817'); px(3, -11, 1, 1, '#ffffff'); px(5, -8, 1, 1, trim)
    if (look.hat === 'glasses') {
      px(-7, -12, 5, 1, '#26262e'); px(2, -12, 5, 1, '#26262e'); px(-2, -10, 4, 1, '#26262e')
      px(-7, -7, 5, 1, '#26262e'); px(2, -7, 5, 1, '#26262e')
    }
    if (look.hat === 'eyepatch') px(2, -12, 5, 5, '#1a1a22')
    if (look.thirdEye) { px(-1, -15, 2, 2, '#ffe075'); px(0, -15, 1, 1, '#ffffff') }
    if (look.female || look.creature === 'pika') {
      px(-8, -7, 2, 1, look.creature === 'pika' ? '#e03131' : '#f28ca2')
      px(6, -7, 2, 1, look.creature === 'pika' ? '#e03131' : '#f28ca2')
    }
    // 嘴角微笑
    if (!look.beard) px(-1, -5, 3, 1, '#a86454')
  }
  if (look.hat === 'bald_red') { px(-6, -17, 2, 10, '#c22929') }

  // 7) 胡须层次
  if (look.beard === 'mustache') { px(-5, -6, 10, 2, hairBase); px(-3, -6, 6, 1, hairHi) }
  else if (look.beard === 'short') { px(-6, -6, 12, 5, hairBase); px(-4, -5, 8, 2, hairHi) }
  else if (look.beard === 'long') { px(-6, -6, 12, 10, hairBase); px(-4, 4, 8, 4, hairDk); px(-4, -5, 8, 2, hairHi) }

  // 8) 标志帽饰 / 王冠 / 耳朵 / 犄角
  if (look.hat === 'emperor') {
    px(-11, -23, 22, 4, '#191614'); px(-10, -22, 20, 2, '#f2c85b')
    px(-7, -19, 1, 4, '#ffe79e'); px(0, -19, 1, 4, '#ffe79e'); px(6, -19, 1, 4, '#ffe79e')
  } else if (look.hat === 'empress' || look.hat === 'crown' || look.hat === 'crown_gold' || look.hat === 'crown_silver') {
    const cc = look.hat === 'crown_silver' ? '#dce6f5' : '#f5cd62'
    px(-7, -23, 14, 5, '#191614'); px(-6, -22, 12, 3, cc); px(-6, -24, 2, 2, cc); px(-1, -25, 2, 3, cc); px(4, -24, 2, 2, cc)
  } else if (look.hat === 'topknot' || look.hat === 'guan' || look.hat === 'dongpo') {
    px(-5, -23, 10, 5, '#191614'); px(-4, -22, 8, 3, look.hat === 'dongpo' ? '#2c2824' : trim)
  } else if (look.hat === 'straw' || look.hat === 'straw_red') {
    px(-13, -19, 26, 4, '#191614'); px(-12, -18, 24, 2, '#f5d470')
    px(-7, -23, 14, 5, '#f5d470')
    if (look.hat === 'straw_red') px(-7, -19, 14, 2, '#d92b2b')
  } else if (look.hat === 'green_cap' || look.hat === 'red_cap' || look.hat === 'cap_black') {
    const cc = look.hat === 'green_cap' ? '#256e52' : look.hat === 'red_cap' ? '#d42c2c' : '#1b1d28'
    px(-10, -23, 20, 6, '#191614'); px(-9, -22, 18, 4, cc); px(-7, -21, 10, 1, shadeHex(cc, 30))
    if (look.hat === 'green_cap') px(9, -21, 5, 4, cc)
  } else if (look.hat === 'bicorne') {
    px(-13, -23, 26, 6, '#191614'); px(-12, -22, 24, 4, '#1c243b'); px(-1, -22, 2, 3, '#f2c86b')
  } else if (look.hat === 'fillet') {
    px(-8, -17, 16, 2, '#ffd859'); px(-2, -19, 4, 2, '#ffd859')
  } else if (look.hat === 'nezha') {
    px(-11, -22, 6, 6, '#1a1a22'); px(5, -22, 6, 6, '#1a1a22')
    px(-10, -18, 4, 2, '#e03131'); px(6, -18, 4, 2, '#e03131')
  } else if (look.hat === 'pika') {
    px(-10, -26, 5, 9, '#ffd83d'); px(-10, -26, 5, 3, '#191614')
    px(5, -26, 5, 9, '#ffd83d'); px(5, -26, 5, 3, '#191614')
  } else if (look.hat === 'horns' || look.hat === 'horns_gold' || look.hat === 'anya') {
    const hc = look.hat === 'horns_gold' ? '#f5cd62' : look.hat === 'anya' ? '#24222c' : '#f2f4fa'
    px(-9, -25, 4, 7, '#191614'); px(-8, -24, 2, 5, hc)
    px(5, -25, 4, 7, '#191614'); px(6, -24, 2, 5, hc)
  } else if (look.hat === 'hairpin') {
    px(-9, -20, 18, 1, '#f5cd62'); px(7, -22, 4, 4, '#f59ec4')
  }

  // 9) 右侧手持标志道具（带高光描边）
  if (look.prop === 'sword' || look.prop === 'spear') {
    px(11, -15, 4, 24, '#191614'); px(12, -14, 2, 20, '#e3edf7'); px(12, -14, 1, 14, '#ffffff')
    px(9, 4, 8, 3, '#f2c85b'); px(12, 7, 2, 5, '#593b22')
  } else if (look.prop === 'staff') {
    px(11, -17, 4, 30, '#191614'); px(12, -16, 2, 28, '#f2c85b')
    px(9, -20, 8, 6, trim); px(11, -19, 3, 2, '#ffffff')
  } else if (look.prop === 'orb' || look.prop === 'star') {
    px(10, -4, 8, 8, '#191614'); px(11, -3, 6, 6, trim); px(12, -2, 2, 2, '#ffffff')
  } else if (look.prop === 'bolt') {
    px(11, -9, 4, 5, '#ffe45e'); px(9, -4, 5, 4, '#ffe45e'); px(11, 0, 4, 6, '#ffe45e')
  } else if (look.prop === 'gourd') {
    px(10, -1, 6, 5, '#e0a448'); px(9, 4, 8, 6, '#c9882c'); px(11, 5, 2, 2, '#fff0b3')
  } else if (look.prop === 'guitar') {
    px(11, -9, 3, 12, '#593b22'); px(8, 3, 8, 9, '#f2c85b'); px(10, 6, 4, 3, '#26211c')
  } else if (look.prop === 'laptop' || look.prop === 'gpu') {
    px(9, 1, 10, 7, '#191d26'); px(10, 2, 8, 5, trim); px(11, 3, 4, 1, '#ffffff')
  } else if (look.prop === 'scroll' || look.prop === 'book') {
    px(10, 0, 8, 9, '#191614'); px(11, 1, 6, 7, '#f7f0de'); px(12, 3, 4, 1, '#8c785c'); px(12, 5, 4, 1, '#8c785c')
  } else if (look.prop === 'fan') {
    px(9, -4, 9, 7, '#f7f4eb'); px(12, 3, 2, 5, '#8c6b3f')
  }
}

// 在透明前景画布绘制：16-bit 人物立绘 / 尽欢群像底光环 + 稀有度星芒粒子
export function drawCardForeground(canvas, card) {
  const W = 180, H = 90
  canvas.width = W; canvas.height = H
  const g = canvas.getContext('2d')
  g.clearRect(0, 0, W, H)
  const [, , acc] = card.palette || ['#243b4a', '#48708a', '#f2cf78']
  const rand = mulberry32(seedFrom(card.char_key + ':' + card.rarity))

  // 底部轻微暗角让序号文字 NO. 清晰可读
  const botGrad = g.createLinearGradient(0, H - 22, 0, H)
  botGrad.addColorStop(0, 'rgba(0,0,0,0)')
  botGrad.addColorStop(1, 'rgba(10,12,18,0.48)')
  g.fillStyle = botGrad
  g.fillRect(0, H - 22, W, 22)

  // 前景主角立绘（尽欢群像及带自定义头像的共创卡由高清圆形头像承担主体，此处画优雅底部光环；其他无头像卡画精细 16-bit Q 版角色）
  if (card.theme === 'jinhuan' || card.avatar) {
    g.fillStyle = 'rgba(10,12,18,0.34)'
    g.beginPath(); g.ellipse(W / 2, H - 12, 26, 6, 0, 0, Math.PI * 2); g.fill()
    g.strokeStyle = card.rarity === 'UR' ? '#ffe066' : acc
    g.globalAlpha = 0.72
    g.lineWidth = 1.5
    g.beginPath(); g.arc(W / 2, H / 2 - 2, 29, 0, Math.PI * 2); g.stroke()
    g.globalAlpha = 1
  } else {
    const look = getCharacterLook(card, rand)
    drawDetailedChibi(g, W / 2, H - 23, look, card.rarity)
  }

  // SR / SSR / UR 专属星芒飘尘
  const sparkCount = { N: 0, R: 3, SR: 6, SSR: 10, UR: 16 }[card.rarity] || 0
  for (let i = 0; i < sparkCount; i++) {
    const sx = 14 + Math.floor(rand() * (W - 28))
    const sy = 8 + Math.floor(rand() * (H - 20))
    g.fillStyle = card.rarity === 'UR' ? (i % 2 ? '#fff7bd' : '#80f5ff') : acc
    g.globalAlpha = 0.85
    g.fillRect(sx - 2, sy, 5, 1)
    g.fillRect(sx, sy - 2, 1, 5)
  }
  g.globalAlpha = 1
}
