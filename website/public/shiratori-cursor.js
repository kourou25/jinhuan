export function shiratoriArt() {
  const art = document.createElement('span')
  art.className = 'shiratori-art'
  art.setAttribute('aria-hidden', 'true')
  art.dataset.pose = 'idle'
  return art
}

// 登录后按账号挂载。系统负责箭头和热点，小猫不拦截点击、选字、滚动或拖拽。
let current
let styleReady
function styles() {
  if (!styleReady) styleReady = new Promise((resolve, reject) => {
    const sheet = document.createElement('link')
    sheet.rel = 'stylesheet'
    sheet.href = '/shiratori-cursor.css?v=1'
    const poses = new Image()
    poses.src = '/shiratori-poses-v1.webp'
    sheet.onerror = () => { sheet.remove(); styleReady = null; reject(new Error('白鸟样式加载失败')) }
    sheet.onload = () => poses.decode().then(resolve, sheet.onerror)
    document.head.append(sheet)
  })
  return styleReady
}

const nativeZone = 'input,textarea,select,option,iframe,canvas,video,audio,object,embed,dialog[open],.boss,[role="textbox"],[role="slider"],[aria-disabled="true"],:disabled'
const clickable = 'a[href],button,summary,label,[role="button"],[role="link"],[role="tab"],[role="switch"]'

function followMouse() {
  const pet = shiratoriArt()
  pet.classList.add('sc-pointer')
  pet.hidden = true
  document.body.append(pet)
  const controller = new AbortController()
  const listen = (owner, type, fn) => owner.addEventListener(type, fn, { capture:true, passive:true, signal:controller.signal })
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let target, point, frame = 0, rest, nap, press, effectUntil = 0
  let x = 0, y = 0, goalX = 0, goalY = 0, previous = 0, lastX = 0, lastY = 0
  function pose(name) {
    if (pet.dataset.pose !== name) pet.dataset.pose = name
  }
  function clearTarget() {
    target?.removeAttribute('data-shiratori-point')
    target = point = null
  }
  function hide() {
    clearTarget()
    cancelAnimationFrame(frame)
    clearTimeout(rest)
    clearTimeout(nap)
    frame = effectUntil = 0
    pet.hidden = true
  }
  function reset() {
    press = null
    hide()
  }
  function pick(el) {
    if (el === target) return true
    clearTarget()
    if (!(el instanceof Element) || el === document.documentElement || el.isContentEditable ||
        el.closest(nativeZone) || document.documentElement.classList.contains('bossing')) return false
    const cursor = getComputedStyle(el).cursor
    if (!['auto', 'default', 'pointer'].includes(cursor)) return false
    point = cursor === 'pointer' || el.closest(clickable) ? 'link' : 'arrow'
    target = el
    el.setAttribute('data-shiratori-point', point)
    return true
  }
  function tick(time) {
    frame = 0
    const dx = goalX - x, dy = goalY - y
    const distance = Math.hypot(dx, dy)
    // 短距离跟随，跨栏和靠边换侧直接就位，避免在正文上来回穿行。
    const step = reduced.matches || distance < .6 || distance > 48 ? 1 :
      1 - Math.exp(-Math.max(1, time - previous) / 32)
    previous = time
    x += dx * step
    y += dy * step
    pet.style.transform = 'translate3d(' + Math.round(x) + 'px,' + Math.round(y) + 'px,0)'
    if (step < 1) frame = requestAnimationFrame(tick)
  }
  function settle() {
    if (!target?.isConnected) return hide()
    pet.dataset.facing = goalX < lastX ? 'right' : 'left'
    pose(point === 'link' ? 'hover' : 'idle')
    nap = setTimeout(() => {
      if (!target?.isConnected) return hide()
      if (!press && !reduced.matches) pose('nap')
    }, 4300)
  }
  function track(event, action, duration = 0) {
    if (event.pointerType && event.pointerType !== 'mouse') return reset()
    if (event.buttons && (!press || Math.hypot(event.clientX - press.x, event.clientY - press.y) > 5)) {
      // 移动到选字/拖动状态后一直让出，直到松开。
      return reset()
    }
    const el = event.target
    if (!pick(el)) return hide()
    const { clientX:cx, clientY:cy } = event
    const dx = cx - lastX, dy = cy - lastY
    lastX = cx
    lastY = cy
    goalX = cx + 52 > document.documentElement.clientWidth ? cx - 44 : cx + 9
    goalY = cy + 52 > document.documentElement.clientHeight ? cy - 44 : cy + 9
    const now = performance.now()
    if (pet.hidden) {
      x = goalX
      y = goalY
      tick(now)
      pet.hidden = false
    }
    if (!frame && (x !== goalX || y !== goalY)) frame = requestAnimationFrame(tick)
    clearTimeout(rest)
    clearTimeout(nap)
    if (reduced.matches) { pose('idle'); return }
    if (action) {
      effectUntil = now + duration
      pet.dataset.facing = goalX < cx ? 'right' : 'left'
      pose(action)
    } else if (now >= effectUntil) {
      if (point === 'link') {
        pet.dataset.facing = goalX < cx ? 'right' : 'left'
        pose('hover')
      } else if (Math.abs(dx) + Math.abs(dy) >= 2) {
        if (Math.abs(dx) > 1) pet.dataset.facing = dx > 0 ? 'right' : 'left'
        pose('run')
      } else if (pet.dataset.pose !== 'run') pose('idle')
    }
    rest = setTimeout(settle, Math.max(130, effectUntil - now))
  }
  listen(document, 'pointermove', e => track(e))
  // 滚动页面或打开面板时，鼠标没移动，下面的输入框却可能已经换了。
  listen(document, 'pointerover', e => {
    if (!pet.hidden && e.target !== target && !e.buttons) track(e)
  })
  listen(document, 'pointerdown', e => {
    press = { x:e.clientX, y:e.clientY }
    track(e, e.button === 2 ? 'right' : e.button === 1 ? 'both' : 'left', 340)
  })
  listen(document, 'pointerup', () => { press = null })
  listen(document, 'wheel', e => {
    if (pet.hidden || e.ctrlKey || !e.deltaY) return
    track(e, e.deltaY > 0 ? 'down' : 'up', 260)
  })
  listen(document, 'pointerout', e => { if (!e.relatedTarget) reset() })
  for (const name of ['dragstart','pointercancel','visibilitychange','fullscreenchange','keydown']) listen(document, name, reset)
  listen(window, 'blur', reset)
  listen(window, 'pagehide', reset)
  listen(window, 'resize', reset)
  listen(reduced, 'change', reset)
  return () => { controller.abort(); reset(); pet.remove() }
}

