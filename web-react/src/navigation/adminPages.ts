// The pages of the Site admin app behind sign-in. Like the member pages (pages.ts) each is loaded only when it is opened,
// but none names a permission: a Site admin's token carries no permissions, and the server lets only a Site admin
// through every /v1/site route (and checks the database each time), so being signed in to this app is the whole gate.
//
// The pages a menu may link to are seeded by the database (005_menus_permissions.sql). The menu and permission
// editors are seeded but not ported yet, so the menu leaves their links out (see AppShell) until they are added here.

import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

export interface AdminPageDefinition {
  /** The key of the page in the database's registry of menu pages (`menu_pages.key`). */
  key: string;
  path: string;
  title: string;
  Component: LazyExoticComponent<ComponentType>;
}

export const adminPages: readonly AdminPageDefinition[] = [
  {
    key: 'dashboard',
    path: '/admin',
    title: 'Dashboard',
    Component: lazy(() => import('@/features/admin/AdminDashboardPage')),
  },
  {
    key: 'users',
    path: '/admin/users',
    title: 'Users',
    Component: lazy(() => import('@/features/admin/UsersPage')),
  },
  {
    key: 'channels',
    path: '/admin/channels',
    title: 'Channels',
    Component: lazy(() => import('@/features/admin/ChannelsPage')),
  },
  {
    key: 'email-templates',
    path: '/admin/email-templates',
    title: 'Email templates',
    Component: lazy(() => import('@/features/admin/EmailLibraryPage')),
  },
];

/**
 * Pages of the Site admin app that are not menu items (no row in menu_pages): the editor of one email design lives under the
 * Email templates address. The static address wins over the parameter. Like every other page here, being signed in to this app
 * is the whole gate, and the server checks the Site admin on every call.
 */
export const adminSubPages: readonly AdminPageDefinition[] = [
  {
    key: 'email-template-new',
    path: '/admin/email-templates/new',
    title: 'New design',
    Component: lazy(() => import('@/features/admin/NewEmailLibraryPage')),
  },
  {
    key: 'email-template',
    path: '/admin/email-templates/:id',
    title: 'Edit design',
    Component: lazy(() => import('@/features/admin/EditEmailLibraryPage')),
  },
];
