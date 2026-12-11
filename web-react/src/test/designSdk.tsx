// A stand-in for the canvas library, for tests. The real one draws to a <canvas> (fabric.js), which jsdom cannot; this one keeps the
// design as plain data and speaks the same few words the studio uses (add, update, export, import, history events), so a test can
// press the studio's buttons and read what reached the canvas.

import { vi } from 'vitest';
import { blankLayout } from '@/features/admin/designStudio/studioModel';
import type { Layout, LayoutObject, SelectedObject, StudioEditor } from '@/features/admin/designStudio/sdk';

/** One transparent pixel. */
export const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

type Handler = (event?: unknown) => void;

export class FakeEditor {
  layout: Layout = blankLayout();
  /** The selected object, which the real library holds as a fabric object with the same property names. */
  active: (LayoutObject & SelectedObject) | null = null;
  handlers = new Map<string, Set<Handler>>();
  png: string = TINY_PNG;
  imported: Layout[] = [];
  /** How large the canvas says it is shown. */
  zoomRatio = 0.5;

  add = vi.fn((item: unknown) => {
    const object = { ...(item as LayoutObject) } as LayoutObject & SelectedObject;
    const metadata = (object.metadata ?? {}) as Record<string, unknown>;
    // fabric keeps what the item said as properties too
    Object.assign(object, { fill: metadata.fill, text: metadata.text, fontSize: metadata.fontSize, fontFamily: metadata.fontFamily, fontWeight: metadata.fontWeight, textAlign: metadata.textAlign });
    this.layout.objects.push(object);
    this.active = object;
  });

  update = vi.fn((options: Record<string, unknown>) => {
    if (!this.active) {
      return;
    }
    Object.assign(this.active, options);
    const metadata = { ...((this.active.metadata ?? {}) as Record<string, unknown>) };
    for (const key of ['fill', 'text', 'fontSize', 'fontFamily', 'fontWeight', 'textAlign']) {
      if (key in options) {
        metadata[key] = options[key];
      }
    }
    this.active.metadata = metadata;
    this.emit('history:changed');
  });

  delete = vi.fn(() => {
    if (this.active) {
      this.layout.objects = this.layout.objects.filter((object) => object !== this.active);
      this.active = null;
    }
  });
  clone = vi.fn();
  deselect = vi.fn(() => {
    this.active = null;
  });
  undo = vi.fn();
  redo = vi.fn();
  bringForward = vi.fn();
  bringToFront = vi.fn();
  sendBackwards = vi.fn();
  sendToBack = vi.fn();
  alignLeft = vi.fn();
  alignCenter = vi.fn();
  alignRight = vi.fn();
  alignTop = vi.fn();
  alignMiddle = vi.fn();
  alignBottom = vi.fn();
  zoomIn = vi.fn();
  zoomOut = vi.fn();
  zoomToFit = vi.fn();
  zoom = { zoomToFit: vi.fn(), zoomToRatio: vi.fn() };
  background = {
    setBackgroundColor: vi.fn((color: string) => {
      this.layout.background = { type: 'color', value: color };
    }),
  };
  frame = {
    setSize: vi.fn((size: { width: number; height: number }) => {
      this.layout.frame = size;
    }),
  };

  importFromJSON = vi.fn((layout: Layout) => {
    this.layout = JSON.parse(JSON.stringify(layout)) as Layout;
    this.imported.push(this.layout);
    this.active = null;
  });
  exportToJSON = vi.fn((): Layout => JSON.parse(JSON.stringify(this.layout)) as Layout);
  toPNG = vi.fn(async (_options: Record<string, unknown>) => this.png);

  on = (event: string, handler: Handler) => {
    const set = this.handlers.get(event) ?? new Set<Handler>();
    set.add(handler);
    this.handlers.set(event, set);
  };
  off = (event: string, handler?: Handler) => {
    if (handler) {
      this.handlers.get(event)?.delete(handler);
    } else {
      this.handlers.delete(event);
    }
  };
  emit = (event: string) => this.handlers.get(event)?.forEach((handler) => handler());

  /** Puts a text object on the canvas the way the studio would, and selects it. */
  drawText(text = 'Hello') {
    this.add({ type: 'StaticText', metadata: { text, fontSize: 60, fontFamily: 'Arial', fontWeight: 400, textAlign: 'left', fill: '#1a1d21' } });
  }
}

/** The one editor of the test, replaced by `resetFakeEditor` before each test. */
export const fakeEditor: { current: FakeEditor } = { current: new FakeEditor() };

export function resetFakeEditor(): FakeEditor {
  fakeEditor.current = new FakeEditor();
  return fakeEditor.current;
}

/** What `vi.mock('@/features/admin/designStudio/sdk', ...)` answers with. */
export async function sdkModule() {
  const React = await import('react');
  return {
    EditorProvider: ({ children }: { children?: React.ReactNode }) => React.createElement(React.Fragment, null, children),
    DesignCanvas: () => React.createElement('div', { 'data-testid': 'design-canvas' }),
    useEditor: () => fakeEditor.current as unknown as StudioEditor,
    useActiveObject: () => fakeEditor.current.active,
    useZoomRatio: () => fakeEditor.current.zoomRatio,
  };
}
