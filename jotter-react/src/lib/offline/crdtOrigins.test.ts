// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Collaboration from '@tiptap/extension-collaboration';
import { SEED_ORIGIN, seedDoc } from './crdtOrigins';

function boundEditor() {
  const doc = new Y.Doc();
  const fragment = doc.getXmlFragment('richtext');
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: [StarterKit.configure({ undoRedo: false }), Collaboration.configure({ fragment })]
  });
  return { doc, fragment, editor };
}

describe('seedDoc', () => {
  it("tags a TipTap seed's Yjs writes with SEED_ORIGIN", () => {
    const { doc, fragment, editor } = boundEditor();
    const origins: unknown[] = [];
    doc.on('update', (_u: Uint8Array, origin: unknown) => origins.push(origin));

    seedDoc(doc, () => editor.commands.setContent('<p>legacy note</p>', { emitUpdate: false }));

    expect(fragment.length).toBeGreaterThan(0);
    expect(origins.length).toBeGreaterThan(0);
    expect(origins.every((o) => o === SEED_ORIGIN)).toBe(true);
    editor.destroy();
  });

  it('leaves later typing with a non-seed origin', () => {
    const { doc, editor } = boundEditor();
    seedDoc(doc, () => editor.commands.setContent('<p>legacy</p>', { emitUpdate: false }));
    const origins: unknown[] = [];
    doc.on('update', (_u: Uint8Array, origin: unknown) => origins.push(origin));

    editor.commands.insertContent(' typed');

    expect(origins.length).toBeGreaterThan(0);
    expect(origins).not.toContain(SEED_ORIGIN);
    editor.destroy();
  });

  it('tags a plain Y.Text seed', () => {
    const doc = new Y.Doc();
    const origins: unknown[] = [];
    doc.on('update', (_u: Uint8Array, origin: unknown) => origins.push(origin));
    seedDoc(doc, () => doc.getText('content').insert(0, 'seed'));
    expect(origins).toEqual([SEED_ORIGIN]);
  });
});
