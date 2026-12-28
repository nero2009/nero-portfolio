export function createRateLimiter({
  perMinute = 10,
  perHour = 60,
  now = () => Date.now(),
} = {}) {
  const hits = new Map()

  function prune(list, windowMs, t) {
    return list.filter(ts => t - ts < windowMs)
  }

  return {
    check(ip) {
      const t = now()
      const key = ip || 'unknown'
      const current = hits.get(key) || []
      const recent = prune(current, 60 * 60 * 1000, t)
      const lastMinute = recent.filter(ts => t - ts < 60 * 1000)
      if (lastMinute.length >= perMinute) {
        const retryAfter = Math.max(1, Math.ceil((60 * 1000 - (t - lastMinute[0])) / 1000))
        hits.set(key, recent)
        return { ok: false, retryAfter }
      }
      if (recent.length >= perHour) {
        const retryAfter = Math.max(1, Math.ceil((60 * 60 * 1000 - (t - recent[0])) / 1000))
        hits.set(key, recent)
        return { ok: false, retryAfter }
      }
      recent.push(t)
      hits.set(key, recent)
      return { ok: true }
    },
  }
}

export function clientIp(req, trustProxy) {
  if (trustProxy) {
    const forwarded = headerValue(req, 'x-forwarded-for')
    if (forwarded) {
      const parts = String(forwarded)
        .split(',')
        .map(part => part.trim())
        .filter(Boolean)
      if (parts.length) return parts[0]
    }
  }
  return req.socket?.remoteAddress || 'unknown'
}

function headerValue(req, name) {
  if (!req || !req.headers) return null
  if (typeof req.headers.get === 'function') return req.headers.get(name)
  const key = Object.keys(req.headers).find(item => item.toLowerCase() === name)
  const value = key ? req.headers[key] : null
  if (Array.isArray(value)) return value[0] || null
  return value || null
}
