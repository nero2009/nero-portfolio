const PRODUCTION_ORIGINS = ['https://finallynero.dev']
const DEV_ORIGINS = ['http://localhost:8000', 'http://localhost:8888']

export function allowedOrigins(env = process.env) {
  const configured = typeof env.ALLOWED_ORIGINS === 'string' ? env.ALLOWED_ORIGINS.trim() : ''
  const base = configured
    ? configured.split(',').map(item => item.trim()).filter(Boolean)
    : [...PRODUCTION_ORIGINS]
  if (env.NODE_ENV !== 'production') {
    for (const origin of DEV_ORIGINS) {
      if (!base.includes(origin)) base.push(origin)
    }
  }
  return base
}

export function corsHeadersFor(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  }
}

export function checkRequestOrigin(req, env = process.env) {
  const originHeader = headerValue(req, 'origin')
  if (originHeader) {
    if (!allowedOrigins(env).includes(originHeader)) return { ok: false }
    return { ok: true, origin: originHeader }
  }
  return { ok: false }
}

function headerValue(req, name) {
  if (!req || !req.headers) return null
  if (typeof req.headers.get === 'function') {
    return req.headers.get(name)
  }
  const key = Object.keys(req.headers).find(item => item.toLowerCase() === name)
  const value = key ? req.headers[key] : null
  if (Array.isArray(value)) return value[0] || null
  return value || null
}
