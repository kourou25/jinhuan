const editions = ['n', 'r', 'sr', 'ssr', 'ur', 'special']

// Only the edition determines the frame. New portrait series can use it without an animation preset.
export function portraitFrame(edition) {
  if (!editions.includes(edition)) return null
  const styleUrl = '/draw-portrait-fx.css?v=violet-stage'
  let link = document.getElementById('draw-portrait-fx-styles')
  if (!link) {
    link = document.createElement('link')
    link.id = 'draw-portrait-fx-styles'
    link.rel = 'stylesheet'
    link.href = styleUrl
    document.head.append(link)
  } else if (link.getAttribute('href') !== styleUrl) {
    link.href = styleUrl
  }
  const frame = document.createElement('span')
  frame.className = 'dr-edition-frame'
  frame.dataset.edition = edition
  frame.setAttribute('aria-hidden', 'true')
  for (const corner of ['tl', 'tr', 'bl', 'br']) {
    const engraving = document.createElement('i')
    engraving.className = 'dr-frame-corner corner-' + corner
    frame.append(engraving)
  }
  if (edition === 'special') {
    for (const ornament of ['crown', 'seal', 'left-clasp', 'right-clasp', 'glint']) {
      const layer = document.createElement('span')
      layer.className = 'dr-sacred-' + ornament
      frame.append(layer)
    }
  }
  return frame
}

// Motifs appear in story order. A higher edition keeps the earlier motifs.
const scenes = {
  tide: ['ripple', 'current', 'pennant', 'moon', 'prism', 'crown'],
  atlas: ['compass', 'bubble', 'route', 'tide', 'portals', 'pole'],
  wheat: ['dial', 'needle', 'soap', 'meters', 'spectrum', 'grain'],
  wing: ['fold', 'drizzle', 'feather', 'gust', 'mica', 'flock'],
  drops: ['footlight', 'chime', 'drop', 'curtain', 'stageglass', 'canopy'],
  'frog-tailor': ['tailor-spark', 'tailor-rain', 'tailor-stitch', 'tailor-gauge', 'tailor-seam', 'tailor-lamps'],
  'rivet-workshop': ['bench-led', 'bench-washer', 'bench-chalk', 'bench-lamp', 'bench-focus', 'bench-shutter'],
  'dusk-pigments': ['dusk-glass', 'dusk-eave', 'dusk-fan', 'dusk-fold', 'dusk-spectrum', 'dusk-moon'],
  'leaf-sub': ['sub-stem', 'sub-wake', 'sub-thread', 'sub-lock', 'sub-prism', 'sub-fan'],
  'violet-atelier': ['velvet-thread', 'velvet-footlight', 'velvet-mirror', 'velvet-needle', 'velvet-refraction', 'velvet-arch'],
}
const weatherLayers = ['air-tie','air-ripples','air-bearing','air-light','air-prism','air-crown']
const finishes = {
  rivercraft: ['river-seed','river-wake','river-planks','river-glass','river-prism','river-lantern'],
  windline: weatherLayers,
  lakeseal: weatherLayers,
}

export function mountPortraitFx(host, card) {
  const portrait = card.portrait
  if (!portrait) return
  const frame = portraitFrame(portrait.edition)
  if (!frame) return
  host.append(frame)
  const artLight = host.querySelector('.dr-art-light')
  if (artLight) {
    host.addEventListener('portrait-resonate', () => {
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
      for (const light of artLight.getAnimations({subtree: true})) {
        light.currentTime = 0
        light.play()
      }
    })
  }
  const crown = frame.querySelector('.dr-sacred-crown')
  if (crown) {
    let highlight
    host.addEventListener('portrait-resonate', () => {
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
      highlight?.cancel()
      highlight = crown.animate?.([
        { filter:'brightness(1)' },
        { filter:'brightness(1.28) drop-shadow(0 0 3px #a9eaff)', offset:.42 },
        { filter:'brightness(1)' },
      ], {duration:900, easing:'ease-out'})
    })
  }
  const tier = editions.indexOf(portrait.edition)
  const scene = finishes[portrait.finish?.motif] ?? scenes[portrait.set_key]
  if (!Array.isArray(scene)) return

  const surface = document.createElement('div')
  surface.className = 'dp-motion'
  surface.setAttribute('aria-hidden', 'true')
  if (portrait.finish?.motif) surface.dataset.pattern = portrait.finish.motif
  surface.style.setProperty('--dp-color', portrait.color)
  for (const motif of scene.slice(0, tier + 1)) {
    const layer = document.createElement('i')
    layer.className = 'dp-motif dp-' + motif
    surface.append(layer)
  }
  host.append(surface)
  host.addEventListener('portrait-resonate', () => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    surface.animate?.(
      [{opacity: 0.55}, {opacity: 1, offset: 0.4}, {opacity: 0.8}],
      {duration: 850, easing: 'ease-out'},
    )
    for (const layer of surface.children) {
      for (const animation of layer.getAnimations()) {
        animation.currentTime = 0
        animation.play()
      }
    }
  })
}
