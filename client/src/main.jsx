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

initOpenLens()

// A tab opened before a deploy asks for route chunks whose hashed names are gone: reload once
// to pick up the new index.html (the flag stops a reload loop if the network is really down).
window.addEventListener('vite:preloadError', () => {
  try {
    if (sessionStorage.getItem('chunk_reload')) return
    sessionStorage.setItem('chunk_reload', '1')
  } catch {
    return
  }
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
      </BrowserRouter>
    </ErrorBoundary>
  </React.StrictMode>,
)