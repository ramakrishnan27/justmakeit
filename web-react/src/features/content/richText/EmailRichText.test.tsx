import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { beforeAll, describe, expect, it } from 'vitest';
import type { RichDoc, RichNode } from '@/api/content';
import { readRepositoryFile } from '@/test/repo';
import { emptyDoc, plainText } from './doc';
import {
  EMAIL_ALIGNMENTS,
  EMAIL_BUTTON,
  EMAIL_COLORS,
  EMAIL_MARK_TYPES,
  EMAIL_SIZES,
  MAX_BUTTON_LABEL,
} from './emailExtensions';
import { RichTextEditor } from './RichTextEditor';

beforeAll(() => {
  const empty = () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) });
  Range.prototype.getBoundingClientRect = empty;
  Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as unknown as DOMRectList;
  document.elementFromPoint = () => null;
});

const source = readRepositoryFile('src/Platform.Core/Helpers/RichText/RichTextDocument.cs');
const serverList = (name: string) => {
  const text = /\b(?:EmailMarkTypes|TextColors|FontSizes|Alignments)\b/.test(name) ? source : '';
  const start = text.indexOf(`${name} =`);
  const end = text.indexOf(';', start);
  return [...text.slice(start, end).matchAll(/"([^"]+)"/g)].map((match) => match[1] ?? '');
};

function Harness({ initial = emptyDoc(), disabled = false, variant = 'email' as 'email' | 'post' }: { initial?: RichDoc; disabled?: boolean; variant?: 'email' | 'post' }) {
  const [doc, setDoc] = useState<RichDoc>(initial);
  return (
    <>
      <h2 id="label">Email Content</h2>
      <RichTextEditor value={doc} onChange={setDoc} disabled={disabled} labelledBy="label" variant={variant} />
      <output data-testid="doc">{JSON.stringify(doc)}</output>
    </>
  );
}

const current = (): RichDoc => JSON.parse(screen.getByTestId('doc').textContent ?? '{}') as RichDoc;
const surface = () => screen.getByRole('textbox', { name: 'Email Content' });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const text = (value: string, marks: RichNode['marks'] = []): RichNode => ({ type: 'text', text: value, marks });
const typing = (value: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', attrs: { textAlign: null }, content: [{ type: 'text', text: value }] }],
});

