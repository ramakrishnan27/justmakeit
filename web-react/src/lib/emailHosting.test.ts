import { describe, expect, it } from 'vitest';
import { readRepositoryFile } from '@/test/repo';
import { draftFrom, emailHostingLimits, hostingBody, isEmailPlatform, needsPassword, securityOptions, validateHosting } from './emailHosting';

const rules = readRepositoryFile('src/Platform.Email/Services/EmailHostingRules.cs');
const models = readRepositoryFile('src/Platform.Email/Models/EmailHostingModels.cs');
const limit = (name: string) => Number(new RegExp(`public const int ${name} = (\\d+);`).exec(rules)?.[1]);

describe('the contract with the server', () => {
  it('has the same length limits', () => {
    expect(emailHostingLimits).toMatchObject({
      name: limit('MaxName'),
      host: limit('MaxHost'),
      username: limit('MaxUsername'),
      password: limit('MaxPassword'),
      fromName: limit('MaxFromName'),
    });
  });

  it('offers exactly the kinds of encryption the server knows', () => {
    const names = /enum SmtpSecurity\s*\{([^}]*)\}/.exec(models)![1]!.split(',').map((name) => name.trim().toLowerCase());

    expect(securityOptions.map((option) => option.value)).toEqual(names);
  });

  it('knows the Email channel by the icon key the database seeds it with', () => {
    const seeds = readRepositoryFile('src/Platform.Core/Infrastructure/Migrations/011_channels.sql');

    expect(seeds).toContain("'Send email campaigns to contacts.',       'email'");
    expect(isEmailPlatform({ iconKey: 'email' })).toBe(true);
    expect(isEmailPlatform({ iconKey: 'sms' })).toBe(false);
    expect(isEmailPlatform({ iconKey: null })).toBe(false);
  });
});

describe('the form', () => {
  const saved = {
    id: 'h1',
    workspaceId: 'w1',
    name: 'Main',
    host: 'smtp.example.com',
    port: 587,
    security: 'starttls' as const,
    username: 'mailer@example.com',
    fromName: 'Alpha',
    fromEmail: 'news@example.com',
    replyTo: null,
    isDefault: true,
    createdAt: '',
    updatedAt: '',
  };

  it('never starts with a password', () => {
    expect(draftFrom(saved).password).toBe('');
    expect(draftFrom(null)).toMatchObject({ port: '587', security: 'starttls', password: '' });
  });

  it('needs the password for a new one, and when the stored one would go somewhere else', () => {
    const draft = draftFrom(saved);

    expect(needsPassword(draft, null)).toBe(true);
    expect(needsPassword(draft, saved)).toBe(false);
    expect(needsPassword({ ...draft, host: ' SMTP.Example.com ', name: 'Other', fromName: 'x' }, saved)).toBe(false);
    for (const change of [{ host: 'smtp.other.example' }, { port: '465' }, { username: 'someone' }]) {
      expect(needsPassword({ ...draft, ...change }, saved), JSON.stringify(change)).toBe(true);
    }
  });

  it('finds the first problem', () => {
    const good = { ...draftFrom(saved), password: 'p' };

    expect(validateHosting(good, null)).toBeNull();
    for (const [field, change] of [
      ['name', { name: ' ' }],
      ['host', { host: 'smtp.example.com/inbox' }],
      ['port', { port: '0' }],
      ['port', { port: '65536' }],
      ['port', { port: '5.87' }],
      ['username', { username: '' }],
      ['password', { password: '' }],
      ['fromName', { fromName: '' }],
      ['fromEmail', { fromEmail: 'news' }],
      ['replyTo', { replyTo: 'help' }],
    ] as const) {
      expect(validateHosting({ ...good, ...change }, null)?.field, JSON.stringify(change)).toBe(field);
    }
  });

  it('trims what it sends and leaves an empty password and reply-to out', () => {
    expect(hostingBody({ ...draftFrom(saved), name: ' Main ', replyTo: '  ' }, 'w1')).toMatchObject({
      workspaceId: 'w1',
      name: 'Main',
      port: 587,
      password: null,
      replyTo: null,
    });
    expect(hostingBody({ ...draftFrom(saved), password: ' keep spaces ' }, 'w1').password).toBe(' keep spaces ');
  });
});
