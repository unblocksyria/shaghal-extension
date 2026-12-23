import { formErrorMessage, type ApiError } from '../../../lib/api';
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import {
  EVIDENCE_ACCEPT,
  captureScreenshot,
  fromFile,
  needsUpload,
  uploadPendingEvidence,
  withEdits,
  type PendingEvidence,
} from '../../../lib/evidence';
import { directionOf, activeLanguage, i18next } from '../../../lib/i18n';
import { getSavedEmail, watchSavedEmail } from '../../../lib/settings';
import { siteOf } from '../../../lib/url';
import { prefetchTurnstileToken, type TurnstileAction } from '../../../lib/turnstile';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import {
  EditorBusyError,
  closeEditorWindow,
  editInWindow,
  focusEditorWindow,
  isEditorOpen,
  watchEditor,
} from '../../../lib/editorWindow';
import type { EditedScreenshot } from '../../../lib/imageEdits';
import { ScreenshotEditor } from '../../../components/editor/ScreenshotEditor';
import { EvidenceThumbs } from './EvidenceThumbs';
import { VerificationSlot } from './VerificationSlot';
import { TestQueue } from './TestQueue';
import { ArrowLeft, ArrowRight, Camera, Check, Upload } from 'lucide-react';

/*
  The panel's spacing runs on a 4px grid: 20 around and between a card's
  blocks, 8 inside a block, 4 between a title and its line.
*/
export const cardStyle: React.CSSProperties = {
  backgroundColor: 'var(--us-card)',
  border: '1px solid var(--us-border)',
  borderRadius: 'var(--us-radius-card)',
  padding: 20,
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: 20,
  boxShadow: 'var(--shadow-syrian-card)',
};

/** A view's heading: the service, the form or the message. */
export const titleStyle: React.CSSProperties = {
  fontSize: 'var(--us-text-xl)',
  fontWeight: 500,
  margin: 0,
  color: 'var(--us-text-primary)',
  letterSpacing: 'var(--us-title-tracking)',
  lineHeight: '26px',
};

/** A section's heading inside a card, such as "What works". */
export const sectionTitleStyle: React.CSSProperties = {
  ...titleStyle,
  fontSize: 'var(--us-text-lg)',
  lineHeight: '22px',
};

/** Muted small print: field help, dates, notes under a button. */
export const hintStyle: React.CSSProperties = {
  margin: 0,
  fontSize: 'var(--us-text-xs)',
  color: 'var(--us-text-muted)',
  lineHeight: '18px',
};

/** Muted running text one step up, such as a view's introduction. */
export const detailStyle: React.CSSProperties = {
  ...hintStyle,
  fontSize: 'var(--us-text-sm)',
  lineHeight: '20px',
};

/** A list without bullets, such as rows of services, that screen readers still count. */
export const listStyle: React.CSSProperties = {
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: 8,
};

/** Danger-coloured text, for a refusal or an error. */
export const errorStyle: React.CSSProperties = { ...hintStyle, color: 'var(--us-danger)' };

