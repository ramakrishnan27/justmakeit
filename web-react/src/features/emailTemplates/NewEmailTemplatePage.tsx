import EmailTemplateEditorPage from './EmailTemplateEditorPage';

/** /content-studio/email/new. Needs emailtemplates.manage (the route checks it, and so does the server). */
export default function NewEmailTemplatePage() {
  return <EmailTemplateEditorPage mode="new" />;
}
