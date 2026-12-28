import crypto from 'node:crypto'

export const CHUNKER_VERSION = '1'

export function sha256(text) {
  return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex')
}

export function documentHash({ text, embeddingModel }) {
  return sha256(`${CHUNKER_VERSION}\n${embeddingModel}\n${text}`)
}

export function chunkHash({ embedText, embeddingModel }) {
  return sha256(`${embedText}\n${embeddingModel}`)
}