export function FormShell(props: {
  backLabel: string;
  onBack: () => void;
  title: string;
  intro: string;
  children: React.ReactNode;
  /**
   * The send button and what goes with it, outside the fieldset that is
   * disabled while sending, so a verification shown there can be cancelled.
   */
  footer?: React.ReactNode;
  busy?: boolean;
  trackDraft?: boolean;
  /** A restored draft counts as unsaved work, so Back and unload still ask before it goes. */
  restored?: boolean;
  /** Runs when the tester confirms they want the stored draft gone. */
  onDiscardDraft?: () => void;
  /** Fires the first time the tester changes anything, so the draft can be kept. */
  onTouched?: () => void;
}) {
  const trackDraft = props.trackDraft !== false;
  const [changed, setChanged] = useState(false);
  // Restored work never fires a change event, so it counts as work too.
  const dirty = props.restored === true || changed;
  const [confirming, setConfirming] = useState(false);
  // The view that just opened starts here, so screen readers are told it did.
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    heading.current?.focus();
  }, []);
  const discard = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (confirming) {
      if (typeof discard.current?.showModal === 'function') discard.current.showModal();
      else discard.current?.setAttribute('open', '');
    }
  }, [confirming]);
  useEffect(() => {
    if (!trackDraft || !dirty) return;
    const guard = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty, trackDraft]);
  // Back points left in LTR and right in RTL.
  const Back = directionOf(activeLanguage()) === 'rtl' ? ArrowRight : ArrowLeft;
  const { t } = useTranslation();
  // Anything the tester changes counts as work, both for the guard and for the draft.
  const touch = () => {
    if (!trackDraft) return;
    setChanged(true);
    props.onTouched?.();
  };
  return (
    <section className="us-animate-fade" style={cardStyle}>
      <button
        type="button"
        className="us-link us-link-back"
        onClick={() => (trackDraft && dirty ? setConfirming(true) : props.onBack())}
        disabled={props.busy}
      >
        <Back size={14} aria-hidden="true" /> {props.backLabel}
      </button>
      <div style={{ display: 'grid', gap: 4 }}>
        <h1 ref={heading} tabIndex={-1} style={titleStyle}>
          {props.title}
        </h1>
        <p style={detailStyle}>{props.intro}</p>
      </div>
      <fieldset
        onChangeCapture={touch}
        onClickCapture={(event) => {
          if ((event.target as HTMLElement).closest('button')) touch();
        }}
        // A dropped or pasted file adds work without a change event, so it counts as touched.
        onDropCapture={(event) => {
          if (Array.from(event.dataTransfer?.types ?? []).includes('Files')) touch();
        }}
        onPasteCapture={(event) => {
          if (event.clipboardData.files.length > 0) touch();
        }}
        disabled={props.busy}
        style={{ border: 0, padding: 0, margin: 0, minWidth: 0, display: 'grid', gap: 20 }}
      >
        {props.children}
      </fieldset>
      {props.footer}
      {trackDraft && <p style={{ ...hintStyle, textAlign: 'center' }}>{t('form.draftKept')}</p>}
      {confirming && (
        <dialog
          ref={discard}
          className="us-dialog"
          aria-labelledby="discard-draft-title"
          aria-describedby="discard-draft-text"
          onCancel={() => setConfirming(false)}
          style={{
            ...cardStyle,
            gap: 8,
            width: 'calc(100% - 32px)',
            maxWidth: 320,
            color: 'var(--us-text-primary)',
            boxShadow: '0 20px 48px rgba(0, 0, 0, 0.25)',
          }}
        >
          <h2 id="discard-draft-title" style={sectionTitleStyle}>
            {t('form.discardTitle')}
          </h2>
          <p id="discard-draft-text" style={detailStyle}>
            {t('form.discardText')}
          </p>
          {/* As in the editor's own prompt: the safe choice first, the loss in red. */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 12 }}>
            <Button size="sm" onClick={() => setConfirming(false)} autoFocus>
              {t('form.keepEditing')}
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={() => {
                props.onDiscardDraft?.();
                props.onBack();
              }}
            >
              {t('form.discardDraft')}
            </Button>
          </div>
        </dialog>
      )}
    </section>
  );
}

// Shared across forms. Together with isEditorOpen(), these block new captures
// and uploads while a capture or an inline editor is in progress.
let pendingCaptures = 0;
const inlineEditors = new Set<symbol>();

export interface ScreenshotList {
  items: PendingEvidence[];
  error: string | null;
  /** Captures the active tab. Resolves to the new screenshot, or null if none was added. */
  take: () => Promise<PendingEvidence | null>;
  /** Adds files picked from disk or dropped on the form. Resolves to what was added, in order. */
  add: (files: File[], room: number) => PendingEvidence[];
  remove: (id: string) => void;
  /** Records a screenshot's upload URL so a retry does not upload it again. */
  replace: (item: PendingEvidence) => void;
  /** Applies new edits to a screenshot. `null` removes all edits. */
  edit: (id: string, edited: EditedScreenshot | null) => void;
  clear: () => void;
}

