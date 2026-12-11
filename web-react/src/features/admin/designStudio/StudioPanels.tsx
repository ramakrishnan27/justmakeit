import { useRef, useState, type ChangeEvent } from 'react';
import { RecentColours, Swatches } from './PropertiesBar';
import {
  pictureFileProblem,
  pictureItem,
  shapeItem,
  SHAPES,
  STARTERS,
  TEXT_PRESETS,
  textItem,
  type StarterDesign,
} from './studioModel';
import type { StudioEditor } from './sdk';

interface PanelProps {
  editor: StudioEditor;
  /** Redraw the toolbars and tell the page that the design changed. */
  touch: () => void;
}

/** Four ready layouts. Choosing one replaces the canvas (the studio asks first when something is on it). */
export function TemplatesPanel({ onChoose, disabled }: { onChoose: (starter: StarterDesign) => void; disabled: boolean }) {
  return (
    <section aria-labelledby="studio-templates-title">
      <h3 id="studio-templates-title" className="studio-title">Templates</h3>
      <p className="muted small">Start from a layout, then change the words, colours and pictures.</p>
      <ul className="studio-starters">
        {STARTERS.map((starter) => (
          <li key={starter.id}>
            <button className="studio-starter" type="button" data-starter={starter.id} disabled={disabled} onClick={() => onChoose(starter)}>
              <span className="studio-starter-picture" aria-hidden="true" />
              <span>{starter.label}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Shapes, added in the colour chosen here. */
export function ElementsPanel({ editor, touch }: PanelProps) {
  const [color, setColor] = useState('#1f7a55');
  return (
    <section aria-labelledby="studio-elements-title">
      <h3 id="studio-elements-title" className="studio-title">Shapes &amp; objects</h3>
      <ul className="studio-shapes">
        {SHAPES.map((shape) => (
          <li key={shape.id}>
            <button
              className="studio-shape"
              type="button"
              onClick={() => {
                editor.add(shapeItem(shape, color));
                touch();
              }}
            >
              <svg viewBox="0 0 200 200" width="40" height="40" aria-hidden="true" focusable="false">
                <path d={shape.path} className="studio-shape-ink" />
              </svg>
              <span>{shape.label}</span>
            </button>
          </li>
        ))}
      </ul>
      <h4 className="studio-subtitle">Swatches &amp; colours</h4>
      <Swatches label="Colour of the next shape" value={color} onPick={setColor} />
      <RecentColours onPick={setColor} />
    </section>
  );
}

/** Heading, subheading and body text, added in the colour chosen here. */
export function TextPanel({ editor, touch }: PanelProps) {
  const [color, setColor] = useState('#1a1d21');
  return (
    <section aria-labelledby="studio-text-title">
      <h3 id="studio-text-title" className="studio-title">Text</h3>
      <ul className="studio-presets">
        {TEXT_PRESETS.map((preset) => (
          <li key={preset.id}>
            <button
              className="button studio-preset"
              type="button"
              data-preset={preset.id}
              onClick={() => {
                editor.add(textItem(preset, color));
                touch();
              }}
            >
              {preset.label}
            </button>
          </li>
        ))}
      </ul>
      <h4 className="studio-subtitle">Swatches &amp; colours</h4>
      <Swatches label="Colour of the next text" value={color} onPick={setColor} />
      <RecentColours onPick={setColor} />
    </section>
  );
}

/** The size of a picture file, read from the file itself (a `data:` address: the page's policy allows no `blob:`). */
function measure(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('The picture could not be read.'));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error('The picture could not be read.'));
      image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

interface Uploaded {
  id: string;
  width: number;
  height: number;
}

/** Pictures: chosen from the computer, stored in the library, and put on the canvas. Pictures added in this visit can be added again. */
export function UploadsPanel({
  editor,
  touch,
  pictureUrl,
  uploadPicture,
}: PanelProps & { pictureUrl: (id: string) => string; uploadPicture: (file: File) => Promise<{ id: string }> }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [uploaded, setUploaded] = useState<Uploaded[]>([]);

  function put(picture: Uploaded) {
    editor.add(pictureItem(pictureUrl(picture.id), picture));
    touch();
  }

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    // So that the same file can be chosen again.
    event.target.value = '';
    setProblem(null);
    setBusy(true);
    try {
      for (const file of files) {
        const refusal = pictureFileProblem(file);
        if (refusal) {
          setProblem(refusal);
          continue;
        }
        const size = await measure(file);
        const { id } = await uploadPicture(file);
        const picture = { id, ...size };
        setUploaded((current) => [picture, ...current]);
        put(picture);
      }
    } catch (error) {
      setProblem(error instanceof Error && error.message ? error.message : 'The picture could not be added. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="studio-uploads-title">
      <h3 id="studio-uploads-title" className="studio-title">Uploads</h3>
      <p className="muted small">PNG, JPEG or GIF, up to 1 MB each.</p>
      <input ref={input} className="visually-hidden" type="file" accept="image/png,image/jpeg,image/gif" multiple tabIndex={-1} aria-label="Choose pictures" onChange={(event) => void choose(event)} />
      <button className="button button-primary" type="button" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? 'Adding…' : 'Upload a picture'}
      </button>
      {problem ? (
        <p className="form-error" role="alert">{problem}</p>
      ) : null}
      {uploaded.length > 0 ? (
        <>
          <h4 className="studio-subtitle">Added in this visit</h4>
          <ul className="studio-uploads">
            {uploaded.map((picture) => (
              <li key={picture.id}>
                <button className="studio-upload" type="button" aria-label="Add this picture again" onClick={() => put(picture)}>
                  <img src={pictureUrl(picture.id)} alt="" width="96" height="96" />
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

/** The colour behind everything. */
export function BackgroundPanel({ editor, touch }: PanelProps) {
  const [color, setColor] = useState('#ffffff');
  const pick = (next: string) => {
    setColor(next);
    editor.background.setBackgroundColor(next);
    touch();
  };
  return (
    <section aria-labelledby="studio-background-title">
      <h3 id="studio-background-title" className="studio-title">Background</h3>
      <p className="muted small">The colour of the whole canvas.</p>
      <Swatches label="Background colour" value={color} onPick={pick} />
      <RecentColours onPick={pick} />
    </section>
  );
}
