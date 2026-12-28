import { toVectorLiteral } from '../db.js'
import { pathFromDocumentUrl } from './validate.js'

const PAGE_BONUS = 0.05
const TOP_K = 8
const MAX_SEND = 6

const SHORT_OR_PRONOUN = /\b(it|that|this|they|them|those|these)\b/i

export function buildSearchText(messages) {
  const users = messages.filter(message => message.role === 'user')
  const latest = users[users.length - 1]?.content || ''
  const previous = users[users.length - 2]?.content || ''
  const short = latest.trim().split(/\s+/).length <= 8
  if (previous && (short || SHORT_OR_PRONOUN.test(latest))) {
    return `${previous}\n${latest}`
  }
  return latest
}

export async function findCurrentPage(pool, pagePath) {
  if (!pagePath) return null
  const result = await pool.query(
    `SELECT id, title, url, source_type, source_key
     FROM documents
     WHERE source_type = 'post'`
  )
  for (const row of result.rows) {
    if (pathFromDocumentUrl(row.url) === pagePath) {
      return { id: row.id, title: row.title, url: row.url, path: pagePath }
    }
  }
  return null
}

export async function retrieveChunks({
  pool,
  embedding,
  minScore,
  currentPage,
}) {
  const vector = typeof embedding === 'string' ? embedding : toVectorLiteral(embedding)
  const result = await pool.query(
    `SELECT c.id, c.heading, c.anchor, c.content, c.document_id,
            d.title, d.url, d.source_type, d.source_key,
            1 - (c.embedding <=> $1::vector) AS score
     FROM chunks c
     JOIN documents d ON d.id = c.document_id
     ORDER BY c.embedding <=> $1::vector
     LIMIT $2`,
    [vector, TOP_K]
  )

  const ranked = result.rows.map(row => {
    let score = Number(row.score)
    if (currentPage && Number(row.document_id) === Number(currentPage.id)) {
      score += PAGE_BONUS
    }
    return {
      id: Number(row.id),
      heading: row.heading,
      anchor: row.anchor,
      content: row.content,
      documentId: Number(row.document_id),
      title: row.title,
      url: citeUrl(row.url, row.anchor, row.source_type),
      sourceType: row.source_type,
      sourceKey: row.source_key,
      score,
    }
  })

  ranked.sort((a, b) => b.score - a.score)
  const kept = ranked.filter(row => row.score >= minScore).slice(0, MAX_SEND)
  return { ranked, kept }
}

export function citeUrl(url, anchor, sourceType) {
  if (!url) return url
  if (sourceType !== 'post') return url
  if (!anchor) return url
  if (url.includes('github.com')) return url
  return `${url}#${anchor}`
}

export function looksAboutNero(question) {
  return /\b(nero|oghenero|finallynero|adaware|you|your|contact|email|project|github|work|blog|who)\b/i.test(
    question
  )
}
