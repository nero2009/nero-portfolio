'use strict'

const LEGACY_CHAT_URL = '/api/chat'

function normalizeChatApiUrl(value) {
  return String(value || '')
    .trim()
    .replace(/\/+$/, '')
}

function usesRemoteChatApi(apiUrl) {
  return Boolean(normalizeChatApiUrl(apiUrl))
}

function resolveChatTarget(apiUrl) {
  const base = normalizeChatApiUrl(apiUrl)
  if (!base) {
    return { remote: false, url: LEGACY_CHAT_URL }
  }
  return { remote: true, url: `${base}/v1/chat` }
}

function buildChatRequest({ apiUrl, model, messages, page }) {
  const target = resolveChatTarget(apiUrl)
  if (!target.remote) {
    return {
      url: target.url,
      body: { model, messages },
    }
  }
  return {
    url: target.url,
    body: { messages, page },
  }
}

function parseSseBlock(block) {
  const lines = String(block || '')
    .split(/\r?\n/)
    .filter(line => line.length > 0)
  if (!lines.length) return null
  if (lines.every(line => line.startsWith(':'))) return null

  let event = 'message'
  let data = ''
  for (const line of lines) {
    if (line.startsWith(':')) continue
    if (line.startsWith('event:')) event = line.slice(6).trim()
    else if (line.startsWith('data:')) {
      const value = line.slice(5).replace(/^ /, '')
      data += data ? `\n${value}` : value
    }
  }
  if (!data) return null
  try {
    return { event, data: JSON.parse(data) }
  } catch {
    return null
  }
}

function createSseParser() {
  let buffer = ''

  function takeEvents(final) {
    const parts = buffer.split(/\r?\n\r?\n/)
    if (!final) buffer = parts.pop() || ''
    else buffer = ''
    const events = []
    for (const part of parts) {
      const parsed = parseSseBlock(part)
      if (parsed) events.push(parsed)
    }
    return events
  }

  return {
    push(chunk) {
      buffer += String(chunk || '')
      return takeEvents(false)
    },
    flush() {
      if (!buffer) return []
      const leftover = buffer
      buffer = ''
      const parsed = parseSseBlock(leftover)
      return parsed ? [parsed] : []
    },
  }
}

function shouldFallback({
  aborted = false,
  receivedText = false,
  status = 0,
  errorCode = '',
  networkError = false,
  streamFailed = false,
} = {}) {
  if (aborted) return false
  if (receivedText) return false
  if (status === 429) return false
  if (status === 400 || status === 403 || status === 413) return false
  if (status === 503 && errorCode === 'budget_exceeded') return false
  if (streamFailed && (errorCode === 'rate_limited' || errorCode === 'budget_exceeded')) {
    return false
  }
  if (networkError) return true
  if (status >= 500) return true
  if (streamFailed) return true
  return false
}

function isSafeHttpUrl(value) {
  const raw = String(value || '').trim()
  if (!raw) return false
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

function shouldRefocusChatAfterFollowup({
  followupActivated = false,
  streaming = false,
  dialogOpen = false,
} = {}) {
  return Boolean(followupActivated && streaming && dialogOpen)
}

function abortError() {
  const error = new Error('aborted')
  error.name = 'AbortError'
  return error
}

function httpError(status, data) {
  const error = new Error((data && data.error) || 'http_error')
  error.status = status
  error.code = data && data.error
  error.data = data || {}
  return error
}

async function readJsonSafe(response) {
  try {
    return await response.json()
  } catch {
    return {}
  }
}

async function readLegacyStream(response, onDelta) {
  if (!response.body) throw new Error('empty')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    text += decoder.decode(value, { stream: true })
    if (onDelta) onDelta(text)
  }
  text += decoder.decode()
  if (onDelta) onDelta(text)
  return text
}

async function readRemoteStream(response, onUpdate) {
  if (!response.body) throw new Error('empty')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const parser = createSseParser()
  let text = ''
  let sources = []
  let followups = []
  let cutOff = false
  let sawDone = false
  let sawError = false
  let errorCode = ''

  const applyEvents = events => {
    for (const item of events) {
      if (item.event === 'delta' && item.data && typeof item.data.text === 'string') {
        text += item.data.text
      } else if (item.event === 'sources') {
        sources = Array.isArray(item.data && item.data.sources) ? item.data.sources : []
      } else if (item.event === 'followups') {
        const questions = Array.isArray(item.data && item.data.questions)
          ? item.data.questions
          : []
        followups = questions
          .map(question => String(question || '').trim())
          .filter(Boolean)
          .slice(0, 3)
      } else if (item.event === 'error') {
        cutOff = true
        sawError = true
        if (item.data && typeof item.data.error === 'string' && item.data.error) {
          errorCode = item.data.error
        }
      } else if (item.event === 'done') {
        sawDone = true
      }
    }
    if (onUpdate) onUpdate({ text, sources, followups, receivedText: text.length > 0 })
  }

  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    applyEvents(parser.push(decoder.decode(value, { stream: true })))
  }
  applyEvents(parser.push(decoder.decode()))
  applyEvents(parser.flush())

  if (!sawDone && text) cutOff = true
  return {
    text,
    sources,
    followups,
    cutOff,
    receivedText: text.length > 0,
    sawDone,
    sawError,
    errorCode,
  }
}

