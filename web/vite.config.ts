import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// In dev, /api/v1 is proxied to the NestJS API so no CORS setup is needed.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { '/api/v1': 'http://localhost:3000' } },
});
