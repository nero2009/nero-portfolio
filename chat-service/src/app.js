import crypto from 'node:crypto'
import { checkRequestOrigin, corsHeadersFor } from './security/origin.js'
import { clientIp } from './security/rateLimit.js'
import {
  estimateCost,
  estimateReservation,
  recordUsage,
  releaseReservation,
  reserveBudget,
  updateReservation,
} from './security/budget.js'
import {
  FIRST_TOKEN_TIMEOUT_MS,
  MAX_BODY_BYTES,
  TOTAL_TIMEOUT_MS,
  prepareMessages,
  validatePagePath,
} from './chat/validate.js'
import {
  buildSearchText,
  findCurrentPage,
  loadCurrentPageChunks,
  looksAboutNero,
  refersToCurrentPage,
  retrieveChunks,
  selectPageAwareChunks,
} from './chat/retrieve.js'
import {
  NOTHING_FOUND_MESSAGE,
  STARTER_FOLLOWUPS,
  buildSystemPrompt,
} from './chat/prompt.js'
import { createSseParser, sseHeaders, writeSse } from './chat/stream.js'
import { json, readBody, requestPath } from './http.js'
import { chunkCount } from './ingest/run.js'
import { deltaText, chunkUsage, resolveChatUsage } from './providers/chat.js'
import { DEFAULT_EMBED_TIMEOUT_MS } from './config.js'
import { log as defaultLog } from './log.js'

function abortError() {
  const error = new Error('aborted')
  error.name = 'AbortError'
  return error
}

function waitForAbort(signal) {
  return new Promise((_, reject) => {
    if (!signal) return
    if (signal.aborted) {
      reject(abortError())
      return
    }
    signal.addEventListener('abort', () => reject(abortError()), { once: true })
  })
}

function embedTimeoutMs(config) {
  const value = Number(config?.embedTimeoutMs)
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_EMBED_TIMEOUT_MS
}

