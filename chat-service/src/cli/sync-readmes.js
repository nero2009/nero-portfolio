import fs from 'node:fs'
import path from 'node:path'
import { SERVICE_ROOT } from '../paths.js'
import { log } from '../log.js'

const contentDir = path.join(SERVICE_ROOT, 'content')
const allowlist = JSON.parse(fs.readFileSync(path.join(contentDir, 'readmes.json'), 'utf8'))
const outDir = path.join(contentDir, 'readmes')
fs.mkdirSync(outDir, { recursive: true })

for (const item of allowlist) {
  const url = `https://raw.githubusercontent.com/${item.repo}/${item.branch}/${item.path}`
  const response = await fetch(url)
  if (!response.ok) {
    log.error({ event: 'sync_readme_failed', repo: item.repo, status: response.status })
    process.exitCode = 1
    continue
  }
  const text = await response.text()
  fs.writeFileSync(path.join(outDir, item.file), text)
  log.info({ event: 'sync_readme_ok', repo: item.repo, file: item.file })
}