/** The list key the forms with a single screenshot list use. */
export const SINGLE_LIST_KEY = 'form';

/**
 * Screenshot lists by key, e.g. one per report part.
 *
 * With `pageUrl`, capturing a different site needs a second press. The panel
 * stays open across tabs, so a capture can hit the wrong site, but services
 * also route through other sites (sign-in, payment) on purpose.
 */
export function useScreenshotLists(pageUrl?: string | null): {
  list: (key: string) => ScreenshotList;
  /** Every list as it stands, for reading into a draft. */
  entries: () => Record<string, PendingEvidence[]>;
  /** Puts a restored draft's screenshots back, freeing the previews it replaces. */
  restore: (next: Record<string, PendingEvidence[]>) => void;
} {
  const { t } = useTranslation();
  const [byKey, setByKey] = useState<Record<string, PendingEvidence[]>>({});
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  // `${key} ${site}` of the last held-back capture. A second press for it captures.
  const [heldFor, setHeldFor] = useState<string | null>(null);

  // Previews are object URLs, so revoke them all on unmount.
  const current = useRef(byKey);
  useEffect(() => {
    current.current = byKey;
  }, [byKey]);
  useEffect(
    () => () => {
      for (const items of Object.values(current.current))
        for (const item of items) URL.revokeObjectURL(item.previewUrl);
    },
    [],
  );

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const expected = siteOf(pageUrl);

  const list = (key: string): ScreenshotList => ({
    items: byKey[key] ?? [],
    error: failure?.key === key ? failure.message : null,
    take: async () => {
      if (pendingCaptures > 0 || isEditorOpen() || inlineEditors.size > 0) return null;
      pendingCaptures += 1;
      setFailure(null);
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        const site = siteOf(tab?.url);
        if (expected !== '' && site !== expected && heldFor !== `${key} ${site}`) {
          setHeldFor(`${key} ${site}`);
          setFailure({
            key,
            message: t('form.wrongTab', {
              site: site === '' ? t('form.anotherPage') : site,
              expected,
            }),
          });
          return null;
        }
        setHeldFor(null);
        const item = await captureScreenshot(tab?.windowId ?? chrome.windows.WINDOW_ID_CURRENT);
        const [after] = await chrome.tabs.query({ active: true, windowId: tab?.windowId });
        if (!mounted.current || after?.id !== tab?.id || after?.url !== tab?.url) {
          URL.revokeObjectURL(item.previewUrl);
          if (mounted.current) setFailure({ key, message: t('form.tabChanged') });
          return null;
        }
        setByKey((lists) => ({ ...lists, [key]: [...(lists[key] ?? []), item] }));
        return item;
      } catch (captureError) {
        setFailure({
          key,
          message: t('form.captureFailed', {
            error: captureError instanceof Error ? captureError.message : String(captureError),
          }),
        });
        return null;
      } finally {
        pendingCaptures -= 1;
      }
    },
    add: (files: File[], room: number) => {
      if (files.length === 0) return [];
      const added: PendingEvidence[] = [];
      let message: string | null = null;
      for (const file of files) {
        if (added.length >= room) {
          message = i18next.t('form.listFull');
          break;
        }
        try {
          added.push(fromFile(file));
        } catch (pickError) {
          if (message === null) message = pickError instanceof Error ? pickError.message : String(pickError);
        }
      }
      setFailure(message === null ? null : { key, message });
      if (added.length > 0) setByKey((lists) => ({ ...lists, [key]: [...(lists[key] ?? []), ...added] }));
      return added;
    },
    remove: (id: string) => {
      const removed = (byKey[key] ?? []).find((item) => item.id === id);
      if (removed !== undefined) URL.revokeObjectURL(removed.previewUrl);
      setByKey((lists) => ({ ...lists, [key]: (lists[key] ?? []).filter((item) => item.id !== id) }));
    },
    clear: () => {
      for (const item of byKey[key] ?? []) URL.revokeObjectURL(item.previewUrl);
      setByKey((lists) => ({ ...lists, [key]: [] }));
    },
    // Copies only the upload URL, and only if the blob is unchanged. An edit made
    // during the upload is kept and uploaded on the next send.
    replace: (next: PendingEvidence) =>
      setByKey((lists) => ({
        ...lists,
        [key]: (lists[key] ?? []).map((item) =>
          item.id === next.id && item.blob === next.blob
            ? { ...item, uploadedUrl: next.uploadedUrl, uploadedAt: next.uploadedAt }
            : item,
        ),
      })),
    edit: (id: string, edited: EditedScreenshot | null) => {
      // Read the latest list. The edit returns from its window long after the click.
      const item = (current.current[key] ?? []).find((candidate) => candidate.id === id);
      if (item === undefined) return;
      const next = withEdits(item, edited);
      URL.revokeObjectURL(item.previewUrl);
      setByKey((lists) => ({
        ...lists,
        [key]: (lists[key] ?? []).map((candidate) => (candidate.id === id ? next : candidate)),
      }));
    },
  });

  const entries = (): Record<string, PendingEvidence[]> => byKey;

  const restore = (next: Record<string, PendingEvidence[]>): void => {
    const kept = new Set(
      Object.values(next)
        .flat()
        .map((item) => item.id),
    );
    for (const items of Object.values(byKey))
      for (const item of items) if (!kept.has(item.id)) URL.revokeObjectURL(item.previewUrl);
    setByKey(next);
  };

  return { list, entries, restore };
}

