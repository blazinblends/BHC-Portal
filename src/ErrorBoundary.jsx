import React from 'react'
// keeps one broken page from blanking the whole portal, and shows what broke
export default class ErrorBoundary extends React.Component {
  constructor(p) { super(p); this.state = { err: null } }
  static getDerivedStateFromError(err) { return { err } }
  componentDidUpdate(prev) { if (prev.k !== this.props.k && this.state.err) this.setState({ err: null }) }
  render() {
    if (!this.state.err) return this.props.children
    return <div className="plcard" style={{ margin: 16 }}><div className="plcardhead"><div><h3>This page hit an error</h3><span className="small">The rest of the portal still works</span></div></div>
      <pre className="error small" style={{ whiteSpace: 'pre-wrap', padding: '8px 16px' }}>{String(this.state.err?.message || this.state.err)}{'\n'}{String(this.state.err?.stack || '').split('\n').slice(0, 4).join('\n')}</pre></div>
  }
}
