import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EditorBusyError,
  closeEditorWindow,
  connectToPanel,
  editInWindow,
  focusEditorWindow,
  isEditorOpen,
  watchEditor,
  type EditRequest,
} from './editorWindow';
import type { ImageEdits } from './imageEdits';

// Uses the real BroadcastChannel, Blobs included. Only the chrome APIs are faked.

interface FakeWindows {
  created: chrome.windows.CreateData[];
  removed: number[];
  focused: number[];
  /** Simulates the user closing a window. */
  closeByUser: (id: number) => void;
}

function fakeChrome(
  options: {
    refuseBounds?: boolean;
    refuseAll?: boolean;
    slowCreate?: Promise<void>;
    /** chrome.windows.getCurrent rejects, as it can outside a browser window. */
    noCurrent?: boolean;
    /** chrome.windows.create answers without a window id. */
    noId?: boolean;
  } = {},
): FakeWindows {
  const listeners = new Set<(id: number) => void>();
  const windows: FakeWindows = {
    created: [],
    removed: [],
    focused: [],
    closeByUser: (id) => listeners.forEach((listener) => listener(id)),
  };
  let nextId = 100;
  active = windows;
  vi.stubGlobal('chrome', {
    runtime: { getURL: (path: string) => `chrome-extension://shaghal${path}` },
    windows: {
      getCurrent: () =>
        options.noCurrent === true
          ? Promise.reject(new Error('No current window'))
          : Promise.resolve({ left: 10, top: 20, width: 1400, height: 900 }),
      create: async (data: chrome.windows.CreateData) => {
        await options.slowCreate;
        if (options.refuseAll === true) throw new Error('No windows here');
        if (options.refuseBounds === true && data.left !== undefined) throw new Error('Invalid value for bounds.');
        windows.created.push(data);
        return { id: options.noId === true ? undefined : nextId++ };
      },
      remove: (id: number) => {
        windows.removed.push(id);
        listeners.forEach((listener) => listener(id));
        return Promise.resolve();
      },
      update: (id: number) => {
        windows.focused.push(id);
        return Promise.resolve({});
      },
      onRemoved: {
        addListener: (listener: (id: number) => void) => listeners.add(listener),
        removeListener: (listener: (id: number) => void) => listeners.delete(listener),
      },
    },
  });
  return windows;
}

/** The current test's fake windows, closed in afterEach. */
let active: FakeWindows | null = null;

const request: EditRequest = { source: new Blob(['capture']), label: 'evidence #1' };
const edits: ImageEdits = { crop: { x: 0, y: 0, width: 10, height: 10 }, boxes: [] };

function sessionOf(data: chrome.windows.CreateData | undefined): string {
  const session = new URL(String(data?.url)).searchParams.get('session');
  if (session === null) throw new Error('The editor window was opened without a session');
  return session;
}

/** Connects as the editor page would and waits for the screenshot. */
async function editorFor(windows: FakeWindows, index = 0) {
  await vi.waitFor(() => expect(windows.created[index]).toBeDefined());
  const received: EditRequest[] = [];
  const panel = connectToPanel(sessionOf(windows.created[index]), (opened) => received.push(opened));
  await vi.waitFor(() => expect(received).toHaveLength(1));
  return { panel, received: received[0] as EditRequest };
}

// A dismissed editor stays tracked until its window closes, so close every window after each test.
afterEach(() => {
  closeEditorWindow();
  for (let id = 100; id < 100 + (active?.created.length ?? 0); id += 1) active?.closeByUser(id);
  active = null;
});

