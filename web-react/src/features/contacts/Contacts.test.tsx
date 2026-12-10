import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PERMISSIONS } from '@/access/permissions';
import { campaignPermissions, campaignServer, contact } from '@/test/campaigns';
import { renderApp } from '@/test/renderApp';

type Options = Parameters<typeof campaignServer>[0];
const without = (...keys: string[]) => campaignPermissions.filter((key) => !keys.includes(key));
const location = () => screen.getByTestId('location').textContent;
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const inDialog = () => within(screen.getByRole('dialog'));
const fill = (label: string, value: string) => fireEvent.change(inDialog().getByLabelText(label), { target: { value } });
const submit = () => fireEvent.click(inDialog().getByRole('button', { name: 'Add contact' }));

const products = [
  { id: 'w1', name: 'Main', createdAt: '2026-03-05T10:30:00Z' },
  { id: 'w2', name: 'Villas', createdAt: '2026-03-06T10:30:00Z' },
];

async function open(path = '/contacts', options: Options = {}) {
  const server = campaignServer(options);
  const view = await renderApp(path, server.routes);
  const sent = (route: string) => server.bodies.find((entry) => entry.route === route)?.body;
  return { ...view, server, sent };
}

describe('the contact list', () => {
  it('has a page of its own, with no UID, and a dash for what a contact does not have', async () => {
    await open('/contacts', { contacts: [contact('p1', { mobile: '', location: '' })] });
    await screen.findByText('p1@example.com');

    expect(screen.getByRole('heading', { level: 1, name: 'Contacts' })).toBeTruthy();
    expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
      'Name', 'Email', 'Mobile', 'Location', 'Product', 'Client', 'Status', 'Actions',
    ]);
    expect(screen.getAllByRole('cell').filter((cell) => cell.textContent === '—')).toHaveLength(2);
    expect(screen.queryByRole('link', { name: 'Campaigns' })).toBeNull();
  });

  it('imports a file and says which rows were left out', async () => {
    const { server } = await open('/contacts', { contacts: [contact('p1')] });
    await screen.findByText('p1@example.com');

    click('Import Contacts');
    expect(inDialog().getByRole('link', { name: 'Download a sample file' }).getAttribute('href')).toBe('/v1/contacts/sample');
    expect(inDialog().getByText(/A CSV file with a Customer Name column/).textContent).not.toMatch(/UID/);
    fireEvent.change(inDialog().getByLabelText(/CSV file/), {
      target: { files: [new File(['name\nA'], 'c.csv', { type: 'text/csv' })] },
    });
    fireEvent.click(inDialog().getByRole('button', { name: 'Upload' }));

    expect(await inDialog().findByText('2 added, 1 updated, 1 left out.')).toBeTruthy();
    expect(inDialog().getByText('Row 4: Customer Email is not an email address.')).toBeTruthy();
    expect(server.requests).toContain('POST /v1/contacts/import');
  });

  it('is where the old address under Campaign leads, keeping what was chosen', async () => {
    await open('/campaigns/contacts?workspace=w2', { workspaces: products });

    await screen.findByText(/There are no contacts for Villas yet/);
    expect(location()).toBe('/contacts?workspace=w2');
  });

  it('is no longer a part of the Campaign page', async () => {
    await open('/campaigns');
    await screen.findByRole('heading', { level: 1, name: 'Campaigns' });

    expect(screen.queryByRole('link', { name: 'Contacts' })).toBeNull();
    expect(screen.queryByRole('navigation', { name: /contacts/i })).toBeNull();
  });
});

