import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { RequireAuth } from '@/lib/auth/RequireAuth';
import { useAuth } from '@/lib/auth/AuthContext';
import { YCodeEditor } from '@/components/editors/YCodeEditor';
import { YMarkdownEditor } from '@/components/editors/YMarkdownEditor';
import { YTipTapEditor } from '@/components/editors/YTipTapEditor';
import { ChecklistEditor } from '@/components/editors/ChecklistEditor';
import { ExcalidrawEditor } from '@/components/editors/ExcalidrawEditor';
import { TableEditor } from '@/components/editors/TableEditor';
import { TimelineEditor } from '@/components/editors/TimelineEditor';
import { CalendarEditor } from '@/components/editors/CalendarEditor';
import type { ChecklistItem, CreateNoteSection, NoteSection } from '@/lib/types';
import { useDeleteSection, useSection, useUpdateSection } from '@/lib/data/useSections';
import { useContainer } from '@/lib/data/useContainers';
import { useCollections } from '@/lib/data/useCollections';
import { queryKeys } from '@/lib/data/queryKeys';
import { SectionService } from '@/lib/services/sectionService';
import { EditorShell } from '@/components/sections/EditorShell';
import { useCallbackRef } from '@/lib/util/useCallbackRef';
import { useDocumentTitle } from '@/lib/util/useDocumentTitle';
import { showToast } from '@/lib/ui/toast';
import {
  copyNative,
  copyAsMarkdown,
  downloadCsv,
  nativeCopyLabel,
  hasMarkdownCopy,
  hasCsvDownload
} from '@/lib/util/sectionClipboard';
import { isOnline } from '@/lib/offline/onlineStatus';
import {
  acquireCrdtText,
  releaseCrdtText,
  destroyCrdtStore,
  encodeDocState,
  mergeServerSnapshot,
  subscribeLocalEdits,
  type CrdtHandle
} from '@/lib/offline/crdtSection';
import { isSectionEmpty, isWysiwygEmpty } from '@/lib/util/sectionContent';

// Autosave for the CRDT types: publish to the server once typing pauses, and at least this
// often during a long burst. Local durability (y-indexeddb) is instant either way; this is
// what makes the edit visible on other devices without a Save.
const AUTOSAVE_IDLE_MS = 1500;
const AUTOSAVE_MAX_WAIT_MS = 10_000;

const TYPE_TITLE: Record<NoteSection['type'], string> = {
  code: 'Code',
  wysiwyg: 'Text',
  checklist: 'Checklist',
  diagram: 'Diagram',
  markdown: 'Markdown',
  table: 'Table',
  timeline: 'Timeline',
  calendar: 'Calendar'
};

export function SectionEditorRoute() {
  return (
    <RequireAuth>
      <SectionEditor />
    </RequireAuth>
  );
}

function SectionEditor() {
  const params = useParams({ strict: false });
  const collectionId = params.collectionId as string;
  const containerId = params.containerId as string;
  const sectionId = params.sectionId as string;

  const navigate = useNavigate();
  // Read by id (not via the container list) so reassigning the section from inside
  // the editor stays coherent. The URL container is only the close destination.
  const { data: section, isPending } = useSection(sectionId);

  const close = useCallbackRef(() =>
    navigate({
      to: '/app/collections/$collectionId/containers/$containerId',
      params: { collectionId, containerId }
    })
  );

  useDocumentTitle(section?.title?.trim() || (section ? TYPE_TITLE[section.type] : 'Section'));

  if (isPending && !section) {
    return <Backdrop onClick={() => close()}>Loading section…</Backdrop>;
  }
  if (!section) {
    return (
      <Backdrop onClick={() => close()}>
        <div className="text-center">
          <p className="mb-4 text-red-600">Section not found</p>
          <button
            onClick={() => close()}
            className="rounded-lg bg-slate-500 px-6 py-2 text-white hover:bg-slate-600"
          >
            Go back
          </button>
        </div>
      </Backdrop>
    );
  }

  return (
    <SectionEditorPage
      key={section.id}
      section={section}
      containerId={section.note_container_id ?? ''}
      onClose={() => close()}
    />
  );
}

/**
 * Flat editor route (/app/sections/$sectionId) — opens any section by id, filed or
 * unfiled, from the home recent feed or a quick jot. Closes back to the home page.
 */
export function FlatSectionEditorRoute() {
  return (
    <RequireAuth>
      <FlatSectionEditor />
    </RequireAuth>
  );
}

