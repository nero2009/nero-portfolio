/**
 * Implement Gatsby's Browser APIs in this file.
 *
 * See: https://www.gatsbyjs.org/docs/browser-apis/
 */

import React from 'react'
import { renderMermaidDiagrams } from './src/utils/renderMermaid'
import ChatProvider, { PageContextBridge } from './src/components/chat/ChatProvider'

const scheduleMermaid = () => {
  // Wait a tick so Gatsby has swapped in the new page HTML.
  window.requestAnimationFrame(() => {
    renderMermaidDiagrams()
  })
}

export const onInitialClientRender = scheduleMermaid
export const onRouteUpdate = scheduleMermaid

// Mounted once above the router so chat state survives client-side navigation.
export const wrapRootElement = ({ element }) => <ChatProvider>{element}</ChatProvider>

export const wrapPageElement = ({ element, props }) => (
  <>
    <PageContextBridge location={props.location} />
    {element}
  </>
)
