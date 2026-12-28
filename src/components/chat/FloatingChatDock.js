import React, { useId } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useChat } from './ChatProvider'
import { dockPrompt, shouldShowDock } from '../../utils/chatUx'

export const SHELL_LAYOUT_ID = 'nero-chat-shell'

export function ArrowIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
      <path
        d="M8 13V3.5M3.75 7.5 8 3.25l4.25 4.25"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

const FloatingChatDock = () => {
  const chat = useChat()
  const panelId = useId()
  const visible = shouldShowDock({
    open: chat.open,
    pathname: chat.pageContext.pathname,
    heroVisible: chat.heroVisible,
  })
  const hasThread = chat.messages.length > 0
  const prompt = dockPrompt({
    pathname: chat.pageContext.pathname,
    pageKind: chat.pageContext.pageKind,
    hasThread,
    messageCount: chat.messages.length,
  })

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="chat-dock"
          className="chat-dock-anchor"
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 14 }}
          transition={{ type: 'spring', stiffness: 420, damping: 34 }}
        >
          <motion.button
            type="button"
            layoutId={SHELL_LAYOUT_ID}
            className="chat-dock"
            aria-label={hasThread ? 'Resume chat about Nero' : 'Open chat about Nero'}
            aria-expanded={false}
            aria-controls={panelId}
            onClick={event => chat.openChat({ trigger: event.currentTarget })}
            transition={{ type: 'spring', stiffness: 380, damping: 36 }}
          >
            <motion.span layout="position" className="chat-dock__inner">
              <span
                className={
                  'chat-orb' + (chat.streaming ? ' chat-orb--live' : '')
                }
                aria-hidden="true"
              />
              <span className="chat-dock__prompt">{prompt}</span>
              {chat.streaming && (
                <span className="chat-dock__live" aria-label="Answer in progress" />
              )}
              <span className="chat-keycap" aria-hidden="true">
                ⌘K
              </span>
              <span className="chat-arrow" aria-hidden="true">
                <ArrowIcon />
              </span>
            </motion.span>
          </motion.button>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export default FloatingChatDock
