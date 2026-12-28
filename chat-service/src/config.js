import fs from 'node:fs'
import path from 'node:path'
import { SERVICE_ROOT } from './paths.js'

export const EMBEDDING_DIMS = 1536
export const DEFAULT_EMBEDDING_MODEL = 'text-embedding-3-small'
export const DEFAULT_DEEPSEEK_MODEL = 'deepseek-flash'
export const DEFAULT_OPENAI_CHAT_MODEL = 'gpt-6-luna'
export const DEEPSEEK_BASE_URL = 'https://api.deepseek.com'

export const PRICE_EMBED_PER_M = 0.02
export const PRICE_DEEPSEEK_IN_PER_M = 0.3
export const PRICE_DEEPSEEK_OUT_PER_M = 1.2
export const PRICE_OPENAI_IN_PER_M = 0.1
export const PRICE_OPENAI_OUT_PER_M = 0.5
export const DEFAULT_EMBED_TIMEOUT_MS = 10000

function nonEmpty(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function numberOr(value, fallback) {
  if (value == null || value === '') return fallback
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

export function loadDotEnv(file = path.join(SERVICE_ROOT, '.env')) {
  try {
    if (!fs.existsSync(file)) return
    const text = fs.readFileSync(file, 'utf8')
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) continue
      const eq = trimmed.indexOf('=')
      if (eq <= 0) continue
      const key = trimmed.slice(0, eq).trim()
      let val = trimmed.slice(eq + 1).trim()
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1)
      }
      if (process.env[key] == null) process.env[key] = val
    }
  } catch {
    // Local .env is optional.
  }
}

export function selectAnswerProvider(env = process.env) {
  if (nonEmpty(env.DEEPSEEK_API_KEY)) {
    return {
      name: 'deepseek',
      apiKey: env.DEEPSEEK_API_KEY.trim(),
      model: nonEmpty(env.CHAT_MODEL) ? env.CHAT_MODEL.trim() : DEFAULT_DEEPSEEK_MODEL,
      baseURL: DEEPSEEK_BASE_URL,
      thinkingDisabled: true,
    }
  }
  return {
    name: 'openai',
    apiKey: nonEmpty(env.OPENAI_API_KEY) ? env.OPENAI_API_KEY.trim() : '',
    model: nonEmpty(env.OPENAI_CHAT_MODEL)
      ? env.OPENAI_CHAT_MODEL.trim()
      : DEFAULT_OPENAI_CHAT_MODEL,
    baseURL: undefined,
    thinkingDisabled: false,
  }
}

export function resolvePrices(provider, env = process.env) {
  const embed = numberOr(env.PRICE_EMBED_PER_M, PRICE_EMBED_PER_M)
  if (provider.name === 'deepseek') {
    return {
      embed,
      chatIn: numberOr(env.PRICE_CHAT_IN_PER_M, PRICE_DEEPSEEK_IN_PER_M),
      chatOut: numberOr(env.PRICE_CHAT_OUT_PER_M, PRICE_DEEPSEEK_OUT_PER_M),
    }
  }
  return {
    embed,
    chatIn: numberOr(env.PRICE_CHAT_IN_PER_M, PRICE_OPENAI_IN_PER_M),
    chatOut: numberOr(env.PRICE_CHAT_OUT_PER_M, PRICE_OPENAI_OUT_PER_M),
  }
}

export function loadConfig(env = process.env) {
  const provider = selectAnswerProvider(env)
  const embeddingModel = nonEmpty(env.EMBEDDING_MODEL)
    ? env.EMBEDDING_MODEL.trim()
    : DEFAULT_EMBEDDING_MODEL
  return {
    env,
    nodeEnv: env.NODE_ENV || 'development',
    port: numberOr(env.PORT, 8787),
    databaseUrl: env.DATABASE_URL || '',
    openaiApiKey: nonEmpty(env.OPENAI_API_KEY) ? env.OPENAI_API_KEY.trim() : '',
    embeddingModel,
    provider,
    prices: resolvePrices(provider, env),
    retrievalMinScore: numberOr(env.RETRIEVAL_MIN_SCORE, 0.3),
    rateLimitPerMinute: numberOr(env.RATE_LIMIT_PER_MINUTE, 10),
    rateLimitPerHour: numberOr(env.RATE_LIMIT_PER_HOUR, 60),
    dailySpendCapUsd: numberOr(env.DAILY_SPEND_CAP_USD, 1),
    embedTimeoutMs: numberOr(env.EMBED_TIMEOUT_MS, DEFAULT_EMBED_TIMEOUT_MS),
    trustProxy: String(env.TRUST_PROXY || '').toLowerCase() === 'true',
    allowedOrigins: env.ALLOWED_ORIGINS,
    siteUrl: 'https://finallynero.dev',
  }
}

export function usesMaxCompletionTokens(model) {
  return /^(gpt-5|gpt-6|o[1-9]|o[1-9]-)/i.test(String(model || ''))
}

export function usesReasoningEffortNone(model) {
  return /^gpt-6/i.test(String(model || ''))
}
