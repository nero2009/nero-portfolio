import { createSlugger } from './anchor.js'
import { chunkHash } from './hash.js'

export const TARGET_MIN_TOKENS = 150
export const TARGET_MAX_TOKENS = 400
export const TINY_TOKENS = 60
export const OVERLAP_TOKENS = 50

export function estimateTokens(text) {
  return Math.ceil(String(text || '').length / 4)
}

export function cleanMarkdown(body) {
  let text = String(body || '')
  text = text.replace(/<!--[\s\S]*?-->/g, '')
  text = text.replace(/<video\b[^>]*>[\s\S]*?<\/video>/gi, '')
  text = text.replace(/<video\b[^>]*\/?>/gi, '')
  text = text.replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
  text = text.replace(/<img\b[^>]*alt\s*=\s*["']([^"']*)["'][^>]*>/gi, '$1')
  text = text.replace(/<img\b[^>]*>/gi, '')
  text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
  return text.replace(/\n{3,}/g, '\n\n').trim()
}

function isFenceLine(line) {
  return /^\s*```/.test(line)
}

export function splitByHeadings(markdown) {
  const lines = String(markdown || '').split('\n')
  const sections = []
  let current = { heading: null, level: 0, lines: [] }
  let inFence = false
  const slugger = createSlugger()
  const path = []

  const pushCurrent = () => {
    const content = current.lines.join('\n').trim()
    if (!content && !current.heading) return
    sections.push({
      heading: current.heading,
      headingPath: current.headingPath || null,
      anchor: current.anchor || null,
      content,
    })
  }

  for (const line of lines) {
    if (isFenceLine(line)) inFence = !inFence
    const headingMatch = !inFence && /^(#{1,6})\s+(.+?)\s*$/.exec(line)
    if (headingMatch) {
      pushCurrent()
      const level = headingMatch[1].length
      const heading = headingMatch[2].replace(/#+\s*$/, '').trim()
      while (path.length && path[path.length - 1].level >= level) path.pop()
      path.push({ level, heading })
      current = {
        heading,
        headingPath: path.map(item => item.heading).join(' > '),
        anchor: slugger(heading),
        level,
        lines: [],
      }
      continue
    }
    current.lines.push(line)
  }
  pushCurrent()
  return sections.filter(section => section.content)
}

function splitParagraphs(text) {
  return String(text || '')
    .split(/\n{2,}/)
    .map(part => part.trim())
    .filter(Boolean)
}

function splitKeepingFences(text) {
  const lines = String(text || '').split('\n')
  const blocks = []
  let buf = []
  let inFence = false
  const flush = () => {
    const value = buf.join('\n').trim()
    if (value) blocks.push(value)
    buf = []
  }
  for (const line of lines) {
    if (isFenceLine(line)) {
      if (!inFence) {
        flush()
        inFence = true
        buf.push(line)
      } else {
        buf.push(line)
        inFence = false
        flush()
      }
      continue
    }
    if (!inFence && line.trim() === '') {
      flush()
      continue
    }
    buf.push(line)
  }
  flush()
  return blocks
}

function overlapTail(text, tokens = OVERLAP_TOKENS) {
  const chars = tokens * 4
  if (text.length <= chars) return text
  return text.slice(text.length - chars).trim()
}

function hardSplit(text, maxTokens) {
  const maxChars = maxTokens * 4
  const parts = []
  let rest = text
  while (estimateTokens(rest) > maxTokens) {
    parts.push(rest.slice(0, maxChars).trim())
    rest = rest.slice(maxChars - OVERLAP_TOKENS * 4)
  }
  if (rest.trim()) parts.push(rest.trim())
  return parts
}

export function splitLongSection(text) {
  if (estimateTokens(text) <= TARGET_MAX_TOKENS) return [text]
  const blocks = splitKeepingFences(text)
  const pieces = []
  let current = ''

  const pushCurrent = () => {
    if (current.trim()) pieces.push(current.trim())
    current = ''
  }

  for (const block of blocks) {
    const blockTokens = estimateTokens(block)
    const isFence = block.startsWith('```')
    if (isFence && blockTokens <= TARGET_MAX_TOKENS) {
      if (current && estimateTokens(`${current}\n\n${block}`) > TARGET_MAX_TOKENS) {
        pushCurrent()
      }
      current = current ? `${current}\n\n${block}` : block
      continue
    }
    if (blockTokens > TARGET_MAX_TOKENS) {
      pushCurrent()
      if (isFence) {
        pieces.push(...hardSplit(block, TARGET_MAX_TOKENS))
      } else {
        pieces.push(...hardSplit(block, TARGET_MAX_TOKENS))
      }
      continue
    }
    if (!current) {
      current = block
      continue
    }
    if (estimateTokens(`${current}\n\n${block}`) <= TARGET_MAX_TOKENS) {
      current = `${current}\n\n${block}`
    } else {
      const previous = current
      pushCurrent()
      const overlap = overlapTail(previous)
      current = overlap ? `${overlap}\n\n${block}` : block
    }
  }
  pushCurrent()
  return pieces.length ? pieces : [text]
}

function mergeTiny(sections) {
  const merged = []
  for (let i = 0; i < sections.length; i++) {
    const section = { ...sections[i] }
    while (
      i + 1 < sections.length &&
      estimateTokens(section.content) < TINY_TOKENS
    ) {
      const next = sections[i + 1]
      section.content = `${section.content}\n\n${next.content}`.trim()
      if (!section.heading && next.heading) {
        section.heading = next.heading
        section.headingPath = next.headingPath
        section.anchor = next.anchor
      }
      i += 1
    }
    merged.push(section)
  }
  return merged
}

export function chunkDocument({ title, body, embeddingModel }) {
  const cleaned = cleanMarkdown(body)
  let sections = splitByHeadings(cleaned)
  if (sections.length === 0 && cleaned) {
    sections = [{ heading: null, headingPath: null, anchor: null, content: cleaned }]
  }
  const hasHeadings = sections.some(section => section.heading)
  if (!hasHeadings && cleaned) {
    const paragraphs = splitParagraphs(cleaned)
    sections = [
      {
        heading: null,
        headingPath: null,
        anchor: null,
        content: paragraphs.join('\n\n') || cleaned,
      },
    ]
  }

  sections = mergeTiny(sections)
  const chunks = []
  for (const section of sections) {
    const pieces =
      !hasHeadings
        ? splitLongSection(splitParagraphs(section.content).join('\n\n') || section.content)
        : splitLongSection(section.content)
    for (const piece of pieces) {
      const headingPath = section.headingPath || section.heading || ''
      const embedText = headingPath
        ? `${title} — ${headingPath}\n\n${piece}`
        : `${title}\n\n${piece}`
      chunks.push({
        chunkIndex: chunks.length,
        heading: section.headingPath || section.heading || null,
        anchor: section.anchor || null,
        content: piece,
        embedText,
        contentHash: chunkHash({ embedText, embeddingModel }),
        tokenCount: estimateTokens(piece),
      })
    }
  }
  return { cleaned, chunks }
}
