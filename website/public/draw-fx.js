// 「抽一下」全屏演出层：移植自 100bcards.com 的粒子/波纹/气泡/光带引擎与分级稀有度演出。
// 来源：100bcards app.js 10311-10524（style.css 250-442、635-669），保留原缓动、时长与颜色表。
// 这里只做命名空间（dr-）与宿主容器适配，物理与视觉数值均与原站一致。

export const TIER_COLORS = [
  ['#a9b6cc', '#c9d3e3', '#8e9bb3'],
  ['#2f7bff', '#6fb0ff', '#1d5fe0'],
  ['#8b4dff', '#b98cff', '#ff6fd0', '#6a35e0'],
  ['#ff9f0a', '#ffc93c', '#ff7a1a', '#ffd978'],
  ['#ff3d7f', '#ff9f0a', '#ffd60a', '#22d39a', '#2f9bff', '#a855f7'],
]
export const DOT_COLORS = [
  ['#c9d3e6', '#e6ecf6', '#a9b7d0'],
  ['#2f7bff', '#6fb0ff', '#9ccbff'],
  ['#8b4dff', '#b98cff', '#ff6fd0'],
  ['#ff9f0a', '#ffc93c', '#ff7a1a'],
  ['#ff3d7f', '#ff9f0a', '#ffd60a', '#22d39a', '#2f9bff', '#a855f7'],
]
export const TIER_KEYS = ['N', 'R', 'SR', 'SSR', 'UR']
const TAU = Math.PI * 2

const hexRgb = (h) => {
  const s = h.replace('#', '')
  const v = s.length === 3 ? s.split('').map((c) => c + c).join('') : s
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)]
}
const rgba = (h, a) => { const [r, g, b] = hexRgb(h); return `rgba(${r},${g},${b},${a})` }
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

function renderDpr() {
  const mobile = matchMedia('(pointer:coarse)').matches || /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)
  return Math.min(window.devicePixelRatio || 1, mobile ? 1.25 : 2, Math.sqrt((mobile ? 1100000 : 3500000) / Math.max(1, innerWidth * innerHeight)))
}

