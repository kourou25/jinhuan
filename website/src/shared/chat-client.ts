// A display hint, never proof of device type or identity.
export function chatClientTag(source: unknown, style: unknown, privateIdentity: boolean) {
  if (privateIdentity) return null
  if (source == null && style === 'rainbow') return 'rainbow'
  if (source === 'cli') return style === 'rainbow' ? 'cli:rainbow' : 'cli'
  return source === 'web' || source === 'app' ? source : null
}

export function chatClientFields(tag: unknown) {
  if (tag === 'rainbow') return { cli_style: 'rainbow' }
  if (tag === 'cli:rainbow') return { client_source: 'cli', cli_style: 'rainbow' }
  if (tag === 'cli' || tag === 'web' || tag === 'app') return { client_source: tag }
  return {}
}
