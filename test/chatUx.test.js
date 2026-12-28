const assert = require('node:assert/strict')
const test = require('node:test')

const ux = require('../src/utils/chatUx')

const desktop = { viewportWidth: 1280, viewportHeight: 800, width: 390, height: 560 }

test('window position is clamped inside the 16px safe margin', () => {
  assert.deepEqual(ux.clampWindowPosition({ x: -50, y: -10, ...desktop }), { x: 16, y: 16 })
  assert.deepEqual(ux.clampWindowPosition({ x: 5000, y: 5000, ...desktop }), {
    x: 1280 - 390 - 16,
    y: 800 - 560 - 16,
  })
  assert.deepEqual(ux.clampWindowPosition({ x: 300, y: 120, ...desktop }), { x: 300, y: 120 })
})

test('clamping copes with a viewport smaller than the window', () => {
  const tiny = { viewportWidth: 360, viewportHeight: 500, width: 390, height: 560 }
  assert.deepEqual(ux.clampWindowPosition({ x: 200, y: 200, ...tiny }), { x: 16, y: 16 })
  const size = ux.windowSize(700, 500)
  assert.equal(size.width, 390)
  assert.equal(size.height, 500 - 32)
})

test('default position sits at the bottom right', () => {
  assert.deepEqual(ux.defaultWindowPosition(desktop), { x: 1280 - 390 - 24, y: 800 - 560 - 24 })
})

test('release within 24px of an edge snaps to the 16px margin', () => {
  assert.deepEqual(ux.snapWindowPosition({ x: 16 + 24, y: 120, ...desktop }), { x: 16, y: 120 })
  assert.deepEqual(ux.snapWindowPosition({ x: 16 + 25, y: 120, ...desktop }), { x: 41, y: 120 })
  const rightEdge = 1280 - 390 - 16
  const bottomEdge = 800 - 560 - 16
  assert.deepEqual(ux.snapWindowPosition({ x: rightEdge - 24, y: bottomEdge - 10, ...desktop }), {
    x: rightEdge,
    y: bottomEdge,
  })
  assert.deepEqual(ux.snapWindowPosition({ x: rightEdge - 25, y: 100, ...desktop }), {
    x: rightEdge - 25,
    y: 100,
  })
  // Out-of-bounds releases are clamped first, then snap.
  assert.deepEqual(ux.snapWindowPosition({ x: -400, y: 4000, ...desktop }), {
    x: 16,
    y: bottomEdge,
  })
})

test('stored positions round-trip and bad values are ignored', () => {
  assert.equal(ux.serializePosition({ x: 10.4, y: 20.6 }), '{"x":10,"y":21}')
  assert.deepEqual(ux.parseStoredPosition('{"x":10,"y":21}'), { x: 10, y: 21 })
  assert.equal(ux.parseStoredPosition('nope'), null)
  assert.equal(ux.parseStoredPosition('{"x":"a","y":1}'), null)
  assert.equal(ux.serializePosition(null), null)
})

test('page kind is derived from the pathname', () => {
  assert.equal(ux.pageKindFromPath('/'), 'home')
  assert.equal(ux.pageKindFromPath('/about/'), 'about')
  assert.equal(ux.pageKindFromPath('/work'), 'work')
  assert.equal(ux.pageKindFromPath('/blogs/'), 'listing')
  assert.equal(ux.pageKindFromPath('/tags/ai/'), 'listing')
  assert.equal(ux.pageKindFromPath('/inference-engineering/'), 'article')
  assert.equal(ux.pageKindFromPath('/404/'), 'other')
})

test('page context prefers the cleaned document title and falls back to the path', () => {
  assert.deepEqual(
    ux.derivePageContext({ pathname: '/work/', documentTitle: 'Work | Oghenero Adaware' }),
    { pathname: '/work/', pageKind: 'work', pageTitle: 'Work' }
  )
  assert.deepEqual(
    ux.derivePageContext({
      pathname: '/inference-engineering/',
      documentTitle: 'Introduction to Inference Engineering | Oghenero Adaware',
    }),
    {
      pathname: '/inference-engineering/',
      pageKind: 'article',
      pageTitle: 'Introduction to Inference Engineering',
    }
  )
  assert.deepEqual(ux.derivePageContext({ pathname: '/customer-support-ai-case-study/' }), {
    pathname: '/customer-support-ai-case-study/',
    pageKind: 'article',
    pageTitle: 'Customer support ai case study',
  })
  assert.equal(ux.derivePageContext({ pathname: '/' }).pageTitle, 'Home')
  assert.equal(
    ux.derivePageContext({
      pathname: '/',
      documentTitle: 'Oghenero Adaware - Software Engineer | Full Stack Developer',
    }).pageTitle,
    'Home'
  )
  assert.equal(
    ux.derivePageContext({
      pathname: '/about/',
      documentTitle: 'About Oghenero Adaware | Software Engineer Profile',
    }).pageTitle,
    'About'
  )
  assert.equal(ux.derivePageContext({}).pathname, '/')
  assert.equal(ux.contextChipLabel({ pageTitle: 'About' }), 'Viewing: About')
})

