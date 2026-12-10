import { describe, expect, it } from 'vitest';
import { deliveryError, LOG_ACTIVITY_FILTERS, LOG_STATUS_FILTERS, trackingNote } from '@/lib/campaigns';
import { readRepositoryFile } from '@/test/repo';

const dtos = readRepositoryFile('src/Platform.Email/DTOs/CampaignLogDtos.cs');
const serverList = (name: string) => {
  const line = dtos.split('\n').find((text) => text.includes(`IReadOnlyList<string> ${name} =`)) ?? '';
  return [...line.matchAll(/"([a-z_]+)"/g)].map((match) => match[1]);
};

describe('the campaign log', () => {
  it('offers the filters the server knows', () => {
    expect(LOG_STATUS_FILTERS.map((entry) => entry.value)).toEqual(serverList('Statuses'));
    expect(LOG_ACTIVITY_FILTERS.map((entry) => entry.value)).toEqual(serverList('Activities'));
  });

  it('says why opens and clicks are unknown, and nothing when they are known', () => {
    const summary = { recipients: 2, sent: 2, failed: 0, waiting: 0, skipped: 0, tracked: 2, opened: 0, clicked: 0, unsubscribed: 0 };

    expect(trackingNote({ summary, trackingAvailable: true })).toBeNull();
    expect(trackingNote({ summary: { ...summary, sent: 0, tracked: 0 }, trackingAvailable: false })).toBeNull();
    expect(trackingNote({ summary: { ...summary, tracked: 1 }, trackingAvailable: true })).toContain('1 of the 2');
    expect(trackingNote({ summary: { ...summary, tracked: 0 }, trackingAvailable: false })).toContain('no public https address');
    expect(trackingNote({ summary: { ...summary, tracked: 0 }, trackingAvailable: true })).toContain('from now on');
  });

  it('puts a code in words and leaves what the mail server said as it is', () => {
    expect(deliveryError('timeout')).toBe('The mail server took too long to answer.');
    expect(deliveryError('interrupted')).toContain('not sent again');
    expect(deliveryError('550 no such mailbox')).toBe('550 no such mailbox');
  });
});
