import { useMemo } from 'react';
import { emailLibraryApi, type EmailLibraryApi } from '@/api/emailLibrary';
import { emailTemplatesApi, type EmailTemplate, type EmailTemplatesApi } from '@/api/emailTemplates';
import type { EmailDraft } from '@/lib/emailTemplates';
import { useApi } from '@/session/SessionContext';

/** The email template endpoints, made from the session's API client. The same object for the life of the page. */
export function useEmailTemplatesApi(): EmailTemplatesApi {
  const api = useApi();
  return useMemo(() => emailTemplatesApi(api), [api]);
}

/** The library endpoints a member uses (the gallery of ready-made designs). */
export function useEmailLibraryApi(): EmailLibraryApi {
  const api = useApi();
  return useMemo(() => emailLibraryApi(api), [api]);
}

/** What a page is handed when it is opened right after a save or a copy, kept in the router state. */
export interface HandOver {
  /** The start the person chose in the gallery: the new template's editor opens on it instead of an empty email. */
  draft?: EmailDraft;
  template?: EmailTemplate;
  notice?: string;
  /** Open the preview straight away (a new template that was saved by pressing Preview). */
  preview?: boolean;
}
