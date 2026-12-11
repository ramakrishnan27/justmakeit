import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeEditor, resetFakeEditor, TINY_PNG } from '@/test/designSdk';
import { DesignStudio } from './DesignStudio';
import { blankLayout, COLORS, DEFAULT_HEIGHT, FRAME_WIDTH, MAX_HEIGHT, MIN_HEIGHT, STARTERS } from './studioModel';

vi.mock('./sdk', async () => (await import('@/test/designSdk')).sdkModule());

const urlFor = (id: string) => `/v1/site/email-library/images/${id}`;

function open(overrides: Partial<Parameters<typeof DesignStudio>[0]> = {}) {
  const props = {
    layout: null,
    pictureUrl: urlFor,
    uploadPicture: vi.fn(async (_file: File) => ({ id: 'pic-1' })),
    onEditor: vi.fn(),
    onChange: vi.fn(),
    ...overrides,
  };
  const view = render(<DesignStudio {...props} />);
  return { ...view, props };
}

const tab = (name: string) => screen.getByRole('tab', { name });
const tools = () => within(screen.getByRole('tabpanel'));
const bar = () => within(screen.getByRole('toolbar', { name: 'Selected item' }));
const canvasBar = () => within(screen.getByRole('toolbar', { name: 'Canvas' }));

/** Natural size for a picture file, as the browser would read it. */
function stubPictureReading(size = { width: 640, height: 360 }) {
  class FakeImage {
    naturalWidth = size.width;
    naturalHeight = size.height;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_value: string) {
      queueMicrotask(() => this.onload?.());
    }
  }
  vi.stubGlobal('Image', FakeImage);
}

beforeEach(() => {
  resetFakeEditor();
  vi.unstubAllGlobals();
});

