// The pages behind sign-in. Each names the permission a person needs to open it, and its component is loaded only
// when that page is opened by someone who holds the permission: a person without it never downloads the page's code.
//
// The pages a menu may link to are seeded by the database (005_menus_permissions.sql); this table must say the same
// thing (path and permission), and a test reads the seed script and compares. A page without a seed row could never
// be put in a menu, and a seeded page without a component here would open a "not found".

import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import { PERMISSIONS, type PermissionKey } from '@/access/permissions';

export interface PageDefinition {
  /** The key of the page in the database's registry of menu pages (`menu_pages.key`). */
  key: string;
  path: string;
  title: string;
  /** What the person's access token must hold. It is the permission the page's own API calls need as well. */
  permission: PermissionKey;
  Component: LazyExoticComponent<ComponentType>;
}

export const pages: readonly PageDefinition[] = [
  {
    key: 'dashboard',
    path: '/dashboard',
    title: 'Dashboard',
    permission: PERMISSIONS.dashboardView,
    Component: lazy(() => import('@/features/dashboard/DashboardPage')),
  },
  // Content Studio, the Media Library and the Calendar are real pages (013_member_studio_menu.sql seeded their menu items). AI Studio
  // is still a placeholder for a feature that is not built yet: the menu item and the permission are real, the page says it is
  // coming soon. They sit here in the order of the menu.
  {
    key: 'content-studio',
    path: '/content-studio',
    title: 'Content Studio',
    permission: PERMISSIONS.contentStudioView,
    Component: lazy(() => import('@/features/content/ContentStudioPage')),
  },
  {
    key: 'media-library',
    path: '/media-library',
    title: 'Media Library',
    permission: PERMISSIONS.mediaLibraryView,
    Component: lazy(() => import('@/features/media/MediaLibraryPage')),
  },
  {
    key: 'ai-studio',
    path: '/ai-studio',
    title: 'AI Studio',
    permission: PERMISSIONS.aiStudioView,
    Component: lazy(() => import('@/features/comingSoon/AiStudioPage')),
  },
  // Campaigns, for a company and a marketing agency (020_campaigns.sql).
  {
    key: 'campaigns',
    path: '/campaigns',
    title: 'Campaigns',
    permission: PERMISSIONS.campaignsView,
    Component: lazy(() => import('@/features/campaigns/CampaignsPage')),
  },
  // The customers of each product or client, which campaigns are sent to (022_contacts.sql).
  {
    key: 'contacts',
    path: '/contacts',
    title: 'Contacts',
    permission: PERMISSIONS.contactsView,
    Component: lazy(() => import('@/features/contacts/ContactsPage')),
  },
  {
    key: 'calendar',
    path: '/calendar',
    title: 'Calendar',
    permission: PERMISSIONS.calendarView,
    Component: lazy(() => import('@/features/calendar/CalendarPage')),
  },
  {
    key: 'workspaces',
    path: '/workspaces',
    title: 'Workspaces',
    permission: PERMISSIONS.workspacesView,
    Component: lazy(() => import('@/features/workspaces/WorkspacesPage')),
  },
  {
    key: 'platforms',
    path: '/platforms',
    title: 'Platforms',
    permission: PERMISSIONS.platformsView,
    Component: lazy(() => import('@/features/platforms/PlatformsPage')),
  },
  {
    key: 'team',
    path: '/team',
    title: 'Team',
    permission: PERMISSIONS.membersManage,
    Component: lazy(() => import('@/features/team/TeamPage')),
  },
];

/**
 * Pages behind sign-in that are NOT menu items: they have no row in the database's registry of menu pages (menu_pages), so a test
 * that compares the table above with the seeds does not look at them. Each names the permission it needs and is loaded the same
 * way. The Content Studio editor lives under the list's address: /content-studio/new makes a post, /content-studio/:id opens one
 * (the static address wins over the parameter). Opening a post needs only contentstudio.view and is read only without
 * contentstudio.create; making one needs contentstudio.create. The email hosting page lives under the Platform page's address and
 * needs emailhosting.manage.
 */
export const subPages: readonly PageDefinition[] = [
  {
    key: 'content-studio-new',
    path: '/content-studio/new',
    title: 'Create New Post',
    permission: PERMISSIONS.contentStudioCreate,
    Component: lazy(() => import('@/features/content/NewPostPage')),
  },
  {
    key: 'content-studio-post',
    path: '/content-studio/:id',
    title: 'Post',
    permission: PERMISSIONS.contentStudioView,
    Component: lazy(() => import('@/features/content/EditPostPage')),
  },
  // Email templates live under Content Studio: listed with the content (the old list address redirects to their tab), written in an
  // editor of their own. The static addresses win over /content-studio/:id above.
  {
    key: 'email-templates',
    path: '/content-studio/email',
    title: 'Email templates',
    permission: PERMISSIONS.emailTemplatesView,
    Component: lazy(() => import('@/features/emailTemplates/EmailTemplatesRedirect')),
  },
  // Choosing where a new email template starts: a ready-made design, one of the organization's own templates, or blank.
  {
    key: 'email-template-start',
    path: '/content-studio/email/start',
    title: 'Choose a template',
    permission: PERMISSIONS.emailTemplatesManage,
    Component: lazy(() => import('@/features/emailTemplates/TemplateGalleryPage')),
  },
  {
    key: 'email-template-new',
    path: '/content-studio/email/new',
    title: 'New email template',
    permission: PERMISSIONS.emailTemplatesManage,
    Component: lazy(() => import('@/features/emailTemplates/NewEmailTemplatePage')),
  },
  {
    key: 'email-template',
    path: '/content-studio/email/:id',
    title: 'Email template',
    permission: PERMISSIONS.emailTemplatesView,
    Component: lazy(() => import('@/features/emailTemplates/EditEmailTemplatePage')),
  },
  // The campaign editor lives under the Campaign menu item. The static addresses win over /campaigns/:id: one of them is where the
  // contacts used to be, which now leads to their own page.
  {
    key: 'campaign-contacts',
    path: '/campaigns/contacts',
    title: 'Contacts',
    permission: PERMISSIONS.contactsView,
    Component: lazy(() => import('@/features/contacts/ContactsRedirect')),
  },
  {
    key: 'campaign-new',
    path: '/campaigns/new',
    title: 'New email campaign',
    permission: PERMISSIONS.campaignsCreate,
    Component: lazy(() => import('@/features/campaigns/NewCampaignPage')),
  },
  {
    key: 'campaign-log',
    path: '/campaigns/:id/log',
    title: 'Campaign log',
    permission: PERMISSIONS.campaignsView,
    Component: lazy(() => import('@/features/campaigns/CampaignLogPage')),
  },
  {
    key: 'campaign',
    path: '/campaigns/:id',
    title: 'Email campaign',
    permission: PERMISSIONS.campaignsView,
    Component: lazy(() => import('@/features/campaigns/EditCampaignPage')),
  },
  // The email hosting (SMTP) settings of one product or client, reached from the Email tile of the Platform page.
  {
    key: 'platform-email',
    path: '/platforms/email/:workspaceId',
    title: 'Email delivery settings',
    permission: PERMISSIONS.emailHostingManage,
    Component: lazy(() => import('@/features/emailHosting/EmailHostingPage')),
  },
];
