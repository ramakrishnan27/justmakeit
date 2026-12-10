import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { PropertiesBar } from './PropertiesBar';
import { BackgroundPanel, ElementsPanel, TemplatesPanel, TextPanel, UploadsPanel } from './StudioPanels';
import { blankLayout, clampHeight, DEFAULT_HEIGHT, FRAME_WIDTH, hasContent, MAX_HEIGHT, MIN_HEIGHT, withRelativePictureAddresses, type StarterDesign } from './studioModel';
import { DesignCanvas, EditorProvider, useEditor, type Layout, type StudioEditor } from './sdk';

type Tab = 'templates' | 'elements' | 'text' | 'uploads' | 'background';

const TABS: readonly { id: Tab; label: string }[] = [
  { id: 'templates', label: 'Templates' },
  { id: 'elements', label: 'Elements' },
  { id: 'text', label: 'Text' },
  { id: 'uploads', label: 'Uploads' },
  { id: 'background', label: 'Background' },
];

/** How long after the design is loaded the library's own change notices are ignored: loading is not an edit. */
const LOAD_QUIET_MS = 900;

export interface DesignStudioProps {
  /** The layout to open, or null for an empty canvas. Read once: a different design is a different studio (give it a `key`). */
  layout: Layout | null;
  /** Where a picture of the library is shown from. */
  pictureUrl: (id: string) => string;
  /** Stores a picture in the library. */
  uploadPicture: (file: File) => Promise<{ id: string }>;
  /** Hands the page the editor once it exists (to read the design and its picture when saving), and null when it goes. */
  onEditor: (editor: StudioEditor | null) => void;
  /** Called after each change a person makes (not while the design loads). */
  onChange: () => void;
}

/**
 * A canvas to design one picture on, with the tools around it: Templates, Elements, Text, Uploads and Background on the left (a row
 * above the canvas on a phone), and a bar for what is selected. Everything that can be done by dragging on the canvas can also be done
 * with a button (align, nudge, smaller or larger, layers), and text is edited in a field as well as on the canvas. The canvas library
 * draws to a <canvas> and the studio writes no markup from the design.
 */
export function DesignStudio(props: DesignStudioProps) {
  return (
    <EditorProvider>
      <Studio {...props} />
    </EditorProvider>
  );
}

