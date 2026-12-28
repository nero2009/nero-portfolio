export const DEFAULT_RATE_LIMIT_MAX_KEYS = 10000
const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * 60 * 1000

export function createRateLimiter({
  perMinute = 10,
  perHour = 60,
  now = () => Date.now(),
  maxKeys = DEFAULT_RATE_LIMIT_MAX_KEYS,
} = {}) {
  const hits = new Map()
  const keyBound = Number.isFinite(maxKeys) && maxKeys > 0 ? Math.floor(maxKeys) : DEFAULT_RATE_LIMIT_MAX_KEYS

  function prune(list, windowMs, t) {
    return list.filter(ts => t - ts < windowMs)
  }

  function newestHit(list) {
    return list.length ? list[list.length - 1] : 0
  }

  function sweep(t) {
    for (const [key, list] of hits) {
      const recent = prune(list, HOUR_MS, t)
      if (recent.length === 0) hits.delete(key)
      else if (recent.length !== list.length) hits.set(key, recent)
    }
  }

  function evictOldest() {
    while (hits.size > keyBound) {
      let oldestKey = null
      let oldestTs = Infinity
      for (const [key, list] of hits) {
        const last = newestHit(list)
        if (last < oldestTs) {
          oldestTs = last
          oldestKey = key
        }
      }
      if (oldestKey == null) break
      hits.delete(oldestKey)
    }
  }

  return {
    check(ip) {
      const t = now()
      sweep(t)
      const key = ip || 'unknown'
      const current = hits.get(key) || []
      const recent = prune(current, HOUR_MS, t)
      const lastMinute = recent.filter(ts => t - ts < MINUTE_MS)
      if (lastMinute.length >= perMinute) {
        const retryAfter = Math.max(1, Math.ceil((MINUTE_MS - (t - lastMinute[0])) / 1000))
        if (recent.length) hits.set(key, recent)
        else hits.delete(key)
        return { ok: false, retryAfter }
      }
      if (recent.length >= perHour) {
        const retryAfter = Math.max(1, Math.ceil((HOUR_MS - (t - recent[0])) / 1000))
        hits.set(key, recent)
        return { ok: false, retryAfter }
      }
      recent.push(t)
      hits.set(key, recent)
      evictOldest()
      return { ok: true }
    },
    size() {
      return hits.size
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