test('dock prompt is page-aware and shows resume text for a minimized thread', () => {
  assert.equal(ux.dockPrompt({ pathname: '/inference-engineering/' }), 'Ask about this post...')
  assert.equal(ux.dockPrompt({ pathname: '/work/' }), "Ask about Nero's projects...")
  assert.equal(ux.dockPrompt({ pathname: '/about/' }), "Ask about Nero's background...")
  assert.equal(ux.dockPrompt({ pathname: '/' }), 'Ask about Nero...')
  assert.equal(ux.dockPrompt({ pathname: '/blogs/' }), 'Ask about Nero...')
  assert.equal(
    ux.dockPrompt({ pathname: '/about/', hasThread: true, messageCount: 4 }),
    'Resume chat · 4 messages'
  )
  assert.equal(
    ux.dockPrompt({ pathname: '/about/', hasThread: true, messageCount: 1 }),
    'Resume chat · 1 message'
  )
  assert.equal(ux.dockPrompt({ pathname: '/about/', hasThread: true, messageCount: 0 }), "Ask about Nero's background...")
})

test('dock hides while the chat is open or while the homepage hero is visible', () => {
  assert.equal(ux.shouldShowDock({ open: true, pathname: '/about/', heroVisible: false }), false)
  assert.equal(ux.shouldShowDock({ open: false, pathname: '/', heroVisible: true }), false)
  assert.equal(ux.shouldShowDock({ open: false, pathname: '/', heroVisible: false }), true)
  assert.equal(ux.shouldShowDock({ open: false, pathname: '/work/', heroVisible: true }), true)
})

test('demo Q&A data is valid, starts with the skills question, and links internally', () => {
  assert.equal(ux.DEMO_QA.length, 3)
  assert.equal(ux.DEMO_QA[0].question, "What are Nero's primary skills?")
  assert.equal(ux.DEMO_QA[1].question, 'How did Nero build this AI chat?')
  assert.equal(ux.DEMO_QA[2].question, 'What has Nero written about recently?')
  for (const item of ux.DEMO_QA) {
    assert.equal(ux.isValidDemoItem(item), true, item.question)
    assert.ok(item.answer.split(/\s+/).length <= 32, 'answer stays short enough for the preview')
  }
  assert.equal(ux.isValidDemoItem({ question: 'x', answer: 'y', sources: [] }), false)
  assert.deepEqual(ux.DEMO_QA[0].sources, [{ title: 'Profile', url: '/' }])
  for (const item of ux.DEMO_QA) {
    for (const source of item.sources) {
      assert.ok(!/^\/about\/?$/.test(source.url), 'demo sources must not link to the removed About page')
    }
  }
  assert.equal(
    ux.isValidDemoItem({ question: 'x', answer: 'y', sources: [{ title: 'a', url: 'https://example.com' }] }),
    false
  )
})

test('internal links are recognised for finallynero.dev and relative paths only', () => {
  assert.equal(ux.internalPathFromHref('/about/'), '/about/')
  assert.equal(ux.internalPathFromHref('https://finallynero.dev/work/?a=1#b'), '/work/?a=1#b')
  assert.equal(ux.internalPathFromHref('https://www.finallynero.dev/blogs/'), '/blogs/')
  assert.equal(ux.internalPathFromHref('https://github.com/nero2009'), null)
  assert.equal(ux.internalPathFromHref('//finallynero.dev/x'), null)
  assert.equal(ux.internalPathFromHref('javascript:alert(1)'), null)
})

test('backslash and control-character open redirects are not treated as internal paths', () => {
  const base = 'https://finallynero.dev/'
  const attacks = [
    '/\\evil.com',
    '//evil.com',
    '/\\\\evil.com',
    '\\\\evil.com',
    '/\\/evil.com',
    '/\t/evil.com',
    '/\n/evil.com',
    '/\r\\evil.com',
    '/about/\\..\\evil',
    'https://finallynero.dev/\\evil.com',
    'https://finallynero.dev//evil.com',
    'https://www.finallynero.dev/\\\\evil.com',
  ]
  for (const href of attacks) {
    assert.equal(ux.internalPathFromHref(href), null, JSON.stringify(href))
  }
  // Sanity: the plain-path attacks really would leave the site if resolved by the browser.
  for (const href of attacks.slice(0, 8)) {
    assert.notEqual(new URL(href, base).origin, 'https://finallynero.dev', JSON.stringify(href))
  }
  // Normal internal links still pass.
  assert.equal(ux.internalPathFromHref('/about/'), '/about/')
  assert.equal(ux.internalPathFromHref('/'), '/')
  assert.equal(ux.internalPathFromHref('https://finallynero.dev/work/?a=1#b'), '/work/?a=1#b')
})
