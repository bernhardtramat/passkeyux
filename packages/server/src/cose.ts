import { createPublicKey, verify as cryptoVerify, type KeyObject, type JsonWebKeyInput } from 'node:crypto';

/** The JWT type taken from Node's own types */
type JsonWebKey = JsonWebKeyInput['key'];
import { toBase64Url } from '@passkeyux/core';
import { decodeCbor, type CborValue } from './cbor.js';

/** COSE algorithm identifiers we accept (IANA COSE Algorithms registry). */
export const COSE_ALG = {
  ES256: -7,
  EdDSA: -8,
  ES384: -35,
  ES512: -36,
  RS256: -257,
} as const;

/** Advertised in pubKeyCredParams, in preference order. */
export const SUPPORTED_ALGS: readonly number[] = [COSE_ALG.ES256, COSE_ALG.EdDSA, COSE_ALG.RS256, COSE_ALG.ES384, COSE_ALG.ES512];

export class CoseError extends Error {}

/** The algorithm plus a ready-to-use Node key */
export interface ParsedCoseKey {
  alg: number;
  key: KeyObject;
}

/** 
 * Asserts a map entry is a byte string
 * Used for every coordinate so a wrong type fails with a clear message
 */
function bytes(v: CborValue, what: string): Uint8Array {
  if (!(v instanceof Uint8Array)) throw new CoseError(`COSE key: ${what} must be a byte string`);
  return v;
}

/** 
 * Accepts raw bytes or an already decoded CBOR value 
 * COSE uses integer labels. 
 * kty == 1 is the key type (kty)
 * kty == 2 is an elliptic curve key. -1 is the curve, -2 and -3 are the x and y coordinates for EC2 keys
 * kty == 3 is the RSA algorithm. -1 is the modulus, -2 is the exponent.
 * Node validates and imports the JWK. For EC keys it also checks the point really
 * lies on the curve, which defends against invalid-curve attacks.
 */
export function parseCoseKey(cose: Uint8Array | CborValue): ParsedCoseKey {
  const m = cose instanceof Uint8Array ? decodeCbor(cose) : cose;
  if (!(m instanceof Map)) throw new CoseError('COSE key must be a map');
  const kty = m.get(1);
  const alg = m.get(3);
  if (typeof alg !== 'number') throw new CoseError('COSE key: missing alg');
  if (!SUPPORTED_ALGS.includes(alg)) throw new CoseError(`COSE alg ${alg} not supported`);

  let jwk: JsonWebKey;
  if (kty === 2) {
    const crv = m.get(-1);
    const expected: Record<number, [number, string, number]> = {
      [COSE_ALG.ES256]: [1, 'P-256', 32],
      [COSE_ALG.ES384]: [2, 'P-384', 48],
      [COSE_ALG.ES512]: [3, 'P-521', 66],
    };
    const e = expected[alg];
    if (!e || crv !== e[0]) throw new CoseError('COSE EC2 key: curve does not match alg');
    const x = bytes(m.get(-2), 'x');
    const y = bytes(m.get(-3), 'y');
    if (x.length !== e[2] || y.length !== e[2]) throw new CoseError('COSE EC2 key: bad coordinate length');
    jwk = { kty: 'EC', crv: e[1], x: toBase64Url(x), y: toBase64Url(y) };
  } else if (kty === 1) {
    if (alg !== COSE_ALG.EdDSA || m.get(-1) !== 6) throw new CoseError('COSE OKP key: only Ed25519/EdDSA supported');
    const x = bytes(m.get(-2), 'x');
    if (x.length !== 32) throw new CoseError('COSE OKP key: bad length');
    jwk = { kty: 'OKP', crv: 'Ed25519', x: toBase64Url(x) };
  } else if (kty === 3) {
    if (alg !== COSE_ALG.RS256) throw new CoseError('COSE RSA key: only RS256 supported');
    const n = bytes(m.get(-1), 'n');
    const e = bytes(m.get(-2), 'e');
    if (n.length < 256) throw new CoseError('COSE RSA key: modulus shorter than 2048 bits');
    jwk = { kty: 'RSA', n: toBase64Url(n), e: toBase64Url(e) };
  } else {
    throw new CoseError(`COSE kty ${String(kty)} not supported`);
  }

  try {
    return { alg, key: createPublicKey({ key: jwk, format: 'jwk' }) };
  } catch (err) {
    throw new CoseError(`COSE key could not be imported: ${(err as Error).message}`);
  }
}

/** Picks the hash that goes with the algorithm and calls Node's verify function */
export function verifySignature(parsed: ParsedCoseKey, data: Uint8Array, signature: Uint8Array): boolean {
  switch (parsed.alg) {
    case COSE_ALG.ES256:
    case COSE_ALG.RS256:
      return cryptoVerify('sha256', data, parsed.key, signature);
    case COSE_ALG.ES384:
      return cryptoVerify('sha384', data, parsed.key, signature);
    case COSE_ALG.ES512:
      return cryptoVerify('sha512', data, parsed.key, signature);
    case COSE_ALG.EdDSA:
      return cryptoVerify(null, data, parsed.key, signature);
    default:
      return false;
  }
}
