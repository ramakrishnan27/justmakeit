// The rules of the email hosting form, as plain functions. The server checks everything again; these only give an answer before
// anything is sent. They mirror EmailHostingRules.cs, and a test reads the server's source to keep the limits equal.

import type { EmailHostingConfig, SmtpSecurity } from '@/api/types';
import type { FieldProblem } from '@/lib/messages';

export const emailHostingLimits = Object.freeze({ name: 80, host: 253, username: 320, password: 256, fromName: 100, email: 254 });

export const securityOptions: ReadonlyArray<{ value: SmtpSecurity; label: string; port: number }> = [
  { value: 'starttls', label: 'STARTTLS', port: 587 },
  { value: 'ssltls', label: 'SSL/TLS', port: 465 },
];

export type ProviderKey = 'hostinger' | 'cpanel' | 'google' | 'microsoft' | 'custom';

/**
 * A provider the customer's own mailbox can be with. Choosing one only fills in what is usual for it (server, port, encryption) and says
 * what to look out for; nothing about it is stored, and the server checks the same rules whichever was chosen.
 */
export interface EmailProvider {
  key: ProviderKey;
  name: string;
  /** One line under the name when choosing. */
  summary: string;
  /** The usual server, or empty when it is the customer's own (cPanel, custom). */
  host: string;
  hostPlaceholder: string;
  port: number;
  security: SmtpSecurity;
  /** What to know before filling in the form. */
  help: string;
}

export const emailProviders: ReadonlyArray<EmailProvider> = [
  {
    key: 'hostinger',
    name: 'Hostinger',
    summary: 'Email that comes with Hostinger hosting.',
    host: 'smtp.hostinger.com',
    hostPlaceholder: 'smtp.hostinger.com',
    port: 465,
    security: 'ssltls',
    help: 'The user name is the full email address of your Hostinger mailbox, and the password is that mailbox’s password.',
  },
  {
    key: 'cpanel',
    name: 'cPanel',
    summary: 'A mailbox on a cPanel hosting account.',
    host: '',
    hostPlaceholder: 'mail.yourdomain.com',
    port: 465,
    security: 'ssltls',
    help: 'The server is usually mail.yourdomain.com; cPanel shows it under Email Accounts, Connect Devices. The user name is the full email address.',
  },
  {
    key: 'google',
    name: 'Google Workspace',
    summary: 'Gmail for your own domain.',
    host: 'smtp.gmail.com',
    hostPlaceholder: 'smtp.gmail.com',
    port: 587,
    security: 'starttls',
    help: 'The user name is the full Google Workspace email address. With 2-step verification on, create an app password in your Google account and use it as the password.',
  },
  {
    key: 'microsoft',
    name: 'Microsoft 365',
    summary: 'Outlook and Exchange Online mailboxes.',
    host: 'smtp.office365.com',
    hostPlaceholder: 'smtp.office365.com',
    port: 587,
    security: 'starttls',
    help: 'The user name is the full Microsoft 365 email address. Your administrator must allow SMTP AUTH for the mailbox, or sign-in will be refused.',
  },
  {
    key: 'custom',
    name: 'Custom SMTP',
    summary: 'Any other mail server: enter its details yourself.',
    host: '',
    hostPlaceholder: 'smtp.example.com',
    port: 587,
    security: 'starttls',
    help: 'The SMTP details from your email provider.',
  },
];

export const customProvider: EmailProvider = emailProviders[emailProviders.length - 1]!;

/** The provider a saved server belongs to, by its name; any server that is not one of the known ones is a custom one. */
export function providerFor(host: string): EmailProvider {
  const name = host.trim().toLowerCase();
  return emailProviders.find((provider) => provider.host !== '' && provider.host === name) ?? customProvider;
}

/**
 * The form after another provider is chosen. A provider with a usual server sets server, port and encryption. One without (cPanel,
 * custom) clears the server only while it is still the previous provider's usual one, so what the person typed is never thrown away.
 */
export function applyProvider(draft: HostingDraft, from: EmailProvider, to: EmailProvider): HostingDraft {
  if (to.host !== '') {
    return { ...draft, host: to.host, port: String(to.port), security: to.security };
  }
  const typedOwn = draft.host.trim() !== '' && draft.host.trim().toLowerCase() !== from.host;
  return typedOwn ? draft : { ...draft, host: '', port: String(to.port), security: to.security };
}

