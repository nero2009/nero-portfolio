import http from 'node:http'
import { loadDotEnv, loadConfig } from './config.js'
import { createPool } from './db.js'
import { migrate } from './migrate.js'
import { createRateLimiter } from './security/rateLimit.js'
import { embedTexts } from './providers/embeddings.js'
import { createChatStream } from './providers/chat.js'
import { runIngest } from './ingest/run.js'
import { resolveArticlesDir, resolveContentDir } from './paths.js'
import { createApp } from './app.js'
import { log } from './log.js'

export async function startServer(overrides = {}) {
  loadDotEnv()
  const config = overrides.config || loadConfig()
  if (!config.databaseUrl) {
    throw new Error('DATABASE_URL missing')
  }
  const pool = overrides.pool || createPool(config.databaseUrl)
  await migrate(pool)

  const embed = overrides.embedTexts
    ? overrides.embedTexts
    : texts =>
        embedTexts({
          texts,
          apiKey: config.openaiApiKey,
          model: config.embeddingModel,
        })

  if (overrides.skipIngest !== true) {
    if (!config.openaiApiKey && !overrides.embedTexts) {
      log.error({ event: 'startup_ingest_skipped', reason: 'OPENAI_API_KEY missing' })
    } else {
      try {
        await runIngest({
          pool,
          articlesDir: overrides.articlesDir || resolveArticlesDir(config.env),
          contentDir: overrides.contentDir || resolveContentDir(config.env),
          embeddingModel: config.embeddingModel,
          embedTexts: embed,
          commitSha: process.env.COMMIT_SHA || null,
        })
      } catch (error) {
        log.error({
          event: 'startup_ingest_failed',
          name: error?.name || 'Error',
          code: error?.code || null,
        })
      }
    }
  }

  const app = createApp({
    pool,
    config,
    logger: overrides.logger || log,
    rateLimiter:
      overrides.rateLimiter ||
      createRateLimiter({
        perMinute: config.rateLimitPerMinute,
        perHour: config.rateLimitPerHour,
      }),
    embedQuery:
      overrides.embedQuery ||
      (async (text, { signal } = {}) => {
        const result = overrides.embedTexts
          ? await overrides.embedTexts([text], { signal })
          : await embedTexts({
              texts: [text],
              apiKey: config.openaiApiKey,
              model: config.embeddingModel,
              signal,
            })
        return { embedding: result.embeddings[0], tokens: result.tokens }
      }),
    streamChat:
      overrides.streamChat ||
      (({ messages, signal }) =>
        createChatStream({
          provider: config.provider,
          messages,
          signal,
        })),
  })

  const server = http.createServer(app)
  if (overrides.listen !== false) {
    await new Promise(resolve => server.listen(config.port, resolve))
    log.info({ event: 'listening', port: config.port })
  }
  return { server, pool, config, app }
}

const isDirect = process.argv[1] && process.argv[1].endsWith('server.js')
if (isDirect) {
  startServer().catch(error => {
    log.error({ event: 'startup_failed', name: error?.name || 'Error' })
    process.exit(1)
  })
}
