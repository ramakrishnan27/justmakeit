// What the email template editor holds, and the rules it can check before asking the server. Plain TypeScript, no React. The server
// checks everything again; a test keeps the limits equal to EmailTemplateRules.cs.

import type { RichDoc, Template } from '@/api/content';
import type { EmailTemplate, SaveEmailTemplateBody } from '@/api/emailTemplates';
import { docFromText, emptyDoc, isDocEmpty } from '@/features/content/richText/doc';

export const emailTemplateLimits = Object.freeze({ name: 120, subject: 200, previewText: 150 });

export interface EmailDraft {
  workspaceId: string;
  name: string;
  subject: string;
  previewText: string;
  bodyDoc: RichDoc;
}

export function newEmailDraft(workspaceId: string): EmailDraft {
  return { workspaceId, name: '', subject: '', previewText: '', bodyDoc: emptyDoc() };
}

export function draftFromEmailTemplate(template: EmailTemplate): EmailDraft {
  return {
    workspaceId: template.workspaceId,
    name: template.name,
    subject: template.subject,
    previewText: template.previewText,
    bodyDoc: template.bodyDoc,
  };
}

export function emailDraftsEqual(a: EmailDraft, b: EmailDraft): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The body of a save. Adding names the workspace; editing names the version it started from. */
export function toEmailSaveBody(draft: EmailDraft, expectedUpdatedAt?: string): SaveEmailTemplateBody {
  return {
    ...(expectedUpdatedAt === undefined ? { workspaceId: draft.workspaceId } : { expectedUpdatedAt }),
    name: draft.name.trim(),
    subject: draft.subject.trim(),
    previewText: draft.previewText.trim(),
    bodyDoc: isDocEmpty(draft.bodyDoc) ? null : draft.bodyDoc,
  };
}

/**
 * What is missing before a save can succeed, by field. Empty when nothing is. The subject may stay empty (the server uses the name),
 * and a drawn email has no message yet: it is made from the canvas when it is saved.
 */
export function emailDraftProblems(draft: EmailDraft, options: { canvas?: boolean } = {}): Partial<Record<'name' | 'bodyDoc', string>> {
  const problems: Partial<Record<'name' | 'bodyDoc', string>> = {};
  if (draft.name.trim().length === 0) {
    problems.name = 'Name is required.';
  }
  if (!options.canvas && isDocEmpty(draft.bodyDoc)) {
    problems.bodyDoc = 'Write the email before saving.';
  }
  return problems;
}

/** At most `max` characters, never half of a character that takes two (an emoji). */
export function cut(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  const last = text.charCodeAt(max - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max).trimEnd();
}

/**
 * A saved Content Studio template copied into an email: its title becomes the subject (its name, when it has no title), its text the
 * body, and its name names the email if the email has none yet. Hashtags are left behind. A one-time copy: the two are not linked.
 */
export function copyFromContentTemplate(draft: EmailDraft, template: Pick<Template, 'name' | 'title' | 'bodyDoc' | 'bodyText'>): EmailDraft {
  const title = template.title.trim();
  return {
    ...draft,
    name: draft.name.trim().length > 0 ? draft.name : cut(template.name.trim(), emailTemplateLimits.name),
    subject: cut(title.length > 0 ? title : draft.subject.trim().length > 0 ? draft.subject : template.name.trim(), emailTemplateLimits.subject),
    bodyDoc: template.bodyDoc ?? docFromText(template.bodyText),
  };
}

/** Whether copying would replace something the person wrote. */
export function wouldReplace(draft: EmailDraft): boolean {
  return draft.subject.trim().length > 0 || !isDocEmpty(draft.bodyDoc);
}
