import { visibleAnswer } from './followups.js'

function holdUnsafeTail(raw) {
  const follow = raw.match(/(?:^|\n)\s*F(?:O(?:L(?:L(?:O(?:W(?:U(?:P(?:S(?::[^\n]*)?)?)?)?)?)?)?)?)?$/i)
  if (follow) return follow[0].length
  const marker = raw.match(/\[(?:S\d*)?$/)
  if (marker) return marker[0].length
  return 0
}

export function createSseParser() {
  let raw = ''
  let emitted = ''

  function visibleNow(final) {
    let source = raw
    if (!final) {
      const hold = holdUnsafeTail(raw)
      if (hold) source = raw.slice(0, raw.length - hold)
    }
    return visibleAnswer(source)
  }

  return {
    push(delta) {
      raw += delta
      const visible = visibleNow(false).text
      if (!visible.startsWith(emitted)) return ''
      const next = visible.slice(emitted.length)
      emitted = visible
      return next
    },
    finish() {
      const parsed = visibleAnswer(raw)
      const next = parsed.text.startsWith(emitted) ? parsed.text.slice(emitted.length) : ''
      emitted = parsed.text
      return {
        delta: next,
        text: parsed.text,
        sourceIds: parsed.sourceIds,
        followups: parsed.followups,
        raw,
      }
    },
  }
}

export function formatSse(event, data) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
}

export function sseHeaders(originHeaders = {}) {
  return {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    ...originHeaders,
  }
}

export function writeSse(res, event, data) {
  res.write(formatSse(event, data))
}

export function parseSse(body) {
  const events = []
  const blocks = String(body || '').split('\n\n')
  for (const block of blocks) {
    const lines = block.split('\n').filter(Boolean)
    if (!lines.length) continue
    if (lines[0].startsWith(':')) continue
    let event = 'message'
    let data = ''
    for (const line of lines) {
      if (line.startsWith('event:')) event = line.slice(6).trim()
      if (line.startsWith('data:')) data += line.slice(5).trim()
    }
    if (!data) continue
    events.push({ event, data: JSON.parse(data) })
  }
  return events
}
