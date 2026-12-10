import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import type { RichDoc, RichNode } from '@/api/content';
import { readRepositoryFile } from '@/test/repo';
import { emptyDoc, plainText } from './doc';
import {
  EMAIL_IMAGE,
  IMAGE_SIZES,
  IMAGE_TYPES,
  MAX_EMAIL_IMAGES,
  MAX_IMAGE_ALT,
  MAX_IMAGE_BYTES,
  countImages,
  imageProblem,
  type EmailImageSupport,
} from './emailImages';
import { RichTextEditor } from './RichTextEditor';

beforeAll(() => {
  const empty = () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) });
  Range.prototype.getBoundingClientRect = empty;
  Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as unknown as DOMRectList;
  document.elementFromPoint = () => null;
});

const document_ = readRepositoryFile('src/Platform.Core/Helpers/RichText/RichTextDocument.cs');
const rules = readRepositoryFile('src/Platform.Email/Services/EmailImageRules.cs');
const upload = readRepositoryFile('src/Platform.Email/Services/EmailImageService.cs');

const ID = '44444444-4444-4444-4444-444444444444';

function Harness({
  initial = emptyDoc(),
  images,
  disabled = false,
}: {
  initial?: RichDoc;
  images?: EmailImageSupport;
  disabled?: boolean;
}) {
  const [doc, setDoc] = useState<RichDoc>(initial);
  return (
    <>
      <h2 id="label">Email Content</h2>
      <RichTextEditor value={doc} onChange={setDoc} disabled={disabled} labelledBy="label" variant="email" images={images} />
      <output data-testid="doc">{JSON.stringify(doc)}</output>
    </>
  );
}

const current = (): RichDoc => JSON.parse(screen.getByTestId('doc').textContent ?? '{}') as RichDoc;
const pictures = (doc: RichDoc = current()): RichNode[] => (doc.content ?? []).filter((node) => node.type === EMAIL_IMAGE);
const surface = () => screen.getByRole('textbox', { name: 'Email Content' });
const picker = () => screen.getByLabelText('Choose pictures to add') as HTMLInputElement;
const png = (name = 'a.png') => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], name, { type: 'image/png' });
const choose = (...files: File[]) => fireEvent.change(picker(), { target: { files } });

function support(overrides: Partial<EmailImageSupport> = {}) {
  const upload = vi.fn(async (_file: File) => ({ id: ID }));
  return { images: { upload, ...overrides } satisfies EmailImageSupport, upload };
}

describe('what the editor and the server agree on for pictures (read from the server source)', () => {
  it('is the same kind of part, sizes, description length, count and size', () => {
    expect(document_).toContain(`EmailImage = "${EMAIL_IMAGE}"`);
    expect(document_).toContain(`MaxImageAltLength = ${MAX_IMAGE_ALT}`);
    expect(document_).toContain(`MaxEmailImages = ${MAX_EMAIL_IMAGES}`);
    const sizes = /ImageSizes =\s*\[([^\]]*)\]/.exec(document_)?.[1] ?? '';
    expect([...sizes.matchAll(/"([^"]+)"/g)].map((match) => match[1])).toEqual([...IMAGE_SIZES]);
    expect(rules).toContain(`MaxBytes = ${MAX_IMAGE_BYTES.toString().replace(/(\d)(?=(\d{3})+$)/g, '$1_')}`);
  });

  it('accepts the same picture types: PNG, JPEG and GIF', () => {
    for (const type of IMAGE_TYPES) {
      expect(rules).toContain(`"${type}"`);
    }
    expect(IMAGE_TYPES).toHaveLength(3);
    expect(upload).toContain('PNG, JPEG or GIF');
  });
});

describe('the rules of a picture', () => {
  it('lets a small picture of a known type in', () => {
    expect(imageProblem({ type: 'image/png', size: 1000 }, 0)).toBeNull();
    expect(imageProblem({ type: 'image/gif', size: MAX_IMAGE_BYTES }, MAX_EMAIL_IMAGES - 1)).toBeNull();
  });

  it('refuses another type, an empty file, a large one and a sixth picture', () => {
    expect(imageProblem({ type: 'image/svg+xml', size: 10 }, 0)).toMatch(/PNG, JPEG or GIF/);
    expect(imageProblem({ type: 'image/webp', size: 10 }, 0)).toMatch(/PNG, JPEG or GIF/);
    expect(imageProblem({ type: '', size: 10 }, 0)).toMatch(/PNG, JPEG or GIF/);
    expect(imageProblem({ type: 'image/png', size: 0 }, 0)).toMatch(/empty/);
    expect(imageProblem({ type: 'image/png', size: MAX_IMAGE_BYTES + 1 }, 0)).toMatch(/1 MB/);
    expect(imageProblem({ type: 'image/png', size: 10 }, MAX_EMAIL_IMAGES)).toMatch(/at most 5/);
  });

  it('counts the pictures of a document and gives them a line of plain text', () => {
    const doc: RichDoc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] },
        { type: EMAIL_IMAGE, attrs: { imageId: ID, alt: 'A red door', size: 'medium' } },
        { type: EMAIL_IMAGE, attrs: { imageId: ID, alt: '', size: 'small' } },
      ],
    };
    expect(countImages(doc)).toBe(2);
    expect(plainText(doc)).toBe('Hello\n\n[Image: A red door]\n\n[Image]');
  });
});