function FlatSectionEditor() {
  const params = useParams({ strict: false });
  const sectionId = params.sectionId as string;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user } = useAuth();
  const { data: section, isPending } = useSection(sectionId);
  const { data: container } = useContainer(section?.note_container_id);
  const { data: collections } = useCollections();

  // The section is "filed" for me only if its collection is one I belong to. A section
  // shared with me lives in someone else's collection → unfiled for me.
  const isMyCollection = !!collections?.some((c) => c.id === container?.collection_id);

  // Opening a section I can't already access joins me to it (becomes unfiled for me).
  useEffect(() => {
    if (!section || !user || section.user_id === user.id) return;
    SectionService.openSharedSection(section.id).then((added) => {
      if (added) {
        qc.invalidateQueries({ queryKey: queryKeys.recentSections() });
        showToast('Added to your notes');
      }
    });
  }, [section?.id, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // A filed note (mine) closes back to its container page; otherwise close to home.
  const close = useCallbackRef(() => {
    if (section?.note_container_id && container?.collection_id && isMyCollection) {
      navigate({
        to: '/app/collections/$collectionId/containers/$containerId',
        params: { collectionId: container.collection_id, containerId: section.note_container_id }
      });
    } else {
      navigate({ to: '/app' });
    }
  });

  useDocumentTitle(section?.title?.trim() || (section ? TYPE_TITLE[section.type] : 'Section'));

  if (isPending && !section) {
    return <Backdrop onClick={() => close()}>Loading section…</Backdrop>;
  }
  if (!section) {
    return (
      <Backdrop onClick={() => close()}>
        <div className="text-center">
          <p className="mb-4 text-red-600">Section not found</p>
          <button
            onClick={() => close()}
            className="rounded-lg bg-slate-500 px-6 py-2 text-white hover:bg-slate-600"
          >
            Go back
          </button>
        </div>
      </Backdrop>
    );
  }

  return (
    <SectionEditorPage
      key={section.id}
      section={section}
      containerId={section.note_container_id ?? ''}
      onClose={() => close()}
    />
  );
}

function Backdrop({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClick();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-white p-4 text-slate-500"
    >
      {children}
    </div>
  );
}

function draftKey(id: string) {
  return `draft_${id}`;
}

function readDraft(id: string): string | null {
  try {
    return localStorage.getItem(draftKey(id));
  } catch {
    return null;
  }
}

function writeDraft(id: string, content: string) {
  try {
    localStorage.setItem(draftKey(id), content);
  } catch {
    /* localStorage unavailable */
  }
}

function clearDraft(id: string) {
  try {
    localStorage.removeItem(draftKey(id));
  } catch {
    /* localStorage unavailable */
  }
}

/**
 * Own a section's CRDT document for the lifetime of the editor. `ready` flips true once the
 * local store has loaded and any first-open seed is applied — render the editor only then,
 * so its initial content is present. The doc is destroyed on unmount.
 */
// Stable caret colors for collab presence; picked deterministically from the email so a
// user looks the same on every peer's screen.
const CARET_COLORS = ['#2563eb', '#dc2626', '#16a34a', '#d97706', '#7c3aed', '#db2777'];

function collabIdentity(email: string | undefined | null): { name: string; color: string } {
  const name = email?.split('@')[0] || 'anonymous';
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return { name, color: CARET_COLORS[hash % CARET_COLORS.length] };
}

function useCrdtHandle(section: NoteSection, enabled: boolean, plainSeed: boolean) {
  const [handle, setHandle] = useState<CrdtHandle | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const h = acquireCrdtText(section, plainSeed);
    setHandle(h);
    h.whenReady.then(() => {
      if (active) setReady(true);
    });
    return () => {
      active = false;
      releaseCrdtText(section.id);
    };
    // section.id is stable for the editor's lifetime (keyed by it upstream).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, section.id]);

  return { handle, ready };
}

function SectionEditorPage({
  section,
  containerId,
  onClose
}: {
  section: NoteSection;
  containerId: string;
  onClose: () => void;
}) {
  const update = useUpdateSection();
  const del = useDeleteSection();
  const { user } = useAuth();

  // Code + wysiwyg + markdown are CRDT-backed: their content lives in a Yjs doc persisted to
  // y-indexeddb, so edits are durable the instant they're typed. Checklist/diagram keep the
  // controlled-string path. Code and markdown seed the doc as plain text (they ARE plain
  // text — markdown source); wysiwyg seeds through TipTap (HTML → Y.XmlFragment).
  const isCrdt =
    section.type === 'code' || section.type === 'wysiwyg' || section.type === 'markdown';
  const isPlainText = section.type === 'code' || section.type === 'markdown';
  const { handle, ready: crdtReady } = useCrdtHandle(section, isCrdt, isPlainText);

  const [content, setContent] = useState(() => readDraft(section.id) ?? section.content);
  const [language, setLanguage] = useState(
    typeof section.meta?.language === 'string' ? section.meta.language : 'plaintext'
  );
  const [checklistData, setChecklistData] = useState<ChecklistItem[]>(section.checklist_data ?? []);
  const [title, setTitle] = useState(section.title ?? '');
  const [saving, setSaving] = useState(false);
  // A concurrent edit detected on save (LWW types only) — drives the conflict dialog.
  const [conflict, setConflict] = useState<NoteSection | null>(null);

  const qc = useQueryClient();
  // The server timestamp we loaded; a mismatch on save means someone else changed it.
  const baseUpdatedAt = useRef(section.updated_at);
  // The pending updates, stashed while the conflict dialog is open.
  const pendingUpdates = useRef<Partial<CreateNoteSection>>({});

  // The latest editor value, readable synchronously: merging the server snapshot on save
  // re-renders the wysiwyg editor, whose onChange lands here before React state catches up.
  const liveContent = useRef(content);

  function handleContentChange(next: string) {
    liveContent.current = next;
    setContent(next);
    writeDraft(section.id, next);
  }

  function buildUpdates(): Partial<CreateNoteSection> {
    // Materialize on flush: code/markdown read their plain Y.Text (the markdown source is
    // the canonical content); wysiwyg uses the live HTML kept by the editor's onChange (its
    // Y.XmlFragment holds the ProseMirror tree, not HTML); other types use their state.
    const nextContent = isPlainText && handle ? handle.text.toString() : liveContent.current;
    const updates: Partial<CreateNoteSection> = {
      content: nextContent,
      title: title.trim() || null
    };
    if (section.type === 'code') updates.meta = { ...section.meta, language };
    else if (section.type === 'checklist')
      // Drop blank items on save (e.g. the trailing empty row left after Enter → Escape).
      updates.checklist_data = checklistData.filter((it) => it.text.trim() !== '');
    // Persist the CRDT snapshot alongside the materialized content, so other clients seed
    // from the shared ops (no duplicate-text on independent re-seed).
    if (handle) updates.ydoc = encodeDocState(handle);
    return updates;
  }

  // A snapshot of the section as it currently looks on screen (including unsaved edits), so
  // the editor's Copy actions grab what you see — not the last-saved version. Code/markdown
  // live in the Y.Text; wysiwyg/diagram keep their live value in `content`; checklist in state.
  function liveSection(): NoteSection {
    return {
      ...section,
      content: isPlainText && handle ? handle.text.toString() : content,
      checklist_data: section.type === 'checklist' ? checklistData : section.checklist_data,
      meta: section.type === 'code' ? { ...section.meta, language } : section.meta
    };
  }

  const copyNativeNow = () =>
    copyNative(liveSection())
      .then(showToast)
      .catch(() => showToast('Copy failed'));
  const copyMarkdownNow = () =>
    copyAsMarkdown(liveSection())
      .then(showToast)
      .catch(() => showToast('Copy failed'));
  const downloadCsvNow = () => showToast(downloadCsv(liveSection()));

  // Write to the server. Editing a section you don't own joins you to it first (idempotent /
  // no-op if you already can write); skipped offline, where the save queues. Throws on failure.
  async function persist(updates: Partial<CreateNoteSection>, silent = false) {
    if (user && section.user_id !== user.id && isOnline()) {
      await SectionService.openSharedSection(section.id);
    }
    await update.mutateAsync({ id: section.id, containerId, updates, silent });
  }

  // The actual write + close. CRDT merge handles concurrent edits for code/wysiwyg; LWW
  // types (checklist/diagram) are guarded by the conflict pre-check in saveAndClose.
  async function performSave(updates: Partial<CreateNoteSection>) {
    try {
      await persist(updates);
      dirty.current = false;
      clearDraft(section.id);
      onClose();
    } catch (e) {
      console.error('Failed to save section:', e);
      closing.current = false;
      setSaving(false);
    }
  }

  // --- Autosave (CRDT types) ---------------------------------------------------------------
  // Without it, a CRDT edit stayed on this device until Save: closing the tab or walking away
  // left the server row empty, so the note looked blank everywhere else (and could be deleted
  // from another device as empty). Each local edit marks the doc dirty and (re)arms a debounce;
  // saves run one at a time; and leaving the page or the editor flushes what's pending.
  const dirty = useRef(false);
  // Set once Save/Close begins: autosave stands down so it can't race the final save, or
  // write to a section that Close is deleting as empty.
  const closing = useRef(false);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const maxTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveChain = useRef<Promise<void>>(Promise.resolve());

  function clearAutosaveTimers() {
    if (idleTimer.current) clearTimeout(idleTimer.current);
    if (maxTimer.current) clearTimeout(maxTimer.current);
    idleTimer.current = null;
    maxTimer.current = null;
  }

  // Queue a background save of the current doc if it has unsaved local edits. Resolves when
  // every queued save has settled; a failed save re-marks the doc dirty for the next attempt.
  const flushEdits = useCallbackRef((): Promise<void> => {
    if (!handle || !dirty.current) return saveChain.current;
    dirty.current = false;
    const h = handle;
    saveChain.current = saveChain.current.then(async () => {
      try {
        // Fold in ops that reached the server meanwhile — the save writes our whole doc.
        if (isOnline()) await mergeServerSnapshot(h, section.id);
        await persist(buildUpdates(), true);
      } catch (e) {
        dirty.current = true;
        console.error('Autosave failed:', e);
      }
    });
    return saveChain.current;
  });

  const autosave = useCallbackRef(() => {
    clearAutosaveTimers();
    if (closing.current) return;
    void flushEdits();
  });

  useEffect(() => {
    // After `ready`: the code/markdown first-open seed has run by then (it's skipped anyway).
    if (!handle || !crdtReady) return;
    const unsubscribe = subscribeLocalEdits(section.id, () => {
      if (closing.current) return;
      dirty.current = true;
      if (idleTimer.current) clearTimeout(idleTimer.current);
      idleTimer.current = setTimeout(autosave, AUTOSAVE_IDLE_MS);
      if (!maxTimer.current) maxTimer.current = setTimeout(autosave, AUTOSAVE_MAX_WAIT_MS);
    });
    // Tab hidden / closed / app backgrounded: publish now; the page may never come back.
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') autosave();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', autosave);
    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', autosave);
      // Leaving the editor some other way (browser back, a link): publish what's pending.
      autosave();
    };
    // section.id is stable for the editor's lifetime (keyed by it upstream).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handle, crdtReady]);

  // Save & close (back button, Escape, Ctrl/Cmd+S).
  const saveAndClose = useCallbackRef(async () => {
    if (saving || conflict) return;
    setSaving(true);
    // Take over from autosave: let an in-flight save land, then write the final state below.
    closing.current = true;
    clearAutosaveTimers();
    await saveChain.current;
    // CRDT types: fold in whatever reached the server since we opened (the save writes our
    // whole doc as the shared snapshot, so un-merged remote ops would be lost).
    if (handle && isOnline()) await mergeServerSnapshot(handle, section.id);
    const updates = buildUpdates();
    // LWW types: if the section changed under us since we opened it, don't silently
    // overwrite — surface the choice. (CRDT types merge, so they skip this.)
    const isLww =
      section.type === 'checklist' ||
      section.type === 'diagram' ||
      section.type === 'timeline' ||
      section.type === 'calendar';
    if (isLww && isOnline()) {
      const current = await SectionService.getSection(section.id).catch(() => null);
      if (current && current.updated_at !== baseUpdatedAt.current) {
        pendingUpdates.current = updates;
        setConflict(current);
        closing.current = false;
        setSaving(false);
        return;
      }
    }
    await performSave(updates);
  });

  // Conflict dialog actions.
  const overwriteConflict = useCallbackRef(async () => {
    setConflict(null);
    setSaving(true);
    await performSave(pendingUpdates.current);
  });
  const saveConflictAsCopy = useCallbackRef(async () => {
    setConflict(null);
    setSaving(true);
    try {
      const u = pendingUpdates.current;
      await SectionService.createSection({
        note_container_id: section.note_container_id,
        type: section.type,
        content: u.content ?? '',
        title: u.title ?? null,
        meta: u.meta,
        checklist_data: u.checklist_data
      });
      qc.invalidateQueries({ queryKey: queryKeys.sections(containerId) });
      qc.invalidateQueries({ queryKey: queryKeys.recentSections() });
      clearDraft(section.id);
      onClose();
    } catch (e) {
      console.error('Failed to save a copy:', e);
      setSaving(false);
    }
  });
  const discardConflict = useCallbackRef(() => {
    setConflict(null);
    // Drop our edits and reload the other person's version.
    qc.invalidateQueries({ queryKey: queryKeys.section(section.id) });
    qc.invalidateQueries({ queryKey: queryKeys.sections(containerId) });
    qc.invalidateQueries({ queryKey: queryKeys.recentSections() });
    clearDraft(section.id);
    onClose();
  });

  // Cancel: a section that was never given content gets deleted. For string-based types we
  // also revert (the draft was never persisted). CRDT types autosave, so Cancel publishes any
  // edit still pending and closes; there is nothing to revert.
  const cancel = useCallbackRef(async () => {
    if (saving) return;
    closing.current = true;
    clearAutosaveTimers();
    // Let an in-flight autosave land first, so it can't write to a section deleted below.
    await saveChain.current;
    // Emptiness from the *current* doc: code from its Y.Text, wysiwyg from the live HTML,
    // others from the (saved) section.
    const emptyNow =
      isPlainText && handle
        ? handle.text.length === 0
        : section.type === 'wysiwyg'
          ? isWysiwygEmpty(content)
          : isSectionEmpty(section);
    if (emptyNow) {
      try {
        await del.mutateAsync({ id: section.id, containerId });
        if (isCrdt) await destroyCrdtStore(section.id);
      } catch (e) {
        console.error('Failed to delete empty section:', e);
      }
    } else if (isCrdt) {
      await flushEdits();
    }
    clearDraft(section.id);
    onClose();
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        saveAndClose();
      } else if (e.key === 'Escape') {
        // The spreadsheet editor is complex enough that Escape belongs to it (exit cell
        // edit, cancel a selection/formula, dismiss its menus) rather than closing the
        // editor. Let Univer handle it; the user saves explicitly (back button / Cmd+S).
        if (section.type === 'table') return;
        e.preventDefault();
        saveAndClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [saveAndClose, section.type]);

  const editorBody = (
    <>
      {section.type === 'code' &&
        (crdtReady && handle ? (
          <YCodeEditor
            text={handle.text}
            awareness={handle.awareness}
            language={language}
            onLanguageChange={setLanguage}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-slate-400">
            Loading…
          </div>
        ))}
      {section.type === 'markdown' &&
        (crdtReady && handle ? (
          <YMarkdownEditor text={handle.text} awareness={handle.awareness} />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-slate-400">
            Loading…
          </div>
        ))}
      {section.type === 'wysiwyg' &&
        (crdtReady && handle ? (
          <YTipTapEditor
            fragment={handle.fragment}
            awareness={handle.awareness}
            user={collabIdentity(user?.email)}
            initial={content}
            onChange={handleContentChange}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-slate-400">
            Loading…
          </div>
        ))}
      {section.type === 'checklist' && (
        <ChecklistEditor value={checklistData} onChange={setChecklistData} />
      )}
      {section.type === 'diagram' && (
        <ExcalidrawEditor initial={content} onChange={handleContentChange} />
      )}
      {section.type === 'table' && <TableEditor initial={content} onChange={handleContentChange} />}
      {section.type === 'timeline' && (
        <TimelineEditor initial={content} onChange={handleContentChange} />
      )}
      {section.type === 'calendar' && (
        <CalendarEditor initial={content} onChange={handleContentChange} />
      )}
    </>
  );

  const conflictDialog = conflict && (
    <div
      data-testid="conflict-dialog"
      onClick={(e) => e.stopPropagation()}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4"
    >
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-2xl">
        <h2 className="mb-2 text-lg font-semibold text-slate-900">
          This note changed while you were editing
        </h2>
        <p className="mb-5 text-sm text-slate-600">
          Someone else saved it since you opened it. Saving now would overwrite their changes. You
          can keep both by saving yours as a copy.
        </p>
        <div className="flex flex-col gap-2">
          <button
            onClick={() => saveConflictAsCopy()}
            className="rounded-lg bg-blue-500 px-4 py-2 font-medium text-white hover:bg-blue-600"
          >
            Save as a copy
          </button>
          <button
            onClick={() => overwriteConflict()}
            className="rounded-lg border border-slate-300 px-4 py-2 font-medium text-slate-700 hover:bg-slate-100"
          >
            Overwrite their changes
          </button>
          <button
            onClick={() => discardConflict()}
            className="rounded-lg px-4 py-2 font-medium text-slate-500 hover:bg-slate-100"
          >
            Discard mine &amp; keep theirs
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <EditorShell
        section={section}
        title={title}
        onTitleChange={setTitle}
        saving={saving}
        onSaveAndClose={() => saveAndClose()}
        onCancel={() => cancel()}
        actions={[
          { label: nativeCopyLabel(section.type), onClick: copyNativeNow },
          ...(hasMarkdownCopy(section.type)
            ? [{ label: 'Copy as Markdown', onClick: copyMarkdownNow }]
            : []),
          ...(hasCsvDownload(section.type)
            ? [{ label: 'Download CSV', onClick: downloadCsvNow }]
            : [])
        ]}
      >
        {editorBody}
      </EditorShell>
      {conflictDialog}
    </>
  );
}
