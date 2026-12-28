import { loadDotEnv, loadConfig } from '../config.js'
import { createPool } from '../db.js'
import { migrate } from '../migrate.js'
import { embedTexts } from '../providers/embeddings.js'
import { runIngest } from '../ingest/run.js'
import { resolveArticlesDir, resolveContentDir } from '../paths.js'
import { log } from '../log.js'

loadDotEnv()
const config = loadConfig()
if (!config.databaseUrl) {
  log.error({ event: 'ingest_failed', reason: 'DATABASE_URL missing' })
  process.exit(1)
}
if (!config.openaiApiKey) {
  log.error({ event: 'ingest_failed', reason: 'OPENAI_API_KEY missing' })
  process.exit(1)
}

const pool = createPool(config.databaseUrl)
try {
  await migrate(pool)
  const result = await runIngest({
    pool,
    articlesDir: resolveArticlesDir(config.env),
    contentDir: resolveContentDir(config.env),
    embeddingModel: config.embeddingModel,
    embedTexts: texts =>
      embedTexts({
        texts,
        apiKey: config.openaiApiKey,
        model: config.embeddingModel,
      }),
    commitSha: process.env.COMMIT_SHA || null,
  })
  log.info({ event: 'ingest_cli_ok', ...result })
} catch (error) {
  log.error({ event: 'ingest_cli_failed', name: error?.name || 'Error', code: error?.code || null })
  process.exitCode = 1
} finally {
  await pool.end()
}