async function postChat({ url, body, signal, fetchImpl }) {
  return fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
}

async function requestLegacyChat({
  model,
  messages,
  signal,
  fetchImpl,
  onDelta,
}) {
  const request = buildChatRequest({ apiUrl: '', model, messages })
  const response = await postChat({
    url: request.url,
    body: request.body,
    signal,
    fetchImpl,
  })
  if (!response.ok) {
    const data = await readJsonSafe(response)
    throw httpError(response.status, data)
  }
  const text = await readLegacyStream(response, onDelta)
  return {
    text,
    sources: [],
    followups: [],
    cutOff: false,
    usedFallback: false,
    receivedText: text.length > 0,
  }
}

async function completeRemoteChat({
  apiUrl,
  model,
  messages,
  page,
  signal,
  fetchImpl = fetch,
  onUpdate,
} = {}) {
  const target = resolveChatTarget(apiUrl)
  if (!target.remote) {
    return requestLegacyChat({
      model,
      messages,
      signal,
      fetchImpl,
      onDelta: text => {
        if (onUpdate) onUpdate({ text, sources: [], followups: [], receivedText: text.length > 0 })
      },
    })
  }

  let receivedText = false
  let lastText = ''
  let lastSources = []
  let lastFollowups = []
  let usedFallback = false
  const request = buildChatRequest({ apiUrl, model, messages, page })

  const fallback = async () => {
    usedFallback = true
    const result = await requestLegacyChat({
      model,
      messages,
      signal,
      fetchImpl,
      onDelta: text => {
        if (onUpdate) {
          onUpdate({ text, sources: [], followups: [], receivedText: text.length > 0 })
        }
      },
    })
    return { ...result, sources: [], followups: [], usedFallback: true }
  }

  try {
    const response = await postChat({
      url: request.url,
      body: request.body,
      signal,
      fetchImpl,
    })

    if (!response.ok) {
      const data = await readJsonSafe(response)
      if (
        shouldFallback({
          aborted: Boolean(signal && signal.aborted),
          receivedText: false,
          status: response.status,
          errorCode: data.error,
        })
      ) {
        return fallback()
      }
      throw httpError(response.status, data)
    }

    try {
      const streamed = await readRemoteStream(response, update => {
        receivedText = receivedText || Boolean(update.receivedText)
        lastText = update.text || lastText
        lastSources = update.sources || lastSources
        lastFollowups = update.followups || lastFollowups
        if (onUpdate) onUpdate(update)
      })
      receivedText = receivedText || Boolean(streamed.receivedText)
      if (signal && signal.aborted) throw abortError()
      const streamFailed =
        !receivedText && (Boolean(streamed.sawError) || !streamed.sawDone)
      if (
        shouldFallback({
          aborted: Boolean(signal && signal.aborted),
          receivedText,
          errorCode: streamed.errorCode,
          streamFailed,
        })
      ) {
        return fallback()
      }
      if (
        streamFailed &&
        (streamed.errorCode === 'rate_limited' || streamed.errorCode === 'budget_exceeded')
      ) {
        throw httpError(streamed.errorCode === 'rate_limited' ? 429 : 503, {
          error: streamed.errorCode,
        })
      }
      return { ...streamed, usedFallback: false }
    } catch (error) {
      if (signal && signal.aborted) throw abortError()
      if (error && error.name === 'AbortError') throw error
      if (error && error.status) throw error
      if (
        shouldFallback({
          aborted: Boolean(signal && signal.aborted),
          receivedText,
          networkError: true,
        })
      ) {
        return fallback()
      }
      if (receivedText) {
        return {
          text: lastText,
          sources: lastSources,
          followups: lastFollowups,
          cutOff: true,
          usedFallback: false,
          receivedText: true,
        }
      }
      throw error
    }
  } catch (error) {
    if (signal && signal.aborted) throw abortError()
    if (error && error.name === 'AbortError') throw error
    if (error && error.status) throw error
    if (usedFallback) throw error
    if (
      shouldFallback({
        aborted: Boolean(signal && signal.aborted),
        receivedText,
        networkError: true,
      })
    ) {
      return fallback()
    }
    throw error
  }
}

exports.LEGACY_CHAT_URL = LEGACY_CHAT_URL
exports.normalizeChatApiUrl = normalizeChatApiUrl
exports.usesRemoteChatApi = usesRemoteChatApi
exports.resolveChatTarget = resolveChatTarget
exports.buildChatRequest = buildChatRequest
exports.parseSseBlock = parseSseBlock
exports.createSseParser = createSseParser
exports.shouldFallback = shouldFallback
exports.isSafeHttpUrl = isSafeHttpUrl
exports.shouldRefocusChatAfterFollowup = shouldRefocusChatAfterFollowup
exports.completeRemoteChat = completeRemoteChat
exports.requestLegacyChat = requestLegacyChat
