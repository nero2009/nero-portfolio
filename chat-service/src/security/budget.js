export function estimateCost({ embedTokens = 0, promptTokens = 0, completionTokens = 0, prices }) {
  return (
    (embedTokens / 1_000_000) * prices.embed +
    (promptTokens / 1_000_000) * prices.chatIn +
    (completionTokens / 1_000_000) * prices.chatOut
  )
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

export async function assertBudget(pool, capUsd) {
  const usage = await readTodayUsage(pool)
  if (usage.est_cost_usd >= capUsd) {
    const error = new Error('budget_exceeded')
    error.code = 'budget_exceeded'
    throw error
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
