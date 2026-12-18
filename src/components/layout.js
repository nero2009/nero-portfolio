import React from 'react'
import PropTypes from 'prop-types'
import { StaticQuery, graphql } from 'gatsby'

import Header from './header'
import Footer from './footer'
import ChatWidget from './chatWidget'
import './index.scss'

const Layout = ({ children, className = '' }) => {
  const shellClass = ['site', className].filter(Boolean).join(' ')

  return (
    <StaticQuery
      query={graphql`
        query SiteTitleQuery {
          site {
            siteMetadata {
              title
            }
          }
        }
      `}
      render={data => (
        <div className={shellClass}>
          <Header />
          <main>{children}</main>
          <Footer />
          <ChatWidget />
        </div>
      )}
    />
  )
}

Layout.propTypes = {
  children: PropTypes.node.isRequired,
  className: PropTypes.string,
}

export default Layout
