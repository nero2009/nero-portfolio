const SECRET_KEYS = [
  'authorization',
  'cookie',
  'set-cookie',
  'openai_api_key',
  'deepseek_api_key',
  'api_key',
  'apikey',
]

export function createLogger(write = line => process.stdout.write(line + '\n')) {
  return {
    info(fields) {
      write(JSON.stringify(sanitize(fields)))
    },
    error(fields) {
      write(JSON.stringify(sanitize({ level: 'error', ...fields })))
    },
  }
}

export function sanitize(value) {
  if (value == null) return value
  if (Array.isArray(value)) return value.map(sanitize)
  if (typeof value !== 'object') return value
  const out = {}
  for (const [key, raw] of Object.entries(value)) {
    const lower = key.toLowerCase()
    if (SECRET_KEYS.includes(lower)) continue
    if (lower.includes('authorization') || lower.includes('api_key')) continue
    if (lower === 'ip' || lower === 'user_agent' || lower === 'user-agent') continue
    if (lower === 'messages' || lower === 'content' || lower === 'answer' || lower === 'text') {
      continue
    }
    out[key] = sanitize(raw)
  }
  return out
}

export const log = createLogger()
