import fs from 'node:fs'
import path from 'node:path'
import { SERVICE_ROOT } from './paths.js'

export async function migrate(pool, migrationsDir = path.join(SERVICE_ROOT, 'migrations')) {
  const client = await pool.connect()
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `)
    const files = fs
      .readdirSync(migrationsDir)
      .filter(name => name.endsWith('.sql'))
      .sort()
    for (const file of files) {
      const applied = await client.query(
        'SELECT 1 FROM schema_migrations WHERE id = $1',
        [file]
      )
      if (applied.rowCount > 0) continue
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8')
      await client.query('BEGIN')
      try {
        await client.query(sql)
        await client.query('INSERT INTO schema_migrations (id) VALUES ($1)', [file])
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      }
    }
  } finally {
    client.release()
  }
}

export async function resetSchema(pool) {
  const client = await pool.connect()
  try {
    await client.query(`
      DROP TABLE IF EXISTS chunks CASCADE;
      DROP TABLE IF EXISTS documents CASCADE;
      DROP TABLE IF EXISTS ingest_runs CASCADE;
      DROP TABLE IF EXISTS usage_reservations CASCADE;
      DROP TABLE IF EXISTS usage_daily CASCADE;
      DROP TABLE IF EXISTS schema_migrations CASCADE;
    `)
  } finally {
    client.release()
  }
}
