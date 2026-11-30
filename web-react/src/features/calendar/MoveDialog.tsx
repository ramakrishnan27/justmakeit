import { useId, useState, type FormEvent } from 'react';
import { Modal } from '@/components/ui/Modal';
import { earliestLocalInput, fromLocalInput, toLocalInput } from '@/features/content/localTime';
import { isCampaign, type CalendarEntry } from './calendarItems';
import { itemTitle } from './EventChip';

/** Choosing a new date and time for a post or a campaign: the way to move one without dragging. */
export function MoveDialog({
  item,
  kind,
  busy,
  error,
  onMove,
  onClose,
}: {
  item: CalendarEntry;
  /** `plan` changes a draft's planned date; `schedule` sets when it goes out. */
  kind: 'plan' | 'schedule';
  busy: boolean;
  error: string | null;
  onMove: (at: string) => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const inputId = useId();
  const [value, setValue] = useState(() => toLocalInput(item.at));
  const [missing, setMissing] = useState<string | null>(null);
  const again = item.status === 'failed';
  const campaign = isCampaign(item);
  const heading = again ? 'Schedule again' : kind === 'plan' ? 'Move the planned date' : campaign ? 'Reschedule campaign' : 'Reschedule post';
  const consequence = campaign
    ? kind === 'plan'
      ? ' stays a draft until you schedule it.'
      : ' will be sent at the time you choose.'
    : kind === 'plan'
      ? ' stays a draft: nothing is published until you schedule it.'
      : ' will be published at the time you choose.';

  function submit(event: FormEvent) {
    event.preventDefault();
    const at = fromLocalInput(value);
    if (!at) {
      setMissing('Choose a date and time.');
      return;
    }
    if (new Date(at).getTime() <= Date.now() + 60_000) {
      setMissing('Choose a time in the future.');
      return;
    }
    setMissing(null);
    onMove(at);
  }

  return (
    <Modal titleId={titleId} onClose={onClose} closeDisabled={busy} dismissible={!busy}>
      <h2 id={titleId}>{heading}</h2>
      <p className="muted">
        {itemTitle(item)}
        {consequence}
      </p>
      <form onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor={inputId}>Date and time</label>
          <input
            id={inputId}
            type="datetime-local"
            value={value}
            min={earliestLocalInput()}
            autoFocus
            onChange={(event) => {
              setValue(event.target.value);
              setMissing(null);
            }}
          />
        </div>
        {missing || error ? (
          <p className="form-error" role="alert">
            {missing ?? error}
          </p>
        ) : null}
        <div className="confirm-actions">
          <button type="button" className="button" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button button-primary" disabled={busy}>
            {busy ? 'Working…' : kind === 'plan' ? 'Move' : 'Schedule'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
