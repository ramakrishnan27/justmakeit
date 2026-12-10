// What the contact pages hold, and the rules they can check before asking the server. Plain TypeScript, no React. The server checks
// everything again; a test keeps the limits equal to ContactImport.cs.

import type { BadgeTone } from '@/components/ui/Badge';

export const contactFileLimits = Object.freeze({ bytes: 5 * 1024 * 1024, rows: 20_000 });

export const CONTACT_STATUSES = [
  { value: 'active', label: 'Active', tone: 'accent' as BadgeTone },
  { value: 'inactive', label: 'Inactive', tone: 'muted' as BadgeTone },
  { value: 'unsubscribed', label: 'Unsubscribed', tone: 'danger' as BadgeTone },
] as const;

/** Why a chosen file will not be sent, found before anything is sent. Null when it can be. */
export function contactFileProblem(file: Pick<File, 'name' | 'size'>): string | null {
  if (!/\.(csv|txt)$/i.test(file.name)) {
    return 'Choose a CSV file. In Excel, use Save As and pick “CSV UTF-8”.';
  }
  if (file.size === 0) {
    return 'That file is empty.';
  }
  return file.size > contactFileLimits.bytes ? 'The file must be at most 5 MB.' : null;
}
