import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';

function localApiPlugin() {
  return {
    name: 'local-api-handler',
    configureServer(server: any) {
      const localEnv = loadEnv(server.config.mode, process.cwd(), '');
      for (const name of [
        'SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY',
        'VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY',
        'ML_BACKEND_URL', 'ML_API_SECRET', 'ML_MAX_IMAGE_BYTES',
        'GROQ_API_KEY', 'GROQ_VISION_MODEL',
        'GEMINI_API_KEY', 'GEMINI_VISION_MODEL',
        'ALLOWED_FRONTEND_ORIGINS',
        'CAMERA_OWNER_USER_ID', 'CAMERA_GATEWAY_TOKEN',
      ]) {
        if (!process.env[name] && localEnv[name]) process.env[name] = localEnv[name];
      }
      server.middlewares.use(async (req: any, res: any, next: any) => {
        const rawPath = req.url?.split('?')[0] ?? '';
        if (!req.url || !rawPath.startsWith('/api/')) return next();

        const cleanPath = rawPath.replace(/^\/api\//, '');
        const candidateFile = path.resolve(process.cwd(), 'api', `${cleanPath}.ts`);
        const candidateIndex = path.resolve(process.cwd(), 'api', cleanPath, 'index.ts');
        let modulePath = '';
        if (fs.existsSync(candidateFile)) {
          modulePath = `/api/${cleanPath}.ts`;
        } else if (fs.existsSync(candidateIndex)) {
          modulePath = `/api/${cleanPath}/index.ts`;
        } else {
          return next();
        }

        const isGateDetector = rawPath === '/api/gate/detect';
        const isGateActivity = isGateDetector && new URL(req.url, 'http://localhost').searchParams.get('task') === 'activity';
        const isCameraFrameOrStream = rawPath === '/api/camera/gateway/frame' || rawPath === '/api/camera/stream';

        try {
          const { default: handler } = await server.ssrLoadModule(modulePath);
          const queryString = req.url?.split('?')[1] ?? '';
          req.query = Object.fromEntries(new URLSearchParams(queryString).entries());
          const vercelRes = {
            get statusCode() { return res.statusCode; },
            set statusCode(code: number) { res.statusCode = code; },
            get writableEnded() { return res.writableEnded; },
            get writableNeedDrain() { return res.writableNeedDrain; },
            once(event: string, listener: (...args: any[]) => void) {
              res.once(event, listener);
              return this;
            },
            status(code: number) {
              res.statusCode = code;
              this.statusCode = code;
              return this;
            },
            setHeader(name: string, value: string) {
              res.setHeader(name, value);
              return this;
            },
            flushHeaders() {
              if (typeof res.flushHeaders === 'function') res.flushHeaders();
              return this;
            },
            write(chunk: any) { return res.write(chunk); },
            on(event: string, listener: (...args: any[]) => void) {
              res.on(event, listener);
              return this;
            },
            json(obj: any) {
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify(obj));
              return this;
            },
            end(chunk?: any) {
              res.end(chunk);
              return this;
            },
          };
          if (isCameraFrameOrStream) {
            req.body = {};
            await handler(req, vercelRes);
            return;
          }
          if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
            req.body = {};
            await handler(req, vercelRes);
            return;
          }
          if (isGateDetector && !isGateActivity) {
            req.body = undefined;
            await handler(req, vercelRes);
            return;
          }

          let body = '';
          req.on('data', (chunk: any) => { body += chunk.toString(); });
          req.on('end', async () => {
            try {
              req.body = body ? JSON.parse(body) : {};
            } catch {
              req.body = {};
            }
            await handler(req, vercelRes);
          });
          return;
        } catch (err: any) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: err?.message || 'Local API Error' }));
          return;
        }
      });
    },
  };
}

function offlinePrecacheManifestPlugin() {
  return {
    name: 'offline-precache-manifest',
    apply: 'build' as const,
    writeBundle(options: { dir?: string }, bundle: Record<string, { fileName?: string }>) {
      const outDir = options.dir || path.resolve(process.cwd(), 'dist');
      const assets = Object.values(bundle)
        .map((chunk) => chunk?.fileName)
        .filter((name): name is string => Boolean(name && /^assets\/.+\.(js|css)$/.test(name)))
        .map((name) => `/${name}`)
        .sort();
      fs.writeFileSync(
        path.join(outDir, 'offline-assets.json'),
        JSON.stringify({ version: 'v34', generatedAt: new Date().toISOString(), assets }, null, 2),
        'utf8',
      );
    },
  };
}

export default defineConfig({
  plugins: [react(), localApiPlugin(), offlinePrecacheManifestPlugin()],
  server: {
    host: true,
    port: 5173,
    strictPort: true,
    allowedHosts: true,
    watch: {
      ignored: ['**/ml-server/**', '**/camera-gateway/**', '**/state/**'],
    },
  },
  // Avoid resolving workspace files through realpath on Windows sandboxed drives.
  resolve: {
    preserveSymlinks: true,
  },
  optimizeDeps: {
    exclude: ['@electric-sql/pglite'],
  },
  build: {
    chunkSizeWarningLimit: 4000,
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-supabase': ['@supabase/supabase-js'],
          'vendor-icons': ['lucide-react'],
        },
      },
    },
  },
  preview: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
    },
  },
});
