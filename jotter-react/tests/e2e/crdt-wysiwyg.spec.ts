import { test, expect } from '@playwright/test';
import { cleanup, gotoAppForSeeding, seedTree } from './helpers';

async function fetchSectionContent(page: import('@playwright/test').Page, sectionId: string) {
  return page.evaluate(async (sid) => {
    const sb = (window as unknown as { __SUPABASE_CLIENT__: any }).__SUPABASE_CLIENT__;
    const { data } = await sb.from('note_section').select('content').eq('id', sid).maybeSingle();
    return (data?.content as string) ?? null;
  }, sectionId);
}

const editorText = (page: import('@playwright/test').Page) =>
  page
    .getByTestId('wysiwyg-content')
    .innerText()
    .then((t) => t.trim());

test.describe('CRDT wysiwyg editor', () => {
  test('an unsaved rich-text edit survives a reload (y-indexeddb), then materializes on save', async ({
    page
  }) => {
    await gotoAppForSeeding(page);
    const tree = await seedTree(page, {
      collectionName: 'e2e-crdt-wys',
      sections: [{ type: 'wysiwyg', content: '<p>seed</p>', sequence: 10 }]
    });
    const sectionId = tree.sections[0].id;

    try {
      await page.goto(`/app/sections/${sectionId}`);
      // TipTap mounts and is seeded from the legacy HTML once the local store loads.
      await expect(page.getByTestId('wysiwyg-content')).toContainText('seed');

      // Edit the document; the Collaboration binding writes it into the Y.XmlFragment, which
      // y-indexeddb persists immediately. Do NOT save. (We don't assert the exact typed string
      // — the binding can reorder rapid keystrokes — only that an edit registered and is durable.)
      await page.getByTestId('wysiwyg-content').click();
      await page.keyboard.press('End');
      await page.keyboard.type('MARKER', { delay: 80 });
      const before = await editorText(page);
      expect(before).not.toBe('seed'); // an edit registered
      expect(before.length).toBeGreaterThan('seed'.length);

      // Durability: after a reload (no save), the local CRDT store rehydrates the exact doc.
      await page.reload();
      await expect.poll(() => editorText(page)).toBe(before);

      // Saving materializes the live HTML into Postgres `content`.
      await page.getByRole('button', { name: 'Save and close' }).click();
      await expect
        .poll(() => fetchSectionContent(page, sectionId), { timeout: 10000 })
        .not.toBe('<p>seed</p>');
    } finally {
      await cleanup(page, tree.collectionId);
    }
  });

  test('typing into a new note autosaves it to the server without Save', async ({ page }) => {
    // The lost-note bug: a fresh note typed into and never saved stayed empty on the server,
    // so it looked blank on every other device. Autosave must publish it on its own.
    await gotoAppForSeeding(page);
    const tree = await seedTree(page, {
      collectionName: 'e2e-crdt-autosave',
      sections: [{ type: 'wysiwyg', content: '', sequence: 10 }]
    });
    const sectionId = tree.sections[0].id;

    try {
      await page.goto(`/app/sections/${sectionId}`);
      await expect(page.getByTestId('wysiwyg-content')).toBeVisible();

      await page.getByTestId('wysiwyg-content').click();
      await page.keyboard.type('meeting notes', { delay: 60 });
      await expect.poll(() => editorText(page)).not.toBe('');

      // No Save, no close: the editor stays open while the edit reaches Postgres.
      await expect
        .poll(() => fetchSectionContent(page, sectionId), { timeout: 15000 })
        .toMatch(/meeting|notes/);
      await expect(page.getByTestId('editor-shell')).toBeVisible();

      // Closing from the menu keeps the note (it isn't empty) and keeps its content.
      await page.getByTestId('editor-menu').click();
      await page.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(page.getByTestId('editor-shell')).toHaveCount(0);
      expect(await fetchSectionContent(page, sectionId)).toMatch(/meeting|notes/);
    } finally {
      await cleanup(page, tree.collectionId);
    }
  });

  test('opening an older note without typing does not autosave it', async ({ page }) => {
    // A legacy note (HTML, no CRDT snapshot) is seeded into the editor on open. That seed
    // isn't an edit: autosaving it would bump updated_at and reorder the recent feed.
    await gotoAppForSeeding(page);
    const tree = await seedTree(page, {
      collectionName: 'e2e-crdt-noautosave',
      sections: [{ type: 'wysiwyg', content: '<p>old note</p>', sequence: 10 }]
    });
    const sectionId = tree.sections[0].id;
    const updatedAt = () =>
      page.evaluate(async (sid) => {
        const sb = (window as unknown as { __SUPABASE_CLIENT__: any }).__SUPABASE_CLIENT__;
        const { data } = await sb.from('note_section').select('updated_at').eq('id', sid).single();
        return data?.updated_at as string;
      }, sectionId);

    try {
      const before = await updatedAt();
      await page.goto(`/app/sections/${sectionId}`);
      await expect(page.getByTestId('wysiwyg-content')).toContainText('old note');
      // Past the autosave debounce, with nothing typed.
      await page.waitForTimeout(3000);
      expect(await updatedAt()).toBe(before);
    } finally {
      await cleanup(page, tree.collectionId);
    }
  });
});
