import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
// Release tag for OpenLens: the commit when Coolify provides it, else the build time.
const release = (process.env.SOURCE_COMMIT || '').slice(0, 7) || new Date().toISOString().slice(0, 16)

export default defineConfig({
  plugins: [react()],
  define: { __APP_RELEASE__: JSON.stringify(release) },
  // Source maps for OpenLens (errors show the original file and line). 'hidden'
  // leaves no sourceMappingURL in the bundles; the Dockerfile moves the maps out
  // of dist so nginx never serves them, and openlens-sourcemaps.sh uploads them.
  build: { sourcemap: 'hidden' },
})
