import { githubSlugPunctuation } from './githubSlugRegex.js'

export function headingPlainText(value) {
  return String(value || '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
}

export function createSlugger() {
  const seen = Object.create(null)
  return function slug(value) {
    let next = githubSlug(value)
    const original = next
    while (Object.prototype.hasOwnProperty.call(seen, next)) {
      seen[original] += 1
      next = `${original}-${seen[original]}`
    }
    seen[next] = 0
    return next
  }
}

export function githubSlug(value) {
  if (typeof value !== 'string') return ''
  return headingPlainText(value)
    .toLowerCase()
    .replace(githubSlugPunctuation, '')
    .replace(/ /g, '-')
}
