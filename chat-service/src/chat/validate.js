export const MAX_MESSAGE_LENGTH = 800
export const MAX_HISTORY = 6
export const MAX_MESSAGES = 40
export const MAX_TOKENS = 500
export const TEMPERATURE = 0.3
export const FIRST_TOKEN_TIMEOUT_MS = 20000
export const TOTAL_TIMEOUT_MS = 50000
export const MAX_BODY_BYTES = 16 * 1024
export const MAX_PAGE_LENGTH = 200

export function stripControlChars(value) {
  return String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
}

export function prepareMessages(input) {
  if (!Array.isArray(input) || input.length > MAX_MESSAGES) {
    return { ok: false, status: 400, error: 'bad_request' }
  }

  const cleaned = []
  for (const message of input) {
    if (!message || typeof message !== 'object') {
      return { ok: false, status: 400, error: 'bad_request' }
    }
    if (message.role === 'system') continue
    if (message.role !== 'user' && message.role !== 'assistant') {
      return { ok: false, status: 400, error: 'bad_request' }
    }
    if (typeof message.content !== 'string') {
      return { ok: false, status: 400, error: 'bad_request' }
    }
    cleaned.push({
      role: message.role,
      content: stripControlChars(message.content),
    })
  }

  if (cleaned.length === 0) {
    return { ok: false, status: 400, error: 'bad_request' }
  }

  const latest = cleaned[cleaned.length - 1]
  if (latest.role !== 'user' || latest.content.trim() === '') {
    return { ok: false, status: 400, error: 'bad_request' }
  }
  if (latest.content.length > MAX_MESSAGE_LENGTH) {
    return { ok: false, status: 413, error: 'message_too_long' }
  }

  const history = cleaned.slice(-MAX_HISTORY).map((message, index, list) => {
    if (index === list.length - 1) return message
    return {
      ...message,
      content: message.content.slice(0, MAX_MESSAGE_LENGTH),
    }
  })

  return { ok: true, messages: history }
}

const PAGE_RE = /^\/[A-Za-z0-9\-._~/]*$/

export function validatePagePath(page) {
  if (page == null || page === '') return { ok: true, path: null }
  if (typeof page !== 'string') return { ok: true, path: null }
  let value = page.trim()
  const hash = value.indexOf('#')
  if (hash >= 0) value = value.slice(0, hash)
  const query = value.indexOf('?')
  if (query >= 0) value = value.slice(0, query)
  if (value.length > MAX_PAGE_LENGTH) return { ok: true, path: null }
  if (!PAGE_RE.test(value)) return { ok: true, path: null }
  if (value.includes('//') || value.includes('..')) return { ok: true, path: null }
  if (!value.endsWith('/')) value += '/'
  return { ok: true, path: value }
}

export function pathFromDocumentUrl(url) {
  if (!url) return null
  try {
    if (url.startsWith('/')) {
      return url.endsWith('/') ? url : `${url}/`
    }
    const parsed = new URL(url)
    let pathname = parsed.pathname || '/'
    if (!pathname.endsWith('/')) pathname += '/'
    return pathname
  } catch {
    return null
  }
}
