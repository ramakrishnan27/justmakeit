import { useId, useState } from 'react';
import type { Contact, SaveContactBody } from '@/api/campaigns';
import { ApiError } from '@/api/client';
import type { BusinessModel } from '@/api/types';
import { Modal } from '@/components/ui/Modal';
import { CONTACT_STATUSES } from '@/lib/campaigns';
import { contentFieldProblems, messageForCampaignError } from '@/lib/messages';
import { useCampaignsApi } from './hooks';

type Field = 'uid' | 'name' | 'email' | 'mobile' | 'location' | 'productName' | 'clientName';
type Values = Record<Field | 'status', string>;

const inputs: ReadonlyArray<{ name: Field; label: string; type?: string; max: number }> = [
  { name: 'uid', label: 'UID', max: 100 },
  { name: 'name', label: 'Customer name', max: 200 },
  { name: 'email', label: 'Customer email', type: 'email', max: 200 },
  { name: 'mobile', label: 'Mobile number', type: 'tel', max: 200 },
  { name: 'location', label: 'Location', max: 200 },
  { name: 'productName', label: 'Product name', max: 200 },
  { name: 'clientName', label: 'Client name', max: 200 },
];

/**
 * Adds one contact to the chosen product or client, or changes one. Every field is required, as in an uploaded file, and the server
 * checks them the same way. A new contact of a company starts with the product's name as its product name, and one of an agency with
 * the client's name as its client name; either can be changed.
 */
export function ContactDialog({
  contact,
  workspaceId,
  workspaceName,
  businessModel,
  onSaved,
  onStale,
  onClose,
}: {
  /** The contact being changed, or null to add one. */
  contact: Contact | null;
  workspaceId: string;
  workspaceName: string;
  businessModel: BusinessModel;
  onSaved: (contact: Contact) => void;
  /** Someone else changed or deleted it meanwhile: the list behind is out of date. */
  onStale: () => void;
  onClose: () => void;
}) {
  const api = useCampaignsApi();
  const titleId = useId();
  const [initial] = useState<Values>(() =>
    contact
      ? {
          uid: contact.uid,
          name: contact.name,
          email: contact.email,
          mobile: contact.mobile,
          location: contact.location,
          productName: contact.productName,
          clientName: contact.clientName,
          status: contact.status,
        }
      : {
          uid: '',
          name: '',
          email: '',
          mobile: '',
          location: '',
          productName: businessModel === 'company' ? workspaceName : '',
          clientName: businessModel === 'agency' ? workspaceName : '',
          status: 'active',
        },
  );
  const [values, setValues] = useState(initial);
  const [fields, setFields] = useState<Record<string, string[]>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(values) !== JSON.stringify(initial);

  // A message goes when its field is edited, and the line above the form goes with the last of them.
  function update(name: keyof Values, value: string) {
    setValues((current) => ({ ...current, [name]: value }));
    const { [name]: edited, ...others } = fields;
    if (edited) {
      setFields(others);
      if (Object.keys(others).length === 0) {
        setProblem(null);
      }
    }
  }

  async function save() {
    setProblem(null);
    const missing = inputs.filter((input) => values[input.name].trim().length === 0);
    if (missing.length > 0) {
      setFields(Object.fromEntries(missing.map((input) => [input.name, [`${input.label} is required.`]])));
      setProblem('Fill in what is marked below.');
      return;
    }
    setFields({});
    setBusy(true);
    const body: SaveContactBody = { ...values, ...(contact ? { expectedUpdatedAt: contact.updatedAt } : { workspaceId }) };
    try {
      onSaved(contact ? await api.updateContact(contact.id, body) : await api.addContact(body));
    } catch (error) {
      const wrong = contentFieldProblems(error);
      setFields(wrong);
      setProblem(Object.keys(wrong).length > 0 ? 'Fix what is marked below.' : messageForCampaignError(error));
      if (error instanceof ApiError && (error.code === 'contact_changed' || error.code === 'contact_not_found')) {
        onStale();
      }
      setBusy(false);
    }
  }

  return (
    // What was typed is not lost to a stray tap or Escape: only a button closes it then.
    <Modal titleId={titleId} onClose={onClose} dismissible={!busy && !dirty} closeDisabled={busy} wide>
      <h2 id={titleId}>{contact ? 'Edit contact' : 'Add contact'}</h2>
      <p className="muted">
        In <strong>{workspaceName}</strong>
      </p>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        {problem ? (
          <p className="notice notice-error" role="alert">
            {problem}
          </p>
        ) : null}
        <div className="contact-form">
          {inputs.map((input) => {
            const id = `${titleId}-${input.name}`;
            const error = fields[input.name]?.[0];
            return (
              <div className="field" key={input.name}>
                <label htmlFor={id}>{input.label}</label>
                <input
                  id={id}
                  type={input.type ?? 'text'}
                  required
                  autoComplete="off"
                  maxLength={input.max}
                  value={values[input.name]}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? `${id}-error` : undefined}
                  onChange={(event) => update(input.name, event.target.value)}
                />
                {error ? (
                  <p className="form-error" id={`${id}-error`} role="alert">
                    {error}
                  </p>
                ) : null}
              </div>
            );
          })}
          <div className="field">
            <label htmlFor={`${titleId}-status`}>Status</label>
            <select id={`${titleId}-status`} value={values.status} onChange={(event) => update('status', event.target.value)}>
              {CONTACT_STATUSES.map((entry) => (
                <option key={entry.value} value={entry.value}>
                  {entry.label}
                </option>
              ))}
            </select>
            {fields.status ? (
              <p className="form-error" role="alert">
                {fields.status[0]}
              </p>
            ) : null}
          </div>
        </div>
        {contact?.status === 'unsubscribed' && values.status !== 'unsubscribed' ? (
          <p className="notice" role="status">
            This person is unsubscribed. Change it only if they asked to receive your email again.
          </p>
        ) : null}
        <div className="confirm-actions">
          <button className="button" type="button" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button className="button button-primary" type="submit" disabled={busy || (contact !== null && !dirty)}>
            {busy ? 'Saving…' : contact ? 'Save changes' : 'Add contact'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
