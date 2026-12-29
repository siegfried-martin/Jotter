// Yjs transaction origins that mark a document change as NOT a user edit, so autosave
// (subscribeLocalEdits in crdtSection.ts) can skip it.

import type * as Y from 'yjs';

/** A server snapshot merged into a local doc: already saved where it came from. */
export const SNAPSHOT_ORIGIN = Symbol('crdt-server-snapshot');

/**
 * The one-time seed of a doc from a section's legacy `content` on first open. It isn't an
 * edit: autosaving it would bump `updated_at` (and reorder the recent feed) just for opening
 * an older note. It still reaches the server on the next real edit or Save.
 */
export const SEED_ORIGIN = Symbol('crdt-seed');

/**
 * Run `fn` as the doc's seed. Writes made synchronously inside `fn`, including ones an editor
 * binding makes in its own nested transaction, join this transaction and carry SEED_ORIGIN.
 */
export function seedDoc(doc: Y.Doc, fn: () => void): void {
  doc.transact(fn, SEED_ORIGIN);
}
