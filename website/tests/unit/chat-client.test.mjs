import assert from 'node:assert/strict'
import test from 'node:test'
import { chatClientFields, chatClientTag } from '../../src/shared/chat-client.ts'

test('chat source is optional and independent of CLI rainbow', () => {
  for (const source of ['web', 'app', 'cli']) {
    assert.deepEqual(chatClientFields(chatClientTag(source, null, false)), { client_source: source })
    assert.deepEqual(chatClientFields(chatClientTag(source, 'rainbow', false)),
      source === 'cli' ? { client_source: source, cli_style: 'rainbow' } : { client_source: source })
    assert.equal(chatClientTag(source, 'rainbow', true), null)
  }
  assert.deepEqual(chatClientFields(chatClientTag(undefined, undefined, false)), {})
  assert.deepEqual(chatClientFields(chatClientTag(undefined, 'rainbow', false)), { cli_style: 'rainbow' })
  assert.equal(chatClientTag(undefined, 'rainbow', true), null)
  for (const source of [{}, 'cli:rainbow', 'unknown']) {
    assert.deepEqual(chatClientFields(chatClientTag(source, 'rainbow', false)), {})
  }
})
