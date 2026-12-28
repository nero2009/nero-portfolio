'use strict'

// Pure helpers for the chat UX redesign. No browser globals are touched here so
// the module is safe during Gatsby SSR and testable with node --test.

const SITE_HOSTS = ['finallynero.dev', 'www.finallynero.dev']
const POSITION_STORAGE_KEY = 'nero-chat-window-position'
const SAFE_MARGIN = 16
const SNAP_DISTANCE = 24
const MOBILE_BREAKPOINT = 640
const WINDOW_WIDTH = 390
const WINDOW_HEIGHT = 560

const DEMO_QA = [
  {
    id: 'skills',
    question: "What are Nero's primary skills?",
    answer:
      'TypeScript, React, Node.js and React Native, with Go and Python too. Lately his focus is AI: LLM apps, RAG and inference engineering.',
    sources: [{ title: 'About', url: '/about/' }],
  },
  {
    id: 'chat',
    question: 'How did Nero build this AI chat?',
    answer:
      'It searches an index of his public site, articles and projects, then streams an answer grounded in what it finds, with links to the sources.',
    sources: [{ title: 'Blogs', url: '/blogs/' }],
  },
  {
    id: 'writing',
    question: 'What has Nero written about recently?',
    answer:
      'Inference engineering, including prefill and decode on GPUs, and a Customer Support AI case study covering platform design and structured outputs.',
    sources: [
      { title: 'Introduction to Inference Engineering', url: '/inference-engineering/' },
      { title: 'Customer Support AI Case Study', url: '/customer-support-ai-case-study/' },
    ],
  },
]

function normalizePathname(pathname) {
  let value = String(pathname || '/').trim()
  if (!value) return '/'
  const hash = value.indexOf('#')
  if (hash >= 0) value = value.slice(0, hash)
  const query = value.indexOf('?')
  if (query >= 0) value = value.slice(0, query)
  if (!value.startsWith('/')) value = '/' + value
  return value || '/'
}

function stripTrailingSlash(pathname) {
  const value = normalizePathname(pathname)
  return value.length > 1 ? value.replace(/\/+$/, '') || '/' : value
}

function pageKindFromPath(pathname) {
  const path = stripTrailingSlash(pathname)
  if (path === '/') return 'home'
  if (path === '/about') return 'about'
  if (path === '/work') return 'work'
  if (path === '/blogs' || path === '/tags' || path.startsWith('/tags/')) return 'listing'
  if (path === '/404' || path === '/404.html') return 'other'
  return 'article'
}

function humanizeSlug(slug) {
  const words = String(slug || '')
    .replace(/\.[a-z0-9]+$/i, '')
    .split(/[-_]+/)
    .filter(Boolean)
  if (!words.length) return ''
  const text = words.join(' ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function titleFromPathname(pathname) {
  const path = stripTrailingSlash(pathname)
  const kind = pageKindFromPath(path)
  if (kind === 'home') return 'Home'
  if (kind === 'about') return 'About'
  if (kind === 'work') return 'Work'
  if (path === '/blogs') return 'Blogs'
  if (path === '/tags') return 'Tags'
  const segments = path.split('/').filter(Boolean)
  return humanizeSlug(segments[segments.length - 1]) || 'finallynero.dev'
}

function cleanDocumentTitle(title) {
  let value = String(title || '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!value) return ''
  // Drop the site-name suffix SEO adds, e.g. "Work | Oghenero Adaware".
  value = value.replace(
    /\s*[|\-–—]\s*(Oghenero Adaware|Nero Adaware|finallynero)(\s*\|.*)?$/i,
    ''
  )
  value = value.replace(/^(Oghenero Adaware|finallynero)\s*[|\-–—]\s*/i, '')
  return value.trim()
}

function derivePageContext({ pathname, documentTitle } = {}) {
  const path = normalizePathname(pathname)
  const pageKind = pageKindFromPath(path)
  // Listing and profile pages carry SEO titles ("About Oghenero Adaware |
  // Software Engineer Profile") that read poorly in the chip, so use the
  // short page name there. Articles use their real document title.
  const cleaned = pageKind === 'article' ? cleanDocumentTitle(documentTitle) : ''
  return {
    pathname: path,
    pageKind,
    pageTitle: cleaned || titleFromPathname(path),
  }
}

function contextChipLabel(pageContext) {
  const ctx = pageContext || {}
  const title = ctx.pageTitle || titleFromPathname(ctx.pathname)
  return 'Viewing: ' + title
}

function dockPrompt({ pathname, pageKind, hasThread = false, messageCount = 0 } = {}) {
  const count = Number(messageCount) || 0
  if (hasThread && count > 0) {
    return 'Resume chat · ' + count + ' ' + (count === 1 ? 'message' : 'messages')
  }
  const kind = pageKind || pageKindFromPath(pathname)
  if (kind === 'article') return 'Ask about this post...'
  if (kind === 'work') return "Ask about Nero's projects..."
  if (kind === 'about') return "Ask about Nero's background..."
  return 'Ask about Nero...'
}

function isHomePath(pathname) {
  return stripTrailingSlash(pathname) === '/'
}

function shouldShowDock({ open = false, pathname = '/', heroVisible = true } = {}) {
  if (open) return false
  if (isHomePath(pathname) && heroVisible) return false
  return true
}

function windowSize(viewportWidth, viewportHeight, margin = SAFE_MARGIN) {
  const vw = Number(viewportWidth) || WINDOW_WIDTH + margin * 2
  const vh = Number(viewportHeight) || WINDOW_HEIGHT + margin * 2
  return {
    width: Math.max(240, Math.min(WINDOW_WIDTH, vw - margin * 2)),
    height: Math.max(280, Math.min(WINDOW_HEIGHT, vh - margin * 2)),
  }
}

function clampWindowPosition({
  x,
  y,
  width,
  height,
  viewportWidth,
  viewportHeight,
  margin = SAFE_MARGIN,
}) {
  const maxX = Math.max(margin, viewportWidth - width - margin)
  const maxY = Math.max(margin, viewportHeight - height - margin)
  const safeX = Number.isFinite(x) ? x : margin
  const safeY = Number.isFinite(y) ? y : margin
  return {
    x: Math.round(Math.min(Math.max(safeX, margin), maxX)),
    y: Math.round(Math.min(Math.max(safeY, margin), maxY)),
  }
}

function defaultWindowPosition({
  viewportWidth,
  viewportHeight,
  width,
  height,
  margin = SAFE_MARGIN,
}) {
  return clampWindowPosition({
    x: viewportWidth - width - 24,
    y: viewportHeight - height - 24,
    width,
    height,
    viewportWidth,
    viewportHeight,
    margin,
  })
}

function snapWindowPosition(options) {
  const {
    width,
    height,
    viewportWidth,
    viewportHeight,
    margin = SAFE_MARGIN,
    snap = SNAP_DISTANCE,
  } = options
  const clamped = clampWindowPosition(options)
  const maxX = Math.max(margin, viewportWidth - width - margin)
  const maxY = Math.max(margin, viewportHeight - height - margin)
  let { x, y } = clamped
  if (x - margin <= snap) x = margin
  else if (maxX - x <= snap) x = maxX
  if (y - margin <= snap) y = margin
  else if (maxY - y <= snap) y = maxY
  return { x: Math.round(x), y: Math.round(y) }
}

function projectInertia(position, velocity, factor = 0.12) {
  const v = Number.isFinite(velocity) ? velocity : 0
  return position + v * factor
}

function serializePosition(position) {
  if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) return null
  return JSON.stringify({ x: Math.round(position.x), y: Math.round(position.y) })
}

function parseStoredPosition(raw) {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || !Number.isFinite(parsed.x) || !Number.isFinite(parsed.y)) return null
    return { x: parsed.x, y: parsed.y }
  } catch {
    return null
  }
}

