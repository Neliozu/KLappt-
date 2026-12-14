import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { mobilityApiPlugin } from './server/apiPlugin.js';

// Große Bibliotheken in eigene Dateien, damit sie bei App-Updates im Browser-Cache bleiben.
// Supabase wird NICHT vorab geladen (siehe src/lib/supabaseLazy.js).
function manualChunks(id) {
  if (!id.includes('node_modules')) return undefined;
  if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'vendor-react';
  if (id.includes('node_modules/leaflet/')) return 'vendor-leaflet';
  if (id.includes('node_modules/maplibre-gl/') || id.includes('node_modules/@maplibre/')) {
    return 'vendor-maplibre';
  }
  if (id.includes('node_modules/@supabase/')) return 'vendor-supabase';
  if (id.includes('node_modules/lucide-react/')) return 'vendor-icons';
  return undefined;
}

export default defineConfig({
  plugins: [react(), tailwindcss(), mobilityApiPlugin()],
  build: {
    rollupOptions: {
      output: { manualChunks },
    },
  },
  server: {
    host: true,
    port: 5173,
  },
});