/** The forms with one screenshot list. `restore` puts a draft's list back in one go. */
export function useScreenshots(pageUrl?: string | null): ScreenshotList & {
  restore: (next: Record<string, PendingEvidence[]>) => void;
} {
  const lists = useScreenshotLists(pageUrl);
  return { ...lists.list(SINGLE_LIST_KEY), restore: lists.restore };
}

/**
 * Upload URLs are kept in the list, so a resend after a refusal reuses them.
 * Refuses while a capture or editor is open, since that screenshot would go unedited.
 */
/**
 * Uploads every screenshot in `lists`, in order, and returns their addresses
 * per list. Each upload needs its own verification, so the next one is
 * fetched while the current file uploads, and the last upload fetches the
 * token for `then`, the form send that follows.
 */
export async function uploadScreenshots(
  lists: ScreenshotList[],
  type: 'submission' | 'correction' | 'functionality_report',
  then: TurnstileAction,
): Promise<{ ok: true; urls: string[][] } | { ok: false; message: string }> {
  if (pendingCaptures > 0 || inlineEditors.size > 0) {
    return { ok: false, message: i18next.t('form.finishCapturing') };
  }
  if (isEditorOpen()) {
    focusEditorWindow();
    return { ok: false, message: i18next.t('form.editorOpen') };
  }
  const queue = lists.flatMap((list, index) => list.items.map((item) => ({ list, index, item })));
  const urls: string[][] = lists.map(() => []);
  for (const [position, { list, index, item }] of queue.entries()) {
    // Starting the upload claims any token fetched ahead for it before the next one is asked for.
    const upload = uploadPendingEvidence(item, type);
    const following = queue.slice(position + 1).find((next) => needsUpload(next.item));
    if (following !== undefined) prefetchTurnstileToken('upload');
    else prefetchTurnstileToken(then);
    const result = await upload;
    if (!result.ok)
      return { ok: false, message: i18next.t('form.uploadFailed', { message: formErrorMessage(result.error) }) };
    if (result.data !== item) list.replace(result.data);
    urls[index]!.push(result.data.uploadedUrl as string);
  }
  return { ok: true, urls };
}

