import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { createPool, toVectorLiteral } from '../src/db.js'
import { migrate, resetSchema } from '../src/migrate.js'
import { loadConfig } from '../src/config.js'
import { createApp } from '../src/app.js'
import { createRateLimiter } from '../src/security/rateLimit.js'
import { fakeEmbedding } from '../src/providers/embeddings.js'
import { parseSse } from '../src/chat/stream.js'

export const TEST_DB = process.env.TEST_DATABASE_URL || ''

export function skipIfNoDb(t) {
  if (!TEST_DB) {
    t.skip('TEST_DATABASE_URL is unset; skipping database tests')
    return true
  }
  return false
}

export async function openTestDb() {
  const pool = createPool(TEST_DB)
  await resetSchema(pool)
  await migrate(pool)
  return pool
}

export function topicEmbedding(text) {
  const values = new Array(1536).fill(0)
  const input = String(text || '').toLowerCase()
  if (input.includes('prefill') || input.includes('decode') || input.includes('inference')) {
    values[0] = 1
  } else if (input.includes('golang') || input.includes('database') || input.includes('connection')) {
    values[1] = 1
  } else if (input.includes('scss') || input.includes('css')) {
    values[2] = 1
  } else if (
    input.includes('nero') ||
    input.includes('contact') ||
    input.includes('email') ||
    input.includes('project')
  ) {
    values[3] = 1
  } else if (input.includes('javascript') || input.includes('event loop')) {
    values[4] = 1
  } else {
    return fakeEmbedding(text)
  }
  return values
}

export async function embedFixture(texts) {
  return {
    embeddings: texts.map(topicEmbedding),
    tokens: texts.reduce((sum, text) => sum + Math.ceil(String(text).length / 4), 0),
  }
}

export function testConfig(overrides = {}) {
  return loadConfig({
    NODE_ENV: 'test',
    OPENAI_API_KEY: 'test-openai',
    DATABASE_URL: TEST_DB,
    RETRIEVAL_MIN_SCORE: '0.30',
    DAILY_SPEND_CAP_USD: '1',
    ...overrides,
  })
}

export async function insertDocument(pool, doc) {
  const result = await pool.query(
    `INSERT INTO documents (source_type, source_key, title, url, content_hash)
     VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [doc.sourceType, doc.sourceKey, doc.title, doc.url, doc.hash || 'hash']
  )
  const id = result.rows[0].id
  for (const [index, chunk] of (doc.chunks || []).entries()) {
    await pool.query(
      `INSERT INTO chunks (
         document_id, chunk_index, heading, anchor, content, embed_text, content_hash, embedding, token_count
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::vector,$9)`,
      [
        id,
        index,
        chunk.heading || null,
        chunk.anchor || null,
        chunk.content,
        chunk.embedText || chunk.content,
        chunk.hash || `chunk-${index}`,
        toVectorLiteral(chunk.embedding || topicEmbedding(chunk.content)),
        chunk.content.length,
      ]
    )
  }
  return id
}

export async function startTestServer({
  pool,
  config,
  embedQuery,
  streamChat,
  logger,
  rateLimiter,
} = {}) {
  const app = createApp({
    pool,
    config: config || testConfig(),
    logger: logger || { info() {}, error() {} },
    rateLimiter:
      rateLimiter ||
      createRateLimiter({
        perMinute: (config || testConfig()).rateLimitPerMinute,
        perHour: (config || testConfig()).rateLimitPerHour,
      }),
    embedQuery:
      embedQuery ||
      (async text => ({ embedding: topicEmbedding(text), tokens: 8 })),
    streamChat:
      streamChat ||
      (async () =>
        (async function* () {
          yield { choices: [{ delta: { content: 'Prefill is compute-bound. [S1]\nFOLLOWUPS: What is decode? | What is TTFT?' } }] }
          yield { usage: { prompt_tokens: 20, completion_tokens: 12 } }
        })()),
  })
  const server = http.createServer(app)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return {
    server,
    port,
    url: `http://127.0.0.1:${port}`,
    async close() {
      await new Promise(resolve => server.close(resolve))
    },
  }
}

export async function request(url, { method = 'GET', origin = 'http://localhost:8000', body, headers = {} } = {}) {
  const response = await fetch(url, {
    method,
    headers: {
      ...(origin ? { Origin: origin } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await response.text()
  return { response, text, json: safeJson(text), events: text.includes('event:') ? parseSse(text) : [] }
}

function safeJson(text) {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export function makeTempDir(prefix = 'nero-chat-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

export function writePost(articlesDir, folder, frontmatter, body) {
  const dir = path.join(articlesDir, folder)
  fs.mkdirSync(dir, { recursive: true })
  const yaml = Object.entries(frontmatter)
    .map(([key, value]) => `${key}: ${value}`)
    .join('\n')
  fs.writeFileSync(path.join(dir, 'index.md'), `---\n${yaml}\n---\n\n${body}\n`)
}

export function writeContentTree(contentDir) {
  fs.mkdirSync(path.join(contentDir, 'projects'), { recursive: true })
  fs.mkdirSync(path.join(contentDir, 'readmes'), { recursive: true })
  fs.writeFileSync(path.join(contentDir, 'profile.md'), '# About Nero\n\nNero is Oghenero Adaware.\n')
  fs.writeFileSync(
    path.join(contentDir, 'projects', 'demo.md'),
    '# Demo project\n\nA public demo project.\n'
  )
  fs.writeFileSync(
    path.join(contentDir, 'readmes.json'),
    JSON.stringify([
      {
        repo: 'nero2009/demo',
        branch: 'main',
        path: 'README.md',
        file: 'demo.md',
        url: 'https://github.com/nero2009/demo',
      },
    ])
  )
  fs.writeFileSync(path.join(contentDir, 'readmes', 'demo.md'), '# Demo\n\nPublic README snapshot.\n')
}
