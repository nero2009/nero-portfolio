import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { runIngest } from '../src/ingest/run.js'
import { startServer } from '../src/server.js'
import { loadConfig } from '../src/config.js'
import {
  TEST_DB,
  skipIfNoDb,
  openTestDb,
  embedFixture,
  startTestServer,
  request,
  insertDocument,
  testConfig,
  makeTempDir,
  writePost,
  writeContentTree,
  topicEmbedding,
} from './helpers.js'

test('database tests require TEST_DATABASE_URL', t => {
  if (!TEST_DB) {
    t.skip('TEST_DATABASE_URL is unset; skipping database tests')
  } else {
    assert.equal(TEST_DB.startsWith('postgres'), true)
  }
})

test('ingest is idempotent, updates changed chunks, deletes removed posts and refuses a half-empty list', async t => {
  if (skipIfNoDb(t)) return
  const pool = await openTestDb()
  t.after(() => pool.end())

  const root = makeTempDir()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const articlesDir = path.join(root, 'articles')
  const contentDir = path.join(root, 'content')
  writeContentTree(contentDir)
  const longBody = lead =>
    `${lead} ${'This paragraph keeps the section above the tiny merge threshold so neighbouring headings stay in separate chunks. '.repeat(5)}`
  const alphaOriginal = longBody(
    'Alpha section about golang database connections and sharing a pool across packages in a server.'
  )
  const alphaRewrite = longBody(
    'Alpha section was rewritten and now explains a different pooling strategy for golang database connections.'
  )
  const betaBody = longBody(
    'Beta section stays the same and talks about configuration values used at startup time for the same service.'
  )
  const gammaBody = longBody(
    'Gamma section about prefill and decode during inference on a GPU with compute and memory limits.'
  )

  writePost(
    articlesDir,
    'post-a',
    { path: '/post-a', title: 'Post A', date: '2024-01-01' },
    `### Alpha\n\n${alphaOriginal}\n\n### Beta\n\n${betaBody}`
  )
  writePost(
    articlesDir,
    'post-b',
    { path: '/post-b', title: 'Post B', date: '2024-01-02' },
    `### Gamma\n\n${gammaBody}`
  )

  let calls = 0
  const embedInputs = []
  const embedTexts = async texts => {
    calls += 1
    embedInputs.push(texts.slice())
    return embedFixture(texts)
  }

  const first = await runIngest({
    pool,
    articlesDir,
    contentDir,
    embeddingModel: 'text-embedding-3-small',
    embedTexts,
  })
  assert.equal(first.status, 'ok')
  assert.equal(first.docs_added >= 4, true)
  const afterFirst = await pool.query('SELECT source_key, content_hash FROM documents ORDER BY source_key')
  const chunkHashes = await pool.query('SELECT content_hash FROM chunks ORDER BY id')
  const callsAfterFirst = calls

  const second = await runIngest({
    pool,
    articlesDir,
    contentDir,
    embeddingModel: 'text-embedding-3-small',
    embedTexts,
  })
  assert.equal(second.chunks_embedded, 0)
  assert.equal(calls, callsAfterFirst)
  const afterSecond = await pool.query('SELECT source_key, content_hash FROM documents ORDER BY source_key')
  const chunkHashesAfter = await pool.query('SELECT content_hash FROM chunks ORDER BY id')
  assert.deepEqual(afterSecond.rows, afterFirst.rows)
  assert.deepEqual(chunkHashesAfter.rows, chunkHashes.rows)

  writePost(
    articlesDir,
    'post-a',
    { path: '/post-a', title: 'Post A', date: '2024-01-01' },
    `### Alpha\n\n${alphaRewrite}\n\n### Beta\n\n${betaBody}`
  )
  const beforeChange = await pool.query(
    `SELECT c.content_hash, c.content, c.embedding::text AS embedding
     FROM chunks c JOIN documents d ON d.id = c.document_id
     WHERE d.source_key = 'post:/post-a/' ORDER BY c.chunk_index`
  )
  const callsBeforeChange = calls
  const changed = await runIngest({
    pool,
    articlesDir,
    contentDir,
    embeddingModel: 'text-embedding-3-small',
    embedTexts,
  })
  assert.equal(changed.docs_updated, 1)
  assert.equal(changed.chunks_embedded >= 1, true)
  const afterChange = await pool.query(
    `SELECT c.content_hash, c.content, c.embedding::text AS embedding
     FROM chunks c JOIN documents d ON d.id = c.document_id
     WHERE d.source_key = 'post:/post-a/' ORDER BY c.chunk_index`
  )
  const unchangedBeta = beforeChange.rows.find(row => row.content.includes('Beta section stays the same'))
  const reusedBeta = afterChange.rows.find(row => row.content.includes('Beta section stays the same'))
  const originalAlpha = beforeChange.rows.find(row => row.content.includes('sharing a pool across packages'))
  const rewrittenAlpha = afterChange.rows.find(row => row.content.includes('different pooling strategy'))
  assert.ok(unchangedBeta, 'unchanged Beta chunk must exist before the rewrite')
  assert.ok(reusedBeta, 'unchanged Beta chunk must exist after the rewrite')
  assert.ok(originalAlpha, 'Alpha chunk must exist before the rewrite')
  assert.ok(rewrittenAlpha, 'rewritten Alpha chunk must exist after the rewrite')
  assert.equal(reusedBeta.content_hash, unchangedBeta.content_hash)
  assert.equal(reusedBeta.embedding, unchangedBeta.embedding)
  assert.notEqual(rewrittenAlpha.content_hash, originalAlpha.content_hash)
  assert.equal(calls, callsBeforeChange + 1)
  const changeInputs = embedInputs.at(-1) || []
  assert.equal(changeInputs.some(text => text.includes('different pooling strategy')), true)
  assert.equal(changeInputs.some(text => text.includes('Beta section stays the same')), false)

  fs.rmSync(path.join(articlesDir, 'post-b'), { recursive: true, force: true })
  const removed = await runIngest({
    pool,
    articlesDir,
    contentDir,
    embeddingModel: 'text-embedding-3-small',
    embedTexts,
  })
  assert.equal(removed.docs_deleted, 1)
  const gone = await pool.query(`SELECT 1 FROM documents WHERE source_key = 'post:/post-b/'`)
  assert.equal(gone.rowCount, 0)

  const remaining = await pool.query('SELECT COUNT(*)::int AS n FROM documents')
  const emptyArticles = path.join(root, 'empty-articles')
  fs.mkdirSync(emptyArticles)
  await assert.rejects(
    () =>
      runIngest({
        pool,
        articlesDir: emptyArticles,
        contentDir: path.join(root, 'empty-content'),
        embeddingModel: 'text-embedding-3-small',
        embedTexts,
      }),
    error => error.code === 'half_empty_source_list'
  )
  const still = await pool.query('SELECT COUNT(*)::int AS n FROM documents')
  assert.equal(still.rows[0].n, remaining.rows[0].n)
})

