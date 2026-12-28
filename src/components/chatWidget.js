import React, { useEffect, useId, useRef, useState } from 'react'
import {
  completeRemoteChat,
  isSafeHttpUrl,
  shouldRefocusChatAfterFollowup,
  usesRemoteChatApi,
} from '../utils/chatApi'

const CHAT_API_URL = process.env.GATSBY_CHAT_API_URL || ''
const USE_REMOTE_CHAT_API = usesRemoteChatApi(CHAT_API_URL)

const STORAGE_KEY = 'nero-chat-model'
const SHOW_MODEL_SWITCH = false
const MODEL_LABELS = {
  openai: 'OpenAI',
  deepseek: 'DeepSeek',
}
const STARTERS = [
  'What does Nero work on?',
  'What has Nero written about AI?',
  'Which projects has Nero built?',
]
const INLINE_PATTERN =
  /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*\n]+)\*\*|(https?:\/\/[^\s<]+)/g

function labelFor(model) {
  return MODEL_LABELS[model] || model
}

function linkNode(key, href, children) {
  const url = href.replace(/[),.;!?]+$/, '')
  return (
    <a key={key} href={url} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  )
}

function renderInline(text, keyPrefix) {
  const nodes = []
  const pattern = new RegExp(INLINE_PATTERN)
  let lastIndex = 0
  let match = pattern.exec(text)
  let key = 0

  while (match) {
    if (match.index > lastIndex) nodes.push(text.slice(lastIndex, match.index))
    if (match[1] && match[2]) {
      nodes.push(linkNode(`${keyPrefix}-a-${key}`, match[2], match[1]))
    } else if (match[3]) {
      nodes.push(
        <strong key={`${keyPrefix}-b-${key}`}>
          {renderInline(match[3], `${keyPrefix}-b-${key}`)}
        </strong>
      )
    } else if (match[4]) {
      const raw = match[4]
      const url = raw.replace(/[),.;!?]+$/, '')
      nodes.push(linkNode(`${keyPrefix}-u-${key}`, url, url))
      if (raw.length > url.length) nodes.push(raw.slice(url.length))
    }
    key += 1
    lastIndex = match.index + match[0].length
    match = pattern.exec(text)
  }

  if (lastIndex < text.length) nodes.push(text.slice(lastIndex))
  return nodes
}

