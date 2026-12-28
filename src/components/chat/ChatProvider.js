import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { MotionConfig } from 'motion/react'
import {
  completeRemoteChat,
  shouldRefocusChatAfterFollowup,
  usesRemoteChatApi,
} from '../../utils/chatApi'
import {
  POSITION_STORAGE_KEY,
  clampWindowPosition,
  defaultWindowPosition,
  derivePageContext,
  parseStoredPosition,
  serializePosition,
  snapWindowPosition,
  windowSize,
} from '../../utils/chatUx'
import FloatingChatDock from './FloatingChatDock'
import FloatingChatWindow from './FloatingChatWindow'

const CHAT_API_URL = process.env.GATSBY_CHAT_API_URL || ''
const USE_REMOTE_CHAT_API = usesRemoteChatApi(CHAT_API_URL)

const MODEL_STORAGE_KEY = 'nero-chat-model'
export const SHOW_MODEL_SWITCH = false
export const MODEL_LABELS = {
  openai: 'OpenAI',
  deepseek: 'DeepSeek',
}

const ChatContext = createContext(null)

export function useChat() {
  const value = useContext(ChatContext)
  if (!value) {
    throw new Error('useChat must be used inside ChatProvider')
  }
  return value
}

export function useOptionalChat() {
  return useContext(ChatContext)
}

// Launchers that can take focus back after the chat closes, in priority order.
const LAUNCHER_SELECTOR = '.chat-dock, .hero-chat__row'

function isFocusableLauncher(node) {
  if (!node || typeof node.focus !== 'function' || typeof document === 'undefined') return false
  if (node === document.body || node === document.documentElement) return false
  if (!document.contains(node)) return false
  if (node.disabled) return false
  const rect = node.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0
}

function findVisibleLauncher() {
  if (typeof document === 'undefined') return null
  // querySelectorAll returns document order, so check the dock explicitly first.
  for (const selector of LAUNCHER_SELECTOR.split(', ')) {
    const node = document.querySelector(selector)
    if (isFocusableLauncher(node)) return node
  }
  return null
}

function readSession(key) {
  if (typeof window === 'undefined') return null
  try {
    return window.sessionStorage.getItem(key)
  } catch {
    return null
  }
}

function writeSession(key, value) {
  if (typeof window === 'undefined') return
  try {
    if (value == null) window.sessionStorage.removeItem(key)
    else window.sessionStorage.setItem(key, value)
  } catch {
    // Session storage can be blocked. State still applies for this view.
  }
}

