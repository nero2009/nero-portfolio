import React, { useEffect, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import { useOptionalChat } from './ChatProvider'
import { ArrowIcon, SHELL_LAYOUT_ID } from './FloatingChatDock'
import { DEMO_QA } from '../../utils/chatUx'

const TYPE_MS = 42
const SUBMIT_MS = 350
const SHIMMER_MS = 450
const WORD_MS = 28
const HOLD_MS = 4500
const COLLAPSE_MS = 320
const REST_MS = 600

function useHydratedReducedMotion() {
  const motionPref = useReducedMotion()
  const [mounted, setMounted] = useState(false)
  useEffect(() => {
    setMounted(true)
  }, [])
  return { mounted, reduced: mounted && Boolean(motionPref) }
}

const HeroChatBar = () => {
  const chat = useOptionalChat()
  const { mounted, reduced } = useHydratedReducedMotion()
  const slotRef = useRef(null)
  const pausedRef = useRef(false)
  const hoveringRef = useRef(false)
  const focusWithinRef = useRef(false)
  const stoppedRef = useRef(false)
  const timersRef = useRef([])

  const [index, setIndex] = useState(0)
  const [typed, setTyped] = useState('')
  const [phase, setPhase] = useState('idle') // idle | typing | submit | shimmer | reveal | hold | collapse
  const [wordsShown, setWordsShown] = useState(0)
  const [pressed, setPressed] = useState(false)
  const [hovering, setHovering] = useState(false)

  const item = DEMO_QA[index % DEMO_QA.length]
  const words = item.answer.split(/\s+/)
  const open = Boolean(chat && chat.open)
  const setHeroVisible = chat && chat.setHeroVisible
  const setHeroSlotHeight = chat && chat.setHeroSlotHeight

  // Report visibility of the hero slot.
  useEffect(() => {
    if (!setHeroVisible || typeof window === 'undefined') return undefined
    const node = slotRef.current
    if (!node) return undefined
    setHeroVisible(true)
    if (typeof window.IntersectionObserver !== 'function') {
      return () => setHeroVisible(false)
    }
    const observer = new window.IntersectionObserver(
      entries => {
        const entry = entries[0]
        setHeroVisible(Boolean(entry && entry.isIntersecting))
      },
      { threshold: 0.2 }
    )
    observer.observe(node)
    return () => {
      observer.disconnect()
      setHeroVisible(false)
    }
  }, [setHeroVisible])

  // Demo choreography.
  useEffect(() => {
    if (!mounted || typeof window === 'undefined') return undefined
    if (reduced) {
      setTyped(DEMO_QA[0].question)
      setIndex(0)
      setWordsShown(DEMO_QA[0].answer.split(/\s+/).length)
      setPhase('hold')
      return undefined
    }
    stoppedRef.current = false
    let cancelled = false

    const wait = ms =>
      new Promise(resolve => {
        const start = () => {
          if (cancelled || stoppedRef.current) return resolve(false)
          if (pausedRef.current) {
            const id = window.setTimeout(start, 120)
            timersRef.current.push(id)
            return
          }
          const id = window.setTimeout(() => {
            if (cancelled || stoppedRef.current) return resolve(false)
            // Hover or keyboard focus that began mid-wait still holds the step.
            if (pausedRef.current) return start()
            resolve(true)
          }, ms)
          timersRef.current.push(id)
        }
        start()
      })

    const run = async () => {
      let i = 0
      while (!cancelled && !stoppedRef.current) {
        const current = DEMO_QA[i % DEMO_QA.length]
        setIndex(i % DEMO_QA.length)
        setTyped('')
        setWordsShown(0)
        setPhase('typing')
        for (let c = 1; c <= current.question.length; c += 1) {
          const jitter = Math.round((Math.random() - 0.5) * 24)
          if (!(await wait(TYPE_MS + jitter))) return
          setTyped(current.question.slice(0, c))
        }
        setPhase('submit')
        setPressed(true)
        if (!(await wait(160))) return
        setPressed(false)
        if (!(await wait(SUBMIT_MS - 160))) return
        setPhase('shimmer')
        if (!(await wait(SHIMMER_MS))) return
        setPhase('reveal')
        const total = current.answer.split(/\s+/).length
        for (let w = 1; w <= total; w += 1) {
          if (!(await wait(WORD_MS))) return
          setWordsShown(w)
        }
        setPhase('hold')
        if (!(await wait(HOLD_MS))) return
        setPhase('collapse')
        if (!(await wait(COLLAPSE_MS))) return
        setTyped('')
        setWordsShown(0)
        setPhase('idle')
        if (!(await wait(REST_MS))) return
        i += 1
      }
    }

    run()
    return () => {
      cancelled = true
      timersRef.current.forEach(id => window.clearTimeout(id))
      timersRef.current = []
    }
  }, [mounted, reduced, open])

  const stopDemo = () => {
    stoppedRef.current = true
  }

  const launch = (event, seed) => {
    if (!chat) return
    stopDemo()
    if (slotRef.current && setHeroSlotHeight) {
      setHeroSlotHeight(slotRef.current.getBoundingClientRect().height)
    }
    chat.openChat({ seed, trigger: event && event.currentTarget })
  }

  const expanded = phase === 'shimmer' || phase === 'reveal' || phase === 'hold'
  const showAnswer = phase === 'reveal' || phase === 'hold'
  const slotStyle =
    open && chat && chat.heroSlotHeight ? { minHeight: chat.heroSlotHeight } : undefined

  return (
    <div
      ref={slotRef}
      className={'hero-chat' + (open ? ' hero-chat--detached' : '')}
      style={slotStyle}
      onMouseEnter={() => {
        hoveringRef.current = true
        pausedRef.current = true
        setHovering(true)
      }}
      onMouseLeave={() => {
        hoveringRef.current = false
        pausedRef.current = focusWithinRef.current
        setHovering(false)
      }}
      onFocus={() => {
        focusWithinRef.current = true
        pausedRef.current = true
      }}
      onBlur={event => {
        if (event.currentTarget.contains(event.relatedTarget)) return
        focusWithinRef.current = false
        pausedRef.current = hoveringRef.current
      }}
    >
      {open ? (
        <div className="hero-chat__placeholder" aria-hidden="true">
          <span className="chat-orb chat-orb--muted" />
          <span>Chat is open</span>
        </div>
      ) : (
        <motion.div
          layoutId={SHELL_LAYOUT_ID}
          className={'hero-chat__card' + (hovering ? ' hero-chat__card--hover' : '')}
          transition={{ type: 'spring', stiffness: 380, damping: 36 }}
        >
          <div
            className="hero-chat__row"
            role="button"
            tabIndex={0}
            aria-label="Ask about Nero"
            onClick={event => launch(event)}
            onFocus={() => {}}
            onKeyDown={event => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                launch(event)
              } else if (event.key.length === 1 && !event.metaKey && !event.ctrlKey) {
                event.preventDefault()
                stopDemo()
                if (slotRef.current && setHeroSlotHeight) {
                  setHeroSlotHeight(slotRef.current.getBoundingClientRect().height)
                }
                chat && chat.openChat({ draft: event.key, trigger: event.currentTarget })
              }
            }}
          >
            <span className="chat-orb" aria-hidden="true" />
            <span className="hero-chat__text" aria-hidden="true">
              {typed || (phase === 'idle' ? '' : '')}
              {!typed && phase !== 'typing' && (
                <span className="hero-chat__placeholder-text">Ask about Nero...</span>
              )}
              {!reduced && (phase === 'typing' || phase === 'idle' || typed) && phase !== 'shimmer' && phase !== 'reveal' && phase !== 'hold' && phase !== 'submit' ? (
                <span className="hero-chat__caret" />
              ) : null}
              {phase === 'typing' || phase === 'idle' ? null : null}
            </span>
            <span className="chat-keycap" aria-hidden="true">
              ⌘K
            </span>
            <span
              className={'chat-arrow' + (pressed ? ' chat-arrow--pressed' : '')}
              aria-hidden="true"
            >
              <ArrowIcon />
            </span>
          </div>

          <motion.div
            className="hero-chat__preview"
            initial={false}
            animate={{
              height: expanded ? 'auto' : 0,
              opacity: expanded ? 1 : 0,
            }}
            transition={{ duration: reduced ? 0 : 0.32, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="hero-chat__preview-inner">
              {phase === 'shimmer' ? (
                <div className="hero-chat__skeleton" aria-hidden="true">
                  <span />
                  <span />
                </div>
              ) : (
                showAnswer && (
                  <>
                    <p className="hero-chat__answer">
                      {words.slice(0, wordsShown).map((word, wordIndex) => (
                        <motion.span
                          key={item.id + '-' + wordIndex}
                          initial={reduced ? false : { opacity: 0, y: 2 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.16 }}
                        >
                          {word}{' '}
                        </motion.span>
                      ))}
                    </p>
                    {wordsShown >= words.length && (
                      <motion.div
                        className="hero-chat__meta"
                        initial={reduced ? false : { opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={{ duration: 0.25 }}
                      >
                        <span className="hero-chat__sources">
                          {item.sources.map(source => (
                            <span key={source.url} className="hero-chat__source">
                              {source.title}
                            </span>
                          ))}
                        </span>
                        <button
                          type="button"
                          className="hero-chat__continue"
                          onClick={event => {
                            event.stopPropagation()
                            launch(event, item)
                          }}
                        >
                          Continue this →
                        </button>
                      </motion.div>
                    )}
                  </>
                )
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </div>
  )
}

export default HeroChatBar