export function securityLabel(value: string): string {
  return securityOptions.find((option) => option.value === value)?.label ?? value;
}

/** Whether a platform of the Platform page is the Email channel: the built-in one, whatever it is called. */
export function isEmailPlatform(platform: { iconKey: string | null }): boolean {
  return platform.iconKey === 'email';
}

export interface HostingDraft {
  name: string;
  host: string;
  port: string;
  security: SmtpSecurity;
  username: string;
  password: string;
  fromName: string;
  fromEmail: string;
  replyTo: string;
  isDefault: boolean;
}

export function draftFrom(config: EmailHostingConfig | null): HostingDraft {
  return {
    name: config?.name ?? '',
    host: config?.host ?? '',
    port: String(config?.port ?? 587),
    security: config?.security ?? 'starttls',
    username: config?.username ?? '',
    // Never filled in: the server does not send it.
    password: '',
    fromName: config?.fromName ?? '',
    fromEmail: config?.fromEmail ?? '',
    replyTo: config?.replyTo ?? '',
    isDefault: config?.isDefault ?? false,
  };
}

/** The port that goes with the new kind of encryption, when the port was still the usual one of the old kind. */
export function portAfterSecurityChange(port: string, from: SmtpSecurity, to: SmtpSecurity): string {
  const usual = (value: SmtpSecurity) => String(securityOptions.find((option) => option.value === value)?.port ?? '');
  return port === usual(from) || port.trim() === '' ? usual(to) : port;
}

/**
 * Whether the password has to be typed: always for a new configuration, and for a saved one when it would point the stored
 * password at another server, port or account.
 */
export function needsPassword(draft: HostingDraft, existing: EmailHostingConfig | null): boolean {
  return (
    existing === null ||
    draft.host.trim().toLowerCase() !== existing.host ||
    Number(draft.port) !== existing.port ||
    draft.username.trim() !== existing.username
  );
}

export const looksLikeEmail = (value: string) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value);

/** The first problem of the form, or null. */
export function validateHosting(draft: HostingDraft, existing: EmailHostingConfig | null): FieldProblem | null {
  if (draft.name.trim() === '') {
    return { field: 'name', message: 'Give this configuration a name.' };
  }
  const host = draft.host.trim();
  if (host === '') {
    return { field: 'host', message: "Enter the mail server's address, such as smtp.example.com." };
  }
  if (/[\s/@]/.test(host)) {
    return { field: 'host', message: "Enter only the server's name or address, such as smtp.example.com, without http:// or a port." };
  }
  const port = Number(draft.port);
  if (!/^\d+$/.test(draft.port.trim()) || port < 1 || port > 65535) {
    return { field: 'port', message: 'The port is a number from 1 to 65535.' };
  }
  if (draft.username.trim() === '') {
    return { field: 'username', message: 'Enter the user name for the mail server.' };
  }
  if (draft.password === '' && needsPassword(draft, existing)) {
    return {
      field: 'password',
      message: existing === null ? 'Enter the password for the mail server.' : 'Enter the password again: the server, port or user name changed.',
    };
  }
  if (draft.fromName.trim() === '') {
    return { field: 'fromName', message: 'Enter the sender name people will see.' };
  }
  if (!looksLikeEmail(draft.fromEmail.trim())) {
    return { field: 'fromEmail', message: 'Enter a valid sender email address.' };
  }
  if (draft.replyTo.trim() !== '' && !looksLikeEmail(draft.replyTo.trim())) {
    return { field: 'replyTo', message: 'Enter a valid reply-to email address, or leave it empty.' };
  }
  return null;
}

/** What is sent to add or change a configuration. An empty password is left out, which keeps the stored one. */
export function hostingBody(draft: HostingDraft, workspaceId: string) {
  return {
    workspaceId,
    name: draft.name.trim(),
    host: draft.host.trim(),
    port: Number(draft.port),
    security: draft.security,
    username: draft.username.trim(),
    password: draft.password === '' ? null : draft.password,
    fromName: draft.fromName.trim(),
    fromEmail: draft.fromEmail.trim(),
    replyTo: draft.replyTo.trim() === '' ? null : draft.replyTo.trim(),
    isDefault: draft.isDefault,
  };
}