describe('adding a picture to an email', () => {
  it('offers the Image button only when pictures can be stored', () => {
    render(<Harness />);
    expect(screen.queryByRole('button', { name: 'Insert image' })).toBeNull();
  });

  it('uploads the chosen picture, puts it in the document and selects it for its description', async () => {
    const { images, upload } = support();
    render(<Harness images={images} />);

    const file = png();
    choose(file);

    await waitFor(() => expect(pictures()).toHaveLength(1));
    expect(upload).toHaveBeenCalledWith(file);
    expect(pictures()[0]!.attrs).toEqual({ imageId: ID, alt: '', size: 'medium', textAlign: null });
    // The document holds the id and nothing else of the picture: no address, no bytes.
    expect(JSON.stringify(current())).not.toContain('data:');
    expect(JSON.stringify(current())).not.toContain('/v1/email/images');

    const shown = surface().querySelector('img');
    expect(shown?.getAttribute('src')).toBe(`/v1/email/images/${ID}`);
    expect(screen.getByRole('group', { name: 'Picture settings' })).toBeTruthy();
  });

  it('keeps a line after the picture, so the cursor has somewhere to go', async () => {
    const { images } = support();
    render(<Harness images={images} />);
    choose(png());
    await waitFor(() => expect(pictures()).toHaveLength(1));
    expect(current().content?.at(-1)?.type).toBe('paragraph');
  });

  it('changes the description and the size of the picture that is selected', async () => {
    const { images } = support();
    render(<Harness images={images} />);
    choose(png());
    await waitFor(() => expect(pictures()).toHaveLength(1));

    fireEvent.change(screen.getByLabelText('Picture description'), { target: { value: 'A red door' } });
    fireEvent.change(screen.getByLabelText('Picture size'), { target: { value: 'large' } });

    await waitFor(() => expect(pictures()[0]!.attrs).toMatchObject({ alt: 'A red door', size: 'large' }));
    expect(surface().querySelector('img')?.getAttribute('alt')).toBe('A red door');
    expect(surface().querySelector('[data-email-image]')?.getAttribute('data-size')).toBe('large');
  });

  it('aligns the picture with the alignment buttons', async () => {
    const { images } = support();
    render(<Harness images={images} />);
    choose(png());
    await waitFor(() => expect(pictures()).toHaveLength(1));

    fireEvent.click(screen.getByRole('button', { name: 'Align center' }));

    await waitFor(() => expect(pictures()[0]!.attrs?.textAlign).toBe('center'));
    expect(surface().querySelector('[data-email-image]')?.getAttribute('data-align')).toBe('center');
  });

  it('removes the picture', async () => {
    const { images } = support();
    render(<Harness images={images} />);
    choose(png());
    await waitFor(() => expect(pictures()).toHaveLength(1));

    fireEvent.click(screen.getByRole('button', { name: 'Remove picture' }));

    await waitFor(() => expect(pictures()).toHaveLength(0));
  });

  it('adds several chosen pictures one after another', async () => {
    const upload = vi.fn().mockResolvedValueOnce({ id: ID }).mockResolvedValueOnce({ id: '55555555-5555-5555-5555-555555555555' });
    render(<Harness images={{ upload }} />);

    choose(png('a.png'), png('b.png'));

    await waitFor(() => expect(pictures()).toHaveLength(2));
    expect(upload).toHaveBeenCalledTimes(2);
    expect(pictures().map((node) => node.attrs?.imageId)).toEqual([ID, '55555555-5555-5555-5555-555555555555']);
  });
});