export function createApp(deps) {
  const {
    pool,
    config,
    embedQuery,
    streamChat,
    rateLimiter,
    logger = defaultLog,
  } = deps

  async function readyState() {
    await pool.query('SELECT 1')
    const ext = await pool.query(`SELECT 1 FROM pg_extension WHERE extname = 'vector'`)
    if (ext.rowCount === 0) return { ok: false, chunks: 0 }
    const chunks = await chunkCount(pool)
    return { ok: chunks > 0, chunks }
  }

  async function handleChat(req, res, origin) {
    const started = Date.now()
    const requestId = crypto.randomUUID()
    let status = 500
    let firstTokenMs = null
    let retrievalMs = null
    let embedTokens = 0
    let promptTokens = 0
    let completionTokens = 0
    let topScores = []
    let chunkIds = []
    let pageDocId = null
    let fallback = null
    let reservationId = null
    let reservedCost = 0
    let chatRecorded = false

    const finishLog = () => {
      logger.info({
        request_id: requestId,
        time: new Date().toISOString(),
        route: 'POST /v1/chat',
        status,
        latency_ms: Date.now() - started,
        first_token_ms: firstTokenMs,
        retrieval_ms: retrievalMs,
        embed_tokens: embedTokens,
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        top_scores: topScores,
        chunk_ids: chunkIds,
        page_document_id: pageDocId,
        fallback,
      })
    }

    const abort = new AbortController()
    let clientGone = false
    const onClose = () => {
      if (!res.writableFinished) {
        clientGone = true
        abort.abort()
      }
    }
    res.on('close', onClose)
    req.socket.on('close', onClose)

    const releaseHold = async () => {
      if (!reservationId) return
      const id = reservationId
      reservationId = null
      try {
        await releaseReservation(pool, id)
      } catch (error) {
        logger.error({ event: 'reservation_release_failed', name: error?.name || 'Error' })
      }
    }

    const recordChatSpend = async (usage, messages, answerText) => {
      if (chatRecorded) return
      const resolved = resolveChatUsage(usage, messages, answerText)
      promptTokens = resolved.promptTokens
      completionTokens = resolved.completionTokens
      try {
        await recordUsage(pool, {
          promptTokens,
          completionTokens,
          cost: estimateCost({ promptTokens, completionTokens, prices: config.prices }),
        })
        chatRecorded = true
      } catch (error) {
        logger.error({ event: 'usage_record_failed', name: error?.name || 'Error' })
      }
    }

    try {
      const ip = clientIp(req, config.trustProxy)
      const limited = rateLimiter.check(ip)
      if (!limited.ok) {
        status = 429
        res.writeHead(429, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'Retry-After': String(limited.retryAfter),
          ...(origin ? corsHeadersFor(origin) : { Vary: 'Origin' }),
        })
        res.end(JSON.stringify({ error: 'rate_limited' }))
        finishLog()
        return
      }

      let raw
      try {
        raw = await readBody(req, MAX_BODY_BYTES)
      } catch (error) {
        status = error.code === 'body_too_large' ? 413 : 400
        json(res, status, { error: status === 413 ? 'message_too_long' : 'bad_request' }, origin)
        finishLog()
        return
      }

      let payload
      try {
        payload = JSON.parse(raw)
      } catch {
        status = 400
        json(res, 400, { error: 'bad_request' }, origin)
        finishLog()
        return
      }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        status = 400
        json(res, 400, { error: 'bad_request' }, origin)
        finishLog()
        return
      }

      const prepared = prepareMessages(payload.messages)
      if (!prepared.ok) {
        status = prepared.status
        json(res, prepared.status, { error: prepared.error }, origin)
        finishLog()
        return
      }

      const page = validatePagePath(payload.page).path

      if (!config.openaiApiKey || !config.provider.apiKey) {
        status = 503
        json(res, 503, { error: 'chat_unavailable' }, origin)
        finishLog()
        return
      }

      let ready
      try {
        ready = await readyState()
      } catch {
        status = 503
        json(res, 503, { error: 'chat_unavailable' }, origin)
        finishLog()
        return
      }
      if (!ready.ok) {
        status = 503
        json(res, 503, { error: 'chat_unavailable' }, origin)
        finishLog()
        return
      }

      const currentPage = await findCurrentPage(pool, page)
      pageDocId = currentPage?.id || null
      const latest = prepared.messages[prepared.messages.length - 1].content
      const pageAware = Boolean(currentPage && refersToCurrentPage(latest))
      const searchText = buildSearchText(prepared.messages, pageAware ? currentPage : null)
      const reservation = estimateReservation({
        searchText,
        messages: prepared.messages,
        prices: config.prices,
      })

      try {
        reservationId = crypto.randomUUID()
        reservedCost = reservation.cost
        await reserveBudget(pool, {
          id: reservationId,
          capUsd: config.dailySpendCapUsd,
          estimate: reservation,
        })
      } catch (error) {
        reservationId = null
        if (error.code === 'budget_exceeded') {
          status = 503
          json(res, 503, { error: 'budget_exceeded' }, origin)
          finishLog()
          return
        }
        throw error
      }

      const retrievalStarted = Date.now()
      const timeoutMs = embedTimeoutMs(config)
      const embedAbort = new AbortController()
      const onParentAbort = () => embedAbort.abort()
      if (abort.signal.aborted) embedAbort.abort()
      else abort.signal.addEventListener('abort', onParentAbort, { once: true })
      let embedTimedOut = false
      const embedTimer = setTimeout(() => {
        embedTimedOut = true
        embedAbort.abort()
      }, timeoutMs)

      let queryEmbedding
      try {
        const embedded = await Promise.race([
          embedQuery(searchText, { signal: embedAbort.signal }),
          waitForAbort(embedAbort.signal),
        ])
        queryEmbedding = embedded.embedding
        embedTokens = embedded.tokens || 0
        const embedCost = estimateCost({ embedTokens, prices: config.prices })
        await recordUsage(pool, {
          requests: 1,
          embedTokens,
          cost: embedCost,
        })
        reservedCost = Math.max(0, reservedCost - embedCost)
        await updateReservation(pool, reservationId, reservedCost)
      } catch (error) {
        if (clientGone || abort.signal.aborted) {
          status = 499
          finishLog()
          return
        }
        if (embedTimedOut || error?.name === 'AbortError') {
          status = 504
          json(res, 504, { error: 'timeout' }, origin)
          finishLog()
          return
        }
        logger.error({ event: 'embed_failed', name: error?.name || 'Error', status: error?.status || null })
        status = 502
        json(res, 502, { error: 'upstream_error' }, origin)
        finishLog()
        return
      } finally {
        clearTimeout(embedTimer)
        abort.signal.removeEventListener('abort', onParentAbort)
      }

      const retrieved = await retrieveChunks({
        pool,
        embedding: queryEmbedding,
        minScore: config.retrievalMinScore,
        currentPage,
      })
      retrievalMs = Date.now() - retrievalStarted
      topScores = retrieved.ranked.slice(0, 8).map(row => Number(row.score.toFixed(4)))

      if (pageAware) {
        const hadKept = retrieved.kept.length > 0
        retrieved.kept = selectPageAwareChunks({
          ranked: retrieved.ranked,
          currentPage,
          minScore: config.retrievalMinScore,
        })
        const hasPageChunk = retrieved.kept.some(
          row => Number(row.documentId) === Number(currentPage.id)
        )
        if (!hasPageChunk) {
          const pageChunks = await loadCurrentPageChunks(
            pool,
            currentPage,
            queryEmbedding
          )
          if (pageChunks.length) {
            const seen = new Set()
            const combined = []
            const othersAboveThreshold = retrieved.ranked.filter(
              row =>
                Number(row.documentId) !== Number(currentPage.id) &&
                Number(row.score) >= config.retrievalMinScore
            )
            for (const row of [...pageChunks, ...othersAboveThreshold]) {
              if (seen.has(row.id)) continue
              seen.add(row.id)
              combined.push(row)
            }
            combined.sort((a, b) => b.score - a.score)
            retrieved.kept = selectPageAwareChunks({
              ranked: combined,
              currentPage,
              minScore: Number.NEGATIVE_INFINITY,
            })
            if (!hadKept) fallback = 'page_chunks'
          }
        }
      }
      chunkIds = retrieved.kept.map(row => row.id)

      const aboutNero = looksAboutNero(latest)
      if (retrieved.kept.length === 0 && !aboutNero) {
        fallback = 'nothing_found'
        status = 200
        res.writeHead(200, sseHeaders(origin ? corsHeadersFor(origin) : { Vary: 'Origin' }))
        writeSse(res, 'meta', {
          request_id: requestId,
          page: currentPage ? { title: currentPage.title, url: currentPage.url } : null,
        })
        writeSse(res, 'delta', { text: NOTHING_FOUND_MESSAGE })
        writeSse(res, 'sources', { sources: [] })
        writeSse(res, 'followups', { questions: STARTER_FOLLOWUPS.slice(0, 3) })
        writeSse(res, 'done', { finish: 'stop' })
        res.end()
        firstTokenMs = Date.now() - started
        finishLog()
        return
      }

      const sources = retrieved.kept
      const system = buildSystemPrompt({ sources, currentPage })
      const messages = [{ role: 'system', content: system }, ...prepared.messages]

      let timedOut = false
      const markTimedOut = () => {
        timedOut = true
        abort.abort()
      }
      const firstTimer = setTimeout(markTimedOut, FIRST_TOKEN_TIMEOUT_MS)
      const totalTimer = setTimeout(markTimedOut, TOTAL_TIMEOUT_MS)

      let upstream
      try {
        upstream = await streamChat({ messages, signal: abort.signal })
      } catch (error) {
        clearTimeout(firstTimer)
        clearTimeout(totalTimer)
        if (clientGone) {
          status = 499
          finishLog()
          return
        }
        if (timedOut || error?.name === 'AbortError') {
          status = 504
          json(res, 504, { error: 'timeout' }, origin)
        } else {
          logger.error({
            event: 'chat_upstream_error',
            name: error?.name || 'Error',
            status: error?.status || null,
          })
          status = 502
          json(res, 502, { error: 'upstream_error' }, origin)
        }
        finishLog()
        return
      }

      const iterator = upstream[Symbol.asyncIterator]()
      let first = ''
      let usage = null
      try {
        while (true) {
          const next = await iterator.next()
          if (next.done) break
          usage = chunkUsage(next.value) || usage
          first += deltaText(next.value)
          if (first) break
        }
        clearTimeout(firstTimer)
      } catch (error) {
        clearTimeout(firstTimer)
        clearTimeout(totalTimer)
        if (first || usage) {
          await recordChatSpend(usage, messages, first)
        }
        if (clientGone) {
          status = 499
          finishLog()
          return
        }
        if (timedOut || error?.name === 'AbortError') {
          status = 504
          json(res, 504, { error: 'timeout' }, origin)
        } else {
          logger.error({
            event: 'chat_upstream_error',
            name: error?.name || 'Error',
            status: error?.status || null,
          })
          status = 502
          json(res, 502, { error: 'upstream_error' }, origin)
        }
        finishLog()
        return
      }

      status = 200
      firstTokenMs = Date.now() - started
      res.writeHead(200, sseHeaders(origin ? corsHeadersFor(origin) : { Vary: 'Origin' }))
      writeSse(res, 'meta', {
        request_id: requestId,
        page: currentPage ? { title: currentPage.title, url: currentPage.url } : null,
      })

      const parser = createSseParser()
      const ping = setInterval(() => {
        try {
          res.write(': ping\n\n')
        } catch {
          clearInterval(ping)
        }
      }, 15000)
      ping.unref?.()

      let answerText = first
      try {
        if (first) {
          const visible = parser.push(first)
          if (visible) writeSse(res, 'delta', { text: visible })
        }
        while (true) {
          const next = await iterator.next()
          if (next.done) break
          usage = chunkUsage(next.value) || usage
          const text = deltaText(next.value)
          if (!text) continue
          answerText += text
          const visible = parser.push(text)
          if (visible) writeSse(res, 'delta', { text: visible })
        }
        const done = parser.finish()
        if (done.delta) writeSse(res, 'delta', { text: done.delta })

        let cited = []
        if (done.sourceIds.length) {
          cited = done.sourceIds
            .map(id => sources[id - 1])
            .filter(Boolean)
            .slice(0, 3)
            .map(source => ({
              title: source.title,
              url: source.url,
              heading: source.heading,
            }))
        } else {
          fallback = fallback || 'sources_fallback'
          cited = sources.slice(0, 3).map(source => ({
            title: source.title,
            url: source.url,
            heading: source.heading,
          }))
        }

        writeSse(res, 'sources', { sources: cited })
        writeSse(res, 'followups', { questions: done.followups })

        await recordChatSpend(usage, messages, done.raw || answerText)

        writeSse(res, 'done', { finish: 'stop' })
        res.end()
      } catch (error) {
        fallback = 'stream_interrupted'
        const partial = parser.finish()
        await recordChatSpend(usage, messages, partial.raw || answerText)
        try {
          writeSse(res, 'error', { error: 'stream_interrupted' })
          res.end()
        } catch {
          // Client already gone.
        }
        logger.error({ event: 'stream_interrupted', name: error?.name || 'Error' })
      } finally {
        clearInterval(ping)
        clearTimeout(totalTimer)
        finishLog()
      }
    } finally {
      await releaseHold()
      res.off('close', onClose)
      req.socket.off('close', onClose)
    }
  }

  return async function handler(req, res) {
    const pathname = requestPath(req)

    if (pathname === '/healthz' && req.method === 'GET') {
      json(res, 200, { ok: true })
      return
    }

    if (pathname === '/readyz' && req.method === 'GET') {
      try {
        const state = await readyState()
        if (!state.ok) {
          json(res, 503, { ok: false })
          return
        }
        json(res, 200, { ok: true, chunks: state.chunks })
      } catch {
        json(res, 503, { ok: false })
      }
      return
    }

    if (pathname === '/v1/chat') {
      const originCheck = checkRequestOrigin(req, config.env)
      if (!originCheck.ok) {
        json(res, 403, { error: 'forbidden_origin' })
        return
      }
      const origin = originCheck.origin
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Cache-Control': 'no-store',
          ...corsHeadersFor(origin),
        })
        res.end()
        return
      }
      if (req.method !== 'POST') {
        json(res, 405, { error: 'method_not_allowed' }, origin)
        return
      }
      try {
        await handleChat(req, res, origin)
      } catch (error) {
        logger.error({ event: 'chat_handler_error', name: error?.name || 'Error' })
        if (!res.headersSent) json(res, 500, { error: 'upstream_error' }, origin)
      }
      return
    }

    json(res, 404, { error: 'bad_request' })
  }
}
