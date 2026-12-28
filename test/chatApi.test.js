const assert = require('node:assert/strict')
const test = require('node:test')
const {
  resolveChatTarget,
  buildChatRequest,
  createSseParser,
  shouldFallback,
  isSafeHttpUrl,
  shouldRefocusChatAfterFollowup,
  completeRemoteChat,
} = require('../src/utils/chatApi')

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function textStreamResponse(text) {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(text))
      controller.close()
    },
  })
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  })
}

function sseStreamResponse(chunks) {
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(new TextEncoder().encode(chunk))
      }
      controller.close()
    },
  })
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  })
}

test('unset or empty GATSBY_CHAT_API_URL uses /api/chat as today', () => {
  assert.deepEqual(resolveChatTarget(undefined), { remote: false, url: '/api/chat' })
  assert.deepEqual(resolveChatTarget(''), { remote: false, url: '/api/chat' })
  assert.deepEqual(resolveChatTarget('   '), { remote: false, url: '/api/chat' })

  const request = buildChatRequest({
    apiUrl: '',
    model: 'default',
    messages: [{ role: 'user', content: 'Who is Nero?' }],
    page: '/about/',
  })
  assert.equal(request.url, '/api/chat')
  assert.deepEqual(request.body, {
    model: 'default',
    messages: [{ role: 'user', content: 'Who is Nero?' }],
  })
  assert.equal(Object.prototype.hasOwnProperty.call(request.body, 'page'), false)
})

test('set GATSBY_CHAT_API_URL calls <url>/v1/chat', () => {
  assert.deepEqual(resolveChatTarget('https://chat.finallynero.dev/'), {
    remote: true,
    url: 'https://chat.finallynero.dev/v1/chat',
  })
  const request = buildChatRequest({
    apiUrl: 'https://chat.finallynero.dev',
    model: 'default',
    messages: [{ role: 'user', content: 'Who is Nero?' }],
    page: '/javascript-is-single-threaded/',
  })
  assert.equal(request.url, 'https://chat.finallynero.dev/v1/chat')
  assert.deepEqual(request.body, {
    messages: [{ role: 'user', content: 'Who is Nero?' }],
    page: '/javascript-is-single-threaded/',
  })
  assert.equal(Object.prototype.hasOwnProperty.call(request.body, 'model'), false)
})

test('SSE parsing joins events split across chunk boundaries', () => {
  const parser = createSseParser()
  const first = parser.push('event: del')
  assert.deepEqual(first, [])
  const second = parser.push('ta\ndata: {"text":"Hel')
  assert.deepEqual(second, [])
  const third = parser.push('lo"}\n\nevent: delta\ndata: {"text":" Nero"}\n')
  assert.equal(third.length, 1)
  assert.equal(third[0].event, 'delta')
  assert.equal(third[0].data.text, 'Hello')
  const fourth = parser.push('\nevent: sources\ndata: {"sources":[{"title":"About","url":"https://finallynero.dev/about/"}]}\n\n')
  assert.equal(fourth[0].data.text, ' Nero')
  assert.equal(fourth[1].event, 'sources')
  const fifth = parser.push(': ping\n\nevent: followups\ndata: {"questions":["What projects has Nero built?","How can I contact Nero?"]}\n\n')
  assert.equal(fifth[0].event, 'followups')
  const last = parser.push('event: done\ndata: {"finish":"stop"}')
  assert.deepEqual(last, [])
  const flushed = parser.flush()
  assert.equal(flushed[0].event, 'done')
})

