import { Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { EMAIL_LIST_TYPE } from '@/api/content';
import { noFilters, searchFromFilters } from '@/features/content/listFilters';

/**
 * /content-studio/email: the email templates are a tab of the content list now. The address still works, and keeps the product or
 * client and the notice it was opened with.
 */
export default function EmailTemplatesRedirect() {
  const [params] = useSearchParams();
  const location = useLocation();
  const search = searchFromFilters({ ...noFilters, type: EMAIL_LIST_TYPE, workspaceId: params.get('workspace') ?? '' }).toString();

  return <Navigate to={{ pathname: '/content-studio', search }} state={location.state} replace />;
}
