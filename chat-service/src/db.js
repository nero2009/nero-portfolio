import pg from 'pg'

const { Pool } = pg

export function createPool(databaseUrl) {
  return new Pool({
    connectionString: databaseUrl,
    max: 8,
  })
}

export function toVectorLiteral(values) {
  if (!Array.isArray(values) || values.length !== 1536) {
    throw new Error('embedding must have 1536 dimensions')
  }
  return `[${values.map(n => Number(n)).join(',')}]`
}

export async function withClient(pool, fn) {
  const client = await pool.connect()
  try {
    return await fn(client)
  } finally {
    client.release()
  }
}
