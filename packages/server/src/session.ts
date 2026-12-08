import type { SessionAdapter } from './router.js';

/**
 * Builds a SessionAdapter for apps using express-session or any middleware that puts a mutable req.session object on the request
 * @param key the session property that stores the timestamp
 */
export function expressSessionAdapter(key = 'passkeyuxLastAuthAt'): SessionAdapter {
  /** WithSession: a local type describing what the adapter expects on req */
  type WithSession = { session?: Record<string, unknown> };
  return {
    /**
     * Reads the last strong-authentication time from the session
     * @returns a number. Anything that isn't a number counts as "never" so a tampered or missing value fails
     */
    getLastAuthAt(req) {
      const v = (req as unknown as WithSession).session?.[key];
      return typeof v === 'number' ? v : undefined;
    },
    /**
     * Writes the timestamp. 
     * If there's no session at all, it throws a message that names the usual cause: the session middleware is missing or mounted after the router 
     */
    setLastAuthAt(req, ms) {
      const s = (req as unknown as WithSession).session;
      if (!s) throw new Error('expressSessionAdapter: req.session is missing. Mount your session middleware before the passkey router.');
      s[key] = ms;
    },
  };
}
