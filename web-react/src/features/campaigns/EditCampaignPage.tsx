import CampaignEditorPage from './CampaignEditorPage';

/** /campaigns/:id. Needs campaigns.view; without campaigns.create, or when it is not a draft, it is read only. */
export default function EditCampaignPage() {
  return <CampaignEditorPage mode="edit" />;
}