/** Whether the editor window is open. Re-renders when it opens or closes. */
function useEditorOpen(): boolean {
  return useSyncExternalStore(watchEditor, isEditorOpen);
}

/**
 * A form's screenshot list, from a capture, a picked file or a dropped one.
 * Each new image opens in the editor. `locked` freezes the list while sending,
 * so what is sent matches what is shown.
 */
export function ScreenshotField(props: {
  screenshots: ScreenshotList;
  label?: string;
  hint?: string;
  max?: number;
  locked?: boolean;
  /**
   * Takes a pasted image anywhere in the element around the field, such as a
   * report part with its note, instead of in the field alone.
   */
  pasteFromParent?: boolean;
}) {
  const { t } = useTranslation();
  const { items, error, take, add, remove, edit } = props.screenshots;
  const locked = props.locked ?? false;
  const max = props.max ?? 10;
  const full = items.length >= max;
  const editorOpen = useEditorOpen();
  // The screenshot being edited and where. 'panel' is the fallback when no window can open.
  const [editing, setEditing] = useState<{ item: PendingEvidence; label: string; where: 'window' | 'panel' } | null>(
    null,
  );
  const [capturing, setCapturing] = useState(false);
  const [picking, setPicking] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // How many file drags are over the field, so passing over a child keeps it lit.
  const dragDepth = useRef(0);
  const alive = useRef(true);
  const inlineId = useRef(Symbol());
  useEffect(() => {
    alive.current = true;
    const id = inlineId.current;
    return () => {
      alive.current = false;
      inlineEditors.delete(id);
    };
  }, []);
  const inWindow = editing?.where === 'window';
  // Resolves the openEditor that fell back to the panel editor, once it closes.
  const settleInline = useRef<(() => void) | null>(null);

  const closeInlineEditor = () => {
    inlineEditors.delete(inlineId.current);
    setEditing(null);
    const settle = settleInline.current;
    settleInline.current = null;
    settle?.();
  };

  // Close this form's editor window on unmount.
  const ownsWindow = useRef(false);
  useEffect(() => {
    ownsWindow.current = inWindow;
  }, [inWindow]);
  useEffect(
    () => () => {
      if (ownsWindow.current) closeEditorWindow();
    },
    [],
  );

  const openEditor = async (item: PendingEvidence, label: string) => {
    // Only one editor at a time. If a window editor is open, focus it instead.
    if (isEditorOpen()) {
      focusEditorWindow();
      return;
    }
    if (editing !== null) return;
    setEditing({ item, label, where: 'window' });
    try {
      const outcome = await editInWindow({ source: item.original ?? item.blob, edits: item.edits, label });
      if (outcome !== undefined) edit(item.id, outcome);
      setEditing((open) => (open?.item.id === item.id && open.where === 'window' ? null : open));
    } catch (openError) {
      if (openError instanceof EditorBusyError) {
        focusEditorWindow();
        setEditing(null);
      } else if (alive.current) {
        // No window would open, so edit in the panel and hold whoever opened
        // this until the editor closes, so a queue of files opens in turn.
        inlineEditors.add(inlineId.current);
        setEditing({ item, label, where: 'panel' });
        await new Promise<void>((resolve) => {
          settleInline.current = resolve;
        });
      }
    }
  };

  // Open each capture in the editor right away so private details can be hidden.
  const capture = async () => {
    if (capturing || picking || locked || full) return;
    setCapturing(true);
    try {
      const item = await take();
      if (item !== null && alive.current) await openEditor(item, t('evidence.item', { n: items.length + 1 }));
    } finally {
      setCapturing(false);
    }
  };

  /**
   * Picked and dropped files land in the list like a capture does, then open in
   * the editor one at a time so the tester can crop them and hide details.
   */
  const pick = (files: File[]) => {
    if (locked || full || editorOpen || capturing || picking || editing !== null || files.length === 0) return;
    const added = add(files, max - items.length);
    if (added.length === 0) return;
    setRefusal(null);
    setPicking(true);
    void (async () => {
      try {
        for (const [index, item] of added.entries()) {
          if (!alive.current) return;
          await openEditor(item, t('evidence.item', { n: items.length + index + 1 }));
        }
      } finally {
        if (alive.current) setPicking(false);
      }
    })();
  };

  const overFiles = (event: React.DragEvent) =>
    !locked && Array.from(event.dataTransfer?.types ?? []).includes('Files');

  // Why a drop is refused right now, or null while it can come in.
  const dropRefusal = (): string | null => {
    if (editorOpen) return t('form.finishEditorFirst');
    if (capturing || picking || editing !== null) return t('form.finishCapturing');
    if (full) return t('form.listFull');
    return null;
  };

  // A pasted image goes in like a dropped one (issue 46). A paste without an
  // image, such as text into a note, is left alone.
  const onPaste = useEffectEvent((event: ClipboardEvent) => {
    const files = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith('image/'));
    if (locked || files.length === 0) return;
    event.preventDefault();
    const refusal = dropRefusal();
    setRefusal(refusal);
    if (refusal !== null) return;
    pick(files);
  });
  const wrapper = useRef<HTMLDivElement>(null);
  const pasteFromParent = props.pasteFromParent === true;
  useEffect(() => {
    const target = pasteFromParent ? (wrapper.current?.parentElement ?? null) : wrapper.current;
    if (target === null) return;
    const listener = (event: Event) => onPaste(event as ClipboardEvent);
    target.addEventListener('paste', listener);
    return () => target.removeEventListener('paste', listener);
  }, [pasteFromParent]);

  const discard = (id: string) => {
    if (editing?.item.id === id) {
      if (editing.where === 'window') closeEditorWindow();
      closeInlineEditor();
    }
    remove(id);
  };

  const status = inWindow
    ? t('form.editingWindow', { label: editing.label })
    : editorOpen
      ? t('form.finishEditorFirst')
      : items.length > 0
        ? t('form.cropHint')
        : null;

  const busy = full || locked || editorOpen || capturing || picking || editing !== null;

  return (
    <div
      ref={wrapper}
      className="us-dropzone"
      data-dropping={dropping}
      style={{ display: 'grid', gap: 8 }}
      onDragEnter={(event) => {
        if (!overFiles(event)) return;
        dragDepth.current += 1;
        setDropping(true);
      }}
      onDragOver={(event) => {
        if (overFiles(event)) event.preventDefault();
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDropping(false);
      }}
      onDrop={(event) => {
        dragDepth.current = 0;
        setDropping(false);
        if (!overFiles(event)) return;
        event.preventDefault();
        const refusal = dropRefusal();
        setRefusal(refusal);
        if (refusal !== null) return;
        pick(Array.from(event.dataTransfer?.files ?? []));
      }}
    >
      {props.label !== undefined && <span className="us-label">{props.label}</span>}
      <EvidenceThumbs
        evidence={items}
        editingId={inWindow ? editing.item.id : null}
        onRemove={locked ? undefined : discard}
        onEdit={locked ? undefined : (item, label) => void openEditor(item, label)}
      />
      {status !== null && (
        <p style={hintStyle} aria-live="polite">
          {status}
        </p>
      )}
      {editing?.where === 'panel' && (
        <ScreenshotEditor
          key={editing.item.id}
          source={editing.item.original ?? editing.item.blob}
          edits={editing.item.edits}
          label={editing.label}
          onCancel={closeInlineEditor}
          onSave={(edited: EditedScreenshot | null) => {
            edit(editing.item.id, edited);
            closeInlineEditor();
          }}
        />
      )}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Button
          variant="surface"
          size="sm"
          onClick={() => void capture()}
          disabled={busy}
          icon={<Camera size={14} aria-hidden="true" />}
        >
          {capturing && editing === null
            ? t('form.capturing')
            : items.length === 0
              ? t('form.addScreenshot')
              : t('form.addAnother')}
        </Button>
        <Button
          variant="surface"
          size="sm"
          onClick={() => fileInput.current?.click()}
          disabled={busy}
          icon={<Upload size={14} aria-hidden="true" />}
        >
          {t('form.uploadImages')}
        </Button>
        <input
          ref={fileInput}
          type="file"
          accept={EVIDENCE_ACCEPT}
          multiple
          // Upload images opens it; as a tab stop of its own it would take focus out of sight.
          tabIndex={-1}
          aria-label={t('form.uploadImages')}
          style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }}
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            // Let the same file be chosen again after it was taken out.
            event.target.value = '';
            pick(files);
          }}
        />
      </div>
      <p style={hintStyle}>{t('form.dropHint')}</p>
      {props.hint !== undefined && <p style={hintStyle}>{props.hint}</p>}
      {error !== null && <p style={errorStyle}>{error}</p>}
      {error === null && refusal !== null && <p style={errorStyle}>{refusal}</p>}
    </div>
  );
}

