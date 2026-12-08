// Test fixture: a UI built only from the usePasskeys hook (no components).
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { usePasskeys } from '@passkeyux/react';

function HookApp() {
  const { passkeys, loading, error, create, remove, signIn, hasOtherSignInMethod } = usePasskeys();
  return (
    <div>
      <p id="state">{loading ? 'loading' : `${passkeys.length}:${hasOtherSignInMethod}`}</p>
      <p id="error">{error ?? ''}</p>
      <button id="create" onClick={() => create({ name: 'Hook key' })}>create</button>
      <button id="remove" onClick={() => remove(passkeys[0].id)}>remove</button>
      <button id="signin" onClick={async () => { document.title = `signin:${await signIn()}`; }}>signin</button>
      <ul>{passkeys.map((p) => <li key={p.id}>{p.name}</li>)}</ul>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<StrictMode><HookApp /></StrictMode>);