describe('what the email editor offers beyond the post editor', () => {
  it('is the same lists the server accepts (read from its source)', () => {
    expect([...EMAIL_COLORS.map((color) => color.value)]).toEqual(serverList('TextColors'));
    expect([...EMAIL_SIZES]).toEqual(serverList('FontSizes'));
    expect([...EMAIL_ALIGNMENTS]).toEqual(['left', 'center', 'right']);
    expect(serverList('Alignments')).toEqual(['left', 'center', 'right']);
    expect([...EMAIL_MARK_TYPES]).toEqual(serverList('EmailMarkTypes'));
    expect(source).toContain(`EmailButton = "${EMAIL_BUTTON}"`);
    expect(source).toContain(`MaxButtonLabel = ${MAX_BUTTON_LABEL}`);
  });

  it('has a drawing in the stylesheet for every colour and size, in the editor and in the swatches', () => {
    const css = readRepositoryFile('web-react/src/styles/app.css');
    for (const { value } of EMAIL_COLORS) {
      expect(css, value).toContain(`[data-text-color="${value}"]`);
      expect(css, value).toContain(`.swatch[data-swatch="${value}"]`);
    }
    for (const size of ['small', 'large', 'xlarge']) {
      expect(css).toContain(`[data-font-size="${size}"]`);
    }
    for (const align of ['center', 'right']) {
      expect(css).toContain(`[data-align="${align}"]`);
    }
  });

  it('shows the formatting row for an email, and not for a post', async () => {
    const view = render(<Harness variant="post" />);
    await screen.findByRole('textbox', { name: 'Email Content' });
    expect(screen.queryByRole('toolbar', { name: 'Email formatting' })).toBeNull();
    view.unmount();

    render(<Harness />);
    await screen.findByRole('textbox', { name: 'Email Content' });
    const row = screen.getByRole('toolbar', { name: 'Email formatting' });
    for (const name of ['Align left', 'Align center', 'Align right', 'Text colour', 'Button']) {
      expect(within(row).getByRole('button', { name })).toBeTruthy();
    }
    expect(within(row).getByRole('combobox', { name: 'Text size' })).toBeTruthy();
  });

  it('draws a saved email with its colour, size, alignment and button, and reports no change for opening it', async () => {
    const saved: RichDoc = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2, textAlign: 'center' }, content: [text('Sale')] },
        {
          type: 'paragraph',
          attrs: { textAlign: 'right' },
          content: [
            text('Red words', [
              { type: 'textColor', attrs: { color: '#b91c1c' } },
              { type: 'fontSize', attrs: { size: 'xlarge' } },
            ]),
          ],
        },
        { type: EMAIL_BUTTON, attrs: { label: 'Shop now', href: 'https://shop.example.com/a', textAlign: 'center' } },
        { type: 'paragraph', attrs: { textAlign: null } },
      ],
    };
    render(<Harness initial={saved} />);
    await screen.findByText('Red words');

    expect(surface().querySelector('[data-text-color="#b91c1c"]')?.textContent).toBe('Red words');
    expect(surface().querySelector('[data-font-size="xlarge"]')).toBeTruthy();
    expect(surface().querySelector('p[data-align="right"]')).toBeTruthy();
    expect(surface().querySelector('h2[data-align="center"]')).toBeTruthy();
    const button = surface().querySelector('.email-button-row[data-align="center"] .email-button');
    expect(button?.textContent).toBe('Shop now');
    // The address is not an href of the editor: a click cannot leave the page.
    expect(surface().querySelector('a[href]')).toBeNull();
    expect(surface().querySelector('[style]')).toBeNull();
    expect(current()).toEqual(saved);
  });

  it('aligns the paragraph the cursor is in, and puts it back to left', async () => {
    render(<Harness initial={typing('Hello') as RichDoc} />);
    await screen.findByText('Hello');

    press('Align center');
    await waitFor(() => expect(current().content?.[0]?.attrs?.textAlign).toBe('center'));
    expect(screen.getByRole('button', { name: 'Align center' }).getAttribute('aria-pressed')).toBe('true');

    press('Align left');
    await waitFor(() => expect(current().content?.[0]?.attrs?.textAlign).toBeNull());
  });

  it('colours and sizes the selected words, with only the values of the lists', async () => {
    render(<Harness initial={typing('Colourful') as RichDoc} />);
    const box = await screen.findByRole('textbox', { name: 'Email Content' });
    act(() => {
      (box as unknown as { editor: { commands: { selectAll: () => boolean } } }).editor.commands.selectAll();
    });

    press('Text colour');
    fireEvent.click(within(screen.getByRole('group', { name: 'Text colour' })).getByRole('button', { name: 'Blue' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Text size' }), { target: { value: 'large' } });

    await waitFor(() => {
      const marks = current().content?.[0]?.content?.[0]?.marks ?? [];
      expect(marks).toEqual(
        expect.arrayContaining([
          { type: 'textColor', attrs: { color: '#1d4ed8' } },
          { type: 'fontSize', attrs: { size: 'large' } },
        ]),
      );
    });

    press('Text colour');
    fireEvent.click(screen.getByRole('button', { name: 'Default colour' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Text size' }), { target: { value: '' } });
    await waitFor(() => expect(current().content?.[0]?.content?.[0]?.marks ?? []).toEqual([]));
  });

  it('adds a button after the block the cursor is in, with a line after it to keep typing in', async () => {
    render(<Harness initial={typing('Read on') as RichDoc} />);
    await screen.findByText('Read on');

    press('Button');
    fireEvent.change(screen.getByLabelText('Button text'), { target: { value: 'Shop now' } });
    fireEvent.change(screen.getByLabelText('Button address'), { target: { value: 'shop.example.com/offer' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add button' }));

    await waitFor(() => expect(current().content?.map((node) => node.type)).toEqual(['paragraph', EMAIL_BUTTON, 'paragraph']));
    expect(current().content?.[1]?.attrs).toMatchObject({ label: 'Shop now', href: 'https://shop.example.com/offer' });
    expect(plainText(current())).toBe('Read on\n\nShop now: https://shop.example.com/offer');
    expect(screen.queryByLabelText('Button text')).toBeNull();
  });

  it('refuses a button with no label, or an address that is not a web address, and says why', async () => {
    render(<Harness initial={typing('Read on') as RichDoc} />);
    await screen.findByText('Read on');
    press('Button');

    fireEvent.click(screen.getByRole('button', { name: 'Add button' }));
    expect(screen.getByRole('alert').textContent).toContain('label');

    fireEvent.change(screen.getByLabelText('Button text'), { target: { value: 'Go' } });
    fireEvent.change(screen.getByLabelText('Button address'), { target: { value: 'javascript:alert(1)' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add button' }));
    expect(screen.getByRole('alert').textContent).toContain('web address');

    expect(current().content?.some((node) => node.type === EMAIL_BUTTON)).toBe(false);
  });

  it('edits and removes a button that is selected', async () => {
    const saved: RichDoc = {
      type: 'doc',
      content: [{ type: 'paragraph', attrs: { textAlign: null }, content: [text('Hi')] }, { type: EMAIL_BUTTON, attrs: { label: 'Old', href: 'https://example.com/old' } }, { type: 'paragraph', attrs: { textAlign: null } }],
    };
    render(<Harness initial={saved} />);
    const box = await screen.findByRole('textbox', { name: 'Email Content' });
    const editor = (box as unknown as { editor: { commands: { setNodeSelection: (pos: number) => boolean } } }).editor;
    act(() => {
      editor.commands.setNodeSelection(4);
    });

    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit button' })).toBeTruthy());
    press('Edit button');
    expect((screen.getByLabelText('Button text') as HTMLInputElement).value).toBe('Old');
    fireEvent.change(screen.getByLabelText('Button text'), { target: { value: 'New' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save button' }));
    await waitFor(() => expect(current().content?.[1]?.attrs).toMatchObject({ label: 'New', href: 'https://example.com/old' }));

    press('Edit button');
    fireEvent.click(screen.getByRole('button', { name: 'Remove button' }));
    await waitFor(() => expect(current().content?.some((node) => node.type === EMAIL_BUTTON)).toBe(false));
  });

  it('writes only attributes the server accepts for them', async () => {
    const accepted = (type: string) => {
      const start = source.indexOf(`case ${type === 'button' ? 'EmailButton' : `"${type}"`}`);
      return source.slice(start, start + 1400);
    };
    expect(accepted('button')).toContain('"label"');
    expect(accepted('button')).toContain('"href"');
    expect(accepted('button')).toContain('"textAlign"');
    expect(source).toContain('OneChoice(attrs, "color"');
    expect(source).toContain('OneChoice(attrs, "size"');
    expect(source).toContain('property.Name != "textAlign"');

    render(<Harness initial={typing('Hello') as RichDoc} />);
    await screen.findByText('Hello');
    press('Align center');
    await waitFor(() => expect(current().content?.[0]?.attrs?.textAlign).toBe('center'));
    expect(Object.keys(current().content?.[0]?.attrs ?? {})).toEqual(['textAlign']);
  });

  it('shows nothing it can change when it is read only', async () => {
    render(<Harness initial={typing('Locked') as RichDoc} disabled />);
    await screen.findByText('Locked');

    for (const name of ['Align left', 'Align center', 'Align right', 'Text colour', 'Button']) {
      expect(screen.getByRole('button', { name }).hasAttribute('disabled')).toBe(true);
    }
    expect(screen.getByRole('combobox', { name: 'Text size' }).hasAttribute('disabled')).toBe(true);
  });
});
