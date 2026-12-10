import { describe, expect, it } from 'vitest';
import { emailTemplatePreviewUrl } from '@/api/emailTemplates';
import { docFromText, emptyDoc, plainText } from '@/features/content/richText/doc';
import { emailTemplate } from '@/test/emailTemplates';
import { template } from '@/test/content';
import { readRepositoryFile } from '@/test/repo';
import {
  copyFromContentTemplate,
  cut,
  draftFromEmailTemplate,
  emailDraftProblems,
  emailDraftsEqual,
  emailTemplateLimits,
  newEmailDraft,
  toEmailSaveBody,
  wouldReplace,
} from './emailTemplates';

describe('an email draft', () => {
  it('starts empty, and says what is missing', () => {
    const draft = newEmailDraft('w1');

    expect(emailDraftProblems(draft)).toEqual({
      name: 'Name is required.',
      bodyDoc: 'Write the email before saving.',
    });
    // The subject may stay empty (the server uses the name); a drawn email has no message until its canvas is drawn at save.
    expect(emailDraftProblems(draft, { canvas: true })).toEqual({ name: 'Name is required.' });
    expect(emailDraftProblems({ ...draft, name: 'News' }, { canvas: true })).toEqual({});
    expect(wouldReplace(draft)).toBe(false);
    expect(emailDraftsEqual(draft, newEmailDraft('w1'))).toBe(true);
  });

  it('adding names the workspace; editing names the version it started from', () => {
    const draft = { workspaceId: 'w1', name: ' News ', subject: ' Hello ', previewText: ' Soon ', bodyDoc: docFromText('Hi') };

    expect(toEmailSaveBody(draft)).toEqual({ workspaceId: 'w1', name: 'News', subject: 'Hello', previewText: 'Soon', bodyDoc: draft.bodyDoc });
    expect(toEmailSaveBody(draft, 'v1')).toEqual({ expectedUpdatedAt: 'v1', name: 'News', subject: 'Hello', previewText: 'Soon', bodyDoc: draft.bodyDoc });
    expect(toEmailSaveBody({ ...draft, bodyDoc: emptyDoc() }).bodyDoc).toBeNull();
    expect(emailDraftProblems(draft)).toEqual({});
  });

  it('is the saved template, field for field', () => {
    const saved = emailTemplate('e1', { previewText: 'Peek' });

    expect(draftFromEmailTemplate(saved)).toEqual({ workspaceId: 'w1', name: 'Email e1', subject: 'Subject e1', previewText: 'Peek', bodyDoc: saved.bodyDoc });
  });
});

describe('copying a saved Content Studio template', () => {
  const source = template('t1', { name: 'Launch', title: 'We are open', hashtags: ['Hidden'] });

  it('takes the title as the subject, the text as the message and the name when there is none', () => {
    const copied = copyFromContentTemplate(newEmailDraft('w1'), source);

    expect(copied).toEqual({ workspaceId: 'w1', name: 'Launch', subject: 'We are open', previewText: '', bodyDoc: source.bodyDoc });
    expect(JSON.stringify(copied)).not.toContain('Hidden');
  });

  it('keeps the name the email already has', () => {
    const draft = { ...newEmailDraft('w1'), name: 'Mine', subject: 'Old', bodyDoc: docFromText('Old body') };

    expect(wouldReplace(draft)).toBe(true);
    expect(copyFromContentTemplate(draft, source)).toMatchObject({ name: 'Mine', subject: 'We are open', bodyDoc: source.bodyDoc });
  });

  it('falls back to the subject already written, then to the name, when the template has no title', () => {
    const untitled = template('t2', { name: 'No title', title: '' });

    expect(copyFromContentTemplate({ ...newEmailDraft('w1'), subject: 'Written' }, untitled).subject).toBe('Written');
    expect(copyFromContentTemplate(newEmailDraft('w1'), untitled).subject).toBe('No title');
  });

  it('makes paragraphs from the text of a template that has no document', () => {
    const plain = template('t3', { bodyDoc: null, bodyText: 'One\n\nTwo' });

    expect(plainText(copyFromContentTemplate(newEmailDraft('w1'), plain).bodyDoc)).toBe('One\n\nTwo');
  });

  it('cuts what is too long, never through an emoji', () => {
    const long = template('t4', { title: `${'a'.repeat(199)}🎉` });

    expect(copyFromContentTemplate(newEmailDraft('w1'), long).subject).toBe('a'.repeat(199));
    expect(cut('abc ', 4)).toBe('abc ');
    expect(cut('abc def', 4)).toBe('abc');
    expect(cut('ab🎉', 4)).toBe('ab🎉');
  });
});

describe('the contracts with the server', () => {
  const rules = readRepositoryFile('src/Platform.Email/Services/EmailTemplateRules.cs');
  const constant = (name: string) => Number(new RegExp(`const int ${name} = (\\d+);`).exec(rules)?.[1]);

  it('keeps the same limits', () => {
    expect(emailTemplateLimits).toEqual({ name: constant('MaxName'), subject: constant('MaxSubject'), previewText: constant('MaxPreviewText') });
  });

  it('asks for the preview where the server answers it', () => {
    const controller = readRepositoryFile('src/Platform.Email/Controllers/EmailTemplatesController.cs');

    expect(controller).toContain('[Route("v1/email/templates")]');
    expect(controller).toContain('"{id:guid}/preview"');
    expect(emailTemplatePreviewUrl('abc')).toBe('/v1/email/templates/abc/preview');
  });

  it('has words for every conflict and not-found code the service sends', () => {
    const service = readRepositoryFile('src/Platform.Email/Services/EmailTemplateService.cs');
    const messages = readRepositoryFile('web-react/src/lib/messages.ts');
    const codes = new Set(Array.from(service.matchAll(/"(email_template_[a-z_]+|platform_not_enabled|workspace_not_found)"/g), (match) => match[1]!));

    expect(codes.size).toBeGreaterThanOrEqual(5);
    const table = messages.slice(messages.indexOf('const emailTemplateCodes'), messages.indexOf('export function messageForEmailTemplateError'));
    for (const code of codes) {
      expect(table).toContain(`${code}:`);
    }
  });
});