function isMobileViewport(width) {
  return Number(width) < MOBILE_BREAKPOINT
}

// A path is only safe for client-side navigation when the browser resolves it
// against this origin. Browsers treat "\" like "/" in URLs and drop tab and
// newline characters, so "/\evil.com", "/\\evil.com" and "/\t/evil.com" all
// become protocol-relative links to another host.
function isSafeInternalPath(path) {
  if (!path.startsWith('/')) return false
  if (path.length > 1 && (path[1] === '/' || path[1] === '\\')) return false
  if (path.includes('\\')) return false
  try {
    return new URL(path, 'https://finallynero.dev/').origin === 'https://finallynero.dev'
  } catch {
    return false
  }
}

function internalPathFromHref(href) {
  // Browsers strip ASCII tab, newline and carriage return before resolving a URL.
  const raw = String(href || '')
    .replace(/[\t\n\r]/g, '')
    .trim()
  if (!raw) return null
  if (raw.startsWith('/')) return isSafeInternalPath(raw) ? raw : null
  if (raw.startsWith('\\')) return null
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    if (!SITE_HOSTS.includes(url.hostname.toLowerCase())) return null
    const path = (url.pathname || '/') + url.search + url.hash
    return isSafeInternalPath(path) ? path : null
  } catch {
    return null
  }
}

function isValidDemoItem(item) {
  if (!item || typeof item !== 'object') return false
  if (typeof item.question !== 'string' || !item.question.trim()) return false
  if (typeof item.answer !== 'string' || !item.answer.trim()) return false
  if (!Array.isArray(item.sources) || item.sources.length === 0) return false
  return item.sources.every(
    source =>
      source &&
      typeof source.title === 'string' &&
      source.title.trim() &&
      typeof source.url === 'string' &&
      Boolean(internalPathFromHref(source.url))
  )
}

exports.SITE_HOSTS = SITE_HOSTS
exports.POSITION_STORAGE_KEY = POSITION_STORAGE_KEY
exports.SAFE_MARGIN = SAFE_MARGIN
exports.SNAP_DISTANCE = SNAP_DISTANCE
exports.MOBILE_BREAKPOINT = MOBILE_BREAKPOINT
exports.WINDOW_WIDTH = WINDOW_WIDTH
exports.WINDOW_HEIGHT = WINDOW_HEIGHT
exports.DEMO_QA = DEMO_QA
exports.normalizePathname = normalizePathname
exports.pageKindFromPath = pageKindFromPath
exports.titleFromPathname = titleFromPathname
exports.cleanDocumentTitle = cleanDocumentTitle
exports.derivePageContext = derivePageContext
exports.contextChipLabel = contextChipLabel
exports.dockPrompt = dockPrompt
exports.isHomePath = isHomePath
exports.shouldShowDock = shouldShowDock
exports.windowSize = windowSize
exports.defaultWindowPosition = defaultWindowPosition
exports.clampWindowPosition = clampWindowPosition
exports.snapWindowPosition = snapWindowPosition
exports.projectInertia = projectInertia
exports.serializePosition = serializePosition
exports.parseStoredPosition = parseStoredPosition
exports.isMobileViewport = isMobileViewport
exports.internalPathFromHref = internalPathFromHref
exports.isValidDemoItem = isValidDemoItem
