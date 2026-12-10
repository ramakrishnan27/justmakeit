// What the editor of an EMAIL has beyond the post editor: text colour and size, alignment, and a button. They mirror the "email
// profile" of RichTextDocument.cs (a test reads the server's source and compares the lists). Every value is one of a fixed list, so
// nothing in the document is a free style; and none of it is written as an inline style, because the page's content security policy
// forbids those: the editor draws each choice from a data attribute that the stylesheet styles. A picture is the id of one the
// server stored; the editor shows it from the server and never holds its bytes.

import { Extension, Mark, mergeAttributes, Node } from '@tiptap/react';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { emailImageUrl } from '@/api/emailImages';
import { EMAIL_IMAGE } from './emailImages';

export interface EmailColor {
  value: string;
  label: string;
}

/** The colours offered, with the words for them. The codes are the server's list (TextColors). */
export const EMAIL_COLORS: ReadonlyArray<EmailColor> = [
  { value: '#374151', label: 'Dark grey' },
  { value: '#6b7280', label: 'Grey' },
  { value: '#b91c1c', label: 'Red' },
  { value: '#c2410c', label: 'Orange' },
  { value: '#a16207', label: 'Gold' },
  { value: '#15803d', label: 'Green' },
  { value: '#0f766e', label: 'Teal' },
  { value: '#1d4ed8', label: 'Blue' },
  { value: '#7e22ce', label: 'Purple' },
  { value: '#be185d', label: 'Pink' },
];

/** The sizes offered besides the normal one (the server's FontSizes). */
export const EMAIL_SIZES = ['small', 'large', 'xlarge'] as const;
export type EmailSize = (typeof EMAIL_SIZES)[number];
export const EMAIL_SIZE_LABELS: Record<EmailSize, string> = { small: 'Small', large: 'Large', xlarge: 'Extra large' };

/** The alignments offered (the server's Alignments). Left is the normal one and is stored as no setting. */
export const EMAIL_ALIGNMENTS = ['left', 'center', 'right'] as const;
export type EmailAlignment = (typeof EMAIL_ALIGNMENTS)[number];

export const MAX_BUTTON_LABEL = 60;

/** The kind of part the server calls the button. */
export const EMAIL_BUTTON = 'emailButton';

/** The marks the email profile adds. */
export const EMAIL_MARK_TYPES = ['textColor', 'fontSize'] as const;

export const TextColor = Mark.create({
  name: 'textColor',
  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-text-color'),
        renderHTML: (attributes) => (attributes.color ? { 'data-text-color': attributes.color as string } : {}),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'span[data-text-color]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['span', HTMLAttributes, 0];
  },
});

export const FontSize = Mark.create({
  name: 'fontSize',
  addAttributes() {
    return {
      size: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-font-size'),
        renderHTML: (attributes) => (attributes.size ? { 'data-font-size': attributes.size as string } : {}),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'span[data-font-size]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['span', HTMLAttributes, 0];
  },
});

/** The document of an email: the blocks of a post, and the button between them (never inside a list or a quote). */
export const EmailDocument = Node.create({
  name: 'doc',
  topNode: true,
  content: '(block | emailBlock)+',
});

/** A paragraph, a heading, a button or a picture may be aligned. */
export const EmailAlignmentAttribute = Extension.create({
  name: 'emailAlignment',
  addGlobalAttributes() {
    return [
      {
        types: ['paragraph', 'heading', EMAIL_BUTTON, EMAIL_IMAGE],
        attributes: {
          textAlign: {
            default: null,
            parseHTML: (element) => element.getAttribute('data-align'),
            renderHTML: (attributes) => (attributes.textAlign ? { 'data-align': attributes.textAlign as string } : {}),
          },
        },
      },
    ];
  },
});

/** A button: a label and a web address. Shown as the button it will be; its address is never an `href` in the editor. */
export const EmailButtonNode = Node.create({
  name: EMAIL_BUTTON,
  group: 'emailBlock',
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes() {
    return {
      label: {
        default: 'Button',
        parseHTML: (element) => element.getAttribute('data-label') ?? 'Button',
        renderHTML: (attributes) => ({ 'data-label': String(attributes.label ?? '') }),
      },
      href: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-href') ?? '',
        renderHTML: (attributes) => ({ 'data-href': String(attributes.href ?? '') }),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-email-button]' }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes({ class: 'email-button-row', 'data-email-button': '' }, HTMLAttributes),
      ['span', { class: 'email-button', title: String(node.attrs.href ?? '') }, String(node.attrs.label ?? '')],
    ];
  },
});

