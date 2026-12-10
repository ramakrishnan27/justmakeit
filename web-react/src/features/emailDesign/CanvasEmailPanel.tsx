import { emailImageUrl } from '@/api/emailImages';
import type { DesignStudioProps } from '@/features/admin/designStudio/DesignStudio';
import type { EmailImageSupport } from '@/features/content/richText/emailImages';
import { LazyDesignStudio } from './LazyDesignStudio';
import type { CanvasEmail } from './useCanvasEmail';

/**
 * The canvas of a member's email: the studio, wired to the email's own pictures (uploaded for its product or client, shown from the
 * organization's pictures). The page keeps the saving; it reads the canvas through `design`.
 */
export function CanvasEmailPanel({ design, images }: { design: CanvasEmail; images: EmailImageSupport }) {
  const props: DesignStudioProps = {
    layout: design.layout,
    pictureUrl: emailImageUrl,
    uploadPicture: images.upload,
    onEditor: design.onEditor,
    onChange: design.onChange,
  };
  return <LazyDesignStudio {...props} />;
}
