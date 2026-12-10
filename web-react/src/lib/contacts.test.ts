import { describe, expect, it } from 'vitest';
import { contactFileLimits, contactFileProblem, CONTACT_STATUSES } from '@/lib/contacts';
import { readRepositoryFile } from '@/test/repo';

const importer = readRepositoryFile('src/Platform.Contact/Services/ContactImport.cs');
const script = readRepositoryFile('src/Platform.Core/Infrastructure/Migrations/020_campaigns.sql');
const constant = (source: string, name: string) =>
  Number(new RegExp(`const (?:int|long) ${name} = ([0-9_]+)`).exec(source)?.[1]?.replaceAll('_', ''));

describe('what the contact pages know about the server', () => {
  it('uses the limits of the server', () => {
    expect(contactFileLimits.rows).toBe(constant(importer, 'MaxRows'));
    expect(importer).toContain('MaxFileBytes = 5 * 1024 * 1024');
    expect(contactFileLimits.bytes).toBe(5 * 1024 * 1024);
  });

  it('knows the contact statuses the table allows', () => {
    expect(script).toContain(`status IN (${CONTACT_STATUSES.map((s) => `'${s.value}'`).join(', ')})`);
  });

  it('refuses a file that cannot be sent', () => {
    expect(contactFileProblem({ name: 'a.csv', size: 10 })).toBeNull();
    expect(contactFileProblem({ name: 'a.xlsx', size: 10 })).toMatch(/CSV/);
    expect(contactFileProblem({ name: 'a.csv', size: 0 })).toMatch(/empty/);
    expect(contactFileProblem({ name: 'a.csv', size: contactFileLimits.bytes + 1 })).toMatch(/5 MB/);
  });
});