export function useSavedEmail(): [string, (value: string) => void] {
  const [email, setEmail] = useState('');
  const changed = useRef(false);
  useEffect(() => {
    let active = true;
    void getSavedEmail().then((value) => {
      if (active && !changed.current) setEmail(value);
    });
    // Forms stay mounted under Settings, so pick up an email saved there.
    const stop = watchSavedEmail(setEmail);
    return () => {
      active = false;
      stop();
    };
  }, []);
  return [
    email,
    (value) => {
      changed.current = true;
      setEmail(value);
    },
  ];
}

/**
 * The optional email. `error` shows under the field and marks it invalid; a
 * new error also takes the tester to the field, and typing clears it.
 */
export function EmailField(props: {
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
  onClearError?: () => void;
}) {
  const { t } = useTranslation();
  const field = useRef<HTMLInputElement>(null);
  const error = props.error ?? null;
  useEffect(() => {
    if (error !== null) field.current?.focus();
  }, [error]);
  return (
    <Input
      ref={field}
      label={t('common.yourEmail')}
      type="email"
      dir="ltr"
      autoComplete="email"
      maxLength={254}
      placeholder={t('common.emailPlaceholder')}
      value={props.value}
      onChange={(event) => {
        props.onChange(event.target.value);
        props.onClearError?.();
      }}
      helperText={t('form.emailHelp')}
      error={error}
    />
  );
}

