import OpenAI from 'openai'
import { EMBEDDING_DIMS } from '../config.js'

export function createEmbeddingClient(apiKey) {
  return new OpenAI({ apiKey, maxRetries: 0 })
}

export async function embedTexts({
  texts,
  apiKey,
  model,
  client,
  embedFn,
  signal,
}) {
  if (!texts.length) return { embeddings: [], tokens: 0 }
  if (typeof embedFn === 'function') {
    return embedFn(texts, { model, signal })
  }
  const openai = client || createEmbeddingClient(apiKey)
  const embeddings = []
  let tokens = 0
  const batchSize = 64
  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize)
    const response = await openai.embeddings.create(
      {
        model,
        input: batch,
      },
      signal ? { signal } : undefined
    )
    const ordered = [...response.data].sort((a, b) => a.index - b.index)
    for (const item of ordered) {
      if (!Array.isArray(item.embedding) || item.embedding.length !== EMBEDDING_DIMS) {
        throw new Error('unexpected embedding size')
      }
      embeddings.push(item.embedding)
    }
    tokens += response.usage?.total_tokens || response.usage?.prompt_tokens || 0
  }
  return { embeddings, tokens }
}

export function fakeEmbedding(text) {
  const values = new Array(EMBEDDING_DIMS).fill(0)
  const input = String(text || '')
  for (let i = 0; i < input.length; i++) {
    values[i % EMBEDDING_DIMS] += (input.charCodeAt(i) % 31) / 31
  }
  const norm = Math.sqrt(values.reduce((sum, n) => sum + n * n, 0)) || 1
  return values.map(n => n / norm)
}
