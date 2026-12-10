import { useMemo } from 'react';
import { siteEmailLibraryApi, siteLibraryImageUrl, type SiteEmailLibraryApi } from '@/api/emailLibrary';
import type { EmailImageSupport } from '@/features/content/richText/emailImages';
import { useApi } from '@/session/SessionContext';

/** The Site admin's library endpoints, made from the session's API client. The same object for the life of the page. */
export function useSiteLibraryApi(): SiteEmailLibraryApi {
  const api = useApi();
  return useMemo(() => siteEmailLibraryApi(api), [api]);
}

/**
 * How the Site admin's editor stores and shows a picture of a design: uploaded to the library (no product or client is involved, so
 * nothing blocks it) and shown from the library's own address. The same object while the session is.
 */
export function useSiteImageSupport(): EmailImageSupport {
  const library = useSiteLibraryApi();
  return useMemo(() => ({ upload: (file: File) => library.uploadImage(file), urlFor: siteLibraryImageUrl }), [library]);
}
