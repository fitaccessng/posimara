import { Component, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/poppins/latin-400.css'
import '@fontsource/poppins/latin-500.css'
import '@fontsource/poppins/latin-600.css'
import '@fontsource/poppins/latin-700.css'
import '@fontsource/poppins/latin-800.css'
import './index.css'
import App from './App.jsx'

class AppErrorBoundary extends Component {
  state = { hasError: false }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  componentDidCatch(error, info) {
    console.error('POS.IMARA failed to render:', error, info.componentStack)
  }

  render() {
    if (this.state.hasError) {
      return (
        <main role="alert" style={{ minHeight: '100vh', display: 'grid', placeContent: 'center', padding: 24, textAlign: 'center', color: '#17211b', background: '#f5f7f4', fontFamily: 'system-ui, sans-serif' }}>
          <h1>We could not load your workspace</h1>
          <p>Please check your connection and reload the page.</p>
          <button type="button" onClick={() => window.location.reload()} style={{ justifySelf: 'center', padding: '12px 20px', border: 0, borderRadius: 8, color: '#fff', background: '#16803c', font: 'inherit', cursor: 'pointer' }}>
            Reload page
          </button>
        </main>
      )
    }

    return this.props.children
  }
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>,
)

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/service-worker.js')
      .catch((error) => console.error('POS.IMARA offline shell registration failed:', error));
  });
}