test('network failure or 5xx before any text falls back to /api/chat once', async () => {
  const calls = []
  const fetchImpl = async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body) })
    if (String(url).includes('/v1/chat') && calls.filter(call => String(call.url).includes('/v1/chat')).length === 1) {
      if (calls.length === 1 && url.includes('network')) {
        throw new TypeError('fetch failed')
      }
    }
    if (url === 'https://chat.example/v1/chat') {
      return jsonResponse(502, { error: 'upstream_error' })
    }
    if (url === '/api/chat') {
      return textStreamResponse('Fallback answer about Nero.')
    }
    throw new Error(`unexpected url ${url}`)
  }

  const fiveXx = await completeRemoteChat({
    apiUrl: 'https://chat.example',
    model: 'default',
    messages: [{ role: 'user', content: 'Who is Nero?' }],
    page: '/about/',
    fetchImpl,
  })
  assert.equal(fiveXx.usedFallback, true)
  assert.equal(fiveXx.text, 'Fallback answer about Nero.')
  assert.deepEqual(fiveXx.sources, [])
  assert.equal(calls.filter(call => call.url === '/api/chat').length, 1)
  assert.equal(calls[0].url, 'https://chat.example/v1/chat')
  assert.deepEqual(calls[0].body, {
    messages: [{ role: 'user', content: 'Who is Nero?' }],
    page: '/about/',
  })
  assert.deepEqual(calls[1].body, {
    model: 'default',
    messages: [{ role: 'user', content: 'Who is Nero?' }],
  })

  const networkCalls = []
  const network = await completeRemoteChat({
    apiUrl: 'https://chat.example',
    model: 'default',
    messages: [{ role: 'user', content: 'Who is Nero?' }],
    page: '/',
    fetchImpl: async (url, options) => {
      networkCalls.push(url)
      if (url === 'https://chat.example/v1/chat') throw new TypeError('fetch failed')
      if (url === '/api/chat') return textStreamResponse('Plain fallback.')
      throw new Error(`unexpected url ${url}`)
    },
  })
  assert.equal(network.usedFallback, true)
  assert.equal(network.text, 'Plain fallback.')
  assert.deepEqual(networkCalls, ['https://chat.example/v1/chat', '/api/chat'])

  const unavailableCalls = []
  const unavailable = await completeRemoteChat({
    apiUrl: 'https://chat.example',
    model: 'default',
    messages: [{ role: 'user', content: 'Who is Nero?' }],
    page: '/',
    fetchImpl: async url => {
      unavailableCalls.push(url)
      if (url === 'https://chat.example/v1/chat') {
        return jsonResponse(503, { error: 'chat_unavailable' })
      }
      return textStreamResponse('Fallback after unavailable.')
    },
  })
  assert.equal(unavailable.usedFallback, true)
  assert.equal(unavailableCalls.filter(url => url === '/api/chat').length, 1)
})

test('failure after text arrived does not fall back', async () => {
  const droppedCalls = []
  const dropped = await completeRemoteChat({
    apiUrl: 'https://chat.example',
    model: 'default',
    messages: [{ role: 'user', content: 'Who is Nero?' }],
    page: '/',
    fetchImpl: async url => {
      droppedCalls.push(url)
      if (url !== 'https://chat.example/v1/chat') {
        throw new Error('fallback should not run')
      }
      let pulls = 0
      const stream = new ReadableStream({
        pull(controller) {
          pulls += 1
          if (pulls === 1) {
            controller.enqueue(
              new TextEncoder().encode('event: delta\ndata: {"text":"Nero writes"}\n\n')
            )
            return
          }
          controller.error(new Error('stream dropped'))
        },
      })
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      })
    },
  })
  assert.equal(dropped.usedFallback, false)
  assert.equal(dropped.cutOff, true)
  assert.equal(dropped.text, 'Nero writes')
  assert.deepEqual(droppedCalls, ['https://chat.example/v1/chat'])

  const calls = []
  const result = await completeRemoteChat({
    apiUrl: 'https://chat.example',
    model: 'default',
    messages: [{ role: 'user', content: 'Who is Nero?' }],
    page: '/',
    fetchImpl: async url => {
      calls.push(url)
      if (url !== 'https://chat.example/v1/chat') {
        throw new Error('fallback should not run')
      }
      return sseStreamResponse([
        'event: delta\ndata: {"text":"Nero writes software."}\n\n',
        'event: error\ndata: {"error":"stream_interrupted"}\n\n',
      ])
    },
  })
  assert.equal(result.usedFallback, false)
  assert.equal(result.cutOff, true)
  assert.match(result.text, /Nero writes software/)
  assert.equal(calls.includes('/api/chat'), false)
})

test('429 does not fall back', async () => {
  const calls = []
  await assert.rejects(
    () =>
      completeRemoteChat({
        apiUrl: 'https://chat.example',
        model: 'default',
        messages: [{ role: 'user', content: 'Who is Nero?' }],
        page: '/',
        fetchImpl: async url => {
          calls.push(url)
          return jsonResponse(429, { error: 'rate_limited' })
        },
      }),
    error => error.status === 429 && error.code === 'rate_limited'
  )
  assert.deepEqual(calls, ['https://chat.example/v1/chat'])
  assert.equal(
    shouldFallback({ status: 429, errorCode: 'rate_limited', receivedText: false }),
    false
  )
})

