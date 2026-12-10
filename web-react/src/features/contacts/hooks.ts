import { useMemo } from 'react';
import { contactsApi, type ContactsApi } from '@/api/contacts';
import { useApi } from '@/session/SessionContext';

/** The contact endpoints, made from the session's API client. The same object for the life of the page. */
export function useContactsApi(): ContactsApi {
  const api = useApi();
  return useMemo(() => contactsApi(api), [api]);
}
