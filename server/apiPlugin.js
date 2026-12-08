import { cacheControlHeader, handleApiRequest } from './apiHandler.js';

/**
 * Vite-Plugin für `npm run dev`: leitet /api/* an denselben Handler weiter,
 * den auch die Cloudflare Pages Function in Produktion nutzt.
 */
export function mobilityApiPlugin() {
  return {
    name: 'klappt-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url || !req.url.startsWith('/api/')) return next();
        if (req.method !== 'GET') {
          res.statusCode = 405;
          res.setHeader('Allow', 'GET');
          return res.end();
        }

        const url = new URL(req.url, 'http://localhost');
        const { status, payload, cacheSeconds } = await handleApiRequest(url);
        res.statusCode = status;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', cacheControlHeader(cacheSeconds));
        res.end(JSON.stringify(payload));
      });
    },
  };
}