export function FormFooter(props: {
  label: string;
  busyLabel: string;
  busy: boolean;
  /**
   * The first verified request a send makes: an upload when screenshots are
   * waiting, else the form itself. Fetched as the pointer reaches Send.
   */
  verify?: TurnstileAction;
  /** Why the form can't be sent yet, or null if it can. */
  blocker: string | null;
  note: string;
  error: string | null;
  /** Shown with the error when an earlier send could not be confirmed. */
  onDiscard?: (() => void) | null;
  onSubmit: () => void;
}) {
  const { t } = useTranslation();
  const noteId = useId();
  // Blocked or sending, the button stays focusable and says why through the
  // note under it, instead of dropping out of the tab order.
  const blocked = props.busy || props.blocker !== null;
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {props.error !== null && (
        <p style={{ ...detailStyle, color: 'var(--us-danger)' }} role="alert">
          {props.error}
        </p>
      )}
      {props.onDiscard != null && (
        <Button size="md" fullWidth disabled={props.busy} onClick={props.onDiscard}>
          {t('receipts.discard')}
        </Button>
      )}
      <VerificationSlot>
        <Button
          variant="primary"
          size="lg"
          fullWidth
          aria-disabled={blocked}
          aria-busy={props.busy}
          aria-describedby={noteId}
          onClick={() => {
            if (!blocked) props.onSubmit();
          }}
          onPointerEnter={() => props.blocker === null && props.verify && prefetchTurnstileToken(props.verify)}
          onFocus={() => props.blocker === null && props.verify && prefetchTurnstileToken(props.verify)}
        >
          {props.busy ? props.busyLabel : props.label}
        </Button>
      </VerificationSlot>
      <p id={noteId} style={{ ...hintStyle, textAlign: 'center' }}>
        {props.blocker ?? props.note}
      </p>
    </div>
  );
}