test('ingest keeps the previous index when the articles directory is missing or has no posts', async t => {
  if (skipIfNoDb(t)) return
  const pool = await openTestDb()
  t.after(() => pool.end())
  const root = makeTempDir()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const articlesDir = path.join(root, 'articles')
  const contentDir = path.join(root, 'content')
  writeContentTree(contentDir)
  writePost(
    articlesDir,
    'post-a',
    { path: '/post-a', title: 'Post A', date: '2024-01-01' },
    'A stable post about golang database connections used by the server.'
  )
  await runIngest({
    pool,
    articlesDir,
    contentDir,
    embeddingModel: 'text-embedding-3-small',
    embedTexts: embedFixture,
  })
  const before = await pool.query('SELECT source_key, content_hash FROM documents ORDER BY source_key')
  const logs = []
  const logger = {
    info(fields) {
      logs.push(fields)
    },
    error(fields) {
      logs.push(fields)
    },
  }

  await assert.rejects(
    () =>
      runIngest({
        pool,
        articlesDir: path.join(root, 'missing-articles'),
        contentDir,
        embeddingModel: 'text-embedding-3-small',
        embedTexts: embedFixture,
        logger,
      }),
    error => error.code === 'articles_dir_missing'
  )
  const afterMissing = await pool.query('SELECT source_key, content_hash FROM documents ORDER BY source_key')
  assert.deepEqual(afterMissing.rows, before.rows)
  assert.equal(logs.some(entry => entry.event === 'ingest_failed' && entry.code === 'articles_dir_missing'), true)

  const emptyArticles = path.join(root, 'empty-articles')
  fs.mkdirSync(emptyArticles)
  await assert.rejects(
    () =>
      runIngest({
        pool,
        articlesDir: emptyArticles,
        contentDir,
        embeddingModel: 'text-embedding-3-small',
        embedTexts: embedFixture,
        logger,
      }),
    error => error.code === 'no_posts_found'
  )
  const afterEmpty = await pool.query('SELECT source_key, content_hash FROM documents ORDER BY source_key')
  assert.deepEqual(afterEmpty.rows, before.rows)
  assert.equal(logs.some(entry => entry.event === 'ingest_failed' && entry.code === 'no_posts_found'), true)
})

