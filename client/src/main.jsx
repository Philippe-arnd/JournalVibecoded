// Headings font, bundled (no request to Google Fonts: privacy, and one less origin to reach).
import '@fontsource-variable/fraunces/opsz.css';
import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App.jsx'
import './index.css'
import { AuthProvider } from './contexts/AuthContext'
import { initOpenLens } from './openlens'
import ErrorBoundary from './components/ErrorBoundary.jsx'
import UpdateBanner from './components/UpdateBanner.jsx'

initOpenLens()

// A tab opened before a deploy asks for route chunks whose hashed names are gone: reload to
// pick up the new index.html. At most once a minute, so a real network outage cannot loop.
window.addEventListener('vite:preloadError', (event) => {
  try {
    const last = Number(sessionStorage.getItem('chunk_reload_at') || 0)
    if (Date.now() - last < 60_000) return
    sessionStorage.setItem('chunk_reload_at', String(Date.now()))
  } catch {
    return
  }
  event.preventDefault()
  window.location.reload()
})

// Register service worker
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(err => {
      console.log('ServiceWorker registration failed: ', err);
    });
  });
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
        <UpdateBanner />
      </BrowserRouter>
    </ErrorBoundary>
  </React.StrictMode>,
)