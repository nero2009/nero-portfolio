import { corsHeadersFor } from './security/origin.js'

export function json(res, status, body, origin) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...(origin ? corsHeadersFor(origin) : { Vary: 'Origin' }),
  }
  res.writeHead(status, headers)
  res.end(JSON.stringify(body))
}

export async function readBody(req, limit) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) {
      const error = new Error('body_too_large')
      error.code = 'body_too_large'
      throw error
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

export function requestPath(req) {
  try {
    return new URL(req.url, 'http://localhost').pathname
  } catch {
    return req.url || '/'
  }
}