test('failed ingest keeps the previous index', async t => {
  if (skipIfNoDb(t)) return
  const pool = await openTestDb()
  t.after(() => pool.end())
  const root = makeTempDir()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const articlesDir = path.join(root, 'articles')
  const contentDir = path.join(root, 'content')
  writeContentTree(contentDir)
  writePost(
    articlesDir,
    'post-a',
    { path: '/post-a', title: 'Post A', date: '2024-01-01' },
    'A stable post about golang database connections used by the server.'
  )
  await runIngest({
    pool,
    articlesDir,
    contentDir,
    embeddingModel: 'text-embedding-3-small',
    embedTexts: embedFixture,
  })
  const before = await pool.query('SELECT content_hash FROM documents ORDER BY source_key')
  writePost(
    articlesDir,
    'post-a',
    { path: '/post-a', title: 'Post A', date: '2024-01-01' },
    'This rewrite should not land because embedding fails.'
  )
  await assert.rejects(() =>
    runIngest({
      pool,
      articlesDir,
      contentDir,
      embeddingModel: 'text-embedding-3-small',
      embedTexts: async () => {
        throw new Error('embed failed')
      },
    })
  )
  const after = await pool.query('SELECT content_hash FROM documents ORDER BY source_key')
  assert.deepEqual(after.rows, before.rows)
})

