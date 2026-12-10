import { useCallback, useRef, useState } from 'react';
import type { RichDoc } from '@/api/content';
import { packPicture, pictureFileName } from '@/features/admin/designStudio/packPicture';
import type { Layout, StudioEditor } from '@/features/admin/designStudio/sdk';
import { hasContent, withRelativePictureAddresses } from '@/features/admin/designStudio/studioModel';
import { pictureDoc } from '@/lib/emailLibrary';

/** How the message of an email is made: written as text, or drawn on the canvas (and sent as one picture). */
export type EmailMode = 'text' | 'canvas';

/** What drawing the canvas into the email's picture came to. */
export type DrawResult =
  | { status: 'drawn'; bodyDoc: RichDoc; layout: Layout }
  /** The canvas was not touched since the picture was made, so the email keeps the picture it has. */
  | { status: 'unchanged' }
  | { status: 'problem'; message: string };

export interface CanvasEmail {
  mode: EmailMode;
  setMode: (mode: EmailMode) => void;
  /** Whether the email as saved is a drawing: it can then only be changed on the canvas, never turned back into text. */
  drawn: boolean;
  /** Whether the canvas was changed since it was opened or last saved. */
  changed: boolean;
  /** The layout the canvas opens (read once, when the canvas appears). */
  layout: Layout | null;
  /** The two things the canvas editor tells its page. */
  onEditor: (editor: StudioEditor | null) => void;
  onChange: () => void;
  /** Exports the canvas and uploads its picture (it throws when the upload does). */
  draw: (name: string) => Promise<DrawResult>;
  /** Call once the email and its layout are both saved. */
  saved: (layout: Layout) => void;
}

/**
 * What the page of an email needs to offer the canvas beside the text editor: which of the two the person is using, the editor once
 * it exists, whether the canvas changed, and turning the canvas into the email's one picture. `layout` is what was saved with the
 * email (null for one written as text). The page does the saving; this only prepares it.
 */
export function useCanvasEmail({ layout: initialLayout, upload }: { layout: Layout | null; upload: (file: File) => Promise<{ id: string }> }): CanvasEmail {
  const [mode, setMode] = useState<EmailMode>(initialLayout ? 'canvas' : 'text');
  const [layout, setLayout] = useState(initialLayout);
  const [drawn, setDrawn] = useState(initialLayout !== null);
  const [changed, setChanged] = useState(false);
  const studio = useRef<StudioEditor | null>(null);
  const uploadRef = useRef(upload);
  uploadRef.current = upload;

  const onEditor = useCallback((editor: StudioEditor | null) => {
    studio.current = editor;
  }, []);
  const onChange = useCallback(() => setChanged(true), []);

  const draw = useCallback(
    async (name: string): Promise<DrawResult> => {
      const editor = studio.current;
      if (!editor) {
        return { status: 'problem', message: 'The canvas is still loading. Try again in a moment.' };
      }
      if (drawn && !changed) {
        return { status: 'unchanged' };
      }

      const drawing = withRelativePictureAddresses(editor.exportToJSON(), window.location.origin);
      if (!hasContent(drawing)) {
        return { status: 'problem', message: 'Add something to the canvas before saving.' };
      }
      const packed = await packPicture(await editor.toPNG({}), pictureFileName(name));
      if (!packed) {
        return {
          status: 'problem',
          message: 'The design is too detailed to send as one picture. Remove some pictures or make the canvas shorter, then try again.',
        };
      }

      const { id } = await uploadRef.current(packed.file);
      return { status: 'drawn', bodyDoc: pictureDoc(id, name), layout: drawing };
    },
    [drawn, changed],
  );

  const saved = useCallback((kept: Layout) => {
    setLayout(kept);
    setDrawn(true);
    setChanged(false);
  }, []);

  const choose = useCallback((next: EmailMode) => {
    setMode(next);
    if (next === 'text') {
      setChanged(false);
    }
  }, []);

  return { mode, setMode: choose, drawn, changed, layout, onEditor, onChange, draw, saved };
}
