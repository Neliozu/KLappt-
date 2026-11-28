import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { mobilityApiPlugin } from './server/apiPlugin.js';

// Auto-reloads Vite server middleware when providers change (v21: honest taxi fare + mobility guarantee)
export default defineConfig({
  plugins: [react(), tailwindcss(), mobilityApiPlugin()],
  server: {
    host: true,
    port: 5173,
    allowedHosts: true,
  },
});
