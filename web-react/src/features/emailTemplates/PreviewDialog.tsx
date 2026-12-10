import { useId, useState } from 'react';
import { emailTemplatePreviewUrl } from '@/api/emailTemplates';
import { Modal } from '@/components/ui/Modal';

type Width = 'desktop' | 'phone';

/**
 * The saved email as the server renders it: the same HTML that will be sent. It is a page of its own in a sandboxed frame with no
 * permissions at all, so it can run no script, follow no link and reach nothing; its own policy says the same. The width switch only
 * makes the frame as narrow as a phone.
 */
export function PreviewDialog({
  templateId,
  src,
  subject,
  onClose,
}: {
  /** A saved template of the organization, or ... */
  templateId?: string;
  /** ... the address of any other preview page (a design of the library). */
  src?: string;
  subject: string;
  onClose: () => void;
}) {
  const titleId = useId();
  const [width, setWidth] = useState<Width>('desktop');

  return (
    <Modal titleId={titleId} onClose={onClose} wide>
      <h2 id={titleId}>Email preview</h2>
      <p className="muted small preview-subject">Subject: {subject}</p>
      <div className="device-toggle" role="group" aria-label="Preview width">
        <button type="button" aria-pressed={width === 'desktop'} onClick={() => setWidth('desktop')}>
          Desktop
        </button>
        <button type="button" aria-pressed={width === 'phone'} onClick={() => setWidth('phone')}>
          Phone
        </button>
      </div>
      <iframe className={`email-frame email-frame-${width}`} title="Email preview" sandbox="" src={src ?? emailTemplatePreviewUrl(templateId ?? '')} />
    </Modal>
  );
}
