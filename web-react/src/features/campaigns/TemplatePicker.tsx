import { useEffect, useState } from 'react';
import type { EmailTemplateListItem } from '@/api/emailTemplates';
import { Icon } from '@/components/icons/Icon';
import { useEmailTemplatesApi } from '@/features/emailTemplates/hooks';

/**
 * The saved email templates of the chosen product or client, as cards. Choosing one copies it into the campaign. Drawn only for those
 * who hold emailtemplates.view.
 */
export function TemplatePicker({
  workspaceId,
  chosenId,
  disabled,
  onPick,
}: {
  workspaceId: string;
  chosenId: string | null;
  disabled: boolean;
  onPick: (id: string) => void;
}) {
  const email = useEmailTemplatesApi();
  const [templates, setTemplates] = useState<EmailTemplateListItem[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setTemplates(null);
    setFailed(false);
    email.list({ workspaceId, pageSize: 12 }).then(
      (page) => active && setTemplates(page.items),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [email, workspaceId]);

  if (failed) {
    return <p className="muted small">The email templates could not be loaded.</p>;
  }
  if (templates === null) {
    return <p className="muted small">Loading templates…</p>;
  }
  if (templates.length === 0) {
    return <p className="muted small">No saved email templates here yet. Write the email below.</p>;
  }
  return (
    <ul className="template-cards">
      {templates.map((template) => (
        <li key={template.id}>
          <button type="button" className="template-card" aria-pressed={chosenId === template.id} disabled={disabled} onClick={() => onPick(template.id)}>
            <Icon name="mail" />
            <span>{template.name}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
