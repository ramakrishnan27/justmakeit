import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useCan } from '@/access/hooks';
import { PERMISSIONS } from '@/access/permissions';
import type { Contact, ContactPage } from '@/api/contacts';
import { Icon } from '@/components/icons/Icon';
import { UiIcon } from '@/components/icons/UiIcon';
import { Badge } from '@/components/ui/Badge';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ErrorNotice, Loading } from '@/components/ui/Notice';
import { PageTitle } from '@/components/ui/PageTitle';
import { Pager } from '@/components/ui/Pager';
import { useWorkspaces } from '@/features/workspaces/useWorkspaces';
import { CONTACT_STATUSES } from '@/lib/contacts';
import { messageForCampaignError, messageForCampaignLoadError } from '@/lib/messages';
import { workspaceWords } from '@/lib/roles';
import { useDebounced } from '@/lib/uiHooks';
import { useMember } from '@/session/SessionContext';
import { ContactDialog } from './ContactDialog';
import { UploadContactsDialog } from './UploadContactsDialog';
import { useContactsApi } from './hooks';

type State = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; page: ContactPage };

/**
 * The customers of one product (company) or client (agency): choose which, upload a CSV file, search, and delete. Opened only with
 * contacts.view; uploading and deleting are drawn only with contacts.manage.
 */
