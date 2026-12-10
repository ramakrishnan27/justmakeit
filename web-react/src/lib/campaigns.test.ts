import { describe, expect, it } from 'vitest';
import {
  applyEmailTemplate,
  backToDraftLabel,
  CAMPAIGN_CHANNELS,
  campaignDraftProblems,
  campaignLimits,
  describeAudience,
  everyone,
  newCampaignDraft,
  scheduledInstant,
  SEND_PROBLEMS,
  sendCounts,
  engagementText,
  toCampaignSaveBody,
  toggleAudienceValue,
} from '@/lib/campaigns';
import { emailTemplate } from '@/test/emailTemplates';
import { readRepositoryFile } from '@/test/repo';

const rules = readRepositoryFile('src/Platform.Email/Services/CampaignRules.cs');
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
  });

  it('knows the kinds of campaign the table allows', () => {
    expect(script).toContain(`channel IN (${CAMPAIGN_CHANNELS.map((c) => `'${c.value}'`).join(', ')})`);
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
    const none = { sent: 0, failed: 0, waiting: 0, tracked: 0, opened: 0, clicked: 0, problem: null, detail: null };
    expect(sendCounts(none)).toBe('');
    expect(sendCounts({ ...none, sent: 2, failed: 1 })).toBe('2 sent · 1 failed');
    expect(sendCounts({ ...none, sent: 1, waiting: 4 })).toBe('1 sent · 4 not sent yet');
  });

  it('says how many of the tracked emails were opened and followed', () => {
    const base = { sent: 4, failed: 0, waiting: 0, tracked: 4, opened: 3, clicked: 1, problem: null, detail: null };
    expect(engagementText(base)).toBe('Opened 3 of 4 (75%) · Clicked 1 (25%)');
    expect(engagementText({ ...base, opened: 0, clicked: 0 })).toBe('Opened 0 of 4 (0%) · Clicked 0 (0%)');
    expect(engagementText({ ...base, tracked: 3, opened: 1, clicked: 2 })).toBe('Opened 1 of 3 (33%) · Clicked 2 (67%)');
    // A count past the emails that could tell is never shown as more than all of them.
    expect(engagementText({ ...base, tracked: 2, opened: 5, clicked: 9 })).toBe('Opened 2 of 2 (100%) · Clicked 2 (100%)');
    // Sent, but nothing in the emails could tell.
    expect(engagementText({ ...base, tracked: 0, opened: 0, clicked: 0 })).toBe('Opens not tracked');
    // Nothing sent.
    expect(engagementText({ ...base, sent: 0, tracked: 0, opened: 0, clicked: 0 })).toBeNull();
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
  it('needs a name, not a subject (the server uses the name) and not a message', () => {
    expect(Object.keys(campaignDraftProblems(newCampaignDraft('w1')))).toEqual(['name']);
    expect(campaignDraftProblems({ ...newCampaignDraft('w1'), name: 'a', subject: '' })).toEqual({});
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
});
