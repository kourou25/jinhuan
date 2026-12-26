import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import { directImageDecoderAvailable, sanitizeDirectImage, staticAttachmentMime } from '../src/services/image-space-image.ts'
import {
  ANIMATED_PNG, CORRUPT_PNG, JPG, MULTI_PICTURE_JPG, OVER_EDGE_PNG, OVER_PIXELS_PNG,
  PNG, TRAILING_PNG, TRUNCATED_PNG, WEBP,
} from './group-image-space-image-fixtures.mjs'

const fixtures = [
  ['image/png', PNG],
  ['image/jpeg', JPG],
  ['image/webp', WEBP],
]

test('bot attachments accept static formats but reject animated and multi-picture containers', () => {
  for (const [mime, input] of fixtures) assert.equal(staticAttachmentMime(input), mime)
  for (const input of [ANIMATED_PNG, MULTI_PICTURE_JPG, TRUNCATED_PNG, TRAILING_PNG, WEBP.slice(0, -2)]) {
    assert.equal(staticAttachmentMime(input), null)
  }
  const animation = Buffer.concat([WEBP.subarray(0, 12), Buffer.from('ANIM'), Buffer.alloc(4), WEBP.subarray(12)])
  animation.writeUInt32LE(animation.length - 8, 4)
  assert.equal(staticAttachmentMime(animation), null)
})

test('decodes, sanitizes metadata, and preserves each supported image format', async () => {
  for (const [mime, input] of fixtures) {
    const clean = await sanitizeDirectImage(input, mime)
    assert.ok(clean instanceof Uint8Array, `${mime} should be accepted`)
    const metadata = await sharp(Buffer.from(clean)).metadata()
    assert.equal(metadata.format, mime === 'image/jpeg' ? 'jpeg' : mime.slice('image/'.length))
    assert.equal(metadata.width, 3)
    assert.equal(metadata.height, 2)
    assert.equal(metadata.pages ?? 1, 1)
    assert.equal(metadata.exif, undefined)
    assert.equal(metadata.xmp, undefined)
    assert.equal(Buffer.from(clean).includes(Buffer.from('fixture private metadata')), false)
    await sharp(Buffer.from(clean)).raw().toBuffer()
  }
})

test('rejects undecodable compressed pixels even when container checks pass', async () => {
  assert.equal(await sanitizeDirectImage(CORRUPT_PNG, 'image/png'), null)
})

test('rejects truncated, trailing, animated, and multi-picture containers', async () => {
  assert.equal(await sanitizeDirectImage(TRUNCATED_PNG, 'image/png'), null)
  assert.equal(await sanitizeDirectImage(TRAILING_PNG, 'image/png'), null)
  assert.equal(await sanitizeDirectImage(ANIMATED_PNG, 'image/png'), null)
  assert.equal(await sanitizeDirectImage(MULTI_PICTURE_JPG, 'image/jpeg'), null)
  assert.equal(await sanitizeDirectImage(JPG.slice(0, -2), 'image/jpeg'), null)
  assert.equal(await sanitizeDirectImage(WEBP.slice(0, -2), 'image/webp'), null)
})

test('rejects edge and total-pixel limits before decoding', async () => {
  assert.equal(await sanitizeDirectImage(OVER_EDGE_PNG, 'image/png'), null)
  assert.equal(await sanitizeDirectImage(OVER_PIXELS_PNG, 'image/png'), null)
})

test('sharp decoder availability probe loads and exercises the decoder', async () => {
  assert.equal(await directImageDecoderAvailable(), true)
})

test('rejects mime mismatch and empty input', async () => {
  assert.equal(await sanitizeDirectImage(PNG, 'image/jpeg'), null)
  assert.equal(await sanitizeDirectImage(new Uint8Array(), 'image/png'), null)
  assert.equal(await sanitizeDirectImage(PNG, 'image/avif'), null)
})
