import React, { useEffect, useId, useRef, useState } from 'react'
import { AnimatePresence, motion, useDragControls, useReducedMotion } from 'motion/react'
import { isSafeHttpUrl } from '../../utils/chatApi'
import { contextChipLabel, isMobileViewport } from '../../utils/chatUx'
import { MODEL_LABELS, SHOW_MODEL_SWITCH, useChat } from './ChatProvider'
import { MessageBody, SourceLink } from './chatMarkdown'
import { SHELL_LAYOUT_ID } from './FloatingChatDock'

const STARTERS = [
  'What does Nero work on?',
  'What has Nero written about AI?',
  'Which projects has Nero built?',
]

function labelFor(model) {
  return MODEL_LABELS[model] || model
}

const FloatingChatWindow = () => {
  const chat = useChat()
  const panelId = useId()
  const dragControls = useDragControls()
  const reduceMotion = useReducedMotion()
  const closeRef = useRef(null)
  const endRef = useRef(null)
  const focusedOnOpen = useRef(false)
  const [dragging, setDragging] = useState(false)

  const {
    open,
    models,
    model,
    messages,
    draft,
    notice,
    streaming,
    inputRef,
    panelRef,
    followupActivatedRef,
  } = chat

  const mobile = chat.hydrated && isMobileViewport(chat.viewport.width)
  const { width, height } = chat.size

  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined
    const onKeyDown = event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        chat.closeChat()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open, chat.closeChat])

  useEffect(() => {
    if (!open) {
      focusedOnOpen.current = false
      return undefined
    }
    if (!models || focusedOnOpen.current) return undefined
    focusedOnOpen.current = true
    const timer = window.setTimeout(() => {
      const target = models.length ? inputRef.current : closeRef.current
      if (target) target.focus({ preventScroll: true })
    }, 260)
    return () => window.clearTimeout(timer)
  }, [open, models, inputRef])

  useEffect(() => {
    if (!open) {
      followupActivatedRef.current = false
      return
    }
    if (
      !chat.shouldRefocusChatAfterFollowup({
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
    if (panelRef.current) panelRef.current.focus()
  }, [open, streaming])

  useEffect(() => {
    if (!open) return
    if (endRef.current) endRef.current.scrollIntoView({ block: 'nearest' })
  }, [open, messages, notice, streaming])

  const onInputKeyDown = event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      chat.send(draft)
    }
  }

  const onPanelKeyDown = event => {
    // Only the mobile sheet is modal. On desktop the panel is non-modal, so Tab
    // moves on to the page naturally.
    if (!mobile || event.key !== 'Tab' || !panelRef.current) return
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

  const onHeaderPointerDown = event => {
    if (mobile) return
    if (event.target && event.target.closest && event.target.closest('button, a')) return
    dragControls.start(event)
  }

  const onDragEnd = (event, info) => {
    setDragging(false)
    if (mobile) {
      // A swipe past either threshold dismisses. Otherwise dragSnapToOrigin
      // springs the sheet back to its resting position.
      if (info.offset.y > 90 || info.velocity.y > 600) chat.closeChat()
      return
    }
    const current = {
      x: chat.position.x + info.offset.x,
      y: chat.position.y + info.offset.y,
    }
    // Light inertia: project a little way along the release velocity.
    const projected = {
      x: current.x + info.velocity.x * 0.08,
      y: current.y + info.velocity.y * 0.08,
    }
    chat.settlePosition(projected, info.velocity)
  }

  const unavailable = models !== null && models.length === 0
  const ready = models !== null && models.length > 0

  const desktopStyle = {
    width,
    height,
  }

  const spring = reduceMotion
    ? { duration: 0 }
    : { type: 'spring', stiffness: 380, damping: 36, mass: 0.9 }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="chat-window"
          ref={panelRef}
          id={panelId}
          layoutId={SHELL_LAYOUT_ID}
          className={
            'chat-window' +
            (mobile ? ' chat-window--sheet' : '') +
            (dragging ? ' chat-window--dragging' : '')
          }
          role="dialog"
          aria-modal={mobile ? 'true' : 'false'}
          aria-label="Chat about Nero"
          tabIndex={-1}
          onKeyDown={onPanelKeyDown}
          drag={mobile ? 'y' : true}
          dragListener={false}
          dragControls={dragControls}
          dragMomentum={false}
          dragSnapToOrigin={mobile}
          dragElastic={mobile ? 0.05 : 0.06}
          dragConstraints={
            mobile
              ? { top: 0, bottom: 320 }
              : {
                  left: 16,
                  right: Math.max(16, chat.viewport.width - width - 16),
                  top: 16,
                  bottom: Math.max(16, chat.viewport.height - height - 16),
                }
          }
          onDragStart={() => setDragging(true)}
          onDragEnd={onDragEnd}
          initial={mobile ? { y: 40, opacity: 0.6 } : false}
          animate={
            mobile
              ? { y: 0, opacity: 1, x: 0 }
              : {
                  x: chat.position.x,
                  y: chat.position.y,
                  opacity: 1,
                  scale: dragging ? 1.015 : 1,
                }
          }
          exit={mobile ? { y: 60, opacity: 0 } : { opacity: 0, scale: 0.98 }}
          transition={spring}
          style={mobile ? undefined : desktopStyle}
        >
          <motion.div
            className="chat-window__header"
            onPointerDown={event => {
              if (mobile) dragControls.start(event)
              else onHeaderPointerDown(event)
            }}
          >
            <span className="chat-window__grip" aria-hidden="true" />
            <div className="chat-window__heading">
              <h2 className="chat-window__title">Ask about Nero</h2>
              <span className="chat-window__context" title={contextChipLabel(chat.pageContext)}>
                {contextChipLabel(chat.pageContext)}
              </span>
            </div>
            {SHOW_MODEL_SWITCH && models && models.length > 1 && (
              <div className="chat-widget__model" role="group" aria-label="Model">
                {models.map(item => (
                  <button
                    key={item}
                    type="button"
                    aria-pressed={item === model}
                    onClick={() => chat.chooseModel(item)}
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
            {messages.length > 0 && (
              <button
                type="button"
                className="chat-window__icon-button"
                onClick={chat.clearChat}
                aria-label="New chat"
                title="New chat"
              >
                <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
                  <path
                    d="M3 8a5 5 0 1 0 1.6-3.7M3 3v2.6h2.6"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            )}
            <button
              ref={closeRef}
              type="button"
              className="chat-window__icon-button"
              onClick={chat.closeChat}
              aria-label="Minimize chat"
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
          </motion.div>

          <motion.div
            className="chat-window__body"
            initial={reduceMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: reduceMotion ? 0 : 0.12, duration: 0.18 }}
          >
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
                      onClick={() => chat.send(question)}
                      disabled={streaming}
                    >
                      {question}
                    </button>
                  ))}
                </div>
              )}
              {messages.map(message => (
                <div key={message.id} className="chat-widget__entry">
                  <div className={'chat-widget__bubble chat-widget__bubble--' + message.role}>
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
                          const label = source.heading ? title + ': ' + source.heading : title
                          return (
                            <li key={message.id + '-source-' + sourceIndex}>
                              <SourceLink href={href}>{label}</SourceLink>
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
                            key={message.id + '-' + question}
                            type="button"
                            className="chat-widget__followup"
                            onClick={() => chat.send(question, { fromFollowup: true })}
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
                  chat.send(draft)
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
                  onChange={event => chat.setDraft(event.target.value)}
                  onKeyDown={onInputKeyDown}
                />
                {streaming ? (
                  <button
                    type="button"
                    className="chat-widget__stop"
                    onClick={chat.stopStreaming}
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
            <p className="chat-widget__disclaimer">AI answers can be wrong.</p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export default FloatingChatWindow
