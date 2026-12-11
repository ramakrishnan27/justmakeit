import { useContext, useEffect, useRef, useState } from 'react';
import { RecentColoursContext } from './recentColours';
import { StudioIcon } from './studioIcons';
import { COLORS, FONTS } from './studioModel';
import { useActiveObject, type SelectedObject, type StudioEditor } from './sdk';

const NUDGE = 12;
const SCALE_STEP = 1.1;

/** A swatch of the palette: a round button whose colour the stylesheet draws from the data attribute (the page allows no inline style). */
export function Swatches({ value, onPick, label }: { value?: string; onPick: (color: string) => void; label: string }) {
  const { remember } = useContext(RecentColoursContext);
  const custom = useRef<HTMLInputElement>(null);

  // The colour box reports every colour passed over while it is open; only the one it closes on is remembered, which the browser
  // says with its own `change` event (React's onChange is the other one).
  useEffect(() => {
    const input = custom.current;
    const chosen = () => remember(input?.value ?? '');
    input?.addEventListener('change', chosen);
    return () => input?.removeEventListener('change', chosen);
  }, [remember]);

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
          onClick={() => {
            onPick(color);
            remember(color);
          }}
        />
      ))}
      <label className="studio-picker" title="Custom colour">
        <span className="visually-hidden">Other colour for {label}</span>
        <input ref={custom} type="color" value={/^#[0-9a-f]{6}$/i.test(value ?? '') ? (value as string) : '#1f7a55'} onChange={(event) => onPick(event.target.value)} />
        <span className="studio-picker-mark" aria-hidden="true">
          +
        </span>
      </label>
    </div>
  );
}

/** The colours picked lately, to use again. Drawn as SVG, whose fill is an attribute (the page allows no inline style). */
export function RecentColours({ onPick }: { onPick: (color: string) => void }) {
  const { recent, remember } = useContext(RecentColoursContext);
  if (recent.length === 0) {
    return null;
  }
  return (
    <>
      <h4 className="studio-subtitle">Recent colours</h4>
      <div className="swatches" role="group" aria-label="Recent colours">
        {recent.map((color) => (
          <button
            key={color}
            type="button"
            className="swatch swatch-recent"
            aria-label={`Recent colour ${color}`}
            onClick={() => {
              onPick(color);
              remember(color);
            }}
          >
            <svg viewBox="0 0 10 10" aria-hidden="true" focusable="false">
              <circle cx="5" cy="5" r="5" fill={color} />
            </svg>
          </button>
        ))}
      </div>
    </>
  );
}

/**
 * What can be done to the selected object here: duplicate and delete, nudging, a size step, opacity, colour, and for text its words,
 * font, size, weight and alignment (layers and alignment to the canvas are in the toolbar above). Nothing needs a drag. With nothing
 * selected it says what selecting does.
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
              className="tool tool-icon"
              type="button"
              aria-label={`Align ${align}`}
              title={`Align ${align}`}
              aria-pressed={(selected.textAlign ?? 'left') === align}
              onClick={() => change({ textAlign: align })}
            >
              <StudioIcon name={`text-${align}`} />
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
