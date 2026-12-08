/**
 * A single-page React version of the demo: sign-in and account settings in one app,
 * with client-side transitions instead of page redirects.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  PasskeyAuthMethods,
  PasskeyFallback,
  PasskeyManager,
  PasskeyPromo,
  PasskeyProvider,
  PasskeySignInButton,
  PasskeyUsernameField,
  usePasskeys,
  usePasskeySupport,
} from '@passkeyux/react';

/** 
 * Sends form fieds to the demo's existing /auth/* endpoints as a URL-encoded body 
 * The same format the HTML form sends
 */
const post = (path, fields) => fetch(path, { method: 'POST', body: new URLSearchParams(fields) });

export function App() {
  const [me, setMe] = useState(undefined);
  const load = useCallback(async () => setMe(await (await fetch('/api/me')).json()), []);
  useEffect(() => void load(), [load]);

  if (me === undefined) return null;
  return (
    <PasskeyProvider api="/passkeys">
      {me ? <Account me={me} onSignedOut={load} /> : <SignIn onSignedIn={load} />}
    </PasskeyProvider>
  );
}

function SignIn({ onSignedIn }) {
  const [error, setError] = useState('');
  const { supported } = usePasskeySupport();

  const submit = async (event, path) => {
    event.preventDefault();
    setError('');
    const res = await post(path, new FormData(event.currentTarget));
    if (new URL(res.url).searchParams.has('error')) setError('That didn’t work. Check the username and password.');
    else onSignedIn();
  };

  return (
    <main className="narrow">
      <h1>Sign in</h1>
      {error && <p className="err" role="alert">{error}</p>}
      {supported === false && <p className="muted">This browser doesn’t support passkeys.</p>}

      <section className="card">
        <PasskeyAuthMethods>
          <PasskeyFallback>
            <form onSubmit={(e) => submit(e, '/auth/password')}>
              <label htmlFor="username">Username</label>
              <PasskeyUsernameField onSignIn={onSignedIn} onError={setError}>
                <input id="username" name="username" required />
              </PasskeyUsernameField>
              <label htmlFor="password">Password</label>
              <input id="password" name="password" type="password" autoComplete="current-password" required />
              <button className="plain" type="submit">Sign in with password</button>
            </form>
          </PasskeyFallback>
          {/* Written last, rendered first (F02). No redirect: React handles the transition. */}
          <PasskeySignInButton slot="passkeys" onSignIn={onSignedIn} />
        </PasskeyAuthMethods>
      </section>

      <details className="card">
        <summary>New here? Create a demo account</summary>
        <form onSubmit={(e) => submit(e, '/auth/signup')}>
          <label htmlFor="su-user">Username</label>
          <input id="su-user" name="username" autoComplete="username" required />
          <label htmlFor="su-pass">Password <span className="muted">(leave empty for a passkey-only account)</span></label>
          <input id="su-pass" name="password" type="password" autoComplete="new-password" />
          <button className="plain" type="submit">Create account</button>
        </form>
      </details>
    </main>
  );
}

function Account({ me, onSignedOut }) {
  const [notice, setNotice] = useState('');
  // The hook stays in sync with <PasskeyManager> and <PasskeyPromo>.
  const { passkeys, loading } = usePasskeys();

  return (
    <main>
      <div className="top">
        <h1>Account settings</h1>
        <button className="plain" onClick={async () => { await post('/auth/logout'); onSignedOut(); }}>Sign out</button>
      </div>
      <p className="muted">
        Signed in as <strong>{me.username}</strong>
        {!loading && <span id="count"> · {passkeys.length} {passkeys.length === 1 ? 'passkey' : 'passkeys'}</span>}
      </p>
      {notice && <p id="notice" role="status">{notice}</p>}

      <PasskeyPromo dismissible onCreated={(p) => setNotice(`Added “${p.name}”.`)} />

      <PasskeyAuthMethods>
        <section className="card">
          <h2 style={{ margin: '0 0 .25rem', fontSize: '1.2rem' }}>Password</h2>
          <p className="muted" style={{ margin: 0 }}>
            {me.hasPassword ? 'A password is set for this account.' : 'No password. This account signs in with passkeys only.'}
          </p>
        </section>
        <PasskeyManager
          slot="passkeys"
          onCreated={(p) => setNotice(`Added “${p.name}”.`)}
          onDeleted={(p, wasLast) => setNotice(wasLast ? `Removed “${p.name}”, your last passkey.` : `Removed “${p.name}”.`)}
        />
      </PasskeyAuthMethods>
    </main>
  );
}
