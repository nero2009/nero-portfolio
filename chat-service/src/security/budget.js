import { MAX_TOKENS } from '../chat/validate.js'
import { estimateTokensFromChars } from '../providers/chat.js'

const SYSTEM_PROMPT_TOKEN_ALLOWANCE = 2500
const SOURCE_TOKEN_ALLOWANCE = 1800
const RESERVATION_TTL_INTERVAL = '10 minutes'

export function estimateCost({ embedTokens = 0, promptTokens = 0, completionTokens = 0, prices }) {
  return (
    (embedTokens / 1_000_000) * prices.embed +
    (promptTokens / 1_000_000) * prices.chatIn +
    (completionTokens / 1_000_000) * prices.chatOut
  )
}

export function estimateReservation({ searchText, messages, prices }) {
  const embedTokens = estimateTokensFromChars(searchText)
  const promptChars = (messages || []).map(message => String(message?.content || '')).join('\n')
  const promptTokens =
    estimateTokensFromChars(promptChars) + SYSTEM_PROMPT_TOKEN_ALLOWANCE + SOURCE_TOKEN_ALLOWANCE
  const completionTokens = MAX_TOKENS
  const cost = estimateCost({ embedTokens, promptTokens, completionTokens, prices })
  return { embedTokens, promptTokens, completionTokens, cost }
}

export async function readTodayUsage(pool) {
  const result = await pool.query(
    `SELECT requests, embed_tokens, prompt_tokens, completion_tokens, est_cost_usd
     FROM usage_daily
     WHERE day = (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date`
  )
  if (result.rowCount === 0) {
    return {
      requests: 0,
      embed_tokens: 0,
      prompt_tokens: 0,
      completion_tokens: 0,
      est_cost_usd: 0,
    }
  }
  const row = result.rows[0]
  return {
    requests: Number(row.requests),
    embed_tokens: Number(row.embed_tokens),
    prompt_tokens: Number(row.prompt_tokens),
    completion_tokens: Number(row.completion_tokens),
    est_cost_usd: Number(row.est_cost_usd),
  }
}

export async function readOutstandingReserved(pool) {
  const result = await pool.query(
    `SELECT COALESCE(SUM(est_cost_usd), 0) AS reserved
     FROM usage_reservations
     WHERE created_at >= now() - interval '${RESERVATION_TTL_INTERVAL}'`
  )
  return Number(result.rows[0]?.reserved || 0)
}

function budgetExceededError() {
  const error = new Error('budget_exceeded')
  error.code = 'budget_exceeded'
  return error
}

export function shouldRejectReservation({ spent, reserved, cost, capUsd }) {
  const outstanding = Number(spent || 0) + Number(reserved || 0)
  const cap = Number(capUsd)
  const estimate = Number(cost || 0)
  if (outstanding >= cap) return true
  // Allow the first request of the day even when the estimate is larger than
  // the cap, so a small cap cannot block chat forever. After any spend or
  // reservation, reject when this estimate would pass the cap.
  if (outstanding > 0 && outstanding + estimate > cap + 1e-9) return true
  return false
}

export async function assertBudget(pool, capUsd) {
  const usage = await readTodayUsage(pool)
  const reserved = await readOutstandingReserved(pool)
  if (usage.est_cost_usd + reserved >= capUsd) {
    throw budgetExceededError()
  }
  return usage
}

function roundTokenCount(value) {
  return Math.round(Number(value) || 0)
}

export async function recordUsage(pool, delta) {
  const cost = Number(delta.cost || 0)
  await pool.query(
    `INSERT INTO usage_daily (
       day, requests, embed_tokens, prompt_tokens, completion_tokens, est_cost_usd
     ) VALUES (
       (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date, $1, $2, $3, $4, $5
     )
     ON CONFLICT (day) DO UPDATE SET
       requests = usage_daily.requests + EXCLUDED.requests,
       embed_tokens = usage_daily.embed_tokens + EXCLUDED.embed_tokens,
       prompt_tokens = usage_daily.prompt_tokens + EXCLUDED.prompt_tokens,
       completion_tokens = usage_daily.completion_tokens + EXCLUDED.completion_tokens,
       est_cost_usd = usage_daily.est_cost_usd + EXCLUDED.est_cost_usd`,
    [
      delta.requests || 0,
      roundTokenCount(delta.embedTokens),
      roundTokenCount(delta.promptTokens),
      roundTokenCount(delta.completionTokens),
      cost,
    ]
  )
}

export async function reserveBudget(pool, { id, capUsd, estimate }) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      `DELETE FROM usage_reservations
       WHERE created_at < now() - interval '${RESERVATION_TTL_INTERVAL}'`
    )
    const dayResult = await client.query(
      `SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date AS day`
    )
    const day = dayResult.rows[0].day
    await client.query(`INSERT INTO usage_daily (day) VALUES ($1) ON CONFLICT DO NOTHING`, [day])
    const spentResult = await client.query(
      `SELECT est_cost_usd FROM usage_daily WHERE day = $1 FOR UPDATE`,
      [day]
    )
    const reservedResult = await client.query(
      `SELECT COALESCE(SUM(est_cost_usd), 0) AS reserved
       FROM usage_reservations
       WHERE created_at >= now() - interval '${RESERVATION_TTL_INTERVAL}'`
    )
    const spent = Number(spentResult.rows[0]?.est_cost_usd || 0)
    const reserved = Number(reservedResult.rows[0]?.reserved || 0)
    const cost = Number(estimate?.cost || 0)
    if (shouldRejectReservation({ spent, reserved, cost, capUsd })) {
      await client.query('ROLLBACK')
      throw budgetExceededError()
    }
    await client.query(
      `INSERT INTO usage_reservations (id, day, est_cost_usd)
       VALUES ($1, $2, $3)`,
      [id, day, cost]
    )
    await client.query('COMMIT')
    return { id, day, cost }
  } catch (error) {
    try {
      await client.query('ROLLBACK')
    } catch {
      // Transaction may already be closed.
    }
    throw error
  } finally {
    client.release()
  }
}

export async function updateReservation(pool, id, cost) {
  if (!id) return
  await pool.query(`UPDATE usage_reservations SET est_cost_usd = $2 WHERE id = $1`, [
    id,
    Math.max(0, Number(cost) || 0),
  ])
}

export async function releaseReservation(pool, id) {
  if (!id) return
  await pool.query(`DELETE FROM usage_reservations WHERE id = $1`, [id])
}
