import { loadDotEnv, loadConfig } from '../config.js'
import { createPool } from '../db.js'
import { migrate } from '../migrate.js'
import { log } from '../log.js'

loadDotEnv()
const config = loadConfig()
if (!config.databaseUrl) {
  log.error({ event: 'migrate_failed', reason: 'DATABASE_URL missing' })
  process.exit(1)
}

const pool = createPool(config.databaseUrl)
try {
  await migrate(pool)
  log.info({ event: 'migrate_ok' })
} catch (error) {
  log.error({ event: 'migrate_failed', name: error?.name || 'Error' })
  process.exitCode = 1
} finally {
  await pool.end()
}
