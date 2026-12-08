/** 
 * Authenticators communicate using CBOR and describe  public keys as COSE keys 
 * These turn bytes into JavaScript values and vice versa
 */

/** CborValue: every Javascript value the decoder can produce */
export type CborValue =
  | number
  | bigint
  | string
  | boolean
  | null
  | undefined
  | Uint8Array
  | CborValue[]
  | Map<CborValue, CborValue>;

/** A dedicated error class so callers can tell parse failures apart. */
export class CborError extends Error {}

/** Refuses nesting deeper than 16 levels so a hostile input can't exhaust the stack. */
const MAX_DEPTH = 16;

/**
 * Decodes exactly one item and insists it used every byte.
 * Extra bytes after a valid item mean the input is malformed or tampered with.
 */
export function decodeCbor(data: Uint8Array): CborValue {
  const { value, offset } = decodeCborPrefix(data, 0);
  if (offset !== data.length) throw new CborError('Trailing bytes after CBOR item');
  return value;
}

/**
 * Decodes one item starting at start and also returns where it ended. verify.ts needs this because the
 * public key sits in the middle of the authenticator data, followed by other bytes.
 */
export function decodeCborPrefix(data: Uint8Array, start: number): { value: CborValue; offset: number } {
  /** A dataview over the same bytes, for reading bug-endian multi-byte integers and floats */
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  /** The read cursor */
  let pos = start;
  /** 
   * Called before every read. Throws if fewer than n bytes remain
   * so truncated input can never read past the end.
   */
  const need = (n: number) => {
    if (pos + n > data.length) throw new CborError('Unexpected end of CBOR data');
  };
  /**
   * Every CBOR item starts with a byte whose low 5 buts (info) give a number
   * 0 - 25: the value is info itself
   * 24,25,26,27: the value follows in the next 1,2,4 or 8 bytes
   * The 8-byte case returns a normal number when it fits safely, otherwise a bigint
   * 28-31: reserved or indefinite length.WebAuthn never uses these, so we don't support them.
   */
  const readArg = (info: number): number | bigint => {
    if (info < 24) return info;
    switch (info) {
      case 24: need(1); return data[pos++]!;
      case 25: need(2); { const v = view.getUint16(pos); pos += 2; return v; }
      case 26: need(4); { const v = view.getUint32(pos); pos += 4; return v; }
      case 27: need(8); {
        const v = view.getBigUint64(pos); pos += 8;
        return v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v;
      }
      default: throw new CborError(`Unsupported CBOR additional info ${info}`);
    }
  };
  /** Lengths must be ordinary numbers; a bigint length would be absurdly large and is rejected */
  const readLen = (info: number): number => {
    const n = readArg(info);
    if (typeof n !== 'number') throw new CborError('CBOR length too large');
    return n;
  };
  /** 
   * Decodes one value recursively. It reads the first byte, splits it into the top 3 bits 
   * (major, the type) and the low 5 bits(info)
   */
  const item = (depth: number): CborValue => {
    if (depth > MAX_DEPTH) throw new CborError('CBOR nesting too deep');
    need(1);
    const initial = data[pos++]!;
    const major = initial >> 5;
    const info = initial & 0x1f;
    switch (major) {
      /** An unsigned integer */
      case 0: return readArg(info);
      /** A negative integer, encoded as -1 -n. COSE algorithm ids like -7 (ES256) arrive this way */
      case 1: {
        const n = readArg(info);
        return typeof n === 'bigint' ? -1n - n : -1 - n;
      }
      /** A byte string. slice copies the bytes, so later code can't be affected by changes to the original buffer */
      case 2: {
        const len = readLen(info); need(len);
        const out = data.slice(pos, pos + len); pos += len;
        return out;
      }
      /** A text string. fatal: true makes invalid UTF-8 throw instead of silently turning into replacement characters */
      case 3: {
        const len = readLen(info); need(len);
        const out = new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(pos, pos + len)); pos += len;
        return out;
      }
      /** An array of len items, each decoded recursively one level deeper */
      case 4: {
        const len = readLen(info);
        const arr: CborValue[] = [];
        for (let i = 0; i < len; i++) arr.push(item(depth + 1));
        return arr;
      }
      /** 
       * A map of len key/value pairs. Duplicate keys are rejected 
       * Otherwise an attacker could include two alg entries and hope
       * different parsers pick different ones.
      */
      case 5: {
        const len = readLen(info);
        const map = new Map<CborValue, CborValue>();
        for (let i = 0; i < len; i++) {
          const k = item(depth + 1);
          if (map.has(k)) throw new CborError('Duplicate CBOR map key');
          map.set(k, item(depth + 1));
        }
        return map;
      }
      /** A tag representing extra meaning such as "this is a date" */
      case 6: readArg(info); return item(depth + 1); // tags: ignore, return content
      /** Simple values (false, true, null, undefined) and halt, single, and double precision floats. Anything else is rejected */
      case 7: {
        switch (info) {
          case 20: return false;
          case 21: return true;
          case 22: return null;
          case 23: return undefined;
          case 25: { need(2); const v = float16(view.getUint16(pos)); pos += 2; return v; }
          case 26: { need(4); const v = view.getFloat32(pos); pos += 4; return v; }
          case 27: { need(8); const v = view.getFloat64(pos); pos += 8; return v; }
          default: throw new CborError(`Unsupported CBOR simple value ${info}`);
        }
      }
      default: throw new CborError(`Unsupported CBOR major type ${major}`);
    }
  };
  /** Decode the top level item and report where the cursor ended */
  const value = item(0);
  return { value, offset: pos };
}
/** 
 * Javascript has no 16-bit float type, so this decodes one by hand
 * sign bit, 5-bit exponent, 10-bit fracton
 * Exponent 0 is a subnormal number, exponent 31 is infinity or Nan; everything else uses the normal formula.
 * WebAuthn rarely sends floats; this exists for completeness and to avoid a dependency on a library that does the same thing.
 */
function float16(h: number): number {
  const s = h & 0x8000 ? -1 : 1;
  const e = (h >> 10) & 0x1f;
  const f = h & 0x3ff;
  if (e === 0) return s * 2 ** -14 * (f / 1024);
  if (e === 31) return f ? NaN : s * Infinity;
  return s * 2 ** (e - 15) * (1 + f / 1024);
}

/** A helper function that checks a value is a map before reading a key */
export function cborMapGet(map: CborValue, key: CborValue): CborValue {
  if (!(map instanceof Map)) throw new CborError('Expected CBOR map');
  return map.get(key);
}