describe('adding a contact', () => {
  it('needs only a name, and takes the product from a list', async () => {
    const { server, sent } = await open('/contacts', { workspaces: products });
    await screen.findByText(/There are no contacts for Main yet/);

    click('Add Contact');
    const product = inDialog().getByLabelText('Product') as HTMLSelectElement;
    expect([...product.options].map((option) => option.textContent)).toEqual(['Main', 'Villas']);
    expect(product.value).toBe('w1');
    // The list gives the product, so it is not typed as well; there is no UID.
    expect(inDialog().queryByLabelText('Product name')).toBeNull();
    expect(inDialog().queryByLabelText('UID')).toBeNull();
    submit();
    expect(inDialog().getByText('Contact name is required.')).toBeTruthy();
    expect(server.requests).not.toContain('POST /v1/contacts');

    fill('Contact name', 'Mala');
    expect(inDialog().queryByText('Fill in what is marked below.')).toBeNull();
    submit();

    expect(await screen.findByText('Mala was added.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sent('POST /v1/contacts')).toEqual({
      workspaceId: 'w1',
      name: 'Mala',
      email: '',
      mobile: '',
      location: '',
      productName: 'Main',
      clientName: '',
      status: 'active',
    });
  });

  it('shows the list of the product the contact was added to', async () => {
    const { sent } = await open('/contacts', { workspaces: products });
    await screen.findByText(/There are no contacts for Main yet/);

    click('Add Contact');
    fill('Product', 'w2');
    fill('Contact name', 'Mala');
    submit();

    expect(await screen.findByText('Mala was added.')).toBeTruthy();
    expect(sent('POST /v1/contacts')).toMatchObject({ workspaceId: 'w2', productName: 'Villas' });
    await waitFor(() => expect(location()).toBe('/contacts?workspace=w2'));
  });

  it('takes the client from a list for an agency, which types the product', async () => {
    const { sent } = await open('/contacts', { workspaces: products, member: { businessModel: 'agency' } });
    await screen.findByText(/There are no contacts for Main yet/);

    click('Add Contact');
    expect(inDialog().queryByLabelText('Client name')).toBeNull();
    fill('Client', 'w2');
    fill('Contact name', 'Mala');
    fill('Product name', 'Gold plan');
    submit();

    await screen.findByText('Mala was added.');
    expect(sent('POST /v1/contacts')).toMatchObject({ workspaceId: 'w2', clientName: 'Villas', productName: 'Gold plan' });
  });

  it('keeps the form open and says why when the email is already there', async () => {
    await open('/contacts', { contacts: [contact('p1')] });
    await screen.findByText('p1@example.com');

    click('Add Contact');
    fill('Contact name', 'Mala');
    fill('Email', 'p1@example.com');
    submit();

    expect(await inDialog().findByText('There is already a contact with that email address here.')).toBeTruthy();
    expect((inDialog().getByLabelText('Contact name') as HTMLInputElement).value).toBe('Mala');
  });
});

describe('changing contacts', () => {
  it('edits every value with the version it loaded, and does not move the contact', async () => {
    const { sent } = await open('/contacts', { contacts: [contact('p1', { status: 'unsubscribed' })] });
    await screen.findByText('p1@example.com');

    click('Edit Person p1');
    expect(inDialog().getByRole('button', { name: 'Save changes' }).matches(':disabled')).toBe(true);
    expect(inDialog().queryByLabelText('Product')).toBeNull();
    expect((inDialog().getByLabelText('Product name') as HTMLInputElement).value).toBe('Pro');
    expect((inDialog().getByLabelText('Client name') as HTMLInputElement).value).toBe('Acme');
    fill('Location', 'Madurai');
    fill('Mobile number', '');
    fill('Status', 'active');
    expect(inDialog().getByText(/asked to receive your email again/)).toBeTruthy();
    fireEvent.click(inDialog().getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Person p1 was saved.')).toBeTruthy();
    expect(await screen.findByText('Madurai')).toBeTruthy();
    const body = sent('PUT /v1/contacts/p1');
    expect(body).toMatchObject({ location: 'Madurai', mobile: '', status: 'active', expectedUpdatedAt: contact('p1').updatedAt });
    expect('workspaceId' in (body ?? {})).toBe(false);
  });

  it('draws no add, edit, import or delete without contacts.manage', async () => {
    await open('/contacts', { contacts: [contact('p1')], permissions: without(PERMISSIONS.contactsManage) });
    await screen.findByText('p1@example.com');

    expect(screen.queryByRole('button', { name: /Import Contacts/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Add Contact/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Edit/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Delete/ })).toBeNull();
  });

  it('is not mounted without contacts.view', async () => {
    const { server } = await open('/contacts', { permissions: without(PERMISSIONS.contactsView) });

    expect(await screen.findByText(/do not have access/i)).toBeTruthy();
    expect(server.requests).toEqual([]);
  });
});
