export type DirectImageMime = 'image/png' | 'image/jpeg' | 'image/webp'
type CleanedDirectImage = { bytes: Uint8Array; mime: DirectImageMime }
const SHARP_MODULE_NAME = 'sharp'
let decoderAvailable: boolean | undefined
let decoderProbe: Promise<boolean> | undefined

export function directImageDecoderAvailable(): Promise<boolean> {
  if (!decoderProbe) {
    decoderProbe = (async () => {
      try {
        const sharpModule = await import(SHARP_MODULE_NAME) as unknown as {
          default: (input: unknown) => { png(): { toBuffer(): Promise<Uint8Array> } }
        }
        if (typeof sharpModule.default !== 'function') return false
        const probe = await sharpModule.default({ create: { width: 1, height: 1, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer()
        const available = probe instanceof Uint8Array && probe.byteLength > 0
        decoderAvailable = available
        return available
      } catch {
        decoderAvailable = false
        return false
      }
    })()
  }
  return decoderProbe
}

function sniffMime(bytes: Uint8Array): DirectImageMime | null {
  if (bytes.length >= 8 && bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71 && bytes[4] === 13 && bytes[5] === 10 && bytes[6] === 26 && bytes[7] === 10) return 'image/png'
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg'
  if (bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP') return 'image/webp'
  return null
}

const MAX_EDGE = 4096
const MAX_PIXELS = 16_000_000
const MAX_INPUT_BYTES = 20 * 1024 * 1024

function checkDimensions(width: number, height: number): boolean {
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0 &&
    width <= MAX_EDGE && height <= MAX_EDGE && width * height <= MAX_PIXELS
}

function u32be(b: Uint8Array, i: number): number {
  return ((b[i] * 0x1000000) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3]) >>> 0
}

function crc32(b: Uint8Array, from: number, to: number): number {
  let crc = 0xffffffff
  for (let i = from; i < to; i++) {
    crc ^= b[i]
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function validPng(b: Uint8Array, dimensions = checkDimensions): boolean {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10]
  if (b.length < 45 || !signature.every((x, i) => b[i] === x)) return false
  let at = 8, first = true, hasIdat = false, endedIdat = false, hasIend = false
  while (at + 12 <= b.length) {
    const size = u32be(b, at)
    const end = at + 12 + size
    if (!Number.isSafeInteger(end) || end > b.length) return false
    const name = String.fromCharCode(b[at + 4], b[at + 5], b[at + 6], b[at + 7])
    if (crc32(b, at + 4, at + 8 + size) !== u32be(b, at + 8 + size)) return false
    if (first) {
      if (name !== 'IHDR' || size !== 13 || !dimensions(u32be(b, at + 8), u32be(b, at + 12))) return false
      first = false
    } else if (name === 'IHDR') return false
    if (name === 'acTL' || name === 'fcTL' || name === 'fdAT') return false
    if (name === 'IDAT') {
      if (endedIdat) return false
      hasIdat = true
    } else if (hasIdat && name !== 'IEND') endedIdat = true
    if (name === 'IEND') {
      if (size !== 0 || !hasIdat || end !== b.length) return false
      hasIend = true
      break
    }
    at = end
  }
  return !first && hasIend
}

const JPEG_SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])
function validJpeg(b: Uint8Array, dimensions = checkDimensions): boolean {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return false
  let at = 2, hasSos = false, hasSof = false, ended = false
  while (at < b.length) {
    if (b[at] !== 0xff) return false
    while (at < b.length && b[at] === 0xff) at++
    if (at >= b.length) return false
    const marker = b[at++]
    if (marker === 0xd9) { ended = true; break }
    if (marker === 0x00 || marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) return false
    if (at + 2 > b.length) return false
    const length = (b[at] << 8) | b[at + 1]
    if (length < 2 || at + length > b.length) return false
    const data = at + 2, dataEnd = at + length
    if (marker === 0xe2 && dataEnd - data >= 4 && b[data] === 0x4d && b[data + 1] === 0x50 && b[data + 2] === 0x46 && b[data + 3] === 0x00) return false
    if (JPEG_SOF.has(marker)) {
      if (length < 8 || !dimensions((b[data + 3] << 8) | b[data + 4], (b[data + 1] << 8) | b[data + 2])) return false
      hasSof = true
    }
    at = dataEnd
    if (marker === 0xda) {
      hasSos = true
      let foundMarker = false
      while (at < b.length) {
        if (b[at++] !== 0xff) continue
        const markerStart = at - 1
        while (at < b.length && b[at] === 0xff) at++
        if (at >= b.length) return false
        const next = b[at]
        if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) { at++; continue }
        at = markerStart
        foundMarker = true
        break
      }
      if (!foundMarker) return false
    }
  }
  return ended && hasSos && hasSof && at === b.length
}

function validWebp(b: Uint8Array): boolean {
  if (b.length < 20 || String.fromCharCode(...b.subarray(0, 4)) !== 'RIFF' ||
      String.fromCharCode(...b.subarray(8, 12)) !== 'WEBP') return false
  const riffSize = (b[4] | (b[5] << 8) | (b[6] << 16) | (b[7] << 24)) >>> 0
  if (riffSize + 8 !== b.length) return false
  let at = 12, hasImage = false, hasVp8x = false
  while (at + 8 <= b.length) {
    const name = String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3])
    const size = (b[at + 4] | (b[at + 5] << 8) | (b[at + 6] << 16) | (b[at + 7] << 24)) >>> 0
    const data = at + 8, end = data + size + (size & 1)
    if (end > b.length) return false
    if (name === 'ANIM' || name === 'ANMF') return false
    if (name === 'VP8X') {
      if (hasVp8x || size !== 10 || (b[data] & 0x02) !== 0) return false
      hasVp8x = true
    }
    if (name === 'VP8 ' || name === 'VP8L') hasImage = true
    at = end
  }
  return at === b.length && hasImage
}