test('503 budget_exceeded does not fall back', async () => {
  const calls = []
  await assert.rejects(
    () =>
      completeRemoteChat({
        apiUrl: 'https://chat.example',
        model: 'default',
        messages: [{ role: 'user', content: 'Who is Nero?' }],
        page: '/',
        fetchImpl: async url => {
          calls.push(url)
          return jsonResponse(503, { error: 'budget_exceeded' })
        },
      }),
    error => error.status === 503 && error.code === 'budget_exceeded'
  )
  assert.deepEqual(calls, ['https://chat.example/v1/chat'])
  assert.equal(
    shouldFallback({
      status: 503,
      errorCode: 'budget_exceeded',
      receivedText: false,
    }),
    false
  )
})

test('Stop does not fall back', async () => {
  const calls = []
  const controller = new AbortController()
  await assert.rejects(
    () =>
      completeRemoteChat({
        apiUrl: 'https://chat.example',
        model: 'default',
        messages: [{ role: 'user', content: 'Who is Nero?' }],
        page: '/',
        signal: controller.signal,
        fetchImpl: async url => {
          calls.push(url)
          controller.abort()
          const error = new Error('aborted')
          error.name = 'AbortError'
          throw error
        },
      }),
    error => error.name === 'AbortError'
  )
  assert.deepEqual(calls, ['https://chat.example/v1/chat'])
  assert.equal(shouldFallback({ aborted: true, networkError: true }), false)
})

test('400, 403 and 413 do not fall back', async () => {
  for (const [status, errorCode] of [
    [400, 'bad_request'],
    [403, 'forbidden_origin'],
    [413, 'message_too_long'],
  ]) {
    const calls = []
    await assert.rejects(
      () =>
        completeRemoteChat({
          apiUrl: 'https://chat.example',
          model: 'default',
          messages: [{ role: 'user', content: 'Who is Nero?' }],
          page: '/',
          fetchImpl: async url => {
            calls.push(url)
            return jsonResponse(status, { error: errorCode })
          },
        }),
      error => error.status === status
    )
    assert.deepEqual(calls, ['https://chat.example/v1/chat'])
  }
})

test('HTTP 200 stream with an error event before any text falls back to /api/chat', async () => {
  const calls = []
  const result = await completeRemoteChat({
    apiUrl: 'https://chat.example',
    model: 'default',
    messages: [{ role: 'user', content: 'Who is Nero?' }],
    page: '/',
    fetchImpl: async (url, options) => {
      calls.push({ url, body: JSON.parse(options.body) })
      if (url === 'https://chat.example/v1/chat') {
        return sseStreamResponse([
          'event: error\ndata: {"error":"stream_interrupted"}\n\n',
        ])
      }
      if (url === '/api/chat') {
        return textStreamResponse('Fallback after stream error.')
      }
      throw new Error(`unexpected url ${url}`)
    },
  })
  assert.equal(result.usedFallback, true)
  assert.equal(result.text, 'Fallback after stream error.')
  assert.deepEqual(
    calls.map(call => call.url),
    ['https://chat.example/v1/chat', '/api/chat']
  )
  assert.equal(
    shouldFallback({ streamFailed: true, receivedText: false, errorCode: 'stream_interrupted' }),
    true
  )
})

test('HTTP 200 stream with error rate_limited or budget_exceeded before any text does not fall back', async () => {
  for (const errorCode of ['rate_limited', 'budget_exceeded']) {
    const calls = []
    await assert.rejects(
      () =>
        completeRemoteChat({
          apiUrl: 'https://chat.example',
          model: 'default',
          messages: [{ role: 'user', content: 'Who is Nero?' }],
          page: '/',
          fetchImpl: async url => {
            calls.push(url)
            if (url !== 'https://chat.example/v1/chat') {
              throw new Error('fallback should not run')
            }
            return sseStreamResponse([`event: error\ndata: {"error":"${errorCode}"}\n\n`])
          },
        }),
      error => error.code === errorCode
    )
    assert.deepEqual(calls, ['https://chat.example/v1/chat'])
    assert.equal(
      shouldFallback({ streamFailed: true, receivedText: false, errorCode }),
      false
    )
  }
})

test('HTTP 200 stream that closes without done and without text falls back', async () => {
  const calls = []
  const result = await completeRemoteChat({
    apiUrl: 'https://chat.example',
    model: 'default',
    messages: [{ role: 'user', content: 'Who is Nero?' }],
    page: '/',
    fetchImpl: async url => {
      calls.push(url)
      if (url === 'https://chat.example/v1/chat') {
        return sseStreamResponse(['event: meta\ndata: {"request_id":"abc"}\n\n'])
      }
      if (url === '/api/chat') {
        return textStreamResponse('Fallback after incomplete stream.')
      }
      throw new Error(`unexpected url ${url}`)
    },
  })
  assert.equal(result.usedFallback, true)
  assert.equal(result.text, 'Fallback after incomplete stream.')
  assert.deepEqual(calls, ['https://chat.example/v1/chat', '/api/chat'])
  assert.equal(shouldFallback({ streamFailed: true, receivedText: false }), true)
})