function parseBlocks(text) {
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

  text.split('\n').forEach(line => {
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

function MessageBody({ text }) {
  if (!text) return null
  return parseBlocks(text).map((block, index) => {
    if (block.type === 'ul') {
      return (
        <ul key={`list-${index}`}>
          {block.items.map((item, itemIndex) => (
            <li key={`item-${itemIndex}`}>{renderInline(item, `i-${index}-${itemIndex}`)}</li>
          ))}
        </ul>
      )
    }
    return <p key={`p-${index}`}>{renderInline(block.text, `p-${index}`)}</p>
  })
}

const ChatWidget = () => {
  const panelId = useId()
  const launcherRef = useRef(null)
  const panelRef = useRef(null)
  const inputRef = useRef(null)
  const closeRef = useRef(null)
  const endRef = useRef(null)
  const abortRef = useRef(null)
  const sendingRef = useRef(false)
  const mountedRef = useRef(true)
  const idRef = useRef(0)
  const focusedOnOpen = useRef(false)
  const followupActivatedRef = useRef(false)

  const [open, setOpen] = useState(false)
  const [models, setModels] = useState(null)
  const [model, setModel] = useState(null)
  const [messages, setMessages] = useState([])
  const [draft, setDraft] = useState('')
  const [notice, setNotice] = useState('')
  const [streaming, setStreaming] = useState(false)

  const nextId = () => {
    idRef.current += 1
    return idRef.current
  }

  const close = () => {
    setOpen(false)
    launcherRef.current?.focus()
  }

  const chooseModel = next => {
    setModel(next)
    if (!SHOW_MODEL_SWITCH) return
    try {
      sessionStorage.setItem(STORAGE_KEY, next)
    } catch {
      // Session storage can be blocked. The choice still applies for this view.
    }
  }

  useEffect(() => {
    if (!open || models !== null) return undefined
    if (USE_REMOTE_CHAT_API) {
      setModels(['default'])
      setModel('default')
      return undefined
    }
    const controller = new AbortController()
    let active = true

    fetch('/api/chat', { signal: controller.signal })
      .then(async response => {
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error('unavailable')
        return data
      })
      .then(data => {
        if (!active) return
        const list = Array.isArray(data.models)
          ? data.models.filter(
              item => item === 'openai' || item === 'deepseek' || item === 'default'
            )
          : []
        setModels(list)
        if (!SHOW_MODEL_SWITCH) {
          setModel(list.length ? 'default' : null)
          return
        }
        let stored = null
        try {
          stored = sessionStorage.getItem(STORAGE_KEY)
        } catch {
          stored = null
        }
        if (list.includes(stored)) chooseModel(stored)
        else if (list.includes(data.default)) chooseModel(data.default)
        else setModel(list[0] ?? null)
      })
      .catch(error => {
        if (!active || error.name === 'AbortError') return
        setModels([])
        setModel(null)
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [open, models])

  useEffect(() => {
    if (!open) {
      focusedOnOpen.current = false
      return undefined
    }

    const onKeyDown = event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        close()
      }
    }
    document.addEventListener('keydown', onKeyDown)

    return () => {
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  useEffect(() => {
    if (!open || !models || focusedOnOpen.current) return
    focusedOnOpen.current = true
    const target = models.length ? inputRef.current : closeRef.current
    target?.focus()
  }, [open, models])

  useEffect(() => {
    if (!open) {
      followupActivatedRef.current = false
      return
    }
    if (
      !shouldRefocusChatAfterFollowup({
        followupActivated: followupActivatedRef.current,
        streaming,
        dialogOpen: open,
      })
    ) {
      if (!streaming) followupActivatedRef.current = false
      return
    }
    followupActivatedRef.current = false
    const input = inputRef.current
    if (input && !input.disabled) {
      input.focus()
      return
    }
    panelRef.current?.focus()
  }, [open, streaming])

  useEffect(() => {
    if (!open) return
    endRef.current?.scrollIntoView({ block: 'nearest' })
  }, [open, messages, notice, streaming])

  useEffect(() => {
    return () => {
      mountedRef.current = false
      abortRef.current?.abort()
    }
  }, [])

  const patchMessage = (id, patch) => {
    setMessages(current =>
      current.map(message => (message.id === id ? { ...message, ...patch } : message))
    )
  }

  const failBeforeStream = (userId, assistantId, text, nextNotice) => {
    setMessages(current =>
      current.filter(message => message.id !== userId && message.id !== assistantId)
    )
    setDraft(text)
    setNotice(nextNotice)
  }

  const send = async (text, { fromFollowup = false } = {}) => {
    const trimmed = text.trim()
    if (!trimmed || sendingRef.current || !model) return
    if (fromFollowup) followupActivatedRef.current = true

    const userMessage = { id: nextId(), role: 'user', content: trimmed }
    const assistantMessage = { id: nextId(), role: 'assistant', content: '' }
    const history = [...messages, { role: 'user', content: trimmed }]
      .slice(-6)
      .map(({ role, content }) => ({ role, content }))

    sendingRef.current = true
    setStreaming(true)
    setNotice('')
    setDraft('')
    setMessages(current => [...current, userMessage, assistantMessage])

    const controller = new AbortController()
    abortRef.current = controller
    let received = false

    const handleHttpFailure = (status, data) => {
      if (status === 413) {
        failBeforeStream(
          userMessage.id,
          assistantMessage.id,
          trimmed,
          'That message is too long. Please shorten it.'
        )
      } else if (status === 429) {
        failBeforeStream(
          userMessage.id,
          assistantMessage.id,
          trimmed,
          'Too many questions right now. Please wait a minute and try again.'
        )
      } else if (status === 503 && data.error === 'model_unavailable') {
        const available = Array.isArray(data.models) ? data.models : []
        const next = available.find(item => item !== model) || available[0]
        if (next && next !== model) {
          chooseModel(next)
          if (available.length) setModels(available)
          failBeforeStream(
            userMessage.id,
            assistantMessage.id,
            trimmed,
            SHOW_MODEL_SWITCH
              ? `That model isn't available, switched to ${labelFor(next)}.`
              : 'Sorry, something went wrong. Please try again.'
          )
        } else {
          failBeforeStream(
            userMessage.id,
            assistantMessage.id,
            trimmed,
            'Sorry, something went wrong. Please try again.'
          )
        }
      } else {
        failBeforeStream(
          userMessage.id,
          assistantMessage.id,
          trimmed,
          'Sorry, something went wrong. Please try again.'
        )
      }
    }

    try {
      if (USE_REMOTE_CHAT_API) {
        const result = await completeRemoteChat({
          apiUrl: CHAT_API_URL,
          model,
          messages: history,
          page: typeof window !== 'undefined' ? window.location.pathname : '',
          signal: controller.signal,
          onUpdate: update => {
            received = received || Boolean(update.receivedText)
            patchMessage(assistantMessage.id, {
              content: update.text,
              sources: update.sources,
              followups: update.followups,
            })
          },
        })
        received = received || Boolean(result.receivedText)
        patchMessage(assistantMessage.id, {
          content: result.text,
          sources: result.usedFallback ? [] : result.sources,
          followups: result.usedFallback ? [] : result.followups,
          cutOff: Boolean(result.cutOff && result.text),
        })
        if (!result.text) {
          failBeforeStream(
            userMessage.id,
            assistantMessage.id,
            trimmed,
            'Sorry, something went wrong. Please try again.'
          )
        }
        return
      }

      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages: history }),
        signal: controller.signal,
      })

      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        if (response.status === 413) {
          failBeforeStream(
            userMessage.id,
            assistantMessage.id,
            trimmed,
            'That message is too long. Please shorten it.'
          )
        } else if (response.status === 429) {
          failBeforeStream(
            userMessage.id,
            assistantMessage.id,
            trimmed,
            'Too many questions right now. Please wait a minute and try again.'
          )
        } else if (response.status === 503 && data.error === 'model_unavailable') {
          const available = Array.isArray(data.models) ? data.models : []
          const next = available.find(item => item !== model) || available[0]
          if (next && next !== model) {
            chooseModel(next)
            if (available.length) setModels(available)
            failBeforeStream(
              userMessage.id,
              assistantMessage.id,
              trimmed,
              SHOW_MODEL_SWITCH
                ? `That model isn't available, switched to ${labelFor(next)}.`
                : 'Sorry, something went wrong. Please try again.'
            )
          } else {
            failBeforeStream(
              userMessage.id,
              assistantMessage.id,
              trimmed,
              'Sorry, something went wrong. Please try again.'
            )
          }
        } else {
          failBeforeStream(
            userMessage.id,
            assistantMessage.id,
            trimmed,
            'Sorry, something went wrong. Please try again.'
          )
        }
        return
      }

      if (!response.body) throw new Error('empty')
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let acc = ''

      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        acc += decoder.decode(value, { stream: true })
        received = acc.length > 0
        patchMessage(assistantMessage.id, { content: acc })
      }
      acc += decoder.decode()
      patchMessage(assistantMessage.id, { content: acc })
    } catch (error) {
      if (!mountedRef.current) return
      if (controller.signal.aborted || error?.name === 'AbortError') {
        setMessages(current =>
          current.filter(message => message.id !== assistantMessage.id || message.content)
        )
        return
      }
      if (error?.status) {
        handleHttpFailure(error.status, error.data || {})
        return
      }
      if (received) {
        patchMessage(assistantMessage.id, { cutOff: true })
        return
      }
      failBeforeStream(
        userMessage.id,
        assistantMessage.id,
        trimmed,
        'Sorry, something went wrong. Please try again.'
      )
    } finally {
      if (abortRef.current === controller) abortRef.current = null
      sendingRef.current = false
      if (mountedRef.current) setStreaming(false)
    }
  }

  const onInputKeyDown = event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      send(draft)
    }
  }

  const onPanelKeyDown = event => {
    if (event.key !== 'Tab' || !panelRef.current) return
    const focusable = panelRef.current.querySelectorAll(
      'button:not([disabled]), textarea:not([disabled]), a[href]'
    )
    if (!focusable.length) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  const unavailable = models !== null && models.length === 0
  const ready = models !== null && models.length > 0

  return (
    <div className="chat-widget">
      <button
        ref={launcherRef}
        type="button"
        className="chat-widget__launcher"
        aria-label="Open chat about Nero"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen(true)}
      >
        Ask AI
      </button>
      {open && (
        <div
          ref={panelRef}
          id={panelId}
          className="chat-widget__panel"
          role="dialog"
          aria-modal="true"
          aria-label="Chat about Nero"
          tabIndex={-1}
          onKeyDown={onPanelKeyDown}
        >
          <div className="chat-widget__header">
            <h2 className="chat-widget__title">Ask about Nero</h2>
            {SHOW_MODEL_SWITCH && models && models.length > 1 && (
              <div className="chat-widget__model" role="group" aria-label="Model">
                {models.map(item => (
                  <button
                    key={item}
                    type="button"
                    aria-pressed={item === model}
                    onClick={() => chooseModel(item)}
                    disabled={streaming}
                  >
                    {labelFor(item)}
                  </button>
                ))}
              </div>
            )}
            {SHOW_MODEL_SWITCH && models && models.length === 1 && (
              <span className="chat-widget__model-label">{labelFor(models[0])}</span>
            )}
            <button
              ref={closeRef}
              type="button"
              className="chat-widget__close"
              onClick={close}
              aria-label="Close"
            >
              <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                <path
                  d="M3.5 3.5l9 9M12.5 3.5l-9 9"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </div>

          <div className="chat-widget__messages" aria-live="polite">
            {models === null && <p className="chat-widget__status">Loading…</p>}
            {unavailable && (
              <p className="chat-widget__status">Chat is unavailable right now.</p>
            )}
            {ready && messages.length === 0 && (
              <div className="chat-widget__suggestions">
                {STARTERS.map(question => (
                  <button
                    key={question}
                    type="button"
                    className="chat-widget__suggestion"
                    onClick={() => send(question)}
                    disabled={streaming}
                  >
                    {question}
                  </button>
                ))}
              </div>
            )}
            {messages.map(message => (
              <div key={message.id} className="chat-widget__entry">
                <div
                  className={`chat-widget__bubble chat-widget__bubble--${message.role}`}
                >
                  {message.content ? (
                    <MessageBody text={message.content} />
                  ) : (
                    streaming && message.role === 'assistant' && '…'
                  )}
                </div>
                {message.cutOff && (
                  <p className="chat-widget__cutoff">The answer was cut off.</p>
                )}
                {message.role === 'assistant' &&
                  Array.isArray(message.sources) &&
                  message.sources.length > 0 && (
                    <ul className="chat-widget__sources" aria-label="Sources">
                      {message.sources.map((source, sourceIndex) => {
                        const href = source && source.url
                        const title = (source && source.title) || href
                        if (!isSafeHttpUrl(href) || !title) return null
                        const label = source.heading ? `${title}: ${source.heading}` : title
                        return (
                          <li key={`${message.id}-source-${sourceIndex}`}>
                            <a href={href} target="_blank" rel="noopener noreferrer">
                              {label}
                            </a>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                {message.role === 'assistant' &&
                  Array.isArray(message.followups) &&
                  message.followups.length > 0 &&
                  !streaming && (
                    <div
                      className="chat-widget__followups"
                      role="group"
                      aria-label="Follow-up questions"
                    >
                      {message.followups.slice(0, 3).map(question => (
                        <button
                          key={`${message.id}-${question}`}
                          type="button"
                          className="chat-widget__followup"
                          onClick={() => send(question, { fromFollowup: true })}
                          disabled={streaming}
                        >
                          {question}
                        </button>
                      ))}
                    </div>
                  )}
              </div>
            ))}
            <div ref={endRef} />
          </div>

          {notice && (
            <p className="chat-widget__notice" role="status">
              {notice}
            </p>
          )}

          {ready && (
            <form
              className="chat-widget__form"
              onSubmit={event => {
                event.preventDefault()
                send(draft)
              }}
            >
              <textarea
                ref={inputRef}
                className="chat-widget__input"
                rows={2}
                maxLength={800}
                value={draft}
                placeholder="Ask about Nero"
                aria-label="Message"
                autoComplete="off"
                disabled={streaming}
                onChange={event => setDraft(event.target.value)}
                onKeyDown={onInputKeyDown}
              />
              {streaming ? (
                <button
                  type="button"
                  className="chat-widget__stop"
                  onClick={() => abortRef.current?.abort()}
                >
                  Stop
                </button>
              ) : (
                <button
                  type="submit"
                  className="chat-widget__send"
                  disabled={!draft.trim()}
                >
                  Send
                </button>
              )}
            </form>
          )}
          <p className="chat-widget__disclaimer">
            AI answers can be wrong.
          </p>
        </div>
      )}
    </div>
  )
}

export default ChatWidget
