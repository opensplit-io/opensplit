import { hostname } from 'node:os';
import { cloudflare } from '@cloudflare/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const machine = hostname();
const server = {
  // Loopback only: Bridge's tunnels and the tailnet deliver to 127.0.0.1.
  host: '127.0.0.1',
  port: 5173,
  // Fail instead of moving to another port, so the declared port stays true.
  strictPort: true,
  allowedHosts: [machine, machine.replace(/\.local$/, ''), '.ts.net', 'localhost'],
};

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    // Runs the API Worker (apps/api) inside Vite: one origin, one port, the
    // same Worker that deploys to production.
    cloudflare({
      configPath: '../api/wrangler.jsonc',
      inspectorPort: 9229,
      persistState: { path: '.wrangler/state' },
    }),
  ],
  server,
  preview: server,
  build: {
    sourcemap: true,
    rolldownOptions: {
      output: {
        // Libraries change less often than the app: a separate chunk stays cached across deploys.
        codeSplitting: { groups: [{ name: 'vendor', test: /node_modules[\\/](react|react-dom|scheduler|@tanstack)[\\/]/ }] },
      },
    },
  },
});
