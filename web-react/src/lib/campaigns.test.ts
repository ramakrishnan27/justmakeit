import { describe, expect, it } from 'vitest';
import {
  applyEmailTemplate,
  backToDraftLabel,
  CAMPAIGN_CHANNELS,
  campaignDraftProblems,
  campaignLimits,
  contactFileLimits,
  contactFileProblem,
  CONTACT_STATUSES,
  describeAudience,
  everyone,
  newCampaignDraft,
  scheduledInstant,
  SEND_PROBLEMS,
  sendCounts,
  toCampaignSaveBody,
  toggleAudienceValue,
} from '@/lib/campaigns';
import { emailTemplate } from '@/test/emailTemplates';
import { readRepositoryFile } from '@/test/repo';

const rules = readRepositoryFile('src/Platform.Email/Services/CampaignRules.cs');
const importer = readRepositoryFile('src/Platform.Email/Services/ContactImport.cs');
const script = readRepositoryFile('src/Platform.Core/Infrastructure/Migrations/020_campaigns.sql');
const constant = (source: string, name: string) =>
  Number(new RegExp(`const (?:int|long) ${name} = ([0-9_]+)`).exec(source)?.[1]?.replaceAll('_', ''));

describe('what the campaign pages know about the server', () => {
  it('uses the limits of the server', () => {
    expect(campaignLimits).toEqual({
      name: constant(rules, 'MaxName'),
      subject: constant(rules, 'MaxSubject'),
      previewText: constant(rules, 'MaxPreviewText'),
    });
    expect(contactFileLimits.rows).toBe(constant(importer, 'MaxRows'));
    expect(importer).toContain('MaxFileBytes = 5 * 1024 * 1024');
    expect(contactFileLimits.bytes).toBe(5 * 1024 * 1024);
  });

  it('knows the kinds of campaign and the contact statuses the tables allow', () => {
    expect(script).toContain(`channel IN (${CAMPAIGN_CHANNELS.map((c) => `'${c.value}'`).join(', ')})`);
    expect(script).toContain(`status IN (${CONTACT_STATUSES.map((s) => `'${s.value}'`).join(', ')})`);
  });

  it('writes only email', () => {
    expect(CAMPAIGN_CHANNELS.filter((c) => c.available).map((c) => c.value)).toEqual(['email']);
  });
});

describe('what sending did, in words', () => {
  it('has words for every reason the server can give', () => {
    const models = readRepositoryFile('src/Platform.Email/Models/CampaignSendModels.cs');
    const codes = [...models.matchAll(/public const string \w+ = "([a-z_]+)";/g)].map((match) => match[1]!);

    expect(codes.length).toBeGreaterThan(10);
    expect(Object.keys(SEND_PROBLEMS).sort()).toEqual(codes.sort());
  });

  it('counts only what there is', () => {
    const none = { sent: 0, failed: 0, waiting: 0, problem: null, detail: null };
    expect(sendCounts(none)).toBe('');
    expect(sendCounts({ ...none, sent: 2, failed: 1 })).toBe('2 sent · 1 failed');
    expect(sendCounts({ ...none, sent: 1, waiting: 4 })).toBe('1 sent · 4 not sent yet');
  });

  it('says what going back to draft is called', () => {
    expect(['draft', 'scheduled', 'sending', 'sent', 'failed'].map(backToDraftLabel)).toEqual([
      null,
      'Back to draft',
      'Stop sending',
      null,
      'Back to draft',
    ]);
  });
});

describe('the campaign draft', () => {
  it('needs a name and a subject, not a message', () => {
    expect(Object.keys(campaignDraftProblems(newCampaignDraft('w1')))).toEqual(['name', 'subject']);
    expect(campaignDraftProblems({ ...newCampaignDraft('w1'), name: 'a', subject: 'b' })).toEqual({});
  });

  it('sends no message when none is written, and no time until both parts are chosen', () => {
    const draft = { ...newCampaignDraft('w1'), name: ' News ', subject: 'Hi', date: '2027-01-05' };
    const body = toCampaignSaveBody(draft);

    expect(body).toMatchObject({ workspaceId: 'w1', channel: 'email', name: 'News', bodyDoc: null, scheduledAt: null });
    expect('expectedUpdatedAt' in body).toBe(false);
    expect(scheduledInstant({ date: '2027-01-05', time: '09:00' })).toBe(new Date(2027, 0, 5, 9, 0).toISOString());
    expect(toCampaignSaveBody(draft, 'v1').expectedUpdatedAt).toBe('v1');
  });

  it('ticks and unticks audience values whatever their letter case', () => {
    const once = toggleAudienceValue(everyone(), 'locations', 'Chennai');
    expect(once.locations).toEqual(['Chennai']);
    expect(toggleAudienceValue(once, 'locations', 'chennai').locations).toEqual([]);
    expect(describeAudience(everyone())).toBe('All active contacts');
    expect(describeAudience(once)).toBe('Active contacts with Location: Chennai');
  });

  it('copies a template but keeps a subject already written', () => {
    const template = emailTemplate('t1', { previewText: 'peek' });
    expect(applyEmailTemplate(newCampaignDraft('w1'), template)).toMatchObject({
      subject: 'Subject t1',
      previewText: 'peek',
      bodyDoc: template.bodyDoc,
    });
    expect(applyEmailTemplate({ ...newCampaignDraft('w1'), subject: 'Mine' }, template).subject).toBe('Mine');
  });

  it('refuses a file that cannot be sent', () => {
    expect(contactFileProblem({ name: 'a.csv', size: 10 })).toBeNull();
    expect(contactFileProblem({ name: 'a.xlsx', size: 10 })).toMatch(/CSV/);
    expect(contactFileProblem({ name: 'a.csv', size: 0 })).toMatch(/empty/);
    expect(contactFileProblem({ name: 'a.csv', size: contactFileLimits.bytes + 1 })).toMatch(/5 MB/);
  });
});
