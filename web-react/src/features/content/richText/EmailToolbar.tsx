import { useEditorState, type Editor } from '@tiptap/react';
import { useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { linkFromInput } from './doc';
import {
  EMAIL_ALIGNMENTS,
  EMAIL_BUTTON,
  EMAIL_COLORS,
  EMAIL_SIZE_LABELS,
  EMAIL_SIZES,
  MAX_BUTTON_LABEL,
  type EmailAlignment,
  type EmailSize,
} from './emailExtensions';
import {
  EMAIL_IMAGE,
  IMAGE_SIZE_LABELS,
  IMAGE_SIZES,
  IMAGE_TYPES,
  insertBlockAfterSelection,
  MAX_IMAGE_ALT,
  type EmailImageSupport,
  type ImageSize,
} from './emailImages';

const ALIGNMENT_LABELS: Record<EmailAlignment, string> = { left: 'Left', center: 'Center', right: 'Right' };

/** The alignment of what the cursor is in, or of the button that is selected. Left is no setting. */
function alignmentOf(editor: Editor): EmailAlignment {
  const selection = editor.state.selection as { node?: { attrs?: Record<string, unknown> }; $from: { parent: { attrs: Record<string, unknown> } } };
  const value = (selection.node ?? selection.$from.parent).attrs?.textAlign;
  return value === 'center' || value === 'right' ? value : 'left';
}

/** Puts a button after the block the cursor is in (never inside a list or a quote), and a line after it when it would be last. */
function insertButton(editor: Editor, label: string, href: string) {
  insertBlockAfterSelection(editor, { type: EMAIL_BUTTON, attrs: { label, href } });
}

/**
 * The second row of an email's editor: alignment, text colour and size, and a button. Colours and sizes are a fixed list (the server
 * accepts nothing else), a button is a label and a web address, and a picture is chosen from the computer (it can also be pasted or
 * dropped onto the editor). Nothing here writes a style: each choice is a mark or an attribute of the document.
 */
export function EmailToolbar({
  editor,
  disabled,
  images,
  imageBusy = false,
  imageProblem = null,
  onImageFiles,
}: {
  editor: Editor;
  disabled: boolean;
  /** Present when pictures can be added. */
  images?: EmailImageSupport;
  imageBusy?: boolean;
  imageProblem?: string | null;
  onImageFiles?: (files: File[]) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [panel, setPanel] = useState<'color' | 'button' | null>(null);
  const [label, setLabel] = useState('');
  const [address, setAddress] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      color: current ? ((current.getAttributes('textColor').color as string | undefined) ?? null) : null,
      size: current ? ((current.getAttributes('fontSize').size as string | undefined) ?? '') : '',
      align: current ? alignmentOf(current) : 'left',
      button: current?.isActive(EMAIL_BUTTON) ?? false,
      image: current?.isActive(EMAIL_IMAGE) ?? false,
      imageAlt: current ? ((current.getAttributes(EMAIL_IMAGE).alt as string | undefined) ?? '') : '',
      imageSize: current ? ((current.getAttributes(EMAIL_IMAGE).size as string | undefined) ?? 'medium') : 'medium',
    }),
  });

  const keepSelection = (event: FormEvent) => event.preventDefault();

  function align(value: EmailAlignment) {
    const textAlign = value === 'left' ? null : value;
    editor
      .chain()
      .focus()
      .updateAttributes('paragraph', { textAlign })
      .updateAttributes('heading', { textAlign })
      .updateAttributes(EMAIL_BUTTON, { textAlign })
      .updateAttributes(EMAIL_IMAGE, { textAlign })
      .run();
  }

  function chooseFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    // So that the same file can be chosen again after it was removed.
    event.target.value = '';
    if (files.length > 0) {
      onImageFiles?.(files);
    }
  }

  function colour(value: string | null) {
    if (value === null) {
      editor.chain().focus().unsetMark('textColor').run();
    } else {
      editor.chain().focus().setMark('textColor', { color: value }).run();
    }
    setPanel(null);
  }

  function size(value: string) {
    if (value === '') {
      editor.chain().focus().unsetMark('fontSize').run();
    } else {
      editor.chain().focus().setMark('fontSize', { size: value }).run();
    }
  }

  function openButton() {
    if (panel === 'button') {
      setPanel(null);
      return;
    }
    const attrs = editor.getAttributes(EMAIL_BUTTON) as { label?: string; href?: string };
    setLabel(state.button ? (attrs.label ?? '') : '');
    setAddress(state.button ? (attrs.href ?? '') : '');
    setProblem(null);
    setPanel('button');
  }

  function applyButton(event: FormEvent) {
    event.preventDefault();
    const text = label.trim();
    if (text.length === 0 || text.length > MAX_BUTTON_LABEL || /[\u0000-\u001f\u007f]/.test(text)) {
      setProblem(`Give the button a label of up to ${MAX_BUTTON_LABEL} characters.`);
      return;
    }
    const href = linkFromInput(address);
    if (href === null) {
      setProblem('Enter the web address the button leads to, starting with http:// or https://.');
      return;
    }
    if (state.button) {
      editor.chain().focus().updateAttributes(EMAIL_BUTTON, { label: text, href }).run();
    } else {
      insertButton(editor, text, href);
    }
    setPanel(null);
  }

  function removeButton() {
    editor.chain().focus().deleteSelection().run();
    setPanel(null);
  }

  const tool = (name: string, pressed: boolean, run: () => void, content: ReactNode, extra?: { expanded?: boolean }) => (
    <button
      key={name}
      type="button"
      className="tool"
      aria-label={name}
      aria-pressed={extra?.expanded === undefined ? pressed : undefined}
      aria-expanded={extra?.expanded}
      disabled={disabled}
      onMouseDown={keepSelection}
      onClick={run}
    >
      {content}
    </button>
  );

  return (
    <>
      <div className="rich-toolbar rich-toolbar-email" role="toolbar" aria-label="Email formatting">
        {EMAIL_ALIGNMENTS.map((value) => tool(`Align ${value}`, state.align === value, () => align(value), ALIGNMENT_LABELS[value]))}
        {tool('Text colour', false, () => setPanel(panel === 'color' ? null : 'color'), <span className="tool-colour">A</span>, {
          expanded: panel === 'color',
        })}
        <select
          className="tool-select"
          aria-label="Text size"
          value={state.size}
          disabled={disabled}
          onChange={(event) => size(event.target.value)}
        >
          <option value="">Normal size</option>
          {EMAIL_SIZES.map((value: EmailSize) => (
            <option key={value} value={value}>
              {EMAIL_SIZE_LABELS[value]}
            </option>
          ))}
        </select>
        {tool(state.button ? 'Edit button' : 'Button', state.button, openButton, 'Button', { expanded: panel === 'button' })}
        {images ? tool('Insert image', false, () => fileInput.current?.click(), imageBusy ? 'Adding…' : 'Image') : null}
      </div>

      {images ? (
        <input
          ref={fileInput}
          type="file"
          className="visually-hidden"
          accept={IMAGE_TYPES.join(',')}
          multiple
          tabIndex={-1}
          aria-label="Choose pictures to add"
          disabled={disabled || imageBusy}
          onChange={chooseFiles}
        />
      ) : null}
      {imageBusy ? (
        <p className="hint email-image-note" role="status">
          Adding the picture…
        </p>
      ) : null}
      {imageProblem ? (
        <p className="form-error email-image-note" role="alert">
          {imageProblem}
        </p>
      ) : null}

      {state.image ? (
        <div className="rich-popover" role="group" aria-label="Picture settings">
          <div className="field">
            <label htmlFor="email-image-alt">Picture description</label>
            <input
              id="email-image-alt"
              type="text"
              autoComplete="off"
              maxLength={MAX_IMAGE_ALT}
              placeholder="What the picture shows"
              value={state.imageAlt}
              disabled={disabled}
              onChange={(event) => editor.chain().updateAttributes(EMAIL_IMAGE, { alt: event.target.value }).run()}
              aria-describedby="email-image-alt-hint"
            />
            <p className="hint" id="email-image-alt-hint">
              Shown where the picture cannot load, and read aloud to people who cannot see it.
            </p>
          </div>
          <div className="field">
            <label htmlFor="email-image-size">Picture size</label>
            <select
              id="email-image-size"
              value={state.imageSize}
              disabled={disabled}
              onChange={(event) => editor.chain().updateAttributes(EMAIL_IMAGE, { size: event.target.value }).run()}
            >
              {IMAGE_SIZES.map((value: ImageSize) => (
                <option key={value} value={value}>
                  {IMAGE_SIZE_LABELS[value]}
                </option>
              ))}
            </select>
          </div>
          <div className="input-row">
            <button className="button" type="button" disabled={disabled} onClick={() => editor.chain().focus().deleteSelection().run()}>
              Remove picture
            </button>
          </div>
        </div>
      ) : null}

      {panel === 'color' ? (
        <div className="rich-popover swatches" role="group" aria-label="Text colour">
          <button type="button" className="button swatch-default" disabled={disabled} onMouseDown={keepSelection} onClick={() => colour(null)}>
            Default colour
          </button>
          {EMAIL_COLORS.map((entry) => (
            <button
              key={entry.value}
              type="button"
              className="swatch"
              data-swatch={entry.value}
              aria-label={entry.label}
              aria-pressed={state.color === entry.value}
              disabled={disabled}
              onMouseDown={keepSelection}
              onClick={() => colour(entry.value)}
            />
          ))}
        </div>
      ) : null}

      {panel === 'button' ? (
        <form className="rich-popover" onSubmit={applyButton}>
          <div className="field">
            <label htmlFor="email-button-label">Button text</label>
            <input
              id="email-button-label"
              type="text"
              autoComplete="off"
              maxLength={MAX_BUTTON_LABEL}
              placeholder="Shop now"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              aria-describedby={problem ? 'email-button-problem' : undefined}
              autoFocus
            />
          </div>
          <div className="field">
            <label htmlFor="email-button-address">Button address</label>
            <input
              id="email-button-address"
              type="text"
              inputMode="url"
              autoComplete="off"
              placeholder="https://example.com/offer"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              aria-describedby={problem ? 'email-button-problem' : undefined}
            />
          </div>
          {problem ? (
            <p className="form-error" id="email-button-problem" role="alert">
              {problem}
            </p>
          ) : null}
          <div className="input-row">
            <button className="button button-primary" type="submit">
              {state.button ? 'Save button' : 'Add button'}
            </button>
            {state.button ? (
              <button className="button" type="button" onClick={removeButton}>
                Remove button
              </button>
            ) : null}
            <button className="button" type="button" onClick={() => setPanel(null)}>
              Cancel
            </button>
          </div>
        </form>
      ) : null}
    </>
  );
}
