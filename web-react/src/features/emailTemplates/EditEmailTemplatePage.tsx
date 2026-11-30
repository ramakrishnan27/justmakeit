import EmailTemplateEditorPage from './EmailTemplateEditorPage';

/** /content-studio/email/:id. Needs emailtemplates.view; without emailtemplates.manage it is read only. */
export default function EditEmailTemplatePage() {
  return <EmailTemplateEditorPage mode="edit" />;
}