describe('the editor window', () => {
  it('covers the browser window, gets the screenshot and returns the edits', async () => {
    vi.stubGlobal('window', { close: () => undefined });
    const windows = fakeChrome();
    const result = editInWindow(request);

    const { panel, received } = await editorFor(windows);
    expect(windows.created[0]).toMatchObject({ type: 'popup', focused: true, left: 10, top: 20, width: 1400 });
    expect(windows.created[0]?.url).toMatch(/^chrome-extension:\/\/shaghal\/editor\.html\?session=/);
    expect(await received.source.text()).toBe('capture');
    expect(received.label).toBe('evidence #1');

    panel.save({ blob: new Blob(['edited']), edits });
    const outcome = await result;
    expect(await outcome?.blob.text()).toBe('edited');
    expect(outcome?.edits).toEqual(edits);
    // The panel closes the window once it has the answer.
    expect(windows.removed).toEqual([100]);
    panel.close();
  });

  it('hands over earlier edits so they can be changed', async () => {
    vi.stubGlobal('window', { close: () => undefined });
    const windows = fakeChrome();
    const result = editInWindow({ ...request, edits });

    const { panel, received } = await editorFor(windows);
    expect(received.edits).toEqual(edits);
    panel.save(null);
    expect(await result).toBeNull();
    panel.close();
  });

  it('opens where Chrome likes when it refuses the browser window’s bounds', async () => {
    const windows = fakeChrome({ refuseBounds: true });
    const result = editInWindow(request);
    await vi.waitFor(() => expect(windows.created).toHaveLength(1));
    expect(windows.created[0]?.left).toBeUndefined();
    windows.closeByUser(100);
    expect(await result).toBeUndefined();
  });

  it('fails when no window can open, so the panel can edit in place', async () => {
    fakeChrome({ refuseAll: true });
    await expect(editInWindow(request)).rejects.toThrow('No windows here');
    expect(focusEditorWindow()).toBe(false);
  });

  it('takes Cancel as no change', async () => {
    vi.stubGlobal('window', { close: () => undefined });
    const windows = fakeChrome();
    const result = editInWindow(request);
    const { panel } = await editorFor(windows);

    panel.cancel();
    expect(await result).toBeUndefined();
    expect(windows.removed).toEqual([100]);
    panel.close();
  });

  it('takes the window being closed as no change', async () => {
    const windows = fakeChrome();
    const result = editInWindow(request);
    await vi.waitFor(() => expect(windows.created).toHaveLength(1));

    windows.closeByUser(100);
    expect(await result).toBeUndefined();
  });

  it('carries on when some other window is closed', async () => {
    vi.stubGlobal('window', { close: () => undefined });
    const windows = fakeChrome();
    const result = editInWindow(request);
    const { panel } = await editorFor(windows);

    windows.closeByUser(7);
    expect(isEditorOpen()).toBe(true);
    panel.save({ blob: new Blob(['edited']), edits });
    expect(await (await result)?.blob.text()).toBe('edited');
    panel.close();
  });

  it('keeps one editor at a time: while one is open, another is refused', async () => {
    const windows = fakeChrome();
    const first = editInWindow(request);
    // Refused before the first window opens, as with a double click.
    await expect(editInWindow({ ...request, label: 'evidence #2' })).rejects.toBeInstanceOf(EditorBusyError);
    await vi.waitFor(() => expect(windows.created).toHaveLength(1));
    expect(focusEditorWindow()).toBe(true);
    expect(windows.focused).toEqual([100]);

    windows.closeByUser(100);
    expect(await first).toBeUndefined();
    expect(focusEditorWindow()).toBe(false);

    const second = editInWindow({ ...request, label: 'evidence #2' });
    await vi.waitFor(() => expect(windows.created).toHaveLength(2));
    windows.closeByUser(101);
    expect(await second).toBeUndefined();
  });

  it('says when an editor opens and closes', async () => {
    const windows = fakeChrome();
    const seen: boolean[] = [];
    const stop = watchEditor(() => seen.push(isEditorOpen()));

    const result = editInWindow(request);
    expect(isEditorOpen()).toBe(true);
    await vi.waitFor(() => expect(windows.created).toHaveLength(1));
    windows.closeByUser(100);
    await result;
    expect(isEditorOpen()).toBe(false);
    expect(seen).toEqual([true, false]);
    stop();
  });

  it('asks a dismissed editor to close itself, and counts it open until it is gone', async () => {
    vi.stubGlobal('window', { close: () => undefined });
    const windows = fakeChrome();
    const result = editInWindow(request);
    await vi.waitFor(() => expect(windows.created).toHaveLength(1));
    const dismissed: string[] = [];
    const editor = connectToPanel(
      sessionOf(windows.created[0]),
      () => undefined,
      () => dismissed.push('dismissed'),
    );

    // Its screenshot is removed while the editor may hold unsaved edits.
    closeEditorWindow();
    expect(await result).toBeUndefined();
    await vi.waitFor(() => expect(dismissed).toEqual(['dismissed']));
    // Not force-closed, since only the editor can clear its unsaved-edits warning.
    expect(windows.removed).toEqual([]);
    // Still tracked, so no other editor opens until it is gone.
    expect(isEditorOpen()).toBe(true);
    await expect(editInWindow(request)).rejects.toBeInstanceOf(EditorBusyError);

    windows.closeByUser(100);
    expect(isEditorOpen()).toBe(false);
    editor.close();
  });

  it('closes a dismissed editor that does not close itself', async () => {
    const windows = fakeChrome();
    const result = editInWindow(request);
    await vi.waitFor(() => expect(windows.created).toHaveLength(1));

    vi.useFakeTimers({ toFake: ['setTimeout'] });
    closeEditorWindow();
    vi.advanceTimersByTime(999);
    expect(windows.removed).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(windows.removed).toEqual([100]);
    expect(isEditorOpen()).toBe(false);
    vi.useRealTimers();
    expect(await result).toBeUndefined();
  });

  it('closes a window that was dismissed while it was still opening', async () => {
    let open: () => void = () => undefined;
    const windows = fakeChrome({ slowCreate: new Promise((resolve) => (open = resolve)) });
    const result = editInWindow(request);

    // Dismissed before Chrome has opened the window.
    expect(focusEditorWindow()).toBe(true);
    closeEditorWindow();
    expect(await result).toBeUndefined();
    expect(isEditorOpen()).toBe(false);

    open();
    await vi.waitFor(() => expect(windows.removed).toEqual([100]));
  });

  it('lets another editor open once a window fails to', async () => {
    fakeChrome({ refuseAll: true });
    await expect(editInWindow(request)).rejects.toThrow('No windows here');
    expect(isEditorOpen()).toBe(false);
  });

  it('ignores answers meant for another editor', async () => {
    vi.stubGlobal('window', { close: () => undefined });
    const windows = fakeChrome();
    const result = editInWindow(request);
    const { panel } = await editorFor(windows);

    // Another session cancels (undefined) and this one saves null. The panel
    // must resolve with its own null. No Blob is sent here because Node's
    // BroadcastChannel cannot deliver one to three listeners, though Chrome can.
    const stranger = connectToPanel('another-session', () => undefined);
    stranger.cancel();
    panel.save(null);
    expect(await result).toBeNull();
    stranger.close();
    panel.close();
  });

  it('closes its own window when the panel never does', () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const close = vi.fn();
    vi.stubGlobal('window', { close });
    const panel = connectToPanel('nobody-listening', () => undefined);

    panel.cancel();
    vi.advanceTimersByTime(1499);
    expect(close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(close).toHaveBeenCalledOnce();
    panel.close();
    vi.useRealTimers();
  });

  it('asks again until the panel answers, and takes the screenshot once', async () => {
    vi.stubGlobal('window', { close: () => undefined });
    const windows = fakeChrome();
    // The editor connects before the panel listens, so its first "ready" is lost.
    const received: EditRequest[] = [];
    const editor = connectToPanel('early', (opened) => received.push(opened));
    const panel = new BroadcastChannel('shaghal-screenshot-editor');
    const readies: unknown[] = [];
    panel.onmessage = (event: MessageEvent<{ type: string }>) => {
      if (event.data.type !== 'ready') return;
      readies.push(event.data);
      // Answer twice, as a slow panel replying to two "ready"s would.
      if (readies.length === 1) {
        panel.postMessage({ type: 'open', session: 'early', source: null, label: 'evidence #1' });
        panel.postMessage({ type: 'open', session: 'early', source: null, label: 'evidence #9' });
      }
    };
    await vi.waitFor(() => expect(received).toHaveLength(1), { timeout: 2000 });
    expect(received[0]?.label).toBe('evidence #1');
    await new Promise((resolve) => setTimeout(resolve, 700));
    // After the first answer it stops sending "ready" and ignores later opens.
    expect(readies).toHaveLength(1);
    expect(received).toHaveLength(1);
    panel.close();
    editor.close();
    expect(windows.created).toEqual([]);
  });

  it('opens at a default size when the browser window cannot be measured', async () => {
    const windows = fakeChrome({ noCurrent: true });
    const result = editInWindow(request);
    await vi.waitFor(() => expect(windows.created).toHaveLength(1));
    expect(windows.created[0]).toMatchObject({ type: 'popup', width: 1200, height: 800 });
    expect(windows.created[0]?.left).toBeUndefined();
    windows.closeByUser(100);
    expect(await result).toBeUndefined();
  });

  it('fails when Chrome answers without a window, so the panel can edit in place', async () => {
    fakeChrome({ noId: true });
    await expect(editInWindow(request)).rejects.toThrow('The editor window did not open.');
    expect(isEditorOpen()).toBe(false);
    expect(focusEditorWindow()).toBe(false);
  });

  it('as the editor, takes a dismissal only for its own session', async () => {
    vi.stubGlobal('window', { close: () => undefined });
    const dismissed: string[] = [];
    const editor = connectToPanel(
      'mine',
      () => undefined,
      () => dismissed.push('mine'),
    );
    const panel = new BroadcastChannel('shaghal-screenshot-editor');
    panel.postMessage({ type: 'dismiss', session: 'other' });
    panel.postMessage({ type: 'dismiss', session: 'mine' });
    await vi.waitFor(() => expect(dismissed).toEqual(['mine']));
    panel.close();
    editor.close();
  });
});
