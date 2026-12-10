// Pictures in an email: the rules the page checks before it uploads (the server checks them again, from the file's own bytes), and
// putting one into the document. The limits mirror RichTextDocument.cs and EmailImageRules.cs (a test reads the server's source).

import type { Editor } from '@tiptap/react';
import type { RichDoc } from '@/api/content';

/** The kind of part the server calls a picture. */
export const EMAIL_IMAGE = 'emailImage';

/** The widths a picture may be shown at (the server's ImageSizes). */
export const IMAGE_SIZES = ['small', 'medium', 'large'] as const;
export type ImageSize = (typeof IMAGE_SIZES)[number];
export const IMAGE_SIZE_LABELS: Record<ImageSize, string> = { small: 'Small', medium: 'Medium', large: 'Large' };

/** The longest description of a picture (MaxImageAltLength). */
export const MAX_IMAGE_ALT = 200;

/** The most pictures one email may hold (MaxEmailImages). */
export const MAX_EMAIL_IMAGES = 5;

/** The largest picture, in bytes (EmailImageRules.MaxBytes). */
export const MAX_IMAGE_BYTES = 1_048_576;

/** What the server accepts: PNG, JPEG and GIF, which every mail app shows. */
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif'] as const;

/** What a page gives the editor so that pictures can be added: how to store one, and why it cannot be done yet, if it cannot. */
export interface EmailImageSupport {
  upload: (file: File) => Promise<{ id: string }>;
  /** Set while the page does not yet know where a picture would go (no product or client chosen). */
  blockedReason?: string;
  /** Where the editor shows a picture from. Without it, the organization's own pictures (`/v1/email/images/{id}`). */
  urlFor?: (id: string) => string;
}

/** The pictures a document holds. */
export function countImages(doc: RichDoc): number {
  return (doc.content ?? []).filter((node) => node.type === EMAIL_IMAGE).length;
}

/** Why this file cannot be added to an email that already holds `count` pictures, or null when it can. */
export function imageProblem(file: { type: string; size: number }, count: number): string | null {
  if (count >= MAX_EMAIL_IMAGES) {
    return `An email can hold at most ${MAX_EMAIL_IMAGES} pictures.`;
  }
  if (!(IMAGE_TYPES as readonly string[]).includes(file.type)) {
    return 'Use a PNG, JPEG or GIF picture.';
  }
  if (file.size === 0) {
    return 'That file is empty.';
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return 'A picture can be at most 1 MB. Make it smaller and try again.';
  }
  return null;
}

/**
 * Puts a block after the one the cursor is in (never inside a list or a quote), and a line after it when it would be last, so
 * the cursor still has somewhere to go. Returns where the block starts.
 */
export function insertBlockAfterSelection(editor: Editor, block: Record<string, unknown>): number {
  const { selection, doc } = editor.state;
  const at = selection.$to.depth === 0 ? selection.to : selection.$to.after(1);
  const content: Array<Record<string, unknown>> = [block];
  if (at >= doc.content.size) {
    content.push({ type: 'paragraph' });
  }
  editor.chain().focus().insertContentAt(at, content).run();
  return at;
}

/** Adds an uploaded picture and selects it, so that its description and size are at hand. */
export function insertEmailImage(editor: Editor, imageId: string) {
  const at = insertBlockAfterSelection(editor, { type: EMAIL_IMAGE, attrs: { imageId, alt: '', size: 'medium' } });
  editor.commands.setNodeSelection(at);
}
