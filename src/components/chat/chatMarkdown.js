import React from 'react'
import { navigate } from 'gatsby'
import { internalPathFromHref } from '../../utils/chatUx'

const INLINE_PATTERN =
  /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+|\/[^\s)/][^\s)]*|\/)\)|\*\*([^*\n]+)\*\*|(https?:\/\/[^\s<]+)/g

export function handleChatLinkClick(event, href) {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return
  }
  const path = internalPathFromHref(href)
  if (!path) return
  event.preventDefault()
  navigate(path)
}

function linkNode(key, href, children) {
  const url = href.replace(/[),.;!?]+$/, '')
  const internal = internalPathFromHref(url)
  if (internal) {
    return (
      <a key={key} href={internal} onClick={event => handleChatLinkClick(event, internal)}>
        {children}
      </a>
    )
  }
  return (
    <a key={key} href={url} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  )
}

export function renderInline(text, keyPrefix) {
  const nodes = []
  const pattern = new RegExp(INLINE_PATTERN)
  let lastIndex = 0
  let match = pattern.exec(text)
  let key = 0

  while (match) {
    if (match.index > lastIndex) nodes.push(text.slice(lastIndex, match.index))
    if (match[1] && match[2]) {
      nodes.push(linkNode(keyPrefix + '-a-' + key, match[2], match[1]))
    } else if (match[3]) {
      nodes.push(
        <strong key={keyPrefix + '-b-' + key}>
          {renderInline(match[3], keyPrefix + '-b-' + key)}
        </strong>
      )
    } else if (match[4]) {
      const raw = match[4]
      const url = raw.replace(/[),.;!?]+$/, '')
      nodes.push(linkNode(keyPrefix + '-u-' + key, url, url))
      if (raw.length > url.length) nodes.push(raw.slice(url.length))
    }
    key += 1
    lastIndex = match.index + match[0].length
    match = pattern.exec(text)
  }

  if (lastIndex < text.length) nodes.push(text.slice(lastIndex))
  return nodes
}

export function parseBlocks(text) {
  const blocks = []
  let paragraph = []
  let list = null

  const flushParagraph = () => {
    if (!paragraph.length) return
    blocks.push({ type: 'p', text: paragraph.join('\n') })
    paragraph = []
  }

  const flushList = () => {
    if (!list) return
    blocks.push(list)
    list = null
  }

  String(text || '')
    .split('\n')
    .forEach(line => {
      const bullet = line.match(/^\s*[-*]\s+(.*)$/)
      if (bullet) {
        flushParagraph()
        if (!list || list.type !== 'ul') {
          flushList()
          list = { type: 'ul', items: [] }
        }
        list.items.push(bullet[1])
        return
      }

      flushList()
      if (line.trim() === '') {
        flushParagraph()
        return
      }
      paragraph.push(line)
    })

  flushParagraph()
  flushList()
  return blocks
}

export function MessageBody({ text }) {
  if (!text) return null
  return parseBlocks(text).map((block, index) => {
    if (block.type === 'ul') {
      return (
        <ul key={'list-' + index}>
          {block.items.map((item, itemIndex) => (
            <li key={'item-' + itemIndex}>
              {renderInline(item, 'i-' + index + '-' + itemIndex)}
            </li>
          ))}
        </ul>
      )
    }
    return <p key={'p-' + index}>{renderInline(block.text, 'p-' + index)}</p>
  })
}

export function SourceLink({ href, children }) {
  const internal = internalPathFromHref(href)
  if (internal) {
    return (
      <a href={internal} onClick={event => handleChatLinkClick(event, internal)}>
        {children}
      </a>
    )
  }
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  )
}