function Studio({ layout, pictureUrl, uploadPicture, onEditor, onChange }: DesignStudioProps) {
  const editor = useEditor() as unknown as StudioEditor | null;
  const [tab, setTab] = useState<Tab>('elements');
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  const [height, setHeight] = useState(layout?.frame.height ?? DEFAULT_HEIGHT);
  const [heightText, setHeightText] = useState(String(layout?.frame.height ?? DEFAULT_HEIGHT));
  const [pending, setPending] = useState<StarterDesign | null>(null);
  const quietUntil = useRef(0);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  // A button was pressed: redraw the toolbars and tell the page, always (a change made at once is still a change).
  const touch = useCallback(() => {
    rerender();
    onChangeRef.current();
  }, []);

  // The canvas library says its design changed (a drag, a resize, typing on the canvas, and also its own loading): redraw, and tell the
  // page only once loading is over, so that opening a design is not an edit.
  const onLibraryChange = useCallback(() => {
    rerender();
    if (Date.now() >= quietUntil.current) {
      onChangeRef.current();
    }
  }, []);

  useEffect(() => {
    if (!editor) {
      return undefined;
    }
    quietUntil.current = Date.now() + LOAD_QUIET_MS;
    const initial = layout ? withRelativePictureAddresses(layout, window.location.origin) : blankLayout();
    editor.importFromJSON(initial);
    editor.zoom.zoomToFit();
    onEditor(editor);
    editor.on('history:changed', onLibraryChange);
    return () => {
      editor.off('history:changed', onLibraryChange);
      onEditor(null);
    };
    // The layout is read once, when the editor exists; a different design is a different studio.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  function applyHeight(text: string) {
    if (!editor) {
      return;
    }
    // An empty box is "no number", not zero: it must not shrink the canvas to the minimum.
    const next = clampHeight(text.trim() === '' ? Number.NaN : Number(text), height);
    setHeightText(String(next));
    if (next !== height) {
      setHeight(next);
      editor.frame.setSize({ width: FRAME_WIDTH, height: next });
      editor.zoom.zoomToFit();
      touch();
    }
  }

  function applyStarter(starter: StarterDesign) {
    if (!editor) {
      return;
    }
    const next = starter.build();
    quietUntil.current = Date.now() + LOAD_QUIET_MS;
    editor.importFromJSON(next);
    editor.zoom.zoomToFit();
    setHeight(next.frame.height);
    setHeightText(String(next.frame.height));
    setPending(null);
    touch();
  }

  function chooseStarter(starter: StarterDesign) {
    if (editor && hasContent(editor.exportToJSON())) {
      setPending(starter);
    } else {
      applyStarter(starter);
    }
  }

  const ready = editor !== null;
  const tools = (
    <>
      {tab === 'templates' ? <TemplatesPanel disabled={!ready} onChoose={chooseStarter} /> : null}
      {tab === 'elements' && editor ? <ElementsPanel editor={editor} touch={touch} /> : null}
      {tab === 'text' && editor ? <TextPanel editor={editor} touch={touch} /> : null}
      {tab === 'uploads' && editor ? <UploadsPanel editor={editor} touch={touch} pictureUrl={pictureUrl} uploadPicture={uploadPicture} /> : null}
      {tab === 'background' && editor ? <BackgroundPanel editor={editor} touch={touch} /> : null}
    </>
  );

  return (
    <div className="design-studio">
      <div className="studio-rail" role="tablist" aria-label="Design tools" aria-orientation="vertical">
        {TABS.map((item) => (
          <button
            key={item.id}
            id={`studio-tab-${item.id}`}
            className="studio-tab"
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            aria-controls="studio-panel"
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div id="studio-panel" className="studio-panel" role="tabpanel" aria-labelledby={`studio-tab-${tab}`}>
        {tools}
      </div>

      <div className="studio-stage">
        <div className="studio-topbar rich-toolbar" role="toolbar" aria-label="Canvas">
          <button className="tool" type="button" disabled={!ready} onClick={() => editor?.undo()}>
            Undo
          </button>
          <button className="tool" type="button" disabled={!ready} onClick={() => editor?.redo()}>
            Redo
          </button>
          <span className="studio-sep" aria-hidden="true" />
          <button className="tool" type="button" disabled={!ready} onClick={() => editor?.zoomOut()} aria-label="Zoom out">
            −
          </button>
          <button className="tool" type="button" disabled={!ready} onClick={() => editor?.zoomIn()} aria-label="Zoom in">
            +
          </button>
          <button className="tool" type="button" disabled={!ready} onClick={() => editor?.zoom.zoomToFit()}>
            Fit
          </button>
          <span className="studio-sep" aria-hidden="true" />
          <label className="studio-height">
            Height
            <input
              type="number"
              inputMode="numeric"
              min={MIN_HEIGHT}
              max={MAX_HEIGHT}
              step={50}
              value={heightText}
              disabled={!ready}
              onChange={(event) => setHeightText(event.target.value)}
              onBlur={(event) => applyHeight(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  applyHeight(event.currentTarget.value);
                }
              }}
            />
          </label>
        </div>

        {editor ? <PropertiesBar editor={editor} touch={touch} /> : null}

        <div className="studio-canvas" role="group" aria-label="Design canvas">
          <DesignCanvas config={{ clipToFrame: true, scrollLimit: 0 }} />
        </div>
        <p className="muted small studio-hint">
          Drag to move, use the corners to resize, and double-click text to type. The buttons above do the same without dragging.
        </p>
      </div>

      {pending ? (
        <ConfirmDialog
          title="Replace the design?"
          confirmLabel="Replace"
          cancelLabel="Keep my design"
          danger
          busy={false}
          error={null}
          onConfirm={() => applyStarter(pending)}
          onCancel={() => setPending(null)}
        >
          <p>The template replaces everything on the canvas now.</p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
