import OpenAI from 'openai'
import {
  MAX_TOKENS,
  TEMPERATURE,
} from '../chat/validate.js'
import {
  usesMaxCompletionTokens,
  usesReasoningEffortNone,
} from '../config.js'

export function createChatClient(provider) {
  const options = {
    apiKey: provider.apiKey,
    maxRetries: 0,
  }
  if (provider.baseURL) options.baseURL = provider.baseURL
  return new OpenAI(options)
}

export function buildChatRequest(provider, messages) {
  const request = {
    model: provider.model,
    messages,
    temperature: TEMPERATURE,
    stream: true,
  }
  if (provider.name === 'deepseek') {
    request.max_tokens = MAX_TOKENS
    request.thinking = { type: 'disabled' }
    return request
  }
  request.stream_options = { include_usage: true }
  if (usesMaxCompletionTokens(provider.model)) {
    request.max_completion_tokens = MAX_TOKENS
  } else {
    request.max_tokens = MAX_TOKENS
  }
  if (usesReasoningEffortNone(provider.model)) {
    request.reasoning_effort = 'none'
  }
  return request
}

export async function createChatStream({ provider, messages, signal, client, chatFn }) {
  if (typeof chatFn === 'function') {
    return chatFn({ provider, messages, signal, request: buildChatRequest(provider, messages) })
  }
  const openai = client || createChatClient(provider)
  const request = buildChatRequest(provider, messages)
  try {
    return await openai.chat.completions.create(request, { signal })
  } catch (error) {
    const message = String(error?.message || '')
    const canSwap =
      provider.name === 'openai' &&
      (message.includes('max_tokens') || message.includes('max_completion_tokens'))
    if (!canSwap) throw error
    const retry = { ...request }
    if (retry.max_completion_tokens) {
      delete retry.max_completion_tokens
      retry.max_tokens = MAX_TOKENS
    } else {
      delete retry.max_tokens
      retry.max_completion_tokens = MAX_TOKENS
    }
    return openai.chat.completions.create(retry, { signal })
  }
}

export function deltaText(chunk) {
  const text = chunk?.choices?.[0]?.delta?.content
  return typeof text === 'string' ? text : ''
}

export function chunkUsage(chunk) {
  const usage = chunk?.usage
  if (!usage) return null
  return {
    promptTokens: usage.prompt_tokens || 0,
    completionTokens: usage.completion_tokens || 0,
  }
}

export function estimateTokensFromChars(text) {
  return Math.ceil(String(text || '').length / 4)
}

export function estimateChatUsage(messages, answerText) {
  const prompt = (messages || []).map(message => String(message?.content || '')).join('\n')
  return {
    promptTokens: estimateTokensFromChars(prompt),
    completionTokens: estimateTokensFromChars(answerText),
  }
}

export function resolveChatUsage(usage, messages, answerText) {
  if (usage && (usage.promptTokens > 0 || usage.completionTokens > 0)) {
    return {
      promptTokens: usage.promptTokens || 0,
      completionTokens: usage.completionTokens || 0,
      estimated: false,
    }
  }
  return { ...estimateChatUsage(messages, answerText), estimated: true }
}
