// Minimal host application for router tests: cookie sessions + users, with
// the passkey router mounted at /passkeys exactly as an Express app would.
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { createPasskeyRouter } from '@passkeyux/server';

// Pick the WebAuthn verifier: VERIFIER=simplewebauthn uses the SimpleWebAuthn adapter,
// anything else keeps the built-in verifier.
const verifier = process.env.VERIFIER === 'simplewebauthn'
  ? (await import('@passkeyux/verifier-simplewebauthn')).simpleWebAuthnVerifier()
  : undefined;

export async function startHarness(routerOpts = {}) {
  const sessions = new Map();
  const users = new Map([
    ['u1', { id: 'u1', name: 'alice@example.com', password: 'pw1' }],
    ['u2', { id: 'u2', name: 'bob@example.com', password: null }], // passkey-only account
  ]);
  let clock = Date.now();
  const sessionOf = (req) => req.session;

  const server = http.createServer();
  const port = await new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));
  const origin = `http://localhost:${port}`;

  const router = createPasskeyRouter({
    rpId: 'localhost',
    rpName: 'Test',
    origins: origin,
    basePath: '/passkeys',
    now: () => clock,
    getUser: (req) => users.get(sessionOf(req).userId) ?? null,
    onSignIn: (req, _res, userId) => { sessionOf(req).userId = userId; },
    session: {
      getLastAuthAt: (req) => sessionOf(req).lastAuthAt,
      setLastAuthAt: (req, t) => { sessionOf(req).lastAuthAt = t; },
    },
    hasOtherSignInMethod: (userId) => !!users.get(userId)?.password,
    verifyPassword: (_req, userId, pw) => users.get(userId)?.password === pw,
    verifier,
    ...routerOpts,
  });

  server.on('request', async (req, res) => {
    const sid = /sid=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1] ?? randomUUID();
    if (!sessions.has(sid)) sessions.set(sid, {});
    req.session = sessions.get(sid);
    res.setHeader('Set-Cookie', `sid=${sid}; Path=/; HttpOnly`);
    if (req.url === '/test/login' && req.method === 'POST') {
      let body = '';
      for await (const c of req) body += c;
      const { userId } = JSON.parse(body);
      req.session.userId = userId;
      await router.markAuthenticated(req);
      res.end('{}');
      return;
    }
    await router(req, res, () => { res.statusCode = 404; res.end('host 404'); });
  });

  // A tiny cookie-jar client per "browser".
  const client = () => {
    let cookie = '';
    const call = async (method, path, body) => {
      const r = await fetch(origin + path, {
        method,
        headers: { cookie, 'content-type': 'application/json', 'x-passkeyux': '1' },
        body: body ? JSON.stringify(body) : undefined,
      });
      const sc = r.headers.get('set-cookie');
      if (sc) cookie = sc.split(';')[0];
      const text = await r.text();
      return { status: r.status, body: text ? JSON.parse(text) : null };
    };
    return { call, post: (p, b) => call('POST', p, b ?? {}), get: (p) => call('GET', p), del: (p) => call('DELETE', p) };
  };

  return {
    origin, router, users, client,
    advance: (ms) => { clock += ms; },
    close: () => new Promise((r) => server.close(r)),
  };
}
