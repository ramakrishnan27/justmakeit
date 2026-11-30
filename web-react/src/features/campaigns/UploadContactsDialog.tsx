import { useId, useState } from 'react';
import { contactSampleUrl, type ContactImportResult } from '@/api/campaigns';
import { Modal } from '@/components/ui/Modal';
import { FormError } from '@/components/ui/Notice';
import { contactFileProblem } from '@/lib/campaigns';
import { countLabel, formatNumber } from '@/lib/format';
import { messageForCampaignError } from '@/lib/messages';
import { useCampaignsApi } from './hooks';

/**
 * Uploads one CSV file of customers into the chosen product or client, then says what was added, what was updated and which rows were
 * left out and why. Every row of the file belongs to that product or client.
 */
export function UploadContactsDialog({
  workspaceId,
  workspaceName,
  onImported,
  onClose,
}: {
  workspaceId: string;
  workspaceName: string;
  onImported: () => void;
  onClose: () => void;
}) {
  const api = useCampaignsApi();
  const titleId = useId();
  const errorId = useId();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ContactImportResult | null>(null);

  async function upload() {
    if (!file) {
      setError('Choose a CSV file.');
      return;
    }
    const problem = contactFileProblem(file);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const done = await api.importContacts(workspaceId, file);
      setResult(done);
      if (done.added + done.updated > 0) {
        onImported();
      }
    } catch (failure) {
      setError(messageForCampaignError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal titleId={titleId} onClose={onClose} dismissible={!busy} closeDisabled={busy}>
      <h2 id={titleId}>Upload contacts</h2>
      <p className="muted">
        Into <strong>{workspaceName}</strong>
      </p>

      {result ? (
        <div role="status">
          <p>
            <strong>
              {formatNumber(result.added)} added, {formatNumber(result.updated)} updated, {formatNumber(result.rejected)} left out.
            </strong>
          </p>
          {result.problems.length > 0 ? (
            <>
              <ul className="import-problems" aria-label="Rows that were left out">
                {result.problems.map((entry) => (
                  <li key={entry.row}>
                    Row {entry.row}: {entry.message}
                  </li>
                ))}
              </ul>
              {result.rejected > result.problems.length ? (
                <p className="muted small">And {countLabel(result.rejected - result.problems.length, 'more row')}.</p>
              ) : null}
            </>
          ) : null}
          <div className="confirm-actions">
            <button className="button" type="button" onClick={() => { setResult(null); setFile(null); }}>
              Upload another file
            </button>
            <button className="button button-primary" type="button" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      ) : (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void upload();
          }}
        >
          <p className="small">
            A CSV file with these columns, all filled in: UID, Customer Name, Customer Email, Mobile Number, Location, Product Name,
            Client Name, Status (active, inactive or unsubscribed). A row whose UID is already here updates that contact.
          </p>
          <p>
            <a href={contactSampleUrl} download="contacts-sample.csv">
              Download a sample file
            </a>
          </p>
          <div className="field">
            <label htmlFor={`${titleId}-file`}>CSV file (up to 5 MB, 20,000 rows)</label>
            <input
              id={`${titleId}-file`}
              type="file"
              accept=".csv,.txt,text/csv"
              aria-describedby={errorId}
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                setError(null);
              }}
            />
            <FormError id={errorId} message={error} />
          </div>
          <div className="confirm-actions">
            <button className="button" type="button" disabled={busy} onClick={onClose}>
              Cancel
            </button>
            <button className="button button-primary" type="submit" disabled={busy || !file}>
              {busy ? 'Uploading…' : 'Upload'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