// 已入库附件按原字节返回，不解码或缩放，因此无需套用生图解码器的尺寸限额。
export function staticAttachmentMime(bytes: Uint8Array): DirectImageMime | null {
  const mime = sniffMime(bytes)
  const positive = (w: number, h: number) => w > 0 && h > 0
  if (mime === 'image/png' && validPng(bytes, positive)) return mime
  if (mime === 'image/jpeg' && validJpeg(bytes, positive)) return mime
  if (mime === 'image/webp' && validWebp(bytes)) return mime
  return null
}

export function sanitizeDirectImage(bytes: Uint8Array, mime: DirectImageMime): Promise<Uint8Array | null>
// Compatibility overload for the existing direct-image adapter; new callers should pass the validated MIME explicitly.
export function sanitizeDirectImage(bytes: Uint8Array): Promise<CleanedDirectImage | null>
export async function sanitizeDirectImage(bytes: Uint8Array, mime?: DirectImageMime): Promise<Uint8Array | CleanedDirectImage | null> {
  try {
    const inferredMime = mime === undefined && bytes instanceof Uint8Array ? sniffMime(bytes) : mime
    if (!inferredMime || !(bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > MAX_INPUT_BYTES) return null
    const input = new Uint8Array(bytes)
    const structurallyValid = inferredMime === 'image/png' ? validPng(input) :
      inferredMime === 'image/jpeg' ? validJpeg(input) : inferredMime === 'image/webp' ? validWebp(input) : false
    if (!structurallyValid) return null

    // Sharp is intentionally optional at runtime (for example, Workers); decoding failure must fail closed.
    const sharpModule = await import(SHARP_MODULE_NAME) as unknown as {
      default: (input: Uint8Array, options: Record<string, unknown>) => {
        metadata(): Promise<{ width?: number; height?: number; pages?: number; format?: string }>
        raw(): { toBuffer(): Promise<Uint8Array> }
        rotate(): { png(): { toBuffer(): Promise<Uint8Array> }; jpeg(options: { quality: number }): { toBuffer(): Promise<Uint8Array> }; webp(options: { quality: number }): { toBuffer(): Promise<Uint8Array> } }
      }
    }
    const BufferCtor = (globalThis as unknown as { Buffer?: { from(value: Uint8Array): Uint8Array } }).Buffer
    if (!BufferCtor || typeof sharpModule.default !== 'function') { decoderAvailable = false; return null }
    decoderAvailable = true
    const buffer = BufferCtor.from(input)
    const options = { failOn: 'warning', limitInputPixels: MAX_PIXELS, animated: true }
    const image = sharpModule.default(buffer, options)
    const metadata = await image.metadata()
    if (metadata.pages !== undefined && metadata.pages !== 1) return null
    const expectedFormat = inferredMime === 'image/png' ? 'png' : inferredMime === 'image/jpeg' ? 'jpeg' : 'webp'
    if (metadata.format !== expectedFormat || !metadata.width || !metadata.height || !checkDimensions(metadata.width, metadata.height)) return null

    // Force libvips to decode all pixels before emitting any sanitized output.
    await image.raw().toBuffer()
    const output = sharpModule.default(buffer, options).rotate()
    const clean = inferredMime === 'image/png' ? await output.png().toBuffer() :
      inferredMime === 'image/jpeg' ? await output.jpeg({ quality: 90 }).toBuffer() : await output.webp({ quality: 90 }).toBuffer()
    const cleanBytes = new Uint8Array(clean)
    return mime === undefined ? { bytes: cleanBytes, mime: inferredMime } : cleanBytes
  } catch {
    if (decoderAvailable === undefined) decoderAvailable = false
    return null
  }
}

/** 已清理成品的实际像素。上游不一定按请求尺寸出图，作品按实际宽高记录；读不出时返回 null。 */
export async function imageDimensions(bytes: Uint8Array): Promise<{ width: number; height: number } | null> {
  try {
    const { default: sharp } = await import(SHARP_MODULE_NAME)
    const { width, height } = await sharp(bytes, { limitInputPixels: MAX_PIXELS }).metadata()
    return Number.isSafeInteger(width) && Number.isSafeInteger(height) && checkDimensions(width, height) ? { width, height } : null
  } catch { return null }
}

/** 只接收已经完整解码和清理过的成品，不上传原始上游数据。 */
export async function imageThumbnail(bytes: Uint8Array): Promise<Uint8Array> {
  const { default: sharp } = await import(SHARP_MODULE_NAME)
  const output = await sharp(bytes, { limitInputPixels: MAX_PIXELS })
    .resize(320, 320, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 76 }).toBuffer()
  return new Uint8Array(output)
}