describe('a picture that cannot be added', () => {
  it('is refused before it is sent when it is not a PNG, JPEG or GIF', async () => {
    const { images, upload } = support();
    render(<Harness images={images} />);

    choose(new File(['<svg onload="alert(1)">'], 'x.png', { type: 'image/svg+xml' }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/PNG, JPEG or GIF/);
    expect(upload).not.toHaveBeenCalled();
    expect(pictures()).toHaveLength(0);
  });

  it('is refused before it is sent when it is larger than 1 MB', async () => {
    const { images, upload } = support();
    render(<Harness images={images} />);
    const big = png('big.png');
    Object.defineProperty(big, 'size', { value: MAX_IMAGE_BYTES + 1 });

    choose(big);

    expect((await screen.findByRole('alert')).textContent).toMatch(/1 MB/);
    expect(upload).not.toHaveBeenCalled();
  });

  it('is refused when the email already holds five', async () => {
    const full: RichDoc = {
      type: 'doc',
      content: [
        ...Array.from({ length: MAX_EMAIL_IMAGES }, () => ({ type: EMAIL_IMAGE, attrs: { imageId: ID, alt: '', size: 'medium', textAlign: null } })),
        { type: 'paragraph' },
      ],
    };
    const { images, upload } = support();
    render(<Harness initial={full} images={images} />);

    choose(png());

    expect((await screen.findByRole('alert')).textContent).toMatch(/at most 5/);
    expect(upload).not.toHaveBeenCalled();
  });

  it("says why when the server refuses it, in the server's own words for the file", async () => {
    const upload = vi.fn().mockRejectedValue(new ApiError(400, 'Validation failed', { errors: { file: ['Use a PNG, JPEG or GIF picture.'] } }));
    render(<Harness images={{ upload }} />);

    choose(png());

    expect((await screen.findByRole('alert')).textContent).toBe('Use a PNG, JPEG or GIF picture.');
    expect(pictures()).toHaveLength(0);
    // The button works again afterwards.
    expect(screen.getByRole('button', { name: 'Insert image' }).hasAttribute('disabled')).toBe(false);
  });

  it('says so, in words, when the network fails', async () => {
    render(<Harness images={{ upload: vi.fn().mockRejectedValue(new TypeError('Failed to fetch')) }} />);

    choose(png());

    expect((await screen.findByRole('alert')).textContent).toMatch(/could not be added/);
  });

  it('stops at the first one that fails, and keeps the ones before it', async () => {
    const upload = vi.fn().mockResolvedValueOnce({ id: ID }).mockRejectedValueOnce(new ApiError(500, 'Server error'));
    render(<Harness images={{ upload }} />);

    choose(png('a.png'), png('b.png'), png('c.png'));

    await screen.findByRole('alert');
    expect(upload).toHaveBeenCalledTimes(2);
    expect(pictures()).toHaveLength(1);
  });

  it('is not sent anywhere while no product or client is chosen', async () => {
    const { images, upload } = support({ blockedReason: 'Choose a product before adding pictures.' });
    render(<Harness images={images} />);

    choose(png());

    expect((await screen.findByRole('alert')).textContent).toBe('Choose a product before adding pictures.');
    expect(upload).not.toHaveBeenCalled();
  });
});

describe('pasting a picture', () => {
  const paste = (files: File[], html = '') =>
    fireEvent.paste(surface(), {
      clipboardData: { files, types: html ? ['text/html'] : [], getData: (type: string) => (type === 'text/html' ? html : '') },
    });

  it('uploads a picture that is on the clipboard, like a screenshot', async () => {
    const { images, upload } = support();
    render(<Harness images={images} />);

    const file = png('screenshot.png');
    paste([file]);

    await waitFor(() => expect(pictures()).toHaveLength(1));
    expect(upload).toHaveBeenCalledWith(file);
  });

  it('leaves a paste of text alone', async () => {
    const { images, upload } = support();
    render(<Harness images={images} />);

    paste([]);

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(upload).not.toHaveBeenCalled();
    expect(pictures()).toHaveLength(0);
  });

  it('ignores a file that is not a picture', async () => {
    const { images, upload } = support();
    render(<Harness images={images} />);

    paste([new File(['x'], 'notes.txt', { type: 'text/plain' })]);

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(upload).not.toHaveBeenCalled();
  });

  it('does nothing while the editor is read only', async () => {
    const { images, upload } = support();
    render(<Harness images={images} disabled />);

    paste([png()]);

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(upload).not.toHaveBeenCalled();
    expect(pictures()).toHaveLength(0);
  });
});

describe('a saved picture', () => {
  const saved: RichDoc = {
    type: 'doc',
    content: [{ type: EMAIL_IMAGE, attrs: { imageId: ID, alt: 'A red door', size: 'small', textAlign: 'right' } }, { type: 'paragraph' }],
  };

  it('is shown from the server at its size and alignment, and loading it does not change the document', () => {
    render(<Harness initial={saved} images={support().images} />);

    const row = surface().querySelector('[data-email-image]');
    expect(row?.getAttribute('data-size')).toBe('small');
    expect(row?.getAttribute('data-align')).toBe('right');
    expect(row?.querySelector('img')?.getAttribute('src')).toBe(`/v1/email/images/${ID}`);
    expect(pictures()[0]!.attrs).toEqual(saved.content![0]!.attrs);
  });

  it('is shown from another address when the editor is told where its pictures are (the library of the Site admin)', () => {
    const urlFor = (id: string) => `/v1/site/email-library/images/${id}`;
    render(<Harness initial={saved} images={{ ...support().images, urlFor }} />);

    expect(surface().querySelector('img')?.getAttribute('src')).toBe(`/v1/site/email-library/images/${ID}`);
  });

  it('is shown from the organizations own pictures when no address is given', () => {
    render(<Harness initial={saved} images={support().images} />);

    expect(surface().querySelector('img')?.getAttribute('src')).toBe(`/v1/email/images/${ID}`);
  });

  it('is shown, with every control off, when the email is read only', () => {
    render(<Harness initial={saved} images={support().images} disabled />);

    expect(surface().querySelector('img')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Insert image' }).hasAttribute('disabled')).toBe(true);
  });
});