test('an error event or missing done after text has arrived does not fall back', async () => {
  const errorCalls = []
  const afterError = await completeRemoteChat({
    apiUrl: 'https://chat.example',
    model: 'default',
    messages: [{ role: 'user', content: 'Who is Nero?' }],
    page: '/',
    fetchImpl: async url => {
      errorCalls.push(url)
      if (url !== 'https://chat.example/v1/chat') {
        throw new Error('fallback should not run')
      }
      return sseStreamResponse([
        'event: delta\ndata: {"text":"Nero writes software."}\n\n',
        'event: error\ndata: {"error":"stream_interrupted"}\n\n',
      ])
    },
  })
  assert.equal(afterError.usedFallback, false)
  assert.equal(afterError.cutOff, true)
  assert.equal(afterError.text, 'Nero writes software.')
  assert.deepEqual(errorCalls, ['https://chat.example/v1/chat'])

  const missingDoneCalls = []
  const missingDone = await completeRemoteChat({
    apiUrl: 'https://chat.example',
    model: 'default',
    messages: [{ role: 'user', content: 'Who is Nero?' }],
    page: '/',
    fetchImpl: async url => {
      missingDoneCalls.push(url)
      if (url !== 'https://chat.example/v1/chat') {
        throw new Error('fallback should not run')
      }
      return sseStreamResponse(['event: delta\ndata: {"text":"Nero builds tools."}\n\n'])
    },
  })
  assert.equal(missingDone.usedFallback, false)
  assert.equal(missingDone.cutOff, true)
  assert.equal(missingDone.text, 'Nero builds tools.')
  assert.deepEqual(missingDoneCalls, ['https://chat.example/v1/chat'])
  assert.equal(
    shouldFallback({ streamFailed: true, receivedText: true, errorCode: 'stream_interrupted' }),
    false
  )
})

test('aborted HTTP 200 stream does not fall back', async () => {
  const calls = []
  const controller = new AbortController()
  await assert.rejects(
    () =>
      completeRemoteChat({
        apiUrl: 'https://chat.example',
        model: 'default',
        messages: [{ role: 'user', content: 'Who is Nero?' }],
        page: '/',
        signal: controller.signal,
        fetchImpl: async url => {
          calls.push(url)
          if (url !== 'https://chat.example/v1/chat') {
            throw new Error('fallback should not run')
          }
          controller.abort()
          return sseStreamResponse([
            'event: error\ndata: {"error":"stream_interrupted"}\n\n',
          ])
        },
      }),
    error => error.name === 'AbortError'
  )
  assert.deepEqual(calls, ['https://chat.example/v1/chat'])
})

test('source URLs are allowed only for http and https', () => {
  assert.equal(isSafeHttpUrl('https://finallynero.dev/about/'), true)
  assert.equal(isSafeHttpUrl('http://finallynero.dev/about/'), true)
  assert.equal(isSafeHttpUrl('  https://finallynero.dev/work/  '), true)
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false)
  assert.equal(isSafeHttpUrl('data:text/html,hello'), false)
  assert.equal(isSafeHttpUrl('vbscript:msgbox(1)'), false)
  assert.equal(isSafeHttpUrl('file:///etc/passwd'), false)
  assert.equal(isSafeHttpUrl('/about/'), false)
  assert.equal(isSafeHttpUrl(''), false)
  assert.equal(isSafeHttpUrl(null), false)
})

test('follow-up unmount restores focus only while the dialog is streaming', () => {
  assert.equal(
    shouldRefocusChatAfterFollowup({
      followupActivated: true,
      streaming: true,
      dialogOpen: true,
    }),
    true
  )
  assert.equal(
    shouldRefocusChatAfterFollowup({
      followupActivated: false,
      streaming: true,
      dialogOpen: true,
    }),
    false
  )
  assert.equal(
    shouldRefocusChatAfterFollowup({
      followupActivated: true,
      streaming: false,
      dialogOpen: true,
    }),
    false
  )
  assert.equal(
    shouldRefocusChatAfterFollowup({
      followupActivated: true,
      streaming: true,
      dialogOpen: false,
    }),
    false
  )
})
