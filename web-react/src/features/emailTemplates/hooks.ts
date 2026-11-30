import { useMemo } from 'react';
import { emailTemplatesApi, type EmailTemplate, type EmailTemplatesApi } from '@/api/emailTemplates';
import { useApi } from '@/session/SessionContext';

/** The email template endpoints, made from the session's API client. The same object for the life of the page. */
export function useEmailTemplatesApi(): EmailTemplatesApi {
  const api = useApi();
  return useMemo(() => emailTemplatesApi(api), [api]);
}

/** What a page is handed when it is opened right after a save or a copy, kept in the router state. */
export interface HandOver {
  template?: EmailTemplate;
  notice?: string;
  /** Open the preview straight away (a new template that was saved by pressing Preview). */
  preview?: boolean;
}
