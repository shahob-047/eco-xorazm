import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openDatabase } from './db.mjs';
import { createAuth } from './auth.mjs';
import { accessFor } from './access.mjs';
import { HttpError, ensure, limit, readJson } from './http.mjs';
import { contentApi, publicSummary } from './content.mjs';
import { memberApi } from './members.mjs';
import { adminApi } from './admin.mjs';

const assetTypes = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/app.mjs': ['app.mjs', 'text/javascript; charset=utf-8'],
  '/views.mjs': ['views.mjs', 'text/javascript; charset=utf-8'],
  '/admin.mjs': ['admin.mjs', 'text/javascript; charset=utf-8'],
  '/ui.mjs': ['ui.mjs', 'text/javascript; charset=utf-8'],
};
const brandTypes = { webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
async function brandAsset(name) {
  for (const [ext, mime] of Object.entries(brandTypes)) {
    const filename = name + '.' + ext;
    const entry = await stat(new URL('../public/' + filename, import.meta.url)).catch(() => null);
    if (entry?.isFile()) return [filename, mime];
  }
  return null;
}
const json = (res, status, data) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(data));
};

function databaseFromEnv(env) {
  const directory = env.DATA_DIRECTORY || (env.DATABASE_PATH ? dirname(env.DATABASE_PATH) : './data');
  const legacyPath = env.LEGACY_DATABASE_PATH || env.DATABASE_PATH || join(directory, 'club.sqlite');
  return openDatabase(directory, legacyPath);
}

export function createApp({ env = process.env, db = databaseFromEnv(env), fetcher = fetch, sendMail, logger = console } = {}) {
  const originUrl = new URL(env.APP_ORIGIN || env.RENDER_EXTERNAL_URL || 'http://localhost:3000');
  ensure(originUrl.protocol === 'https:' || (originUrl.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(originUrl.hostname)), 500, 'APP_ORIGIN must be an HTTPS origin or a local HTTP origin.');
  const origin = originUrl.origin;
  const auth = createAuth(db, env, origin, fetcher, sendMail, logger);
  const secure = originUrl.protocol === 'https:';
  const policy = "default-src 'self'; img-src 'self' https:; style-src 'self' 'unsafe-inline'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'" + (secure ? '; upgrade-insecure-requests' : '');
  const assets = { ...assetTypes };
  const brandFiles = Promise.all([brandAsset('campus-hero'), brandAsset('club-logo')]).then(([campus, logo]) => {
    if (campus) assets['/campus-hero'] = campus;
    if (logo) assets['/club-logo'] = logo;
    return { campus: Boolean(campus), logo: Boolean(logo) };
  });

  const server = createServer({ requestTimeout: 15000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', policy);
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    const method = req.method;
    let path;

    try {
      const url = new URL(req.url, origin);
      path = url.pathname;
      ensure(url.origin === origin, 400, 'Invalid request URL.');
      if (path === '/campus-hero' || path === '/club-logo') await brandFiles;
      const asset = Object.hasOwn(assets, path) && assets[path];
      if (asset && (method === 'GET' || method === 'HEAD')) {
        let content;
        try { content = await readFile(new URL('../public/' + asset[0], import.meta.url)); } catch (error) {
          if (error.code === 'ENOENT') throw new HttpError(404, 'This asset is unavailable.');
          throw error;
        }
        res.writeHead(200, { 'Content-Type': asset[1], 'Content-Length': content.length });
        res.end(method === 'HEAD' ? undefined : content);
        return;
      }
      if (path === '/health' && method === 'GET') {
        json(res, 200, { ok: Boolean(db.one('SELECT 1')) });
        return;
      }
      const oauth = /^\/auth\/(google|telegram)\/(start|callback)$/.exec(path);
      if (oauth && method === 'GET') return await auth.handle(req, res, url, oauth[1], oauth[2]);
      ensure(path.startsWith('/api/'), 404, 'Page not found.');
      ensure(['GET', 'POST', 'PATCH', 'DELETE'].includes(method), 405, 'This method is unavailable.');
      const write = method !== 'GET';
      if (write) ensure(req.headers.origin === origin, 403, 'This action must originate from the club website.');
      const actor = auth.session(req);
      if (path === '/api/session' && method === 'GET') {
        json(res, 200, { providers: auth.available, brand: await brandFiles,
          user: actor ? { id: actor.id, owner: Boolean(actor.is_owner), registered: Boolean(actor.registered),
            approved: actor.membership_state === 'Approved', canLinkTelegram: actor.session_provider === 'google', permissions: Array.from(accessFor(db, actor)) } : null });
        return;
      }
      if (path === '/api/logout' && method === 'POST') {
        auth.logout(req, res);
        json(res, 200, { ok: true });
        return;
      }
      if (path === '/api/auth/register' && method === 'POST') {
        json(res, 201, await auth.register(req, res, await readJson(req)));
        return;
      }
      if (path === '/api/auth/login' && method === 'POST') {
        json(res, 200, await auth.passwordLogin(req, res, await readJson(req)));
        return;
      }
      if (path === '/api/auth/reset/request' && method === 'POST') {
        json(res, 200, await auth.requestPasswordReset(req, await readJson(req)));
        return;
      }
      if (path === '/api/auth/reset/confirm' && method === 'POST') {
        json(res, 200, await auth.resetPassword(req, res, await readJson(req)));
        return;
      }
      if (path === '/api/home' && method === 'GET') {
        json(res, 200, publicSummary(db));
        return;
      }
      const parts = path.slice(5).split('/').filter(Boolean);
      const ctx = { db, actor, url, method, input: write && method !== 'DELETE' ? await readJson(req) : {}, parts,
        throttle: (group, hourly, daily) => limit(db, group + ':' + actor.id, [[3600000, hourly], [86400000, daily]]) };
      const payload = contentApi(ctx) ?? memberApi(ctx) ?? adminApi(ctx);
      ensure(payload !== undefined, 404, 'Page not found.');
      json(res, method === 'POST' ? 201 : 200, payload);
    } catch (error) {
      const constrained = typeof error.errcode === 'number' && (error.errcode & 255) === 19;
      const status = error instanceof HttpError ? error.status : constrained ? 409 : 500;
      const message = error instanceof HttpError ? error.message : constrained ? 'This entry conflicts with an existing record.' : 'Something went wrong. Please try again.';
      if (status === 500) logger.error(error);
      if (res.headersSent || res.destroyed) return res.end();
      if (path?.startsWith('/auth/')) {
        res.writeHead(303, { Location: '/?notice=' + encodeURIComponent(message) + '#login' }).end();
      } else json(res, status, { error: message });
    }
  });
  return { server, db };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { server, db } = createApp();
  const port = Number(process.env.PORT || 3000);
  const host = process.env.BIND_HOST || (process.env.RENDER ? '0.0.0.0' : '127.0.0.1');
  server.listen(port, host, () => console.log('Eco Khwarizmi at ' + (process.env.APP_ORIGIN || process.env.RENDER_EXTERNAL_URL || 'http://localhost:' + port)));
  const stop = () => server.close(() => { db.close(); process.exitCode = 0; });
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
