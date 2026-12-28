import fs from 'node:fs'
import path from 'node:path'
import matter from 'gray-matter'
import { cleanMarkdown } from './chunk.js'
import { documentHash } from './hash.js'

const SITE = 'https://finallynero.dev'

function withSlash(postPath) {
  const value = String(postPath || '').trim()
  if (!value) return ''
  const prefixed = value.startsWith('/') ? value : `/${value}`
  return prefixed.endsWith('/') ? prefixed : `${prefixed}/`
}

function readFileSafe(file) {
  return fs.readFileSync(file, 'utf8')
}

function titleFromMarkdown(text, fallback) {
  const match = String(text || '').match(/^#\s+(.+)$/m)
  return match ? match[1].trim() : fallback
}

export function loadReadmeAllowlist(contentDir) {
  const file = path.join(contentDir, 'readmes.json')
  if (!fs.existsSync(file)) return []
  const parsed = JSON.parse(readFileSafe(file))
  return Array.isArray(parsed) ? parsed : []
}

export function loadSources({ articlesDir, contentDir, embeddingModel }) {
  const sources = []

  if (articlesDir && fs.existsSync(articlesDir)) {
    const folders = fs.readdirSync(articlesDir, { withFileTypes: true })
    for (const entry of folders) {
      if (!entry.isDirectory()) continue
      const file = path.join(articlesDir, entry.name, 'index.md')
      if (!fs.existsSync(file)) continue
      const raw = readFileSafe(file)
      const parsed = matter(raw)
      const postPath = parsed.data?.path
      const title = parsed.data?.title
      if (typeof postPath !== 'string' || postPath.trim() === '') continue
      if (typeof title !== 'string' || title.trim() === '') continue
      const urlPath = withSlash(postPath)
      const body = parsed.content || ''
      const cleaned = cleanMarkdown(body)
      const normalised = `${title.trim()}\n${parsed.data.date || ''}\n${cleaned}`
      sources.push({
        sourceType: 'post',
        sourceKey: `post:${urlPath}`,
        title: title.trim(),
        url: `${SITE}${urlPath}`,
        body,
        normalised,
        contentHash: documentHash({ text: normalised, embeddingModel }),
        file,
      })
    }
  }

  const profileFile = path.join(contentDir, 'profile.md')
  if (fs.existsSync(profileFile)) {
    const raw = readFileSafe(profileFile)
    const parsed = matter(raw)
    const title = titleFromMarkdown(parsed.content, 'About Nero')
    const cleaned = cleanMarkdown(parsed.content)
    const normalised = `${title}\n${cleaned}`
    sources.push({
      sourceType: 'profile',
      sourceKey: 'profile:about',
      title,
      url: `${SITE}/about/`,
      body: parsed.content,
      normalised,
      contentHash: documentHash({ text: normalised, embeddingModel }),
      file: profileFile,
    })
  }

  const projectsDir = path.join(contentDir, 'projects')
  if (fs.existsSync(projectsDir)) {
    for (const name of fs.readdirSync(projectsDir).sort()) {
      if (!name.endsWith('.md')) continue
      const file = path.join(projectsDir, name)
      const raw = readFileSafe(file)
      const parsed = matter(raw)
      const fallback = name.replace(/\.md$/, '')
      const title = titleFromMarkdown(parsed.content, fallback)
      const cleaned = cleanMarkdown(parsed.content)
      const normalised = `${title}\n${cleaned}`
      sources.push({
        sourceType: 'project',
        sourceKey: `project:${fallback}`,
        title,
        url: `${SITE}/work/`,
        body: parsed.content,
        normalised,
        contentHash: documentHash({ text: normalised, embeddingModel }),
        file,
      })
    }
  }

  const allowlist = loadReadmeAllowlist(contentDir)
  const readmesDir = path.join(contentDir, 'readmes')
  for (const item of allowlist) {
    const fileName = item.file
    if (!fileName) continue
    const file = path.join(readmesDir, fileName)
    if (!fs.existsSync(file)) continue
    const raw = readFileSafe(file)
    const parsed = matter(raw)
    const repoName = String(item.repo || '').split('/').pop() || fileName.replace(/\.md$/, '')
    const title = titleFromMarkdown(parsed.content, repoName)
    const cleaned = cleanMarkdown(parsed.content)
    const url = item.url || `https://github.com/${item.repo}`
    const normalised = `${title}\n${url}\n${cleaned}`
    sources.push({
      sourceType: 'readme',
      sourceKey: `readme:${repoName}`,
      title: `${repoName} README`,
      url,
      body: parsed.content,
      normalised,
      contentHash: documentHash({ text: normalised, embeddingModel }),
      file,
    })
  }

  sources.sort((a, b) => a.sourceKey.localeCompare(b.sourceKey))
  return sources
}
