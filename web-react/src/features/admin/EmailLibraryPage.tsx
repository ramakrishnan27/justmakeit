import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { siteLibraryPreviewUrl, type SiteLibraryListItem } from '@/api/emailLibrary';
import { Icon } from '@/components/icons/Icon';
import { UiIcon } from '@/components/icons/UiIcon';
import { Badge } from '@/components/ui/Badge';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { FeedbackLine, type Feedback } from '@/components/ui/Feedback';
import { ErrorNotice, Loading } from '@/components/ui/Notice';
import { PageTitle } from '@/components/ui/PageTitle';
import { PreviewDialog } from '@/features/emailTemplates/PreviewDialog';
import { formatDate } from '@/lib/format';
import { messageForEmailLibraryError, messageForEmailLibraryLoadError } from '@/lib/messages';
import { useSiteLibraryApi } from './useSiteLibraryApi';

type State = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; designs: SiteLibraryListItem[] };

/**
 * The Site admin's library of ready-made email designs: every design with whether members see it, a preview, and the buttons to edit,
 * show or hide, and delete it. Members choose from the published ones when they start a new email template, and what they choose is
 * copied, so changing or deleting a design here never touches what an organization already made from it. Read and written through
 * /v1/site, which the server answers only to a Site admin (and checks the database each time).
 */
export default function EmailLibraryPage() {
  const library = useSiteLibraryApi();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState<SiteLibraryListItem | null>(null);
  const [deleting, setDeleting] = useState<SiteLibraryListItem | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    library.list().then(
      (designs) => active && setState({ status: 'ready', designs }),
      (error: unknown) => active && setState({ status: 'error', error }),
    );
    return () => {
      active = false;
    };
  }, [library, attempt]);

  const reload = useCallback(() => {
    setState({ status: 'loading' });
    setAttempt((count) => count + 1);
  }, []);

  async function setPublished(design: SiteLibraryListItem, isPublished: boolean) {
    setBusyId(design.id);
    setFeedback(null);
    try {
      await library.setPublished(design.id, isPublished);
      setState((current) =>
        current.status === 'ready' ? { status: 'ready', designs: current.designs.map((d) => (d.id === design.id ? { ...d, isPublished } : d)) } : current,
      );
      setFeedback({ tone: 'success', text: isPublished ? `“${design.name}” is now shown to members.` : `“${design.name}” is now hidden from members.` });
    } catch (error) {
      setFeedback({ tone: 'error', text: messageForEmailLibraryError(error) });
    } finally {
      setBusyId(null);
    }
  }

  async function remove(design: SiteLibraryListItem) {
    setBusyId(design.id);
    setDeleteError(null);
    try {
      await library.remove(design.id);
      setState((current) => (current.status === 'ready' ? { status: 'ready', designs: current.designs.filter((d) => d.id !== design.id) } : current));
      setDeleting(null);
      setFeedback({ tone: 'success', text: `“${design.name}” was deleted.` });
    } catch (error) {
      setDeleteError(messageForEmailLibraryError(error));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <PageTitle documentTitle="Email templates">Email templates</PageTitle>
      <p className="muted">
        Ready-made designs every organization can start a new email template from. A design that is hidden is not offered; what people have already made from a design is theirs and does not change.
      </p>

      <div className="page-actions">
        <Link className="button button-primary button-pill" to="/admin/email-templates/new">
          <UiIcon name="plus" />
          New design
        </Link>
      </div>

      <FeedbackLine feedback={feedback} />

      <div aria-live="polite">
        {state.status === 'loading' ? <Loading /> : null}
        {state.status === 'error' ? (
          <ErrorNotice message={messageForEmailLibraryLoadError(state.error, 'The designs')}>
            <button className="button" type="button" onClick={reload}>
              Try again
            </button>
          </ErrorNotice>
        ) : null}
        {state.status === 'ready' && state.designs.length === 0 ? (
          <div className="notice">
            <p>No designs yet. Add the first one with New design.</p>
          </div>
        ) : null}
        {state.status === 'ready' && state.designs.length > 0 ? (
          <ul className="design-grid" aria-label="Designs">
            {state.designs.map((design) => (
              <li className="design-card" key={design.id}>
                <span className="design-mark" aria-hidden="true">
                  <Icon name="mail" />
                </span>
                <h2 className="design-name">{design.name}</h2>
                <p>
                  <Badge tone={design.isPublished ? 'accent' : 'muted'}>{design.isPublished ? 'Published' : 'Hidden'}</Badge>
                </p>
                {design.description.length > 0 ? <p className="design-description">{design.description}</p> : null}
                {design.subject !== design.name ? <p className="design-subject muted small">Subject: {design.subject}</p> : null}
                <p className="muted small">Changed {formatDate(design.updatedAt)}</p>
                <div className="design-actions">
                  <Link className="button" to={`/admin/email-templates/${design.id}`} aria-label={`Edit ${design.name}`}>
                    Edit
                  </Link>
                  <button className="button" type="button" aria-label={`Preview ${design.name}`} onClick={() => setPreviewing(design)}>
                    Preview
                  </button>
                  <button
                    className="button"
                    type="button"
                    disabled={busyId !== null}
                    aria-label={`${design.isPublished ? 'Hide' : 'Show'} ${design.name}`}
                    onClick={() => void setPublished(design, !design.isPublished)}
                  >
                    {design.isPublished ? 'Hide' : 'Show'}
                  </button>
                  <button
                    className="button"
                    type="button"
                    disabled={busyId !== null}
                    aria-label={`Delete ${design.name}`}
                    onClick={() => {
                      setDeleteError(null);
                      setDeleting(design);
                    }}
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {previewing ? <PreviewDialog src={siteLibraryPreviewUrl(previewing.id)} subject={previewing.subject} onClose={() => setPreviewing(null)} /> : null}
      {deleting ? (
        <ConfirmDialog
          title={`Delete “${deleting.name}”?`}
          confirmLabel="Delete"
          danger
          busy={busyId === deleting.id}
          error={deleteError}
          onCancel={() => setDeleting(null)}
          onConfirm={() => void remove(deleting)}
        >
          <p>It is no longer offered to members. Templates people already made from it are not changed.</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