export function ChatProvider({ children }) {
  const idRef = useRef(0)
  const abortRef = useRef(null)
  const sendingRef = useRef(false)
  const mountedRef = useRef(true)
  const pageRef = useRef(derivePageContext({ pathname: '/' }))
  const returnFocusRef = useRef(null)
  const inputRef = useRef(null)
  const panelRef = useRef(null)
  const followupActivatedRef = useRef(false)

  const [open, setOpen] = useState(false)
  const [models, setModels] = useState(null)
  const [model, setModel] = useState(null)
  const [messages, setMessages] = useState([])
  const [draft, setDraft] = useState('')
  const [notice, setNotice] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [heroVisible, setHeroVisible] = useState(true)
  const [heroSlotHeight, setHeroSlotHeight] = useState(null)
  const [pageContext, setPageContext] = useState(() => derivePageContext({ pathname: '/' }))
  const [position, setPositionState] = useState(null)
  const [viewport, setViewport] = useState({ width: 1280, height: 800 })
  const [hydrated, setHydrated] = useState(false)

  const nextId = () => {
    idRef.current += 1
    return idRef.current
  }

  const updatePageContext = useCallback(next => {
    const derived = derivePageContext(next || {})
    pageRef.current = derived
    setPageContext(current =>
      current.pathname === derived.pathname &&
      current.pageTitle === derived.pageTitle &&
      current.pageKind === derived.pageKind
        ? current
        : derived
    )
  }, [])

  const chooseModel = useCallback(next => {
    setModel(next)
    if (!SHOW_MODEL_SWITCH) return
    writeSession(MODEL_STORAGE_KEY, next)
  }, [])

  const openChat = useCallback((options = {}) => {
    const { seed, draft: nextDraft, trigger } = options
    if (trigger && typeof trigger.focus === 'function') returnFocusRef.current = trigger
    else if (typeof document !== 'undefined' && document.activeElement) {
      returnFocusRef.current = document.activeElement
    }
    if (seed && seed.question && seed.answer) {
      setMessages(current => {
        if (sendingRef.current) return current
        const alreadySeeded = current.some(
          message => message.seedId && message.seedId === seed.id
        )
        if (alreadySeeded) return current
        idRef.current += 1
        const userId = idRef.current
        idRef.current += 1
        const assistantId = idRef.current
        return [
          ...current,
          { id: userId, role: 'user', content: seed.question, seedId: seed.id },
          {
            id: assistantId,
            role: 'assistant',
            content: seed.answer,
            sources: Array.isArray(seed.sources)
              ? seed.sources.map(source => ({
                  title: source.title,
                  url:
                    source.url && source.url.startsWith('/')
                      ? 'https://finallynero.dev' + source.url
                      : source.url,
                }))
              : [],
            followups: [],
            seeded: true,
          },
        ]
      })
    }
    if (typeof nextDraft === 'string' && nextDraft) {
      setDraft(current => current || nextDraft)
    }
    setOpen(true)
  }, [])

  const closeChat = useCallback(() => {
    setOpen(false)
    const target = returnFocusRef.current
    returnFocusRef.current = null
    if (typeof window === 'undefined') return
    // The launcher that opened the chat (dock button or hero bar) unmounts while
    // the chat is open and remounts after close, possibly after the exit
    // animation. Retry for a short while until a focus target is back in the DOM.
    const started = window.performance.now()
    const restore = () => {
      if (!mountedRef.current) return
      if (isFocusableLauncher(target)) {
        target.focus({ preventScroll: true })
        return
      }
      const launcher = findVisibleLauncher()
      if (launcher) {
        launcher.focus({ preventScroll: true })
        return
      }
      if (window.performance.now() - started < 1200) {
        window.requestAnimationFrame(restore)
      }
    }
    window.requestAnimationFrame(restore)
  }, [])

  const toggleChat = useCallback(
    options => {
      if (open) closeChat()
      else openChat(options)
    },
    [open, closeChat, openChat]
  )

  const clearChat = useCallback(() => {
    if (abortRef.current) abortRef.current.abort()
    setMessages([])
    setNotice('')
    setDraft('')
  }, [])

  const stopStreaming = useCallback(() => {
    if (abortRef.current) abortRef.current.abort()
  }, [])

  const setPosition = useCallback(next => {
    setPositionState(next)
    writeSession(POSITION_STORAGE_KEY, serializePosition(next))
  }, [])

  // Viewport tracking + stored position restore (client only).
  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    mountedRef.current = true
    const readViewport = () => ({
      width: window.innerWidth,
      height: window.innerHeight,
    })
    const initial = readViewport()
    setViewport(initial)
    const stored = parseStoredPosition(readSession(POSITION_STORAGE_KEY))
    const size = windowSize(initial.width, initial.height)
    if (stored) {
      setPositionState(
        clampWindowPosition({ ...stored, ...size, viewportWidth: initial.width, viewportHeight: initial.height })
      )
    }
    setHydrated(true)

    const onResize = () => {
      const next = readViewport()
      setViewport(next)
      setPositionState(current => {
        if (!current) return current
        const nextSize = windowSize(next.width, next.height)
        return clampWindowPosition({
          ...current,
          ...nextSize,
          viewportWidth: next.width,
          viewportHeight: next.height,
        })
      })
    }
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      mountedRef.current = false
      if (abortRef.current) abortRef.current.abort()
    }
  }, [])

  // Cmd/Ctrl+K opens the chat from anywhere.
  useEffect(() => {
    if (typeof document === 'undefined') return undefined
    const onKeyDown = event => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && String(event.key).toLowerCase() === 'k') {
        event.preventDefault()
        setOpen(current => {
          if (current) {
            if (inputRef.current) inputRef.current.focus({ preventScroll: true })
            return true
          }
          const active = document.activeElement
          returnFocusRef.current =
            active && active !== document.body && typeof active.focus === 'function' ? active : null
          return true
        })
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  // Load available models the first time the chat opens.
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
        const stored = readSession(MODEL_STORAGE_KEY)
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
  }, [open, models, chooseModel])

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
    const trimmed = String(text || '').trim()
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
              ? "That model isn't available, switched to " + (MODEL_LABELS[next] || next) + '.'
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
          page: pageRef.current.pathname || '',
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
        handleHttpFailure(response.status, data)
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
      if (controller.signal.aborted || (error && error.name === 'AbortError')) {
        setMessages(current =>
          current.filter(message => message.id !== assistantMessage.id || message.content)
        )
        return
      }
      if (error && error.status) {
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

  const size = windowSize(viewport.width, viewport.height)
  const resolvedPosition =
    position ||
    defaultWindowPosition({
      viewportWidth: viewport.width,
      viewportHeight: viewport.height,
      ...size,
    })

  const settlePosition = useCallback(
    (candidate, velocity = {}) => {
      const nextSize = windowSize(viewport.width, viewport.height)
      const settled = snapWindowPosition({
        x: candidate.x,
        y: candidate.y,
        ...nextSize,
        viewportWidth: viewport.width,
        viewportHeight: viewport.height,
      })
      setPosition(settled)
      return settled
    },
    [viewport, setPosition]
  )

  const value = useMemo(
    () => ({
      open,
      openChat,
      closeChat,
      toggleChat,
      clearChat,
      stopStreaming,
      models,
      model,
      chooseModel,
      messages,
      draft,
      setDraft,
      notice,
      streaming,
      send,
      heroVisible,
      setHeroVisible,
      heroSlotHeight,
      setHeroSlotHeight,
      pageContext,
      updatePageContext,
      viewport,
      hydrated,
      size,
      position: resolvedPosition,
      hasCustomPosition: Boolean(position),
      setPosition,
      settlePosition,
      inputRef,
      panelRef,
      followupActivatedRef,
      shouldRefocusChatAfterFollowup,
    }),
    // send is recreated each render but reads refs/state safely; include messages so history is fresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      open,
      openChat,
      closeChat,
      toggleChat,
      clearChat,
      stopStreaming,
      models,
      model,
      chooseModel,
      messages,
      draft,
      notice,
      streaming,
      heroVisible,
      heroSlotHeight,
      pageContext,
      updatePageContext,
      viewport,
      hydrated,
      position,
      setPosition,
      settlePosition,
    ]
  )

  return (
    <ChatContext.Provider value={value}>
      <MotionConfig reducedMotion="user">
        {children}
        <FloatingChatDock />
        <FloatingChatWindow />
      </MotionConfig>
    </ChatContext.Provider>
  )
}

export function PageContextBridge({ location }) {
  const chat = useOptionalChat()
  const update = chat && chat.updatePageContext
  const pathname = location && location.pathname

  useEffect(() => {
    if (!update) return undefined
    const read = () =>
      update({
        pathname:
          pathname || (typeof window !== 'undefined' ? window.location.pathname : '/'),
        documentTitle: typeof document !== 'undefined' ? document.title : '',
      })
    read()
    // Gatsby's Head API sets document.title after the route update commits.
    if (typeof window === 'undefined') return undefined
    const frame = window.requestAnimationFrame(read)
    const timer = window.setTimeout(read, 120)
    return () => {
      window.cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
  }, [update, pathname])

  return null
}

export default ChatProvider