export function mountShiratori(user) {
  if (current?.user === user) return current
  current?.destroy()
  const available = matchMedia('(any-pointer:fine) and (forced-colors:none)')
  const key = 'shiratori-cursor:' + user.id
  let stop, closed = false
  const enabled = () => user.shiratori_cursor !== false
  function refresh() {
    if (!available.matches || !enabled() || closed) {
      stop?.()
      stop = null
    } else {
      styles().then(() => {
        if (available.matches && enabled() && !closed && !stop) stop = followMouse()
      }).catch(() => {}) // 样式不可用时，保留原生指针。
    }
    document.querySelectorAll('.shiratori-setting').forEach(renderSetting)
  }
  function renderSetting(label) {
    const input = label.querySelector('input')
    input.checked = enabled()
    label.querySelector('.shiratori-art').dataset.pose = enabled() ? 'demo' : 'nap'
    label.querySelector('.sc-status').textContent = input.disabled ? '正在保存…' :
      !enabled() ? '已关闭 · 使用系统指针' : available.matches ? '已开启 · 跟随账号保存' : '已开启 · 使用鼠标时显示'
  }
  function receive(e) {
    if (e.key !== key || !['on','off'].includes(e.newValue)) return
    user.shiratori_cursor = e.newValue === 'on'
    refresh()
  }
  available.addEventListener('change', refresh)
  window.addEventListener('storage', receive)
  refresh()
  current = { user, renderSetting, enabled, refresh, key, destroy() {
    closed = true
    available.removeEventListener('change', refresh)
    window.removeEventListener('storage', receive)
    stop?.()
  } }
  return current
}

export function cursorSetting({ user, h, api, toast }) {
  const state = mountShiratori(user)
  const input = h('input', { type:'checkbox', role:'switch', 'aria-label':'白鸟鼠标' })
  const status = h('small', { class:'sc-status', role:'status' })
  const preview = shiratoriArt()
  preview.hidden = true
  styles().then(() => { preview.hidden = false }).catch(() => {})
  const label = h('label', { class:'shiratori-setting' }, preview,
    h('span', { class:'sc-desc' }, h('strong', null, '白鸟鼠标'),
      h('small', null, '移动跟跑，点击拍爪，停下打盹。输入和拖拽时让开。'), status), input)
  state.renderSetting(label)
  input.addEventListener('change', async () => {
    const before = state.enabled(), next = input.checked
    input.disabled = true
    user.shiratori_cursor = next
    state.refresh()
    try {
      const saved = await api('/me/profile', { method:'PATCH', body:{ shiratori_cursor:next } })
      if (saved.shiratori_cursor !== next) throw new Error('鼠标设置未保存，请刷新后重试')
      user.shiratori_cursor = next
      try { localStorage.setItem(state.key, next ? 'on' : 'off') } catch {}
    } catch (error) {
      user.shiratori_cursor = before
      toast(error.message || '鼠标设置保存失败', 'err')
    } finally {
      input.disabled = false
      state.refresh()
    }
  })
  return label
}
