import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

export const SERVICE_ROOT = path.resolve(here, '..')
export const DEFAULT_REPO_ROOT = path.resolve(SERVICE_ROOT, '..')

export function resolveRepoRoot(env = process.env) {
  if (env.REPO_ROOT && String(env.REPO_ROOT).trim()) {
    return path.resolve(String(env.REPO_ROOT).trim())
  }
  return DEFAULT_REPO_ROOT
}

export function resolveArticlesDir(env = process.env) {
  if (env.ARTICLES_DIR && String(env.ARTICLES_DIR).trim()) {
    return path.resolve(String(env.ARTICLES_DIR).trim())
  }
  return path.join(resolveRepoRoot(env), 'src', 'articles')
}

export function resolveContentDir(env = process.env) {
  if (env.CONTENT_DIR && String(env.CONTENT_DIR).trim()) {
    return path.resolve(String(env.CONTENT_DIR).trim())
  }
  return path.join(SERVICE_ROOT, 'content')
}