export default function ContactsPage() {
  const { organization } = useMember();
  const words = workspaceWords(organization.businessModel);
  const api = useContactsApi();
  const canManage = useCan({ permission: PERMISSIONS.contactsManage });
  const [params, setParams] = useSearchParams();
  const { state: workspaceState, reload: reloadWorkspaces } = useWorkspaces();
  const workspaces = workspaceState.status === 'ready' ? workspaceState.workspaces : [];
  const workspaceId = (workspaces.find((workspace) => workspace.id === params.get('workspace')) ?? workspaces[0])?.id ?? '';
  const status = CONTACT_STATUSES.some((entry) => entry.value === params.get('status')) ? (params.get('status') as string) : '';
  const q = (params.get('q') ?? '').slice(0, 200);
  const pageNumber = Math.max(1, Math.floor(Number(params.get('page'))) || 1);

  const change = useCallback(
    (partial: Record<string, string>, replace = false) => {
      const next = new URLSearchParams(params);
      next.delete('page');
      for (const [key, value] of Object.entries(partial)) {
        if (value === '' || (key === 'page' && value === '1')) {
          next.delete(key);
        } else {
          next.set(key, value);
        }
      }
      setParams(next, { replace });
    },
    [params, setParams],
  );

  const [search, setSearch] = useState(q);
  const debounced = useDebounced(search, 300);
  useEffect(() => setSearch(q), [q]);
  useEffect(() => {
    if (debounced.trim() !== q.trim()) {
      change({ q: debounced.trim() }, true);
    }
    // Only when the typing settles: `change` and the address are read then, not watched.
  }, [debounced]);

  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!workspaceId) {
      return;
    }
    let active = true;
    setState({ status: 'loading' });
    api.list({ workspaceId, status: status || undefined, search: q || undefined, page: pageNumber }).then(
      (page) => active && setState({ status: 'ready', page }),
      (error: unknown) => active && setState({ status: 'error', error }),
    );
    return () => {
      active = false;
    };
  }, [api, workspaceId, status, q, pageNumber, attempt]);

  const [uploading, setUploading] = useState(false);
  // The contact being edited, 'new' while one is being added, or null.
  const [editing, setEditing] = useState<Contact | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Contact | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function confirmDelete() {
    if (!deleting) {
      return;
    }
    setBusy(true);
    setDeleteError(null);
    try {
      await api.remove(deleting.id);
      setNotice(`${deleting.name} was deleted.`);
      setDeleting(null);
      setAttempt((count) => count + 1);
    } catch (error) {
      setDeleteError(messageForCampaignError(error));
    } finally {
      setBusy(false);
    }
  }

  if (workspaceState.status === 'error') {
    return (
      <ErrorNotice message={`Your ${words.many.toLowerCase()} could not be loaded.`}>
        <button className="button" type="button" onClick={reloadWorkspaces}>
          Try again
        </button>
      </ErrorNotice>
    );
  }

  const workspaceName = workspaces.find((workspace) => workspace.id === workspaceId)?.name ?? '';
  const page = state.status === 'ready' ? state.page : null;

  return (
    <div className="studio-wide">
      <header className="studio-header">
        <span className="studio-mark" aria-hidden="true">
          <Icon name="contact" />
        </span>
        <div className="studio-heading">
          <PageTitle documentTitle="Contacts">Contacts</PageTitle>
          <p className="muted">The customers you can send campaigns to, kept for each {words.one.toLowerCase()}.</p>
        </div>
        {canManage && workspaceId ? (
          <div className="campaign-header-actions">
            <button className="button" type="button" onClick={() => setEditing('new')}>
              <UiIcon name="plus" />
              Add Contact
            </button>
            <button className="button button-primary" type="button" onClick={() => setUploading(true)}>
              Import Contacts
            </button>
          </div>
        ) : null}
      </header>

      <div aria-live="polite">
        {notice ? (
          <div className="notice notice-success" role="status">
            <p>{notice}</p>
            <button className="button button-quiet" type="button" onClick={() => setNotice(null)}>
              Dismiss
            </button>
          </div>
        ) : null}
      </div>

      <div className="content-filters" role="search" aria-label="Filter contacts">
        <div className="filter">
          <label className="visually-hidden" htmlFor="contact-workspace">
            {words.one}
          </label>
          <select id="contact-workspace" value={workspaceId} onChange={(event) => change({ workspace: event.target.value })}>
            {workspaces.map((workspace) => (
              <option key={workspace.id} value={workspace.id}>
                {workspace.name}
              </option>
            ))}
          </select>
        </div>
        <div className="filter">
          <label className="visually-hidden" htmlFor="contact-status">
            Status
          </label>
          <select id="contact-status" value={status} onChange={(event) => change({ status: event.target.value })}>
            <option value="">All Status</option>
            {CONTACT_STATUSES.map((entry) => (
              <option key={entry.value} value={entry.value}>
                {entry.label}
              </option>
            ))}
          </select>
        </div>
        <div className="search filter-search">
          <span className="search-icon">
            <UiIcon name="search" />
          </span>
          <input
            type="search"
            name="search"
            aria-label="Search contacts"
            placeholder="Search name, email, mobile or location…"
            autoComplete="off"
            maxLength={200}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
      </div>

      <div aria-live="polite" aria-busy={state.status === 'loading'}>
        {state.status === 'error' ? (
          <ErrorNotice message={messageForCampaignLoadError(state.error, 'The contacts')}>
            <button className="button" type="button" onClick={() => setAttempt((count) => count + 1)}>
              Try again
            </button>
          </ErrorNotice>
        ) : null}
        {state.status === 'loading' ? <Loading text="Loading contacts…" /> : null}

        {page && page.items.length === 0 ? (
          <div className="notice content-empty">
            {status || q ? (
              <p>No contacts match what you chose.</p>
            ) : (
              <>
                <p>There are no contacts for {workspaceName} yet.</p>
                {canManage ? <p className="muted">Use “Add Contact” for one, or “Import Contacts” for a CSV file.</p> : null}
              </>
            )}
          </div>
        ) : null}

        {page && page.items.length > 0 ? (
          <div className="content-list">
            <table className="contact-table">
              <caption className="visually-hidden">Contacts of {workspaceName}</caption>
              <thead>
                <tr>
                  {['Name', 'Email', 'Mobile', 'Location', 'Product', 'Client', 'Status'].map((label) => (
                    <th key={label} scope="col">
                      {label}
                    </th>
                  ))}
                  {canManage ? (
                    <th scope="col">
                      <span className="visually-hidden">Actions</span>
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {page.items.map((contact) => {
                  const known = CONTACT_STATUSES.find((entry) => entry.value === contact.status);
                  return (
                    <tr key={contact.id}>
                      <td data-label="Name">{contact.name}</td>
                      <td data-label="Email">{contact.email || '—'}</td>
                      <td data-label="Mobile">{contact.mobile || '—'}</td>
                      <td data-label="Location">{contact.location || '—'}</td>
                      <td data-label="Product">{contact.productName || '—'}</td>
                      <td data-label="Client">{contact.clientName || '—'}</td>
                      <td data-label="Status">
                        <Badge tone={known?.tone}>{known?.label ?? contact.status}</Badge>
                      </td>
                      {canManage ? (
                        <td>
                          <div className="contact-actions">
                            <button className="button button-small" type="button" aria-label={`Edit ${contact.name}`} onClick={() => setEditing(contact)}>
                              Edit
                            </button>
                            <button
                              className="button button-small"
                              type="button"
                              aria-label={`Delete ${contact.name}`}
                              onClick={() => {
                                setDeleteError(null);
                                setDeleting(contact);
                              }}
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <Pager
              label="Contact pages"
              page={page.page}
              pageSize={page.pageSize}
              totalCount={page.totalCount}
              totalPages={page.totalPages}
              onPage={(next) => change({ page: String(next) })}
            />
          </div>
        ) : null}
      </div>

      {editing ? (
        <ContactDialog
          contact={editing === 'new' ? null : editing}
          workspaces={workspaces}
          workspaceId={workspaceId}
          businessModel={organization.businessModel}
          onSaved={(saved) => {
            setNotice(editing === 'new' ? `${saved.name} was added.` : `${saved.name} was saved.`);
            setEditing(null);
            // Added to another product or client than the one on screen: show that list, so the new contact is seen.
            if (saved.workspaceId !== workspaceId) {
              change({ workspace: saved.workspaceId });
            }
            setAttempt((count) => count + 1);
          }}
          onStale={() => setAttempt((count) => count + 1)}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {uploading ? (
        <UploadContactsDialog
          workspaceId={workspaceId}
          workspaceName={workspaceName}
          onImported={() => setAttempt((count) => count + 1)}
          onClose={() => setUploading(false)}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          title="Delete this contact?"
          confirmLabel="Delete"
          danger
          busy={busy}
          error={deleteError}
          onConfirm={() => void confirmDelete()}
          onCancel={() => setDeleting(null)}
        >
          <p>
            <strong>{deleting.name}</strong>
            {deleting.email ? ` (${deleting.email})` : ''} will be deleted for good.
          </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