/**
 * A form's error line. `showApiError` also offers to discard an earlier send the
 * API could not confirm; discarding risks a duplicate if that send did arrive.
 */
export function useFormError() {
  const [error, setMessage] = useState<string | null>(null);
  const [discard, setDiscard] = useState<(() => Promise<void>) | null>(null);
  const setError = (message: string | null) => {
    setMessage(message);
    setDiscard(null);
  };
  const showApiError = (apiError: ApiError) => {
    setMessage(formErrorMessage(apiError));
    setDiscard(apiError.discard === undefined ? null : () => apiError.discard!);
  };
  const onDiscard =
    discard === null
      ? null
      : () => {
          setDiscard(null);
          discard().then(
            () => setMessage(i18next.t('receipts.discarded')),
            () => setMessage(i18next.t('receipts.storageFailed')),
          );
        };
  return { error, setError, showApiError, onDiscard };
}

/**
 * Asked once when a form that reviewers verify by screenshot is sent without
 * one: add a screenshot, or send anyway. `fieldId` names the screenshot field
 * that "Add a screenshot" takes the tester to.
 */
export function NoEvidencePrompt(props: { message: string; fieldId: string; onSendAnyway: () => void }) {
  const { t } = useTranslation();
  const toField = () => {
    const field = document.getElementById(props.fieldId);
    field?.scrollIntoView?.({ block: 'center' });
    field?.querySelector('button')?.focus();
  };
  return (
    <div className="us-callout us-callout-gold" role="alert" style={{ display: 'grid', gap: 12 }}>
      <span>{props.message}</span>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <Button variant="primary" size="sm" onClick={toField}>
          {t('form.addScreenshotFirst')}
        </Button>
        <Button variant="surface" size="sm" onClick={props.onSendAnyway}>
          {t('form.sendAnyway')}
        </Button>
      </div>
    </div>
  );
}

export function SentState(props: {
  title: string;
  message: string;
  actionLabel: string;
  onAction: () => void;
  /** A second way on, such as testing another part. */
  secondary?: { label: string; onAction: () => void };
  /** What was sent, shown under the message. */
  children?: React.ReactNode;
}) {
  // The sent screen takes focus, so the reader is told the form went through.
  // The message rides along as the heading's description, since a live region
  // that mounts with its content is not announced reliably.
  const messageId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <>
      <section
        className="us-animate-fade"
        style={{ ...cardStyle, justifyItems: 'center', textAlign: 'center', gap: 12, paddingBlock: 24 }}
      >
        <div className="us-toast-badge">
          <Check size={20} strokeWidth={3} aria-hidden="true" />
        </div>
        <div style={{ display: 'grid', gap: 4 }}>
          <h1 ref={heading} tabIndex={-1} aria-describedby={messageId} style={titleStyle}>
            {props.title}
          </h1>
          <p id={messageId} style={detailStyle}>
            {props.message}
          </p>
        </div>
        {props.children}
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 8 }}>
          {props.secondary !== undefined && (
            <Button variant="primary" size="md" onClick={props.secondary.onAction}>
              {props.secondary.label}
            </Button>
          )}
          <Button variant="surface" size="md" onClick={props.onAction}>
            {props.actionLabel}
          </Button>
        </div>
      </section>
      {/* Opening a listed service leaves this screen too, so the panel shows the new tab's card. */}
      <TestQueue onOpen={props.onAction} />
    </>
  );
}

export function emailError(email: string): string | null {
  const value = email.trim();
  return value === '' || (value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))
    ? null
    : i18next.t('form.emailInvalid');
}
