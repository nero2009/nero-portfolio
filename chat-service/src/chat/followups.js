const FOLLOWUPS_RE = /(?:^|\n)\s*FOLLOWUPS:\s*(.*)$/im

export function parseFollowups(text) {
  const match = FOLLOWUPS_RE.exec(String(text || ''))
  if (!match) return { text: String(text || ''), questions: [] }
  const questions = match[1]
    .split('|')
    .map(item => item.trim())
    .filter(Boolean)
    .map(item => item.slice(0, 80))
    .slice(0, 3)
  const stripped = String(text || '').slice(0, match.index).trimEnd()
  return { text: stripped, questions }
}

export function parseSourceMarkers(text) {
  const ids = []
  const re = /\[S(\d+)\]/g
  let match
  const raw = String(text || '')
  while ((match = re.exec(raw))) {
    const n = Number(match[1])
    if (!ids.includes(n)) ids.push(n)
  }
  const stripped = raw.replace(/\s*\[S\d+\]/g, '').replace(/[ \t]+\n/g, '\n').trim()
  return { text: stripped, ids }
}

export function visibleAnswer(raw) {
  const withoutFollowups = parseFollowups(raw)
  const withoutMarkers = parseSourceMarkers(withoutFollowups.text)
  return {
    text: withoutMarkers.text,
    sourceIds: withoutMarkers.ids,
    followups: withoutFollowups.questions,
  }
}
