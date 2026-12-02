import { hostname } from 'node:os';
import { fileURLToPath } from 'node:url';
import { cloudflare } from '@cloudflare/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

const machine = hostname();
// fileURLToPath, not .pathname: the repo folder may contain spaces ("Splitwise Clone").
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const server = {
  // Loopback only: Bridge's tunnels and the tailnet deliver to 127.0.0.1.
  host: '127.0.0.1',
  port: 5173,
  // Fail instead of moving to another port, so the declared port stays true.
  strictPort: true,
  allowedHosts: [machine, machine.replace(/\.local$/, ''), '.ts.net', 'localhost'],
};

export default defineConfig(({ command, mode }) => {
  // Local dev only: the Bridge router key in the repo's gitignored .env reads
  // receipts (the API's dev fallback, see apps/api/src/ai/access.ts). It is
  // passed in memory and never written to a file; a build never sees it.
  const local = command === 'serve' ? loadEnv(mode, repoRoot, ['BRIDGE_', 'STRIPE_']) : {};
  // A Stripe test-mode key (sk_test_…) from the same .env lets the local server
  // sell the receipt pack with test cards. A live key is never used locally.
  const stripeKey = local.STRIPE_SK?.startsWith('sk_test_') ? local.STRIPE_SK : undefined;
  const vars: Record<string, string> = {
    ...(local.BRIDGE_API_KEY ? { BRIDGE_API_KEY: local.BRIDGE_API_KEY } : {}),
    ...(local.BRIDGE_API_KEY && local.BRIDGE_BASE_URL ? { BRIDGE_BASE_URL: local.BRIDGE_BASE_URL } : {}),
    ...(stripeKey ? { STRIPE_SECRET_KEY: stripeKey } : {}),
  };
  const devVars = Object.keys(vars).length ? vars : null;

  return {
  plugins: [
    react(),
    tailwindcss(),
    // Runs the API Worker (apps/api) inside Vite: one origin, one port, the
    // same Worker that deploys to production.
    cloudflare({
      configPath: '../api/wrangler.jsonc',
      inspectorPort: 9229,
      persistState: { path: '.wrangler/state' },
      ...(devVars ? { config: (config) => ({ vars: { ...config.vars, ...devVars } }) } : {}),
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
  };
});
