import fs from 'node:fs'
import { chunkDocument } from './chunk.js'
import { loadSources } from './sources.js'
import { toVectorLiteral } from '../db.js'
import { log as defaultLog } from '../log.js'

export const INGEST_LOCK_KEY = 87423001

function ingestError(code, message = code) {
  return Object.assign(new Error(message), { code })
}

export function assertArticlesDirReadable(articlesDir) {
  if (!articlesDir) {
    throw ingestError('articles_dir_missing')
  }
  let stat
  try {
    stat = fs.statSync(articlesDir)
  } catch (error) {
    if (error?.code === 'ENOENT') throw ingestError('articles_dir_missing')
    throw ingestError('articles_dir_unreadable')
  }
  if (!stat.isDirectory()) {
    throw ingestError('articles_dir_unreadable')
  }
  try {
    fs.readdirSync(articlesDir)
  } catch {
    throw ingestError('articles_dir_unreadable')
  }
}

export async function runIngest({
  pool,
  articlesDir,
  contentDir,
  embeddingModel,
  embedTexts,
  commitSha = null,
  logger = defaultLog,
}) {
  const client = await pool.connect()
  let locked = false
  try {
    await client.query('SELECT pg_advisory_lock($1)', [INGEST_LOCK_KEY])
    locked = true

    const run = await client.query(
      `INSERT INTO ingest_runs (commit_sha, status) VALUES ($1, 'running') RETURNING id`,
      [commitSha]
    )
    const runId = run.rows[0].id

    try {
      assertArticlesDirReadable(articlesDir)
      const sources = loadSources({ articlesDir, contentDir, embeddingModel })
      const existing = await client.query(
        'SELECT id, source_type, source_key, content_hash FROM documents'
      )
      const existingByKey = new Map(
        existing.rows.map(row => [`${row.source_type}:${row.source_key}`, row])
      )
      if (existing.rowCount > 0 && sources.length < existing.rowCount / 2) {
        throw ingestError('half_empty_source_list')
      }

      const postCount = sources.filter(source => source.sourceType === 'post').length
      const existingPosts = existing.rows.filter(row => row.source_type === 'post').length
      if (postCount === 0 && existingPosts > 0) {
        throw ingestError('no_posts_found')
      }

      const planned = []
      let docsAdded = 0
      let docsUpdated = 0
      let docsUnchanged = 0
      let chunksEmbedded = 0
      let embedTokens = 0

      for (const source of sources) {
        const key = `${source.sourceType}:${source.sourceKey}`
        const current = existingByKey.get(key)
        if (current && current.content_hash === source.contentHash) {
          docsUnchanged += 1
          planned.push({ source, unchanged: true, documentId: current.id })
          continue
        }

        const { chunks } = chunkDocument({
          title: source.title,
          body: source.body,
          embeddingModel,
        })

        let previousChunks = []
        if (current) {
          const prev = await client.query(
            'SELECT content_hash, embedding FROM chunks WHERE document_id = $1',
            [current.id]
          )
          previousChunks = prev.rows
        }
        const reuse = new Map(
          previousChunks.map(row => [row.content_hash, row.embedding])
        )

        const missing = []
        for (const chunk of chunks) {
          if (reuse.has(chunk.contentHash)) {
            chunk.embedding = reuse.get(chunk.contentHash)
            chunk.reused = true
          } else {
            missing.push(chunk)
          }
        }

        if (missing.length) {
          const embedded = await embedTexts(missing.map(chunk => chunk.embedText))
          embedTokens += embedded.tokens || 0
          missing.forEach((chunk, index) => {
            chunk.embedding = embedded.embeddings[index]
            chunk.reused = false
          })
          chunksEmbedded += missing.length
        }

        if (current) docsUpdated += 1
        else docsAdded += 1
        planned.push({
          source,
          unchanged: false,
          documentId: current?.id || null,
          chunks,
        })
      }

      const currentKeys = new Set(sources.map(source => `${source.sourceType}:${source.sourceKey}`))
      const toDelete = existing.rows.filter(
        row => !currentKeys.has(`${row.source_type}:${row.source_key}`)
      )

      await client.query('BEGIN')
      try {
        for (const item of planned) {
          if (item.unchanged) continue
          const upsert = await client.query(
            `INSERT INTO documents (source_type, source_key, title, url, content_hash, updated_at)
             VALUES ($1, $2, $3, $4, $5, now())
             ON CONFLICT (source_type, source_key)
             DO UPDATE SET title = EXCLUDED.title, url = EXCLUDED.url,
               content_hash = EXCLUDED.content_hash, updated_at = now()
             RETURNING id`,
            [
              item.source.sourceType,
              item.source.sourceKey,
              item.source.title,
              item.source.url,
              item.source.contentHash,
            ]
          )
          const documentId = upsert.rows[0].id
          await client.query('DELETE FROM chunks WHERE document_id = $1', [documentId])
          for (const chunk of item.chunks) {
            const embedding =
              typeof chunk.embedding === 'string'
                ? chunk.embedding
                : toVectorLiteral(chunk.embedding)
            await client.query(
              `INSERT INTO chunks (
                 document_id, chunk_index, heading, anchor, content, embed_text,
                 content_hash, embedding, token_count
               ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::vector,$9)`,
              [
                documentId,
                chunk.chunkIndex,
                chunk.heading,
                chunk.anchor,
                chunk.content,
                chunk.embedText,
                chunk.contentHash,
                embedding,
                chunk.tokenCount,
              ]
            )
          }
        }

        for (const row of toDelete) {
          await client.query('DELETE FROM documents WHERE id = $1', [row.id])
        }

        const docsDeleted = toDelete.length
        const storedEmbedTokens = Math.round(Number(embedTokens) || 0)
        await client.query(
          `UPDATE ingest_runs
           SET finished_at = now(), status = 'ok', docs_added = $2, docs_updated = $3,
               docs_unchanged = $4, docs_deleted = $5, chunks_embedded = $6, embed_tokens = $7
           WHERE id = $1`,
          [runId, docsAdded, docsUpdated, docsUnchanged, docsDeleted, chunksEmbedded, storedEmbedTokens]
        )
        await client.query('COMMIT')

        const result = {
          status: 'ok',
          docs_added: docsAdded,
          docs_updated: docsUpdated,
          docs_unchanged: docsUnchanged,
          docs_deleted: docsDeleted,
          chunks_embedded: chunksEmbedded,
          embed_tokens: storedEmbedTokens,
        }
        logger.info({ event: 'ingest_ok', ...result })
        return result
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      }
    } catch (error) {
      await client.query(
        `UPDATE ingest_runs SET finished_at = now(), status = 'failed' WHERE id = $1`,
        [runId]
      )
      logger.error({
        event: 'ingest_failed',
        name: error?.name || 'Error',
        code: error?.code || null,
      })
      throw error
    }
  } finally {
    let releaseError = null
    if (locked) {
      try {
        await client.query('SELECT pg_advisory_unlock($1)', [INGEST_LOCK_KEY])
      } catch (error) {
        // Session locks survive pool reuse. Drop the connection so Postgres
        // releases the lock when this session ends.
        releaseError = error
      }
    }
    client.release(releaseError)
  }
}

export async function chunkCount(pool) {
  const result = await pool.query('SELECT COUNT(*)::int AS n FROM chunks')
  return result.rows[0]?.n || 0
}
