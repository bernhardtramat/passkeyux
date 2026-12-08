// A software WebAuthn authenticator for tests. It produces real attestation
// objects and assertions signed with node:crypto keys (ES256, EdDSA, RS256),
// so the server's verifier is exercised end-to-end without a browser.
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { toBase64Url, fromBase64Url } from '@passkeyux/core';

// --- tiny CBOR encoder --------------------------------------------------------
function head(major, n) {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 256) return Buffer.from([(major << 5) | 24, n]);
  if (n < 65536) { const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(n, 1); return b; }
  const b = Buffer.alloc(5); b[0] = (major << 5) | 26; b.writeUInt32BE(n, 1); return b;
}
export function cbor(v) {
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === 'string') { const s = Buffer.from(v, 'utf8'); return Buffer.concat([head(3, s.length), s]); }
  if (v instanceof Uint8Array) return Buffer.concat([head(2, v.length), Buffer.from(v)]);
  if (Array.isArray(v)) return Buffer.concat([head(4, v.length), ...v.map(cbor)]);
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  if (typeof v === 'boolean') return Buffer.from([v ? 0xf5 : 0xf4]);
  if (v === null) return Buffer.from([0xf6]);
  if (typeof v === 'object') return cbor(new Map(Object.entries(v)));
  throw new Error('cbor: unsupported ' + typeof v);
}

const sha256 = (b) => createHash('sha256').update(b).digest();

function makeKey(alg) {
  if (alg === -7) {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const j = publicKey.export({ format: 'jwk' });
    return { privateKey, hash: 'sha256', cose: new Map([[1, 2], [3, -7], [-1, 1], [-2, fromBase64Url(j.x)], [-3, fromBase64Url(j.y)]]) };
  }
  if (alg === -8) {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const j = publicKey.export({ format: 'jwk' });
    return { privateKey, hash: null, cose: new Map([[1, 1], [3, -8], [-1, 6], [-2, fromBase64Url(j.x)]]) };
  }
  if (alg === -257) {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const j = publicKey.export({ format: 'jwk' });
    return { privateKey, hash: 'sha256', cose: new Map([[1, 3], [3, -257], [-1, fromBase64Url(j.n)], [-2, fromBase64Url(j.e)]]) };
  }
  throw new Error('alg ' + alg);
}

export const AAGUID_GPM = 'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4';
const aaguidBytes = (s) => Buffer.from(s.replace(/-/g, ''), 'hex');

export class SoftAuthenticator {
  constructor({ alg = -7, aaguid = AAGUID_GPM, uv = true, backup = true, counter = 0, origin, rpId } = {}) {
    Object.assign(this, { alg, aaguid, uv, backup, counter, origin, rpId });
    this.credentials = new Map(); // id -> { key, userHandle }
  }

  flags({ at = false } = {}) {
    let f = 0x01; // UP
    if (this.uv) f |= 0x04;
    if (this.backup) f |= 0x08 | 0x10;
    if (at) f |= 0x40;
    return f;
  }

  authData(rpId, flags, credId, cose) {
    const cnt = Buffer.alloc(4);
    cnt.writeUInt32BE(this.counter);
    const parts = [sha256(rpId), Buffer.from([flags]), cnt];
    if (credId) {
      const len = Buffer.alloc(2);
      len.writeUInt16BE(credId.length);
      parts.push(aaguidBytes(this.aaguid), len, credId, cbor(cose));
    }
    return Buffer.concat(parts);
  }

  /** Mimics navigator.credentials.create() + toJSON(). `tamper` lets tests corrupt fields. */
  create(options, tamper = {}) {
    const key = makeKey(this.alg);
    const credId = randomBytes(16);
    const id = toBase64Url(credId);
    this.credentials.set(id, { key, userHandle: options.user.id });
    const clientData = Buffer.from(JSON.stringify({
      type: tamper.type ?? 'webauthn.create',
      challenge: tamper.challenge ?? options.challenge,
      origin: tamper.origin ?? this.origin,
      crossOrigin: false,
    }));
    const ad = this.authData(tamper.rpId ?? options.rp.id, tamper.flags ?? this.flags({ at: true }), credId, key.cose);
    const att = cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', ad]]));
    return {
      id, rawId: id, type: 'public-key',
      response: { clientDataJSON: toBase64Url(clientData), attestationObject: toBase64Url(att), transports: ['internal', 'hybrid'] },
      authenticatorAttachment: 'platform',
      clientExtensionResults: {},
    };
  }

  /** Mimics navigator.credentials.get() + toJSON() for a discoverable credential. */
  get(options, { credentialId, tamper = {} } = {}) {
    const allowed = options.allowCredentials?.map((c) => c.id) ?? [];
    const id = credentialId ?? (allowed.find((x) => this.credentials.has(x)) ?? [...this.credentials.keys()][0]);
    const cred = this.credentials.get(id);
    if (!cred) throw new Error('no credential');
    if (allowed.length && !allowed.includes(id)) throw new Error('NotAllowedError');
    if (this.counter > 0 || tamper.bumpCounter) this.counter++;
    const clientData = Buffer.from(JSON.stringify({
      type: tamper.type ?? 'webauthn.get',
      challenge: tamper.challenge ?? options.challenge,
      origin: tamper.origin ?? this.origin,
      crossOrigin: false,
    }));
    const ad = this.authData(tamper.rpId ?? options.rpId, tamper.flags ?? this.flags(), null, null);
    let sig = sign(cred.key.hash, Buffer.concat([ad, sha256(clientData)]), cred.key.privateKey);
    if (tamper.badSignature) sig = Buffer.from(sig.map((b, i) => (i === 10 ? b ^ 0xff : b)));
    return {
      id, rawId: id, type: 'public-key',
      response: {
        clientDataJSON: toBase64Url(clientData),
        authenticatorData: toBase64Url(ad),
        signature: toBase64Url(sig),
        userHandle: tamper.userHandle ?? cred.userHandle,
      },
      authenticatorAttachment: 'platform',
      clientExtensionResults: {},
    };
  }
}
