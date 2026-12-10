import { useId, useState } from 'react';
import { ApiError } from '@/api/client';
import type { Contact, SaveContactBody } from '@/api/contacts';
import type { BusinessModel } from '@/api/types';
import { Modal } from '@/components/ui/Modal';
import { CONTACT_STATUSES } from '@/lib/contacts';
import { contentFieldProblems, messageForCampaignError } from '@/lib/messages';
import { workspaceWords } from '@/lib/roles';
import { useContactsApi } from './hooks';

type Field = 'name' | 'email' | 'mobile' | 'location' | 'productName' | 'clientName';
type Values = Record<Field | 'status' | 'workspaceId', string>;

const inputs: ReadonlyArray<{ name: Field; label: string; type?: string }> = [
  { name: 'name', label: 'Contact name' },
  { name: 'email', label: 'Email', type: 'email' },
  { name: 'mobile', label: 'Mobile number', type: 'tel' },
  { name: 'location', label: 'Location' },
  { name: 'productName', label: 'Product name' },
  { name: 'clientName', label: 'Client name' },
];

/**
 * Adds one contact, or changes one. Only the name is required. A new contact's product (company) or client (agency) is picked from a
 * list, and its name is also stored as the contact's product or client name, so that a campaign can be narrowed by it; the other of
 * the two is free text. An existing contact stays with its product or client, and every one of its values can be changed.
 */
export function ContactDialog({
  contact,
  workspaces,
  workspaceId,
  businessModel,
  onSaved,
  onStale,
  onClose,
}: {
  /** The contact being changed, or null to add one. */
  contact: Contact | null;
  workspaces: ReadonlyArray<{ id: string; name: string }>;
  /** The product or client whose list is open: chosen already when adding. */
  workspaceId: string;
  businessModel: BusinessModel;
  onSaved: (contact: Contact) => void;
  /** Someone else changed or deleted it meanwhile: the list behind is out of date. */
  onStale: () => void;
  onClose: () => void;
}) {
  const api = useContactsApi();
  const titleId = useId();
  const word = workspaceWords(businessModel).one;
  const listLabel = word.charAt(0).toUpperCase() + word.slice(1);
  // The value of a contact that the list of products or clients gives, so it is not typed when adding.
  const chosenFromList: Field = businessModel === 'agency' ? 'clientName' : 'productName';
  const [initial] = useState<Values>(() => ({
    workspaceId: contact?.workspaceId ?? workspaceId,
    name: contact?.name ?? '',
    email: contact?.email ?? '',
    mobile: contact?.mobile ?? '',
    location: contact?.location ?? '',
    productName: contact?.productName ?? '',
    clientName: contact?.clientName ?? '',
    status: contact?.status ?? 'active',
  }));
  const [values, setValues] = useState(initial);
  const [fields, setFields] = useState<Record<string, string[]>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(values) !== JSON.stringify(initial);
  const shown = contact ? inputs : inputs.filter((input) => input.name !== chosenFromList);
  const workspaceName = workspaces.find((workspace) => workspace.id === values.workspaceId)?.name ?? '';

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
    if (values.name.trim().length === 0) {
      setFields({ name: ['Contact name is required.'] });
      setProblem('Fill in what is marked below.');
      return;
    }
    setFields({});
    setBusy(true);
    const { workspaceId: chosen, ...typed } = values;
    const body: SaveContactBody = contact
      ? { ...typed, expectedUpdatedAt: contact.updatedAt }
      : { ...typed, workspaceId: chosen, [chosenFromList]: workspaceName };
    try {
      onSaved(contact ? await api.update(contact.id, body) : await api.add(body));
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

  const message = (name: string, id: string) =>
    fields[name] ? (
      <p className="form-error" id={`${id}-error`} role="alert">
        {fields[name][0]}
      </p>
    ) : null;

  return (
    // What was typed is not lost to a stray tap or Escape: only a button closes it then.
    <Modal titleId={titleId} onClose={onClose} dismissible={!busy && !dirty} closeDisabled={busy} wide>
      <h2 id={titleId}>{contact ? 'Edit contact' : 'Add contact'}</h2>
      {contact ? (
        <p className="muted">
          In <strong>{workspaceName}</strong>
        </p>
      ) : null}
      <p className="muted small">Only the contact name is required. A contact without an email address gets no email campaigns.</p>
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
          {contact ? null : (
            <div className="field">
              <label htmlFor={`${titleId}-workspace`}>{listLabel}</label>
              <select id={`${titleId}-workspace`} value={values.workspaceId} onChange={(event) => update('workspaceId', event.target.value)}>
                {workspaces.map((workspace) => (
                  <option key={workspace.id} value={workspace.id}>
                    {workspace.name}
                  </option>
                ))}
              </select>
              {message('workspaceId', `${titleId}-workspace`)}
            </div>
          )}
          {shown.map((input) => {
            const id = `${titleId}-${input.name}`;
            return (
              <div className="field" key={input.name}>
                <label htmlFor={id}>{input.label}</label>
                <input
                  id={id}
                  type={input.type ?? 'text'}
                  required={input.name === 'name'}
                  autoComplete="off"
                  maxLength={200}
                  value={values[input.name]}
                  aria-invalid={fields[input.name] ? true : undefined}
                  aria-describedby={fields[input.name] ? `${id}-error` : undefined}
                  onChange={(event) => update(input.name, event.target.value)}
                />
                {message(input.name, id)}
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
            {message('status', `${titleId}-status`)}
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