/**
 * A picture: the id of an uploaded one, its description and a size. Shown as the picture it will be, from the server (the sign-in
 * cookie reaches it); the id is the only thing the document keeps.
 */
export const EmailImageNode = Node.create<{ urlFor: (id: string) => string }>({
  name: EMAIL_IMAGE,
  group: 'emailBlock',
  atom: true,
  selectable: true,
  draggable: false,
  addOptions() {
    return { urlFor: emailImageUrl };
  },
  addAttributes() {
    return {
      imageId: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-image-id') ?? '',
        renderHTML: (attributes) => ({ 'data-image-id': String(attributes.imageId ?? '') }),
      },
      // The description is written on the picture itself, below.
      alt: {
        default: '',
        parseHTML: (element) => element.querySelector('img')?.getAttribute('alt') ?? '',
        renderHTML: () => ({}),
      },
      size: {
        default: 'medium',
        parseHTML: (element) => element.getAttribute('data-size') ?? 'medium',
        renderHTML: (attributes) => ({ 'data-size': String(attributes.size ?? 'medium') }),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-email-image]' }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes({ class: 'email-image-row', 'data-email-image': '' }, HTMLAttributes),
      ['img', { src: this.options.urlFor(String(node.attrs.imageId ?? '')), alt: String(node.attrs.alt ?? ''), draggable: 'false' }],
    ];
  },
});

/**
 * Pictures that are pasted or dropped onto the editor (a screenshot, a copied image, a file dragged in): they are handed to
 * `onFiles`, which uploads them. Text and HTML pastes, including a copy from inside the editor, are left to the editor.
 */
export const EmailImageFiles = Extension.create<{ onFiles: (files: File[]) => void }>({
  name: 'emailImageFiles',
  addOptions() {
    return { onFiles: () => undefined };
  },
  addProseMirrorPlugins() {
    const { onFiles } = this.options;
    const pictures = (list: FileList | null | undefined) => Array.from(list ?? []).filter((file) => file.type.startsWith('image/'));
    return [
      new Plugin({
        key: new PluginKey('emailImageFiles'),
        props: {
          handlePaste: (_view, event) => {
            const files = pictures(event.clipboardData?.files);
            if (files.length === 0) {
              return false;
            }
            event.preventDefault();
            onFiles(files);
            return true;
          },
          handleDrop: (_view, event) => {
            const files = pictures((event as DragEvent).dataTransfer?.files);
            if (files.length === 0) {
              return false;
            }
            event.preventDefault();
            onFiles(files);
            return true;
          },
        },
      }),
    ];
  },
});

/** The extensions of the email profile, in the order the editor loads them. */
export const emailExtensions = [EmailDocument, TextColor, FontSize, EmailAlignmentAttribute, EmailButtonNode, EmailImageNode];

/**
 * The same, with pictures shown from another address: the Site admin's editor reads the library's pictures from `urlFor`, a member's
 * from their own. Nothing else about the document differs.
 */
export function emailExtensionsFor(urlFor?: (id: string) => string) {
  return urlFor ? [EmailDocument, TextColor, FontSize, EmailAlignmentAttribute, EmailButtonNode, EmailImageNode.configure({ urlFor })] : emailExtensions;
}
