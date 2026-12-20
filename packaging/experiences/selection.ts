/** Device-local choices for a catalog verified at assembly time. */
export type Slot = 'main' | 'extensions'
export type Selection = { version: 1; main: string | null; extensions: string | null }
export interface Bundle {
  slot: string
  digest: string
  preinstall: boolean
}

/** Only the absence of a device record permits first-run defaults. */
export function deviceSelection(raw: string | null, catalog: readonly Bundle[]): Selection | null {
  if (raw === null) {
    const initial = (slot: Slot) => catalog.find(p => p.preinstall && p.slot === slot)?.digest ?? null
    return { version: 1, main: initial('main'), extensions: initial('extensions') }
  }
  try {
    const saved = JSON.parse(raw)
    if (saved?.version !== 1) return null
    for (const key of ['main', 'extensions']) {
      const value = saved[key]
      if (value !== null && (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value))) return null
    }
    return { version: 1, main: saved.main, extensions: saved.extensions }
  } catch {
    return null
  }
}

/** A missing digest or changed package never falls back to another provider. */
export function selected<T extends Bundle>(catalog: readonly T[], state: Selection | null, slot: Slot) {
  const digest = state?.[slot]
  if (!digest) return undefined
  return catalog.find(p => p.digest === digest && p.slot === slot)
}

/** Recover damaged state one slot at a time without granting or installing anything else. */
export function choose(state: Selection | null, slot: Slot, digest: string | null): Selection {
  const empty: Selection = { version: 1, main: null, extensions: null }
  return { ...(state ?? empty), [slot]: digest }
}

/**
 * A device owns its release packages even on a server with no published UI.
 * Keep the exact previously installed document while its digest is selected.
 * Only the release can supply defaults. A remote-only selection disappears
 * when withdrawn and requires an explicit choice in recovery.
 */
export function deviceCatalog<T extends Bundle & { id: string }>(
  installed: readonly T[], previous: readonly T[], published: readonly T[], choice?: Selection | null,
): T[] {
  const local = installed.map(item => previous.find(old =>
    old.id === item.id && old.slot === item.slot &&
    old.digest === (item.slot === 'main' ? choice?.main : choice?.extensions),
  ) ?? item)
  const reserved = new Set([...installed, ...previous].map(item => item.id))
  const digests = new Set([...installed, ...previous].map(item => item.digest))
  const extras = published.filter(item => !reserved.has(item.id) && !digests.has(item.digest))
  return [...local, ...extras.map(item => ({ ...item, preinstall: false }))]
}
