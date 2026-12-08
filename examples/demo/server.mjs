/** 
 * PasskeyUX demo: a zero-dependency host app (node:http) showing every
 * MVP component. The passkey router is mounted exactly as it would be in
 * Express: app.use('/passkeys', router)
 * ---------------------------------------
 * npm run demo   ->  http://localhost:3000
 */
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createPasskeyRouter } from 'passkeyux/server';

/**
 * Chooses the verifier from an evnironment variable
 * The dynamic import only loads the adapter when asked, so the demo still runs without it
 * undefined means "use the built-in verifier"
 */
const verifier = process.env.VERIFIER === 'simplewebauthn'
  ? (await import('passkeyux/simplewebauthn')).simpleWebAuthnVerifier()
  : undefined;

/**
 * The Demo's own folder
 * The path to the built browser bundle it serves as /element.js
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const elementsBundle = path.join(here, '..', '..', 'packages', 'passkeyux', 'dist', 'elements', 'index.js');
/**
 * This is where the bundled React and Vue example apps are written by their bundle scripts
 * The server reads them on request so they can be rebuilt without restarting the app
 */
const reactBundle = path.join(here, '..', 'react', 'dist', 'app.js');
const vueBundle = path.join(here, '..', 'vue', 'dist', 'app.js');

export async function startDemo({ port = Number(process.env.PORT ?? 3000), reauthMaxAgeSeconds = Number(process.env.REAUTH_MAX_AGE ?? 300), quiet = false } = {}) {
  const users = new Map();
  const byId = new Map();
  const sessions = new Map();

  const hash = (pw, salt) => scryptSync(pw, salt, 32);
  const createUser = (username, password) => {
    const salt = randomBytes(16);
    const u = { id: randomUUID(), username, salt, pwHash: password ? hash(password, salt) : null };
    users.set(username, u);
    byId.set(u.id, u);
    return u;
  };
  const checkPassword = (u, pw) => !!u?.pwHash && timingSafeEqual(u.pwHash, hash(pw, u.salt));

  const server = http.createServer();
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  const actualPort = server.address().port;
  const origin = `http://localhost:${actualPort}`;

  /**
   * The library implementation
   * This is the block added to apps
   */
  const passkeys = createPasskeyRouter({
    rpId: 'localhost',
    rpName: 'PasskeyUX Demo',
    origins: origin,
    basePath: '/passkeys', // not needed under Express' app.use('/passkeys', ...)
    getUser: (req) => {
      const u = byId.get(req.session.userId);
      return u ? { id: u.id, name: u.username } : null;
    },
    onSignIn: (req, _res, userId) => {
      req.session.userId = userId;
    },
    session: {
      getLastAuthAt: (req) => req.session.lastAuthAt,
      setLastAuthAt: (req, t) => {
        req.session.lastAuthAt = t;
      },
    },
    hasOtherSignInMethod: (userId) => !!byId.get(userId)?.pwHash,
    verifyPassword: (_req, userId, pw) => checkPassword(byId.get(userId), pw),
    reauth: { maxAgeSeconds: reauthMaxAgeSeconds },
    verifier,
    onEvent: (e) => {
      // F14 / F27: send an email/push here. The demo just logs.
      if (!quiet) console.log('[passkey event]', e.type, e.userId);
    },
  });

  const page = async (res, name) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(await readFile(path.join(here, 'public', name)));
  };
  const redirect = (res, to) => {
    res.statusCode = 303;
    res.setHeader('Location', to);
    res.end();
  };
  const form = async (req) => {
    let raw = '';
    for await (const c of req) raw += c;
    return Object.fromEntries(new URLSearchParams(raw));
  };

  server.on('request', async (req, res) => {
    try {
      const sid = /(?:^|;\s*)demo_sid=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
      let session = sid && sessions.get(sid);
      if (!session) {
        const id = randomUUID();
        sessions.set(id, (session = {}));
        res.setHeader('Set-Cookie', `demo_sid=${id}; Path=/; HttpOnly; SameSite=Lax`);
      }
      req.session = session;
      const url = new URL(req.url, origin);

      if (url.pathname.startsWith('/passkeys/')) return passkeys(req, res);

      switch (`${req.method} ${url.pathname}`) {
        case 'GET /':
          return redirect(res, session.userId ? '/account' : '/login');
        case 'GET /login':
          return session.userId ? redirect(res, '/account') : page(res, 'login.html');
        case 'GET /account':
          return session.userId ? page(res, 'account.html') : redirect(res, '/login');
        case 'GET /app.css':
          res.setHeader('Content-Type', 'text/css');
          return res.end(await readFile(path.join(here, 'public', 'app.css')));
        case 'GET /elements.js':
          res.setHeader('Content-Type', 'text/javascript');
          return res.end(await readFile(elementsBundle));
        case 'GET /react': // React version of the demo (npm run demo:react)
          return page(res, 'react.html');
        case 'GET /react-app.js':
          try {
            const js = await readFile(reactBundle);
            res.setHeader('Content-Type', 'text/javascript');
            return res.end(js);
          } catch {
            res.statusCode = 404;
            return res.end('React example not built. Run: npm run demo:react');
          }
        case 'GET /vue': // Vue version of the demo (npm run demo:vue)
          return page(res, 'vue.html');
        case 'GET /vue-app.js':
          try {
            const js = await readFile(vueBundle);
            res.setHeader('Content-Type', 'text/javascript');
            return res.end(js);
          } catch {
            res.statusCode = 404;
            return res.end('Vue example not built. Run: npm run demo:vue');
          }
        case 'GET /api/me': {
          const u = byId.get(session.userId);
          res.setHeader('Content-Type', 'application/json');
          return res.end(JSON.stringify(u ? { username: u.username, hasPassword: !!u.pwHash } : null));
        }
        case 'POST /auth/signup': {
          const { username, password } = await form(req);
          if (!username || users.has(username)) return redirect(res, '/login?error=taken');
          const u = createUser(username, password || null);
          session.userId = u.id;
          await passkeys.markAuthenticated(req); // starts the F13 reauth window
          return redirect(res, '/account');
        }
        case 'POST /auth/password': {
          const { username, password } = await form(req);
          const u = users.get(username);
          if (!checkPassword(u, password ?? '')) return redirect(res, '/login?error=invalid');
          session.userId = u.id;
          await passkeys.markAuthenticated(req);
          return redirect(res, '/account');
        }
        case 'POST /auth/logout':
          delete session.userId;
          delete session.lastAuthAt;
          return redirect(res, '/login');
        default:
          res.statusCode = 404;
          res.end('Not found');
      }
    } catch (err) {
      console.error(err);
      res.statusCode = 500;
      res.end('Server error');
    }
  });

  if (!quiet) console.log(`PasskeyUX demo on ${origin}`);
  return { origin, close: () => new Promise((r) => server.close(r)), users };
}
/** Starts the server */
if (process.argv[1] === fileURLToPath(import.meta.url)) await startDemo();
