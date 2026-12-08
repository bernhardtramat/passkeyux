import { FACTOR_ATTRIBUTE, FACTORS, MVP_FACTORS, type FactorId } from '@passkeyux/core';

export interface FactorAudit {
  /** Factors realised by PasskeyUX components present in this DOM. */
  present: FactorId[];
  /** MVP factors with no component on this page (expected: pages differ, e.g. sign-in vs settings). */
  missingFromMvp: FactorId[];
  /** Ordinal vector in the paper's encoding: 3 = present, 1 = not found (UI layer only). */
  vector: Record<FactorId, 1 | 3>;
}

/**
 * Scan a page for data-passkey-factor markers. 
 * Finds every element with data-passkey-factos and collects the space-separated ids into a set
 * Builds the 28-entry vector in the paper's ordinal encoding 3 (full match) and 1 (non-match)
 * It never outputs 2 (partial) or 0 (not applicable)
 */
export function auditFactors(root: ParentNode = document): FactorAudit {
  const present = new Set<FactorId>();
  root.querySelectorAll(`[${FACTOR_ATTRIBUTE}]`).forEach((el) => {
    for (const id of (el.getAttribute(FACTOR_ATTRIBUTE) ?? '').split(/\s+/)) if (id) present.add(id as FactorId);
  });
  const vector = {} as Record<FactorId, 1 | 3>;
  for (const f of FACTORS) vector[f.id] = present.has(f.id) ? 3 : 1;
  return {
    present: [...present].sort(),
    missingFromMvp: MVP_FACTORS.filter((f) => !present.has(f)),
    vector,
  };
}