test('chat retrieval, citations, follow-ups, page awareness, origin, rate limit, budget and logs', async t => {
  if (skipIfNoDb(t)) return
  const pool = await openTestDb()
  t.after(() => pool.end())

  const pageId = await insertDocument(pool, {
    sourceType: 'post',
    sourceKey: 'post:/inference-engineering-prefill-and-decode/',
    title: 'Inference Engineering - Introduction to what happens in GPUs',
    url: 'https://finallynero.dev/inference-engineering-prefill-and-decode/',
    chunks: [
      {
        heading: 'Prefill and decode',
        content: 'Prefill is compute-bound. Decode is memory-bound.',
        embedding: topicEmbedding('prefill decode inference'),
      },
    ],
  })
  await insertDocument(pool, {
    sourceType: 'post',
    sourceKey: 'post:/javascript-is-single-threaded/',
    title: 'Javascript is single-threaded?',
    url: 'https://finallynero.dev/javascript-is-single-threaded/',
    chunks: [
      {
        heading: 'Event loop',
        anchor: 'event-loop',
        content: 'Javascript is single-threaded and uses an event loop.',
        embedding: topicEmbedding('javascript event loop'),
      },
    ],
  })
  await insertDocument(pool, {
    sourceType: 'profile',
    sourceKey: 'profile:about',
    title: 'About Nero',
    url: 'https://finallynero.dev/about/',
    chunks: [
      {
        content: 'Nero can be contacted at nero2009@rocketmail.com.',
        embedding: topicEmbedding('nero contact email'),
      },
    ],
  })

  const logs = []
  const secretMessage = 'UNIQUE_SECRET_QUESTION_TEXT_PREFILL'
  const server = await startTestServer({
    pool,
    logger: {
      info(fields) {
        logs.push(JSON.stringify(fields))
      },
      error(fields) {
        logs.push(JSON.stringify(fields))
      },
    },
    streamChat: async () =>
      (async function* () {
        yield {
          choices: [
            {
              delta: {
                content:
                  'Prefill is compute-bound and decode is memory-bound. [S1]\nFOLLOWUPS: What is the KV cache? | Why is decode memory-bound?',
              },
            },
          ],
        }
        yield { usage: { prompt_tokens: 30, completion_tokens: 20 } }
      })(),
  })
  t.after(() => server.close())

  const health = await request(`${server.url}/healthz`)
  assert.equal(health.response.status, 200)
  const ready = await request(`${server.url}/readyz`)
  assert.equal(ready.response.status, 200)
  assert.equal(ready.json.chunks > 0, true)

  const missingOrigin = await request(`${server.url}/v1/chat`, {
    method: 'POST',
    origin: null,
    body: { messages: [{ role: 'user', content: 'Hello Nero' }] },
  })
  assert.equal(missingOrigin.response.status, 403)

  const badOrigin = await request(`${server.url}/v1/chat`, {
    method: 'POST',
    origin: 'https://example.com',
    body: { messages: [{ role: 'user', content: 'Hello Nero' }] },
  })
  assert.equal(badOrigin.response.status, 403)

  const preflight = await request(`${server.url}/v1/chat`, { method: 'OPTIONS' })
  assert.equal(preflight.response.status, 204)
  assert.equal(preflight.response.headers.get('access-control-allow-origin'), 'http://localhost:8000')

  const chat = await request(`${server.url}/v1/chat`, {
    method: 'POST',
    body: {
      messages: [{ role: 'user', content: secretMessage }],
      page: '/inference-engineering-prefill-and-decode',
    },
  })
  assert.equal(chat.response.status, 200)
  assert.equal(chat.response.headers.get('cache-control'), 'no-store')
  assert.equal(chat.response.headers.get('x-accel-buffering'), 'no')
  const types = chat.events.map(event => event.event)
  assert.deepEqual(types, ['meta', 'delta', 'sources', 'followups', 'done'])
  const visible = chat.events.filter(event => event.event === 'delta').map(event => event.data.text).join('')
  assert.equal(visible.includes('[S1]'), false)
  assert.equal(visible.includes('FOLLOWUPS'), false)
  const sources = chat.events.find(event => event.event === 'sources').data.sources
  assert.equal(sources[0].url.includes('/inference-engineering-prefill-and-decode/'), true)
  const followups = chat.events.find(event => event.event === 'followups').data.questions
  assert.equal(followups.length, 2)
  const meta = chat.events.find(event => event.event === 'meta').data
  assert.equal(meta.page.title.includes('Inference Engineering'), true)
  assert.equal(meta.page.url.includes('inference-engineering-prefill-and-decode'), true)

  const pageAware = await request(`${server.url}/v1/chat`, {
    method: 'POST',
    body: {
      messages: [{ role: 'user', content: 'Can you explain this post in simple terms?' }],
      page: '/javascript-is-single-threaded/',
    },
  })
  const pageMeta = pageAware.events.find(event => event.event === 'meta').data
  assert.equal(pageMeta.page.title.includes('Javascript'), true)

  const logText = logs.join('\n')
  assert.equal(logText.includes(secretMessage), false)
  assert.equal(logText.includes('test-openai'), false)
  assert.equal(logText.includes('Prefill is compute-bound and decode'), false)
  assert.equal(pageId > 0, true)
})

test('rate limit returns 429 and budget cap returns 503', async t => {
  if (skipIfNoDb(t)) return
  const pool = await openTestDb()
  t.after(() => pool.end())
  await insertDocument(pool, {
    sourceType: 'profile',
    sourceKey: 'profile:about',
    title: 'About Nero',
    url: 'https://finallynero.dev/about/',
    chunks: [{ content: 'Nero writes about software.', embedding: topicEmbedding('nero') }],
  })

  const limited = await startTestServer({
    pool,
    config: testConfig({ RATE_LIMIT_PER_MINUTE: '2', RATE_LIMIT_PER_HOUR: '60' }),
  })
  t.after(() => limited.close())
  const body = { messages: [{ role: 'user', content: 'Who is Nero?' }] }
  assert.equal((await request(`${limited.url}/v1/chat`, { method: 'POST', body })).response.status, 200)
  assert.equal((await request(`${limited.url}/v1/chat`, { method: 'POST', body })).response.status, 200)
  const third = await request(`${limited.url}/v1/chat`, { method: 'POST', body })
  assert.equal(third.response.status, 429)
  assert.equal(third.json.error, 'rate_limited')
  assert.equal(Boolean(third.response.headers.get('retry-after')), true)

  await pool.query(
    `INSERT INTO usage_daily (day, requests, est_cost_usd)
     VALUES ((CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date, 1, 9.0)
     ON CONFLICT (day) DO UPDATE SET est_cost_usd = 9.0`
  )
  const capped = await startTestServer({ pool, config: testConfig({ DAILY_SPEND_CAP_USD: '1' }) })
  t.after(() => capped.close())
  const budget = await request(`${capped.url}/v1/chat`, { method: 'POST', body })
  assert.equal(budget.response.status, 503)
  assert.equal(budget.json.error, 'budget_exceeded')
})