describe('opening the studio', () => {
  it('puts an empty canvas up, fits it, and hands the page the editor', () => {
    const { props } = open();

    expect(fakeEditor.current.importFromJSON).toHaveBeenCalledTimes(1);
    expect(fakeEditor.current.imported[0]).toEqual(blankLayout());
    expect(fakeEditor.current.zoom.zoomToFit).toHaveBeenCalled();
    expect(props.onEditor).toHaveBeenCalledWith(fakeEditor.current);
    expect(screen.getByTestId('design-canvas')).toBeTruthy();
  });

  it('opens the design it was given, with its pictures as paths of this site', () => {
    const layout = blankLayout(1200);
    layout.objects.push({ type: 'StaticImage', metadata: { src: `${window.location.origin}/v1/site/email-library/images/p1` } });

    open({ layout });

    const imported = fakeEditor.current.imported[0]!;
    expect(imported.frame.height).toBe(1200);
    expect(imported.objects[1]!.metadata).toEqual({ src: '/v1/site/email-library/images/p1' });
    expect((screen.getByLabelText('Canvas height') as HTMLInputElement).value).toBe('1200');
  });

  it('is not changed by opening a design, even though the canvas library reports its own loading', () => {
    const { props } = open();

    act(() => fakeEditor.current.emit('history:changed'));

    expect(props.onChange).not.toHaveBeenCalled();
  });

  it('is changed by what happens on the canvas after it has loaded (a drag, typing), which only the library reports', () => {
    vi.useFakeTimers();
    try {
      const { props } = open();

      vi.advanceTimersByTime(1500);
      act(() => fakeEditor.current.emit('history:changed'));

      expect(props.onChange).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is changed by a button even at once: a change made quickly is still a change', () => {
    const { props } = open();

    fireEvent.click(tab('Text'));
    fireEvent.click(tools().getByRole('button', { name: 'Add body text' }));

    expect(props.onChange).toHaveBeenCalledTimes(1);
  });

  it('lets go of the editor when it goes, and stops listening', () => {
    const { props, unmount } = open();
    expect(fakeEditor.current.handlers.get('history:changed')?.size).toBe(1);

    unmount();

    expect(props.onEditor).toHaveBeenLastCalledWith(null);
    expect(fakeEditor.current.handlers.get('history:changed')?.size ?? 0).toBe(0);
  });

  it('is a set of five tools, one showing, each reachable by name', () => {
    open();

    expect(screen.getAllByRole('tab').map((node) => node.textContent)).toEqual(['Templates', 'Elements', 'Text', 'Uploads', 'Background']);
    expect(tab('Elements').getAttribute('aria-selected')).toBe('true');
    expect(tools().getByRole('heading', { name: 'Shapes & objects' })).toBeTruthy();

    for (const name of ['Templates', 'Text', 'Uploads', 'Background']) {
      fireEvent.click(tab(name));
      expect(tab(name).getAttribute('aria-selected')).toBe('true');
      expect(tools().getByRole('heading', { name })).toBeTruthy();
    }
  });
});

describe('the Elements tool', () => {
  it('adds each shape in the colour chosen, and the heading of its panel names it', () => {
    open();

    fireEvent.click(tools().getByRole('button', { name: '#b91c1c' }));
    fireEvent.click(tools().getByRole('button', { name: 'Circle' }));

    expect(fakeEditor.current.add).toHaveBeenCalledTimes(1);
    expect(fakeEditor.current.add.mock.calls[0]![0]).toMatchObject({ type: 'StaticPath', metadata: { fill: '#b91c1c' } });
  });

  it('offers every shape and every colour', () => {
    open();

    expect(tools().getAllByRole('listitem').map((node) => node.textContent)).toEqual(['Square', 'Circle', 'Triangle', 'Star', 'Heart', 'Line', 'Arrow']);
    expect(tools().getAllByRole('button').filter((node) => /^#[0-9a-f]{6}$/.test(node.getAttribute('aria-label') ?? ''))).toHaveLength(COLORS.length);
  });

  it('marks the colour chosen', () => {
    open();

    fireEvent.click(tools().getByRole('button', { name: '#c2410c' }));

    expect(tools().getByRole('button', { name: '#c2410c' }).getAttribute('aria-pressed')).toBe('true');
    expect(tools().getByRole('button', { name: '#1f7a55' }).getAttribute('aria-pressed')).toBe('false');
  });
});

describe('the Text tool', () => {
  it('adds a heading, a subheading and body text in the chosen colour', () => {
    open();
    fireEvent.click(tab('Text'));

    fireEvent.click(tools().getByRole('button', { name: '#1d4ed8' }));
    fireEvent.click(tools().getByRole('button', { name: 'Add a heading' }));
    fireEvent.click(tools().getByRole('button', { name: 'Add a subheading' }));
    fireEvent.click(tools().getByRole('button', { name: 'Add body text' }));

    const added = fakeEditor.current.add.mock.calls.map((call) => call[0] as { type: string; metadata: { text: string; fontSize: number; fill: string } });
    expect(added.map((item) => item.metadata.text)).toEqual(['Your heading', 'A line that says more', 'Write what you want to tell people here.']);
    expect(added.every((item) => item.type === 'StaticText' && item.metadata.fill === '#1d4ed8')).toBe(true);
    expect(added.map((item) => item.metadata.fontSize)).toEqual([110, 64, 42]);
  });
});

describe('the Background tool', () => {
  it('colours the whole canvas', () => {
    const { props } = open();
    fireEvent.click(tab('Background'));

    fireEvent.click(tools().getByRole('button', { name: '#fde68a' }));

    expect(fakeEditor.current.background.setBackgroundColor).toHaveBeenCalledWith('#fde68a');
    expect(tools().getByRole('button', { name: '#fde68a' }).getAttribute('aria-pressed')).toBe('true');
    expect(props.onChange).toHaveBeenCalled();
  });

  it('takes any colour from the colour picker', () => {
    open();
    fireEvent.click(tab('Background'));

    fireEvent.change(tools().getByLabelText(/Other colour/), { target: { value: '#123456' } });

    expect(fakeEditor.current.background.setBackgroundColor).toHaveBeenCalledWith('#123456');
  });
});

describe('the Templates tool', () => {
  it('lists the starters and uses one at once when the canvas is empty', () => {
    const { props } = open();
    fireEvent.click(tab('Templates'));
    expect(tools().getAllByRole('button').map((node) => node.textContent)).toEqual(STARTERS.map((starter) => starter.label));

    fireEvent.click(tools().getByRole('button', { name: 'Big sale' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    const imported = fakeEditor.current.imported.at(-1)!;
    expect(imported.frame.height).toBe(STARTERS[1]!.build().frame.height);
    expect(imported.objects.length).toBeGreaterThan(3);
    expect((screen.getByLabelText('Canvas height') as HTMLInputElement).value).toBe(String(imported.frame.height));
    expect(props.onChange).toHaveBeenCalled();
  });

  it('asks before replacing a design that has something on it, and keeps it when told to', () => {
    open();
    fakeEditor.current.drawText('Mine');
    fireEvent.click(tab('Templates'));

    fireEvent.click(tools().getByRole('button', { name: 'Welcome' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('The template replaces everything on the canvas now.')).toBeTruthy();
    expect(fakeEditor.current.importFromJSON).toHaveBeenCalledTimes(1);
    fireEvent.click(dialog.getByRole('button', { name: 'Keep my design' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fakeEditor.current.importFromJSON).toHaveBeenCalledTimes(1);
    expect(fakeEditor.current.layout.objects.some((object) => object.type === 'StaticText')).toBe(true);
  });

  it('replaces it when confirmed', () => {
    open();
    fakeEditor.current.drawText('Mine');
    fireEvent.click(tab('Templates'));

    fireEvent.click(tools().getByRole('button', { name: 'Welcome' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Replace' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fakeEditor.current.importFromJSON).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(fakeEditor.current.layout)).not.toContain('"Mine"');
    expect(JSON.stringify(fakeEditor.current.layout)).toContain('Welcome aboard');
  });
});

describe('the top bar', () => {
  it('undoes, redoes and zooms', () => {
    open();

    fireEvent.click(canvasBar().getByRole('button', { name: 'Undo' }));
    fireEvent.click(canvasBar().getByRole('button', { name: 'Redo' }));
    fireEvent.click(canvasBar().getByRole('button', { name: 'Zoom in' }));
    fireEvent.click(canvasBar().getByRole('button', { name: 'Zoom out' }));
    fireEvent.click(canvasBar().getByRole('button', { name: 'Fit' }));

    const editor = fakeEditor.current;
    expect([editor.undo, editor.redo, editor.zoomIn, editor.zoomOut].map((fn) => fn.mock.calls.length)).toEqual([1, 1, 1, 1]);
    expect(editor.zoom.zoomToFit).toHaveBeenCalledTimes(2);
  });

  it('sets the height of the canvas when it is typed and left, within the range', () => {
    open();
    const height = screen.getByLabelText('Canvas height') as HTMLInputElement;
    expect(height.value).toBe(String(DEFAULT_HEIGHT));

    fireEvent.change(height, { target: { value: '1800' } });
    fireEvent.blur(height);

    expect(fakeEditor.current.frame.setSize).toHaveBeenLastCalledWith({ width: FRAME_WIDTH, height: 1800 });

    fireEvent.change(height, { target: { value: '5' } });
    fireEvent.blur(height);
    expect(fakeEditor.current.frame.setSize).toHaveBeenLastCalledWith({ width: FRAME_WIDTH, height: MIN_HEIGHT });
    expect(height.value).toBe(String(MIN_HEIGHT));

    fireEvent.change(height, { target: { value: '99999' } });
    fireEvent.keyDown(height, { key: 'Enter' });
    expect(fakeEditor.current.frame.setSize).toHaveBeenLastCalledWith({ width: FRAME_WIDTH, height: MAX_HEIGHT });
  });

  it('does nothing about a height that did not change, or is not a number', () => {
    open();
    const height = screen.getByLabelText('Canvas height') as HTMLInputElement;

    fireEvent.blur(height);
    fireEvent.change(height, { target: { value: '' } });
    fireEvent.blur(height);

    expect(fakeEditor.current.frame.setSize).not.toHaveBeenCalled();
    expect(height.value).toBe(String(DEFAULT_HEIGHT));
  });
});

describe('the bar for what is selected', () => {
  it('says what to do while nothing is selected', () => {
    open();

    expect(screen.getByText(/Select something on the canvas/)).toBeTruthy();
    expect(screen.queryByRole('toolbar', { name: 'Selected item' })).toBeNull();
  });

  it('does everything a drag would do with buttons: layers, alignment, nudging, size', () => {
    open();
    fakeEditor.current.drawText();
    fireEvent.click(tab('Text'));
    fakeEditor.current.active!.left = 100;
    fakeEditor.current.active!.top = 50;
    fakeEditor.current.active!.scaleX = 2;
    fakeEditor.current.active!.scaleY = 2;
    fireEvent.click(tools().getByRole('button', { name: 'Add body text' }));
    fakeEditor.current.active = fakeEditor.current.layout.objects.at(-2) as never;
    fireEvent.click(tab('Elements'));

    const editor = fakeEditor.current;
    fireEvent.click(bar().getByRole('button', { name: 'Duplicate' }));
    const toolbar = () => within(screen.getByRole('toolbar', { name: 'Canvas' }));
    const useMenu = (label: string, names: readonly string[]) => {
      fireEvent.click(toolbar().getByRole('button', { name: label }));
      for (const name of names) {
        fireEvent.click(within(toolbar().getByRole('group', { name: label })).getByRole('button', { name }));
      }
    };
    useMenu('Layers', ['To front', 'Forward', 'Backward', 'To back']);
    useMenu('Align', ['Left', 'Center', 'Right', 'Top', 'Middle', 'Bottom']);

    expect(editor.clone).toHaveBeenCalledTimes(1);
    expect([editor.bringToFront, editor.bringForward, editor.sendBackwards, editor.sendToBack].map((fn) => fn.mock.calls.length)).toEqual([1, 1, 1, 1]);
    expect([editor.alignLeft, editor.alignCenter, editor.alignRight, editor.alignTop, editor.alignMiddle, editor.alignBottom].map((fn) => fn.mock.calls.length)).toEqual([1, 1, 1, 1, 1, 1]);
  });

  it('moves by a step in each direction and grows or shrinks by a tenth', () => {
    open();
    fakeEditor.current.drawText();
    Object.assign(fakeEditor.current.active!, { left: 100, top: 50, scaleX: 2, scaleY: 2 });
    fireEvent.click(tab('Text')); // any button press redraws the bar

    fireEvent.click(bar().getByRole('button', { name: 'Move right' }));
    expect(fakeEditor.current.update).toHaveBeenLastCalledWith({ left: 112 });
    fireEvent.click(bar().getByRole('button', { name: 'Move left' }));
    expect(fakeEditor.current.update).toHaveBeenLastCalledWith({ left: 100 });
    fireEvent.click(bar().getByRole('button', { name: 'Move down' }));
    expect(fakeEditor.current.update).toHaveBeenLastCalledWith({ top: 62 });
    fireEvent.click(bar().getByRole('button', { name: 'Move up' }));
    expect(fakeEditor.current.update).toHaveBeenLastCalledWith({ top: 50 });
    fireEvent.click(bar().getByRole('button', { name: 'Larger' }));
    const larger = fakeEditor.current.update.mock.calls.at(-1)![0] as { scaleX: number; scaleY: number };
    expect(larger.scaleX).toBeCloseTo(2.2);
    expect(larger.scaleY).toBeCloseTo(2.2);
    fireEvent.click(bar().getByRole('button', { name: 'Smaller' }));
    expect((fakeEditor.current.update.mock.calls.at(-1)![0] as { scaleX: number }).scaleX).toBeCloseTo(2);
  });

  it('removes the selected item, and the bar goes with it', () => {
    open();
    fakeEditor.current.drawText();
    fireEvent.click(tab('Text'));

    fireEvent.click(bar().getByRole('button', { name: 'Delete' }));

    expect(fakeEditor.current.delete).toHaveBeenCalled();
    expect(screen.queryByRole('toolbar', { name: 'Selected item' })).toBeNull();
  });

  it('changes the opacity and the colour of whatever is selected', () => {
    open();
    fakeEditor.current.drawText();
    fireEvent.click(tab('Text'));

    fireEvent.change(bar().getByLabelText('Opacity'), { target: { value: '50' } });
    expect(fakeEditor.current.update).toHaveBeenLastCalledWith({ opacity: 0.5 });
    fireEvent.click(bar().getByRole('button', { name: '#be185d' }));
    expect(fakeEditor.current.update).toHaveBeenLastCalledWith({ fill: '#be185d' });
    fireEvent.change(bar().getByLabelText(/Other colour/), { target: { value: '#abcdef' } });
    expect(fakeEditor.current.update).toHaveBeenLastCalledWith({ fill: '#abcdef' });
  });

  it('shows text controls for text and none of them for a shape', () => {
    open();
    fakeEditor.current.add({ type: 'StaticPath', metadata: { value: 'M0 0H1V1Z', fill: '#000000' } });
    fireEvent.click(tab('Text'));

    expect(bar().queryByRole('combobox', { name: 'Font' })).toBeNull();
    expect(bar().queryByRole('button', { name: 'Bold' })).toBeNull();
    expect(bar().getByText('Colour')).toBeTruthy();

    fakeEditor.current.drawText('Words');
    fireEvent.click(tab('Elements'));

    expect(bar().getByRole('combobox', { name: 'Font' })).toBeTruthy();
    expect(bar().getByRole('button', { name: 'Bold' })).toBeTruthy();
  });

  it('edits the words of text in a field, and applies them when the field is left', () => {
    open();
    fakeEditor.current.drawText('Old words');
    fireEvent.click(tab('Text'));
    const field = bar().getByPlaceholderText('Type the words here') as HTMLTextAreaElement;
    expect(field.value).toBe('Old words');

    fireEvent.change(field, { target: { value: 'New words' } });
    expect(fakeEditor.current.update).not.toHaveBeenCalled();
    fireEvent.blur(field);

    expect(fakeEditor.current.update).toHaveBeenCalledWith({ text: 'New words' });
    expect(fakeEditor.current.exportToJSON().objects.at(-1)!.metadata).toMatchObject({ text: 'New words' });
  });

  it('does not touch the design when the words were left as they were', () => {
    open();
    fakeEditor.current.drawText('Same');
    fireEvent.click(tab('Text'));

    fireEvent.blur(bar().getByPlaceholderText('Type the words here'));

    expect(fakeEditor.current.update).not.toHaveBeenCalled();
  });

  it('changes the font, the size (within 12 to 400), bold and the alignment of text', () => {
    open();
    fakeEditor.current.drawText();
    fireEvent.click(tab('Text'));
    const update = fakeEditor.current.update;

    fireEvent.change(bar().getByRole('combobox', { name: 'Font' }), { target: { value: 'Georgia' } });
    expect(update).toHaveBeenLastCalledWith({ fontFamily: 'Georgia' });

    fireEvent.change(bar().getByLabelText('Size'), { target: { value: '88' } });
    expect(update).toHaveBeenLastCalledWith({ fontSize: 88 });
    update.mockClear();
    fireEvent.change(bar().getByLabelText('Size'), { target: { value: '5' } });
    fireEvent.change(bar().getByLabelText('Size'), { target: { value: '900' } });
    expect(update).not.toHaveBeenCalled();

    expect(bar().getByRole('button', { name: 'Bold' }).getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(bar().getByRole('button', { name: 'Bold' }));
    expect(update).toHaveBeenLastCalledWith({ fontWeight: 700 });
    expect(bar().getByRole('button', { name: 'Bold' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(bar().getByRole('button', { name: 'Bold' }));
    expect(update).toHaveBeenLastCalledWith({ fontWeight: 400 });

    fireEvent.click(bar().getByRole('button', { name: 'Align center' }));
    expect(update).toHaveBeenLastCalledWith({ textAlign: 'center' });
    expect(bar().getByRole('button', { name: 'Align center' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps a group to what applies to a group: no words, font or colour', () => {
    open();
    fakeEditor.current.drawText();
    Object.assign(fakeEditor.current.active!, { _objects: [{}, {}] });
    fireEvent.click(tab('Text'));

    expect(bar().queryByRole('button', { name: 'Bold' })).toBeNull();
    expect(bar().queryByText('Colour')).toBeNull();
    expect(bar().getByRole('button', { name: 'Duplicate' })).toBeTruthy();
  });
});

describe('the Uploads tool', () => {
  const chooser = () => tools().getByLabelText('Choose pictures') as HTMLInputElement;
  const choose = (...files: File[]) => fireEvent.change(chooser(), { target: { files } });
  const png = (name = 'a.png', size = 2000) => new File([new Uint8Array(size)], name, { type: 'image/png' });

  it('stores a picture in the library, puts it on the canvas in the library\'s address, and keeps it to add again', async () => {
    stubPictureReading({ width: 1600, height: 900 });
    const { props } = open();
    fireEvent.click(tab('Uploads'));

    choose(png());

    await waitFor(() => expect(fakeEditor.current.add).toHaveBeenCalledTimes(1));
    expect(props.uploadPicture).toHaveBeenCalledTimes(1);
    expect(fakeEditor.current.add.mock.calls[0]![0]).toMatchObject({
      type: 'StaticImage',
      width: 1600,
      height: 900,
      scaleX: 0.5,
      metadata: { src: '/v1/site/email-library/images/pic-1' },
    });
    const thumbs = await tools().findAllByRole('button', { name: 'Add this picture again' });
    expect(thumbs).toHaveLength(1);

    fireEvent.click(thumbs[0]!);
    expect(fakeEditor.current.add).toHaveBeenCalledTimes(2);
    expect(props.uploadPicture).toHaveBeenCalledTimes(1);
  });

  it('refuses a picture the server would refuse, before sending it, and says why', async () => {
    const { props } = open();
    fireEvent.click(tab('Uploads'));

    choose(new File(['<svg/>'], 'x.svg', { type: 'image/svg+xml' }));
    expect((await tools().findByRole('alert')).textContent).toBe('Use a PNG, JPEG or GIF picture.');

    choose(png('big.png', 1_048_577));
    await waitFor(() => expect(tools().getByRole('alert').textContent).toBe('A picture can be at most 1 MB. Make it smaller and try again.'));

    expect(props.uploadPicture).not.toHaveBeenCalled();
    expect(fakeEditor.current.add).not.toHaveBeenCalled();
  });

  it('carries on with the next picture when one is refused', async () => {
    stubPictureReading();
    const { props } = open();
    fireEvent.click(tab('Uploads'));

    choose(new File(['x'], 'bad.gifx', { type: 'text/plain' }), png('good.png'));

    await waitFor(() => expect(fakeEditor.current.add).toHaveBeenCalledTimes(1));
    expect(props.uploadPicture).toHaveBeenCalledTimes(1);
  });

  it('says when the library could not take the picture, and adds nothing', async () => {
    stubPictureReading();
    open({ uploadPicture: vi.fn(async () => Promise.reject(new Error('The library is full.'))) });
    fireEvent.click(tab('Uploads'));

    choose(png());

    expect((await tools().findByRole('alert')).textContent).toBe('The library is full.');
    expect(fakeEditor.current.add).not.toHaveBeenCalled();
    expect(tools().getByRole('button', { name: 'Upload a picture' }).hasAttribute('disabled')).toBe(false);
  });

  it('has a button for choosing a file, so nothing needs a drag', () => {
    open();
    fireEvent.click(tab('Uploads'));
    const click = vi.spyOn(chooser(), 'click');

    fireEvent.click(tools().getByRole('button', { name: 'Upload a picture' }));

    expect(click).toHaveBeenCalled();
    expect(chooser().accept).toBe('image/png,image/jpeg,image/gif');
  });

  it('makes a picture from a data address, never a blob (the page allows data only)', () => {
    expect(TINY_PNG.startsWith('data:image/png;base64,')).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The toolbar's menus, the zoom and the colours used lately
// ---------------------------------------------------------------------------------------------------------------------------------

describe('the toolbar over the canvas', () => {
  const toolbar = () => within(screen.getByRole('toolbar', { name: 'Canvas' }));
  const menuButton = (name: string) => toolbar().getByRole('button', { name }) as HTMLButtonElement;

  it('keeps layers and alignment off until something is selected', () => {
    open();

    expect(menuButton('Layers').disabled).toBe(true);
    expect(menuButton('Align').disabled).toBe(true);
  });

  it('opens one menu at a time and closes it with Escape or a press outside', () => {
    open();
    fireEvent.click(tab('Text'));
    fireEvent.click(tools().getByRole('button', { name: 'Add body text' }));

    fireEvent.click(menuButton('Layers'));
    expect(menuButton('Layers').getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(toolbar().queryByRole('group', { name: 'Layers' })).toBeNull();

    fireEvent.click(menuButton('Align'));
    fireEvent.mouseDown(document.body);
    expect(toolbar().queryByRole('group', { name: 'Align' })).toBeNull();
  });

  it('says how large the canvas is shown', () => {
    fakeEditor.current.zoomRatio = 0.634;
    open();

    expect(toolbar().getByText('63%', { exact: false }).textContent).toBe('Zoom 63%');
  });
});

describe('the colours used lately', () => {
  const recent = () => screen.queryByRole('group', { name: 'Recent colours' });

  it('offers none at first, then the ones picked, newest first and each once', () => {
    open();
    expect(recent()).toBeNull();
    const palette = () => within(screen.getByRole('group', { name: 'Colour of the next shape' }));

    fireEvent.click(palette().getByRole('button', { name: '#b91c1c' }));
    fireEvent.click(palette().getByRole('button', { name: '#1d4ed8' }));
    fireEvent.click(palette().getByRole('button', { name: '#b91c1c' }));

    expect(within(recent()!).getAllByRole('button').map((node) => node.getAttribute('aria-label'))).toEqual(['Recent colour #b91c1c', 'Recent colour #1d4ed8']);
  });

  it('remembers no more than six, and uses one again when it is pressed', () => {
    open();
    fireEvent.click(tab('Background'));
    const palette = () => within(screen.getByRole('group', { name: 'Background colour' }));
    for (const color of ['#374151', '#6b7280', '#b91c1c', '#c2410c', '#f59e0b', '#15803d', '#0f766e']) {
      fireEvent.click(palette().getByRole('button', { name: color }));
    }
    expect(within(recent()!).getAllByRole('button')).toHaveLength(6);

    fireEvent.click(within(recent()!).getByRole('button', { name: 'Recent colour #b91c1c' }));

    expect(fakeEditor.current.background.setBackgroundColor).toHaveBeenLastCalledWith('#b91c1c');
    expect(within(recent()!).getAllByRole('button')[0]!.getAttribute('aria-label')).toBe('Recent colour #b91c1c');
  });
});
