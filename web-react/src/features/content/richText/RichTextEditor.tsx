import Placeholder from '@tiptap/extension-placeholder';
import { EditorContent, getMarkRange, useEditor, useEditorState } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { useEffect, useImperativeHandle, useRef, useState, type FormEvent, type ReactNode, type Ref } from 'react';
import type { RichDoc } from '@/api/content';
import { isSafeLink, linkFromInput } from './doc';
import { messageForEmailImageError } from '@/lib/messages';
import { EmailToolbar } from './EmailToolbar';
import { EmailImageFiles, emailExtensionsFor } from './emailExtensions';
import { countImages, imageProblem as imageProblemOf, insertEmailImage, type EmailImageSupport } from './emailImages';
import { EMOJI } from './emoji';

/** What a page can ask of the editor from outside. */
export interface RichTextEditorHandle {
  /** Types the text at the cursor (an emoji from the page's own button). */
  insertText: (text: string) => void;
  focus: () => void;
  /** Opens or closes the emoji picker. */
  toggleEmoji: () => void;
}

export { linkFromInput };

/** The longest words of a link (the server limits a text of the document, not a link's words, so this is only for the form). */
const MAX_LINK_TEXT = 200;

type LinkTarget = { mode: 'insert' } | { mode: 'spans' } | { mode: 'range'; from: number; to: number; label: string };

/** Control characters out, and the ends trimmed: a link's words are one plain line. */
function cleanLinkLabel(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim();
}

/** What a link made now would be made of: the link the cursor is in, the words selected inside one block, or new text. */
function linkTargetOf(editor: NonNullable<ReturnType<typeof useEditor>>): LinkTarget {
  const { state } = editor;
  const { from, to, empty } = state.selection;
  const linkMark = state.schema.marks.link;
  const inLink = linkMark ? getMarkRange(state.doc.resolve(from), linkMark) : undefined;
  if (inLink && inLink.to >= to) {
    return { mode: 'range', from: inLink.from, to: inLink.to, label: state.doc.textBetween(inLink.from, inLink.to, ' ') };
  }
  if (empty) {
    return { mode: 'insert' };
  }
  if (!state.doc.resolve(from).sameParent(state.doc.resolve(to))) {
    return { mode: 'spans' };
  }
  return { mode: 'range', from, to, label: state.doc.textBetween(from, to, ' ') };
}

/**
 * The post editor: rich text (paragraphs, headings, bold, italic, underline, lists, quotes, links) on Tiptap, kept to exactly the
 * kinds of part the server accepts, so what it produces is never refused for its shape. The document goes out through `onChange` as
 * JSON data; there is no HTML anywhere. Tiptap writes no stylesheet of its own (the page's content security policy forbids it):
 * the few rules it needs are in the app's stylesheet.
 */
