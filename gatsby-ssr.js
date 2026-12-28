/**
 * Implement Gatsby's SSR (Server Side Rendering) APIs in this file.
 *
 * See: https://www.gatsbyjs.org/docs/ssr-apis/
 */

import React from 'react'
import ChatProvider, { PageContextBridge } from './src/components/chat/ChatProvider'

export const wrapRootElement = ({ element }) => <ChatProvider>{element}</ChatProvider>

export const wrapPageElement = ({ element, props }) => (
  <>
    <PageContextBridge location={props.location} />
    {element}
  </>
)
