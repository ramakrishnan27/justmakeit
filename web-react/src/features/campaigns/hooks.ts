import { useMemo } from 'react';
import { campaignsApi, type Campaign, type CampaignsApi } from '@/api/campaigns';
import { useApi } from '@/session/SessionContext';

/** The campaign and contact endpoints, made from the session's API client. The same object for the life of the page. */
export function useCampaignsApi(): CampaignsApi {
  const api = useApi();
  return useMemo(() => campaignsApi(api), [api]);
}

/** What the editor is handed when it is opened right after a first save or a copy, kept in the router state. */
export interface CampaignHandOver {
  campaign?: Campaign;
  notice?: string;
  /** Open the review step straight away (a new campaign that was saved by pressing "Next: Review"). */
  review?: boolean;
}