export function RichTextEditor({
  value,
  onChange,
  disabled = false,
  labelledBy,
  placeholder = 'Write your post…',
  handleRef,
  variant = 'post',
  images,
}: {
  value: RichDoc;
  onChange: (doc: RichDoc) => void;
  disabled?: boolean;
  /** The id of the element that names the editor. */
  labelledBy: string;
  placeholder?: string;
  handleRef?: Ref<RichTextEditorHandle>;
  /** `email` adds text colour and size, alignment and a button (what the server's email profile accepts). Fixed for the editor's life. */
  variant?: 'post' | 'email';
  /** For `email`: how a picture is stored. Without it the editor offers no pictures. */
  images?: EmailImageSupport;
}) {
  // The last document the editor itself produced, so a value that comes back from the page is not poured into the editor again.
  const emitted = useRef<string>(JSON.stringify(value));
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkText, setLinkText] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  // What the link will be made of: new text at the cursor, the text that was selected (or the link the cursor is in), or a
  // selection across several blocks, whose words are left as they are.
  const [linkTarget, setLinkTarget] = useState<LinkTarget>({ mode: 'insert' });
  const [linkProblem, setLinkProblem] = useState<string | null>(null);
  const [imageBusy, setImageBusy] = useState(false);
  const [imageProblem, setImageProblem] = useState<string | null>(null);
  // What the editor's paste and drop handlers call: kept in a ref because the editor is made once.
  const addImages = useRef<(files: File[]) => void>(() => undefined);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        // The email's own document also holds a button between the blocks.
        ...(variant === 'email' ? { document: false as const } : {}),
        heading: { levels: [1, 2, 3] },
        // Not offered, and not accepted by the server: no code, no strikethrough, no rules, no end-of-document filler.
        code: false,
        codeBlock: false,
        strike: false,
        horizontalRule: false,
        trailingNode: false,
        link: { openOnClick: false, autolink: false, linkOnPaste: false, defaultProtocol: 'https', isAllowedUri: (url: string) => isSafeLink(url) },
      }),
      Placeholder.configure({ placeholder }),
      ...(variant === 'email' ? emailExtensionsFor(images?.urlFor) : []),
      ...(variant === 'email' ? [EmailImageFiles.configure({ onFiles: (files: File[]) => addImages.current(files) })] : []),
    ],
    content: value,
    editable: !disabled,
    injectCSS: false,
    editorProps: {
      attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-labelledby': labelledBy, class: 'rich-editor-content' },
    },
    onUpdate: ({ editor: current }) => {
      const doc = current.getJSON() as RichDoc;
      emitted.current = JSON.stringify(doc);
      onChange(doc);
    },
  });

  // A document that did not come from typing (a template, a post that was loaded) replaces what is in the editor.
  useEffect(() => {
    if (!editor) {
      return;
    }
    const incoming = JSON.stringify(value);
    if (incoming !== emitted.current) {
      editor.commands.setContent(value, { emitUpdate: false });
      emitted.current = incoming;
    }
  }, [editor, value]);

  useEffect(() => {
    // Without `false`, Tiptap announces an update, and the page would be told about Tiptap's own version of a document nobody
    // touched (with the attributes it fills in), and take it for an unsaved change.
    if (editor && editor.isEditable === disabled) {
      editor.setEditable(!disabled, false);
    }
  }, [editor, disabled]);

  useImperativeHandle(
    handleRef,
    () => ({
      insertText: (text) => void editor?.chain().focus().insertContent(text).run(),
      focus: () => void editor?.commands.focus(),
      toggleEmoji: () => setEmojiOpen((open) => !open),
    }),
    [editor],
  );

  const active = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      bold: current?.isActive('bold') ?? false,
      italic: current?.isActive('italic') ?? false,
      underline: current?.isActive('underline') ?? false,
      bullet: current?.isActive('bulletList') ?? false,
      ordered: current?.isActive('orderedList') ?? false,
      quote: current?.isActive('blockquote') ?? false,
      link: current?.isActive('link') ?? false,
      heading: [1, 2, 3].find((level) => current?.isActive('heading', { level })) ?? 0,
      canUndo: current?.can().undo() ?? false,
      canRedo: current?.can().redo() ?? false,
    }),
  });

  if (!editor) {
    return null;
  }

  const keepSelection = (event: FormEvent) => event.preventDefault();

  // Pictures go to the server one after another; each is checked first, and the first one that cannot be added stops the rest.
  addImages.current = (files) => {
    if (!editor || disabled || !images) {
      return;
    }
    if (images.blockedReason) {
      setImageProblem(images.blockedReason);
      return;
    }
    void (async () => {
      setImageBusy(true);
      setImageProblem(null);
      try {
        for (const file of files) {
          const problem = imageProblemOf(file, countImages(editor.getJSON() as RichDoc));
          if (problem) {
            setImageProblem(problem);
            return;
          }
          const created = await images.upload(file);
          insertEmailImage(editor, created.id);
        }
      } catch (error) {
        setImageProblem(messageForEmailImageError(error));
      } finally {
        setImageBusy(false);
      }
    })();
  };

  function openLink() {
    setLinkText((editor?.getAttributes('link').href as string | undefined) ?? '');
    const target = editor ? linkTargetOf(editor) : ({ mode: 'insert' } as LinkTarget);
    setLinkTarget(target);
    setLinkLabel(target.mode === 'range' ? target.label : '');
    setLinkProblem(null);
    setLinkOpen(true);
    setEmojiOpen(false);
  }

  function applyLink(event: FormEvent) {
    event.preventDefault();
    if (!editor) {
      return;
    }
    if (linkText.trim().length === 0) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
      setLinkOpen(false);
      return;
    }
    const href = linkFromInput(linkText);
    if (href === null) {
      setLinkProblem('Enter a web address (starting with http:// or https://) or an email address (mailto:).');
      return;
    }
    const label = cleanLinkLabel(linkLabel);
    if (linkTarget.mode === 'insert') {
      // New text at the cursor: what the person wrote, or the address when they wrote nothing.
      editor.chain().focus().insertContent({ type: 'text', text: label || href, marks: [{ type: 'link', attrs: { href } }] }).run();
    } else if (linkTarget.mode === 'range' && label !== '' && label !== linkTarget.label) {
      // The words changed: they replace the old ones, keeping what was on them (bold, colour), now as a link.
      const { from, to } = linkTarget;
      const kept = (editor.state.doc.nodeAt(from)?.marks ?? []).filter((mark) => mark.type.name !== 'link').map((mark) => mark.toJSON());
      editor
        .chain()
        .focus()
        .insertContentAt({ from, to }, { type: 'text', text: label, marks: [...kept, { type: 'link', attrs: { href } }] })
        .run();
    } else if (linkTarget.mode === 'range') {
      editor.chain().focus().setTextSelection({ from: linkTarget.from, to: linkTarget.to }).setLink({ href }).run();
    } else {
      editor.chain().focus().setLink({ href }).run();
    }
    setLinkOpen(false);
  }

  const tool = (label: string, pressed: boolean, run: () => void, content: ReactNode, extra = '') => (
    <button
      key={label}
      type="button"
      className={`tool${extra}`}
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      onMouseDown={keepSelection}
      onClick={run}
    >
      {content}
    </button>
  );

  return (
    <div className={variant === 'email' ? 'rich-editor rich-editor-email' : 'rich-editor'}>
      <div className="rich-toolbar" role="toolbar" aria-label="Formatting" aria-controls="editor-surface">
        <select
          className="tool-select"
          aria-label="Text style"
          value={active.heading}
          disabled={disabled}
          onChange={(event) => {
            const level = Number(event.target.value);
            if (level === 0) {
              editor.chain().focus().setParagraph().run();
            } else {
              editor.chain().focus().setHeading({ level: level as 1 | 2 | 3 }).run();
            }
          }}
        >
          <option value={0}>Paragraph</option>
          <option value={1}>Heading 1</option>
          <option value={2}>Heading 2</option>
          <option value={3}>Heading 3</option>
        </select>
        {tool('Bold', active.bold, () => editor.chain().focus().toggleBold().run(), <strong>B</strong>)}
        {tool('Italic', active.italic, () => editor.chain().focus().toggleItalic().run(), <em>I</em>)}
        {tool('Underline', active.underline, () => editor.chain().focus().toggleUnderline().run(), <u>U</u>)}
        {tool('Bulleted list', active.bullet, () => editor.chain().focus().toggleBulletList().run(), '• List')}
        {tool('Numbered list', active.ordered, () => editor.chain().focus().toggleOrderedList().run(), '1. List')}
        {tool('Quote', active.quote, () => editor.chain().focus().toggleBlockquote().run(), '“ Quote')}
        {tool('Link', active.link, openLink, 'Link')}
        {tool('Emoji', emojiOpen, () => setEmojiOpen((open) => !open), '🙂')}
        {tool('Undo', false, () => editor.chain().focus().undo().run(), '↶', active.canUndo ? '' : ' is-off')}
        {tool('Redo', false, () => editor.chain().focus().redo().run(), '↷', active.canRedo ? '' : ' is-off')}
      </div>

      {variant === 'email' ? (
        <EmailToolbar
          editor={editor}
          disabled={disabled}
          images={images}
          imageBusy={imageBusy}
          imageProblem={imageProblem}
          onImageFiles={(files) => addImages.current(files)}
        />
      ) : null}

      {linkOpen ? (
        <form className="rich-popover" onSubmit={applyLink}>
          {linkTarget.mode === 'spans' ? null : (
            <div className="field">
              <label htmlFor="link-text">Link text</label>
              <input
                id="link-text"
                type="text"
                autoComplete="off"
                maxLength={MAX_LINK_TEXT}
                placeholder="What people click, like Visit our site"
                value={linkLabel}
                onChange={(event) => setLinkLabel(event.target.value)}
                autoFocus
              />
            </div>
          )}
          <div className="field">
            <label htmlFor="link-address">Link address</label>
            <div className="input-row">
              <input
                id="link-address"
                type="text"
                inputMode="url"
                autoComplete="off"
                placeholder="https://example.com"
                value={linkText}
                onChange={(event) => setLinkText(event.target.value)}
                aria-describedby={linkProblem ? 'link-problem' : undefined}
                autoFocus={linkTarget.mode === 'spans'}
              />
              <button className="button button-primary" type="submit">
                Apply
              </button>
              <button className="button" type="button" onClick={() => setLinkOpen(false)}>
                Cancel
              </button>
            </div>
            {linkProblem ? (
              <p className="form-error" id="link-problem" role="alert">
                {linkProblem}
              </p>
            ) : null}
            <p className="hint">
              {linkTarget.mode === 'insert' ? 'Left without link text, the address is shown. ' : ''}Leave the address empty and press Apply to remove the link.
            </p>
          </div>
        </form>
      ) : null}

      {emojiOpen ? (
        <div className="rich-popover emoji-picker" role="group" aria-label="Emoji">
          {EMOJI.map((emoji) => (
            <button
              key={emoji}
              type="button"
              className="emoji"
              aria-label={`Insert ${emoji}`}
              disabled={disabled}
              onMouseDown={keepSelection}
              onClick={() => editor.chain().focus().insertContent(emoji).run()}
            >
              {emoji}
            </button>
          ))}
        </div>
      ) : null}

      <div id="editor-surface" className="rich-surface">
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}
