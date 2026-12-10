import { useEffect, useState } from 'react';
import { COLORS, FONTS } from './studioModel';
import { useActiveObject, type SelectedObject, type StudioEditor } from './sdk';

const NUDGE = 12;
const SCALE_STEP = 1.1;

/** A swatch of the palette: a round button whose colour the stylesheet draws from the data attribute (the page allows no inline style). */
export function Swatches({ value, onPick, label }: { value?: string; onPick: (color: string) => void; label: string }) {
  return (
    <div className="swatches" role="group" aria-label={label}>
      {COLORS.map((color) => (
        <button
          key={color}
          type="button"
          className="swatch"
          data-swatch={color}
          aria-label={color}
          aria-pressed={value?.toLowerCase() === color}
          onClick={() => onPick(color)}
        />
      ))}
      <label className="studio-picker">
        <span className="visually-hidden">Other colour for {label}</span>
        <input type="color" value={/^#[0-9a-f]{6}$/i.test(value ?? '') ? (value as string) : '#1f7a55'} onChange={(event) => onPick(event.target.value)} />
      </label>
    </div>
  );
}

/**
 * What can be done to the selected object: layers, alignment to the canvas, nudging, a size step, opacity, colour, and for text its
 * words, font, size, weight and alignment. Nothing here needs a drag. It draws nothing when nothing is selected.
 */
export function PropertiesBar({ editor, touch }: { editor: StudioEditor; touch: () => void }) {
  const selected = useActiveObject<SelectedObject | null>();
  const isText = selected?.type === 'StaticText' || selected?.type === 'DynamicText';
  const isGroup = Array.isArray(selected?._objects);
  const fill = typeof selected?.fill === 'string' ? selected.fill : undefined;

  const [words, setWords] = useState(selected?.text ?? '');
  const shownText = selected?.text ?? '';
  useEffect(() => setWords(shownText), [shownText, selected]);

  if (!selected) {
    return (
      <p className="studio-nothing muted small" role="status">
        Select something on the canvas to change its colour, size, position or layer.
      </p>
    );
  }

  const change = (options: Record<string, unknown>) => {
    editor.update(options);
    touch();
  };
  const act = (action: () => void) => () => {
    action();
    touch();
  };
  const scaleBy = (factor: number) => change({ scaleX: (selected.scaleX ?? 1) * factor, scaleY: (selected.scaleY ?? 1) * factor });
  const commitWords = () => {
    if (words !== shownText) {
      change({ text: words });
    }
  };

  return (
    <div className="studio-props" role="toolbar" aria-label="Selected item">
      <div className="studio-props-row">
        <button className="tool" type="button" onClick={act(() => editor.clone())}>Duplicate</button>
        <button className="tool" type="button" onClick={act(() => editor.delete())}>Delete</button>
        <span className="studio-sep" aria-hidden="true" />
        <button className="tool" type="button" onClick={act(() => editor.bringToFront())}>To front</button>
        <button className="tool" type="button" onClick={act(() => editor.bringForward())}>Forward</button>
        <button className="tool" type="button" onClick={act(() => editor.sendBackwards())}>Backward</button>
        <button className="tool" type="button" onClick={act(() => editor.sendToBack())}>To back</button>
      </div>

      <div className="studio-props-row">
        <button className="tool" type="button" onClick={act(() => editor.alignLeft())}>Left</button>
        <button className="tool" type="button" onClick={act(() => editor.alignCenter())}>Center</button>
        <button className="tool" type="button" onClick={act(() => editor.alignRight())}>Right</button>
        <button className="tool" type="button" onClick={act(() => editor.alignTop())}>Top</button>
        <button className="tool" type="button" onClick={act(() => editor.alignMiddle())}>Middle</button>
        <button className="tool" type="button" onClick={act(() => editor.alignBottom())}>Bottom</button>
        <span className="studio-sep" aria-hidden="true" />
        <button className="tool" type="button" aria-label="Move left" onClick={() => change({ left: (selected.left ?? 0) - NUDGE })}>←</button>
        <button className="tool" type="button" aria-label="Move right" onClick={() => change({ left: (selected.left ?? 0) + NUDGE })}>→</button>
        <button className="tool" type="button" aria-label="Move up" onClick={() => change({ top: (selected.top ?? 0) - NUDGE })}>↑</button>
        <button className="tool" type="button" aria-label="Move down" onClick={() => change({ top: (selected.top ?? 0) + NUDGE })}>↓</button>
        <span className="studio-sep" aria-hidden="true" />
        <button className="tool" type="button" onClick={() => scaleBy(1 / SCALE_STEP)}>Smaller</button>
        <button className="tool" type="button" onClick={() => scaleBy(SCALE_STEP)}>Larger</button>
        <label className="studio-opacity">
          Opacity
          <input
            type="range"
            min={5}
            max={100}
            step={5}
            value={Math.round((selected.opacity ?? 1) * 100)}
            onChange={(event) => change({ opacity: Number(event.target.value) / 100 })}
          />
        </label>
      </div>

      {isText && !isGroup ? (
        <div className="studio-props-row">
          <label className="studio-words">
            <span className="visually-hidden">Words</span>
            <textarea
              rows={2}
              value={words}
              placeholder="Type the words here"
              onChange={(event) => setWords(event.target.value)}
              onBlur={commitWords}
            />
          </label>
          <select
            className="tool-select"
            aria-label="Font"
            value={selected.fontFamily ?? 'Arial'}
            onChange={(event) => change({ fontFamily: event.target.value })}
          >
            {FONTS.map((font) => (
              <option key={font} value={font}>{font}</option>
            ))}
          </select>
          <label className="studio-size">
            Size
            <input
              type="number"
              min={12}
              max={400}
              step={2}
              value={Math.round(selected.fontSize ?? 40)}
              onChange={(event) => {
                const size = Number(event.target.value);
                if (Number.isFinite(size) && size >= 12 && size <= 400) {
                  change({ fontSize: size });
                }
              }}
            />
          </label>
          <button
            className="tool"
            type="button"
            aria-pressed={Number(selected.fontWeight) >= 600 || selected.fontWeight === 'bold'}
            onClick={() => change({ fontWeight: Number(selected.fontWeight) >= 600 || selected.fontWeight === 'bold' ? 400 : 700 })}
          >
            Bold
          </button>
          {(['left', 'center', 'right'] as const).map((align) => (
            <button
              key={align}
              className="tool"
              type="button"
              aria-pressed={(selected.textAlign ?? 'left') === align}
              onClick={() => change({ textAlign: align })}
            >
              {align === 'left' ? 'Align left' : align === 'center' ? 'Align center' : 'Align right'}
            </button>
          ))}
        </div>
      ) : null}

      {!isGroup ? (
        <div className="studio-props-row">
          <span className="studio-label">Colour</span>
          <Swatches label="Colour of the selected item" value={fill} onPick={(color) => change({ fill: color })} />
        </div>
      ) : null}
    </div>
  );
}
