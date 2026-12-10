// What the library editors and the picker hold, and the rules they can check before asking the server. Plain TypeScript, no React. The
// server checks everything again; a test keeps the limits equal to EmailLibraryRules.cs.

import type { LibraryCopy, SaveLibraryBody, SiteLibraryTemplate } from '@/api/emailLibrary';
import type { EmailTemplate } from '@/api/emailTemplates';
import type { RichDoc } from '@/api/content';
import { cut, emailTemplateLimits, type EmailDraft } from './emailTemplates';

export const libraryLimits = Object.freeze({ name: 120, description: 300, subject: 200, previewText: 150 });

/** What the Site admin's form holds besides the canvas: the name members see on the card, and what the design is for. */
export interface LibraryDraft {
  name: string;
  description: string;
}

export function newLibraryDraft(): LibraryDraft {
  return { name: '', description: '' };
}

export function draftFromLibraryTemplate(template: SiteLibraryTemplate): LibraryDraft {
  return { name: template.name, description: template.description };
}

export function libraryDraftsEqual(a: LibraryDraft, b: LibraryDraft): boolean {
  return a.name === b.name && a.description === b.description;
}

/**
 * The email a drawn design is: one picture, shown at the widest width an email has (the picture is drawn twice that wide, so it is
 * sharp on a screen with many pixels), centred, described by the design's name. The document holds the picture's id and never its bytes.
 */
export function pictureDoc(imageId: string, name: string): RichDoc {
  return {
    type: 'doc',
    content: [{ type: 'emailImage', attrs: { imageId, alt: name.trim().slice(0, 200), size: 'large', textAlign: 'center' } }],
  };
}

/** The body of a save. Editing names the version it started from; adding says whether members see it at once. No subject: the design's name is used. */
export function toLibrarySaveBody(
  draft: LibraryDraft,
  bodyDoc: RichDoc,
  options: { expectedUpdatedAt?: string; isPublished?: boolean } = {},
): SaveLibraryBody {
  return {
    name: draft.name.trim(),
    description: draft.description.trim(),
    bodyDoc,
    ...(options.expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt: options.expectedUpdatedAt }),
    ...(options.isPublished === undefined ? {} : { isPublished: options.isPublished }),
  };
}

/** What is missing before a save can succeed, by field. Empty when nothing is. */
export function libraryDraftProblems(draft: LibraryDraft): Partial<Record<'name', string>> {
  return draft.name.trim().length === 0 ? { name: 'Name is required.' } : {};
}

/** A design copied into a product or client as the start of a new email template. */
export function draftFromLibraryCopy(workspaceId: string, copy: LibraryCopy): EmailDraft {
  return {
    workspaceId,
    name: cut(copy.name.trim(), emailTemplateLimits.name),
    subject: cut(copy.subject.trim(), emailTemplateLimits.subject),
    previewText: cut(copy.previewText.trim(), emailTemplateLimits.previewText),
    bodyDoc: copy.bodyDoc,
  };
}

/** One of the organization's own saved templates as the start of a new one: "Copy of …", the same product or client and pictures. */
export function draftFromOwnTemplate(template: EmailTemplate): EmailDraft {
  return {
    workspaceId: template.workspaceId,
    name: cut(`Copy of ${template.name}`, emailTemplateLimits.name),
    subject: template.subject,
    previewText: template.previewText,
    bodyDoc: template.bodyDoc,
  };
}
