import { toVectorLiteral } from '../db.js'
import { pathFromDocumentUrl } from './validate.js'

const PAGE_BONUS = 0.05
const TOP_K = 8
const MAX_SEND = 6

const SHORT_OR_PRONOUN = /\b(it|that|this|they|them|those|these)\b/i
const PAGE_REFERENCE =
  /\b(this post|this topic|this page|this article|this blog|here|this|that|it)\b/i

export function refersToCurrentPage(question) {
  return PAGE_REFERENCE.test(String(question || ''))
}

export function buildSearchText(messages, currentPage = null) {
  const users = messages.filter(message => message.role === 'user')
  const latest = users[users.length - 1]?.content || ''
  const previous = users[users.length - 2]?.content || ''
  const short = latest.trim().split(/\s+/).length <= 8
  let text = latest
  if (previous && (short || SHORT_OR_PRONOUN.test(latest))) {
    text = `${previous}\n${latest}`
  }
  if (currentPage?.title && refersToCurrentPage(latest)) {
    return `${currentPage.title}\n${text}`
  }
  return text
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

function mapChunkRow(row, score) {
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
     ORDER BY c.embedding <=> $1::vector`,
    [vector]
  )

  const ranked = result.rows.map(row => {
    let score = Number(row.score)
    if (currentPage && Number(row.document_id) === Number(currentPage.id)) {
      score += PAGE_BONUS
    }
    return mapChunkRow(row, score)
  })

  ranked.sort((a, b) => b.score - a.score)
  const top = ranked.slice(0, TOP_K)
  const kept = top.filter(row => row.score >= minScore).slice(0, MAX_SEND)
  return { ranked: top, kept }
}

export async function loadCurrentPageChunks(pool, currentPage, limit = MAX_SEND) {
  if (!currentPage?.id) return []
  const result = await pool.query(
    `SELECT c.id, c.heading, c.anchor, c.content, c.document_id,
            d.title, d.url, d.source_type, d.source_key
     FROM chunks c
     JOIN documents d ON d.id = c.document_id
     WHERE c.document_id = $1
     ORDER BY c.chunk_index
     LIMIT $2`,
    [currentPage.id, limit]
  )
  return result.rows.map(row => mapChunkRow(row, 1))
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
