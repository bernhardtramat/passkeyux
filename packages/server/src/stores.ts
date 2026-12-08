/**
 * Defines where passkeys and challenges are kept and how the reauth timestamp is read from the app's session
 * The in-memory classes are for development; production apps replace them with database-backed versions
 */

/** randomBytes is Node's cryptographically secure random generator used for ceremony ids and challenges */
import { randomBytes } from 'node:crypto';
import { toBase64Url } from '@passkeyux/core';

/** Defines the structure of a stored passkey */
export interface PasskeyRecord {
  id: string; // credential id (base64url)
  userId: string; // account id
  userHandle: string; // random handle given to the authenticator
  publicKey: string; // base64url COSE key
  alg: number; // COSE algorithm
  signCount: number; // last seen counter
  transports: string[];
  aaguid: string;
  name: string; // shown on card
  backupEligible: boolean;
  backedUp: boolean;
  authenticatorAttachment: 'platform' | 'cross-platform' | null;
  createdAt: string; // ISO timestamp
  lastUsedAt: string | null;
}

/** 
 * The five operations a router needs 
 * Each may return a value or a promise so both in-memory and database implementations fit
 * Update  excludes id and userId because a passkey can never be modev to another account
 */
export interface PasskeyStore {
  listByUser(userId: string): Promise<PasskeyRecord[]> | PasskeyRecord[];
  get(credentialId: string): Promise<PasskeyRecord | null> | PasskeyRecord | null;
  create(record: PasskeyRecord): Promise<void> | void;
  update(credentialId: string, patch: Partial<Omit<PasskeyRecord, 'id' | 'userId'>>): Promise<void> | void;
  delete(credentialId: string): Promise<void> | void;
}

/** 
 * Keeps recorde in a Map keyed by credenital id 
 * listByUser scans and filters
 * Methods return copies ({ ...r }), so a caller mutating a result can't silently change stored data
 * create refuses a duplicate id
 * update merges the patch then reapplies the original id and userId so they can't be overwritten even by a bad patch
 * delete removes the record
 */

export class MemoryPasskeyStore implements PasskeyStore {
  private readonly records = new Map<string, PasskeyRecord>();
  listByUser(userId: string) {
    return [...this.records.values()].filter((r) => r.userId === userId).map((r) => ({ ...r }));
  }
  get(id: string) {
    const r = this.records.get(id);
    return r ? { ...r } : null;
  }
  create(record: PasskeyRecord) {
    if (this.records.has(record.id)) throw new Error('duplicate credential id');
    this.records.set(record.id, { ...record });
  }
  update(id: string, patch: Partial<PasskeyRecord>) {
    const r = this.records.get(id);
    if (r) this.records.set(id, { ...r, ...patch, id: r.id, userId: r.userId });
  }
  delete(id: string) {
    this.records.delete(id);
  }
}

export type CeremonyKind = 'register' | 'signin' | 'reauth';

/** 
 * A ceremony is one in-flight WebAuthn request with the following details:
 * What kind it is
 * The challenge issued
 * Who started it
 * When it expires (epoch milliseconds)
 */
export interface Ceremony {
  kind: CeremonyKind;
  challenge: string;
  userId?: string;
  userHandle?: string;
  expiresAt: number;
}

/**
 * put saves a ceremony
 * take returns it and deletes it in one step
 * The read and delete is what makes each challenge single-use which defeats replay
 */
export interface CeremonyStore {
  put(id: string, ceremony: Ceremony): Promise<void> | void;
  take(id: string): Promise<Ceremony | null> | Ceremony | null;
}

/** An in-memory implementation capped at 10,000 entries so a flood of options requests can't use unbounded memory */
export class MemoryCeremonyStore implements CeremonyStore {
  private readonly items = new Map<string, Ceremony>();
  constructor(private readonly maxEntries = 10_000, private readonly now: () => number = Date.now) {}
  /**
   * At capacity, first removes expired entries
   * If still full, exicts the oldest (a Map iterates in insertion order, so the first key is the oldest)
   */
  put(id: string, c: Ceremony) {
    if (this.items.size >= this.maxEntries) this.sweep();
    if (this.items.size >= this.maxEntries) {
      const oldest = this.items.keys().next().value;
      if (oldest !== undefined) this.items.delete(oldest);
    }
    this.items.set(id, c);
  }
  /**
   * take always deletes, even when the ceremony has expired
   * @returns null for missing or expired entries
   */
  take(id: string) {
    const c = this.items.get(id);
    this.items.delete(id);
    if (!c || c.expiresAt < this.now()) return null;
    return c;
  }
  /** sweep removes every expired entry */
  private sweep() {
    const t = this.now();
    for (const [k, v] of this.items) if (v.expiresAt < t) this.items.delete(k);
  }
}

export const randomId = (bytes = 32) => toBase64Url(randomBytes(bytes));