export function createDrawFx() {
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const mobileRender = matchMedia('(pointer:coarse)').matches || /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)

  const canvas = document.createElement('canvas')
  canvas.className = 'dr-fx-canvas'
  canvas.setAttribute('aria-hidden', 'true')
  const ctx = canvas.getContext('2d')

  const dim = document.createElement('div')
  dim.className = 'dr-dim'
  dim.setAttribute('aria-hidden', 'true')

  const beat = document.createElement('div')
  beat.className = 'dr-beat'
  beat.setAttribute('aria-hidden', 'true')

  const rays = document.createElement('div')
  rays.className = 'dr-ur-rays'
  rays.setAttribute('aria-hidden', 'true')
  rays.append(document.createElement('i'))

  const flashEl = document.createElement('div')
  flashEl.className = 'dr-flash'
  flashEl.setAttribute('aria-hidden', 'true')

  const splash = document.createElement('div')
  splash.className = 'dr-ur-splash'
  splash.setAttribute('aria-hidden', 'true')
  splash.innerHTML = '<i></i><u></u><b>UR</b>'
  const splashText = splash.querySelector('b')

  // 背景层（变暗/心跳/光轮）留在页面内；闪光/巨型字/粒子是 fixed 覆盖层，必须挂在 body 上才能盖住卡牌
  const layer = document.createElement('div')
  layer.className = 'dr-fx-layer'
  layer.append(dim, beat, rays)
  const top = document.createElement('div')
  top.className = 'dr-fx-top'
  top.append(flashEl, splash, canvas)

  let dpr = 1, particles = [], rings = [], bubbles = [], bands = [], running = false, last = 0, raf = 0
  const sprites = new Map()
  const timers = new Set()
  const timeout = (fn, ms) => { const id = setTimeout(() => { timers.delete(id); fn() }, ms); timers.add(id); return id }
  const clearTimers = () => { for (const id of timers) clearTimeout(id); timers.clear() }

  function sprite(color) {
    let c = sprites.get(color)
    if (!c) {
      c = document.createElement('canvas'); c.width = c.height = 64
      const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32)
      g.addColorStop(0, '#ffffff'); g.addColorStop(0.2, color); g.addColorStop(0.42, rgba(color, 0.55)); g.addColorStop(1, rgba(color, 0))
      x.fillStyle = g; x.fillRect(0, 0, 64, 64); sprites.set(color, c)
    }
    return c
  }
  function size() {
    dpr = renderDpr()
    const w = Math.max(1, Math.round(innerWidth * dpr)), h = Math.max(1, Math.round(innerHeight * dpr))
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
  }
  function clearSurface() {
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'
    ctx.clearRect(0, 0, canvas.width, canvas.height)
  }

  function start() {
    if (running) return
    running = true; last = performance.now(); size(); canvas.hidden = false
    raf = requestAnimationFrame(loop)
  }

  function emit(x, y, count, { colors, angle = -Math.PI / 2, spread = Math.PI, speed = [80, 400], life = [0.5, 1.2], size: sz = [1.5, 4], gravity = 420, drag = 2, delay = 0, jitter = 0 } = {}) {
    if (motion.matches) return
    if (mobileRender) count = Math.ceil(count * 0.6)
    for (let i = 0; i < count; i++) {
      const a = angle + (Math.random() - 0.5) * spread, v = speed[0] + Math.random() * (speed[1] - speed[0])
      particles.push({
        x: x + (Math.random() - 0.5) * jitter, y: y + (Math.random() - 0.5) * jitter * 0.3,
        vx: Math.cos(a) * v, vy: Math.sin(a) * v, age: -delay - Math.random() * 0.08,
        life: life[0] + Math.random() * (life[1] - life[0]), size: sz[0] + Math.random() * (sz[1] - sz[0]),
        gravity, drag, color: colors[Math.floor(Math.random() * colors.length)],
        spin: Math.random() * TAU, star: Math.random() < 0.22,
      })
    }
    const cap = mobileRender ? 240 : 600
    if (particles.length > cap) particles.splice(0, particles.length - cap)
    start()
  }

  function ring(x, y, color, radius, span, delay = 0) {
    if (motion.matches) return
    rings.push({ x, y, color, radius, span, age: -delay })
    if (rings.length > (mobileRender ? 12 : 32)) rings.shift()
    start()
  }
  function ripples(x, y, colors, count, radius, span = 1.6, gap = 0.28) {
    for (let i = 0; i < count; i++) ring(x, y, colors[i % colors.length], radius * (1 - i * 0.07), span, i * gap)
  }
  function bubble(x, y, count, { colors, spreadX = 60, spreadY = 16, size: sz = [3, 10], rise = [30, 90], life = [1.8, 3.2], window: win = 0.8 } = {}) {
    if (motion.matches) return
    for (let i = 0; i < count; i++) {
      bubbles.push({
        x: x + (Math.random() - 0.5) * 2 * spreadX, y: y + (Math.random() - 0.5) * 2 * spreadY,
        r: sz[0] + Math.random() * (sz[1] - sz[0]), vy: -(rise[0] + Math.random() * (rise[1] - rise[0])),
        amp: 3 + Math.random() * 9, freq: 0.8 + Math.random() * 1.4, phase: Math.random() * TAU,
        age: -Math.random() * win, life: life[0] + Math.random() * (life[1] - life[0]),
        color: colors[Math.floor(Math.random() * colors.length)],
      })
    }
    const cap = mobileRender ? 55 : 130
    if (bubbles.length > cap) bubbles.splice(0, bubbles.length - cap)
    start()
  }
  function band(colors, { duration = 1.4, thick = 0.5, amp = 16, alpha = 0.8, delay = 0 } = {}) {
    if (motion.matches) return
    bands.push({ colors, duration, thick, amp, alpha, age: -delay, phase: Math.random() * TAU })
    if (bands.length > (mobileRender ? 2 : 4)) bands.shift()
    start()
  }
  function mote(x, y, r, color, alpha, star) {
    if (![x, y, r, alpha].every(Number.isFinite) || r <= 0 || alpha <= 0) return
    ctx.globalAlpha = Math.min(1, alpha); ctx.fillStyle = color; ctx.beginPath()
    if (star) {
      const k = r * 2.2
      ctx.moveTo(x, y - k); ctx.quadraticCurveTo(x, y, x + k, y); ctx.quadraticCurveTo(x, y, x, y + k)
      ctx.quadraticCurveTo(x, y, x - k, y); ctx.quadraticCurveTo(x, y, x, y - k)
    } else ctx.arc(x, y, r, 0, TAU)
    ctx.fill()
  }

  function loop(now) {
    raf = 0
    if (mobileRender && now - last < 30 && !document.hidden) { raf = requestAnimationFrame(loop); return }
    const ageDt = Math.max(0, (now - last) / 1000), dt = Math.min(0.05, ageDt); last = now
    const w = innerWidth, h = innerHeight, t = now / 1000
    clearSurface(); ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    bands = bands.filter((b) => (b.age += ageDt) < b.duration)
    for (const b of bands) {
      if (b.age < 0) continue
      const u = easeInOut(b.age / b.duration), th = b.thick * h, lead = h + b.amp * 2 - u * (h + th + b.amp * 4)
      const leadY = (x) => lead + b.amp * Math.sin(x * 0.012 + t * 2.2 + b.phase) + b.amp * 0.45 * Math.sin(x * 0.031 - t * 3.1 + b.phase * 2)
      const trailY = (x) => lead + th + b.amp * Math.sin(x * 0.014 - t * 2 + b.phase + 1.3) + b.amp * 0.4 * Math.sin(x * 0.027 + t * 2.6)
      const g = ctx.createLinearGradient(0, lead, 0, lead + th)
      g.addColorStop(0, rgba(b.colors[0], 0))
      b.colors.forEach((c, i) => g.addColorStop(0.2 + 0.6 * i / Math.max(1, b.colors.length - 1), c))
      g.addColorStop(1, rgba(b.colors[b.colors.length - 1], 0))
      ctx.globalAlpha = b.alpha; ctx.fillStyle = g; ctx.beginPath()
      for (let x = 0; x <= w + 8; x += 8) ctx.lineTo(x, leadY(x))
      for (let x = Math.ceil((w + 8) / 8) * 8; x >= 0; x -= 8) ctx.lineTo(x, trailY(x))
      ctx.closePath(); ctx.fill()
    }
    rings = rings.filter((r) => (r.age += ageDt) < r.span)
    for (const r of rings) {
      if (r.age < 0) continue
      const p = r.age / r.span, e = 1 - Math.pow(1 - p, 4), a = Math.pow(1 - p, 1.5)
      ctx.strokeStyle = r.color; ctx.globalAlpha = a * 0.5; ctx.lineWidth = 1.2
      ctx.beginPath(); ctx.arc(r.x, r.y, r.radius * e, 0, TAU); ctx.stroke()
    }
    bubbles = bubbles.filter((b) => (b.age += ageDt) < b.life)
    for (const b of bubbles) {
      if (b.age < 0) continue
      const q = b.age / b.life, y = b.y + b.vy * b.age, x = b.x + Math.sin(b.age * b.freq * Math.PI + b.phase) * b.amp
      const pop = q > 0.86 ? (q - 0.86) / 0.14 : 0, r = b.r * Math.min(1, b.age * 3) * (1 + pop * 0.45), a = (q < 0.12 ? q / 0.12 : 1) * (1 - pop)
      if (r <= 0.2) continue
      mote(x, y, Math.min(r, 4.2), b.color, a * 0.9, b.r > 7.5)
    }
    particles = particles.filter((p) => (p.age += ageDt) < p.life)
    for (const p of particles) {
      if (p.age < 0) continue
      const damp = Math.exp(-p.drag * dt)
      p.vx *= damp; p.vy = p.vy * damp + p.gravity * dt; p.x += p.vx * dt; p.y += p.vy * dt
      const q = p.age / p.life, fade = q < 0.15 ? q / 0.15 : Math.pow(1 - q, 1.3), flicker = 0.8 + 0.2 * Math.sin(p.age * 9 + p.spin)
      mote(p.x, p.y, p.size * (1.15 - 0.45 * q), p.color, fade * flicker, p.star)
    }
    ctx.globalAlpha = 1
    if (particles.length || rings.length || bubbles.length || bands.length) raf = requestAnimationFrame(loop)
    else { running = false; clearSurface(); canvas.hidden = true }
  }

  function clear() {
    clearTimers()
    particles.length = 0; rings.length = 0; bubbles.length = 0; bands.length = 0
    if (raf) cancelAnimationFrame(raf); raf = 0; running = false
    clearSurface(); canvas.hidden = true
    flashEl.className = 'dr-flash'
    splash.className = 'dr-ur-splash'
    rays.classList.remove('go'); beat.classList.remove('go')
    dim.style.opacity = '0'
  }

  function flash(tier) {
    flashEl.className = `dr-flash r-${TIER_KEYS[tier]}`
    void flashEl.offsetWidth
    flashEl.classList.add('go')
  }
  function showSplash(text, kind) {
    splashText.textContent = text
    splash.className = `dr-ur-splash ${kind}`
    void splash.offsetWidth
    splash.classList.add('go')
  }
  function pulseBeat() {
    beat.classList.remove('go'); void beat.offsetWidth; beat.classList.add('go')
  }
  function pushTimers(list) { for (const [ms, fn] of list) timeout(fn, ms) }
  function dimTo(v) { dim.style.opacity = String(v) }

  function cardCenter(el) {
    if (!el || !el.isConnected) {
      const w = 300, h = 600, x = innerWidth / 2 - w / 2, y = innerHeight / 2 - h / 2
      return [innerWidth / 2, innerHeight / 2, { left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, x, y }]
    }
    const r = el.getBoundingClientRect()
    return [r.x + r.width / 2, r.y + r.height / 2, r]
  }
  function floatDots(x, y, tier, count, spread) {
    emit(x, y, count, { colors: DOT_COLORS[tier], spread: TAU, speed: [20, 140], life: [1.4, 3], size: [1.4, 3.8], gravity: -34, drag: 1.4, jitter: spread })
  }
  function burst(cardEl, tier) {
    const [x, y, r] = cardCenter(cardEl)
    const top = r.y + r.height * 0.14
    flash(tier)
    ripples(x, top, TIER_COLORS[tier], 2 + Math.min(tier, 2), Math.max(innerWidth, innerHeight) * (0.3 + tier * 0.08), 1.4, 0.22)
    emit(x, top, 30 + tier * 22, { colors: DOT_COLORS[tier], spread: 2.2, speed: [90, 420 + tier * 60], life: [0.8, 1.6 + tier * 0.2], size: [1.2, 3.4], gravity: -40, drag: 2.2, jitter: r.width * 0.6 })
  }

  function mountTop() { if (!top.isConnected) document.body.append(top) }

  function destroy() {
    clear(); layer.remove(); top.remove()
    if (raf) cancelAnimationFrame(raf)
    raf = 0
  }

  return {
    layer, top, mountTop, canvas, dim: dim, splash, rays, flashEl, beat,
    motion,
    emit, ring, ripples, bubble, band, floatDots, burst, flash, showSplash, pulseBeat, dimTo, clear, destroy,
    timeout, clearTimers, cardCenter,
  }
}