test('empty index makes readyz and chat return 503', async t => {
  if (skipIfNoDb(t)) return
  const pool = await openTestDb()
  t.after(() => pool.end())
  const server = await startTestServer({ pool })
  t.after(() => server.close())
  const ready = await request(`${server.url}/readyz`)
  assert.equal(ready.response.status, 503)
  const chat = await request(`${server.url}/v1/chat`, {
    method: 'POST',
    body: { messages: [{ role: 'user', content: 'Who is Nero?' }] },
  })
  assert.equal(chat.response.status, 503)
  assert.equal(chat.json.error, 'chat_unavailable')
})

test('startup ingest failure keeps serving the previous index', async t => {
  if (skipIfNoDb(t)) return
  const pool = await openTestDb()
  t.after(() => pool.end())
  const root = makeTempDir()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const articlesDir = path.join(root, 'articles')
  const contentDir = path.join(root, 'content')
  writeContentTree(contentDir)
  writePost(
    articlesDir,
    'post-a',
    { path: '/post-a', title: 'Post A', date: '2024-01-01' },
    'A stable post about golang database connections used by the server.'
  )

  const config = loadConfig({
    NODE_ENV: 'test',
    OPENAI_API_KEY: 'test-openai',
    DATABASE_URL: TEST_DB,
    PORT: '0',
  })

  const first = await startServer({
    config,
    pool,
    articlesDir,
    contentDir,
    listen: false,
    embedTexts: embedFixture,
    embedQuery: async text => ({ embedding: topicEmbedding(text), tokens: 4 }),
    streamChat: async () =>
      (async function* () {
        yield { choices: [{ delta: { content: 'Nero wrote a post. [S1]\nFOLLOWUPS: Who is Nero? | What projects has Nero built?' } }] }
      })(),
  })
  const before = await pool.query('SELECT COUNT(*)::int AS n FROM chunks')
  assert.equal(before.rows[0].n > 0, true)

  writePost(
    articlesDir,
    'post-a',
    { path: '/post-a', title: 'Post A', date: '2024-01-01' },
    'This rewrite must not replace the previous index.'
  )
  const second = await startServer({
    config,
    pool,
    articlesDir,
    contentDir,
    listen: false,
    embedTexts: async () => {
      throw new Error('startup embed failed')
    },
    embedQuery: async text => ({ embedding: topicEmbedding(text), tokens: 4 }),
    streamChat: async () =>
      (async function* () {
        yield { choices: [{ delta: { content: 'Still serving. [S1]\nFOLLOWUPS: Who is Nero? | What has Nero written?' } }] }
      })(),
  })
  const after = await pool.query('SELECT content FROM chunks')
  assert.equal(after.rows.some(row => row.content.includes('stable post')), true)
  assert.equal(after.rows.some(row => row.content.includes('must not replace')), false)

  const server = await startTestServer({
    pool,
    streamChat: async () =>
      (async function* () {
        yield { choices: [{ delta: { content: 'Still serving the previous index. [S1]\nFOLLOWUPS: Who is Nero? | What has Nero written?' } }] }
      })(),
  })
  t.after(() => server.close())
  const ready = await request(`${server.url}/readyz`)
  assert.equal(ready.response.status, 200)
  const chat = await request(`${server.url}/v1/chat`, {
    method: 'POST',
    body: { messages: [{ role: 'user', content: 'What did Nero write about golang?' }] },
  })
  assert.equal(chat.response.status, 200)
  void first
  void second
})
