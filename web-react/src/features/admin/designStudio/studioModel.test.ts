import { describe, expect, it } from 'vitest';
import { IMAGE_TYPES, MAX_IMAGE_BYTES } from '@/features/content/richText/emailImages';
import { readRepositoryFile } from '@/test/repo';
import type { Layout } from './sdk';
import {
  blankLayout,
  clampHeight,
  COLORS,
  DEFAULT_HEIGHT,
  FONTS,
  FRAME_WIDTH,
  hasContent,
  MAX_HEIGHT,
  MIN_HEIGHT,
  pictureFileProblem,
  pictureItem,
  shapeItem,
  SHAPES,
  STARTERS,
  TEXT_PRESETS,
  textItem,
  withRelativePictureAddresses,
} from './studioModel';

describe('the size of the canvas', () => {
  it('is twice the widest picture an email shows, so the picture is sharp, and one file the server accepts', () => {
    const renderer = readRepositoryFile('src/Platform.Email/Services/EmailRenderer.cs');
    const widest = Number(/"large" => (\d+)/.exec(renderer)![1]);

    expect(FRAME_WIDTH).toBe(widest * 2);
    expect(MIN_HEIGHT).toBeLessThan(DEFAULT_HEIGHT);
    expect(DEFAULT_HEIGHT).toBeLessThan(MAX_HEIGHT);
  });

  it('brings a typed height into range, and keeps the old one for something that is not a number', () => {
    expect(clampHeight(1234.4, 900)).toBe(1234);
    expect(clampHeight(10, 900)).toBe(MIN_HEIGHT);
    expect(clampHeight(99999, 900)).toBe(MAX_HEIGHT);
    expect(clampHeight(Number.NaN, 900)).toBe(900);
    expect(clampHeight(Number.POSITIVE_INFINITY, 900)).toBe(900);
  });
});

describe('what the toolbars offer', () => {
  it('has a swatch rule in the stylesheet for every colour (the page allows no inline style)', () => {
    const css = readRepositoryFile('web-react/src/styles/app.css');
    for (const color of COLORS) {
      expect(css, color).toContain(`.swatch[data-swatch="${color}"]`);
    }
    expect(new Set(COLORS).size).toBe(COLORS.length);
    expect(COLORS.every((color) => /^#[0-9a-f]{6}$/.test(color))).toBe(true);
  });

  it('has a starter card picture in the stylesheet for every starter', () => {
    const css = readRepositoryFile('web-react/src/styles/app.css');
    for (const starter of STARTERS) {
      expect(css, starter.id).toContain(`.studio-starter[data-starter="${starter.id}"]`);
    }
  });

  it('has fonts every device has, shapes with an id and a path each, and three text presets', () => {
    expect(FONTS.length).toBeGreaterThan(3);
    expect(new Set(SHAPES.map((shape) => shape.id)).size).toBe(SHAPES.length);
    expect(SHAPES.every((shape) => /^M[\d .ACHLMVZa-z-]+Z$/.test(shape.path))).toBe(true);
    expect(TEXT_PRESETS.map((preset) => preset.id)).toEqual(['heading', 'subheading', 'body']);
    expect(TEXT_PRESETS[0]!.fontSize).toBeGreaterThan(TEXT_PRESETS[1]!.fontSize);
    expect(TEXT_PRESETS[1]!.fontSize).toBeGreaterThan(TEXT_PRESETS[2]!.fontSize);
  });
});

describe('what is added to the canvas', () => {
  it('is text in the preset size and the chosen colour, as wide as the canvas allows', () => {
    const item = textItem(TEXT_PRESETS[0]!, '#b91c1c');

    expect(item.type).toBe('StaticText');
    expect(item.metadata).toMatchObject({ text: 'Your heading', fontSize: 110, fontWeight: 700, fill: '#b91c1c', fontFamily: 'Arial' });
    expect(item.width).toBeLessThan(FRAME_WIDTH);
    expect(textItem(TEXT_PRESETS[2]!).metadata).toMatchObject({ fontWeight: 400, fill: '#1a1d21' });
  });

  it('is a shape scaled to its width in the chosen colour; a line is thin', () => {
    const circle = shapeItem(SHAPES.find((shape) => shape.id === 'circle')!, '#1f7a55');
    const line = shapeItem(SHAPES.find((shape) => shape.id === 'line')!, '#000000');

    expect(circle).toMatchObject({ type: 'StaticPath', scaleX: 1.8, scaleY: 1.8, metadata: { fill: '#1f7a55' } });
    expect(line.height).toBe(8);
    expect((line.scaleX as number) * 600).toBeCloseTo(700);
  });

  it('is a picture no wider than the limit, with its proportions kept', () => {
    expect(pictureItem('/v1/x', { width: 400, height: 200 })).toMatchObject({ type: 'StaticImage', scaleX: 1, scaleY: 1, metadata: { src: '/v1/x' } });
    const wide = pictureItem('/v1/x', { width: 1600, height: 800 });
    expect(wide.scaleX).toBe(0.5);
    expect(wide.scaleY).toBe(0.5);
  });
});

describe('the pictures a design may hold', () => {
  it('refuse what the server refuses', () => {
    expect(pictureFileProblem({ type: 'image/png', size: 100 })).toBeNull();
    for (const type of IMAGE_TYPES) {
      expect(pictureFileProblem({ type, size: MAX_IMAGE_BYTES })).toBeNull();
    }
    expect(pictureFileProblem({ type: 'image/svg+xml', size: 100 })).toBe('Use a PNG, JPEG or GIF picture.');
    expect(pictureFileProblem({ type: 'image/webp', size: 100 })).toBe('Use a PNG, JPEG or GIF picture.');
    expect(pictureFileProblem({ type: 'image/png', size: 0 })).toBe('That file is empty.');
    expect(pictureFileProblem({ type: 'image/png', size: MAX_IMAGE_BYTES + 1 })).toBe('A picture can be at most 1 MB. Make it smaller and try again.');
  });
});

describe('a blank canvas and the starter designs', () => {
  it('is the library\'s own background and nothing else', () => {
    const blank = blankLayout();

    expect(blank.frame).toEqual({ width: FRAME_WIDTH, height: DEFAULT_HEIGHT });
    expect(blank.objects.map((object) => object.type)).toEqual(['Background']);
    expect(blank.background).toEqual({ type: 'color', value: '#ffffff' });
    expect(hasContent(blank)).toBe(false);
    expect(blankLayout(900, '#fde68a').objects[0]).toMatchObject({ height: 900, metadata: { fill: '#fde68a' } });
  });

  it('knows whether anything is drawn', () => {
    const layout = blankLayout();
    layout.objects.push({ type: 'StaticText' });

    expect(hasContent(layout)).toBe(true);
    expect(hasContent(null)).toBe(false);
    expect(hasContent(undefined)).toBe(false);
  });

  it.each(STARTERS.map((starter) => [starter.id, starter] as const))('the %s starter is a whole layout that fits inside the canvas', (_id, starter) => {
    const layout = starter.build();

    expect(layout.frame.width).toBe(FRAME_WIDTH);
    expect(layout.frame.height).toBeGreaterThanOrEqual(MIN_HEIGHT);
    expect(layout.frame.height).toBeLessThanOrEqual(MAX_HEIGHT);
    expect(layout.objects[0]).toMatchObject({ type: 'Background', width: FRAME_WIDTH, height: layout.frame.height });
    expect(hasContent(layout)).toBe(true);
    expect(layout.background.type).toBe('color');
    for (const object of layout.objects.slice(1)) {
      expect(['StaticText', 'StaticPath']).toContain(object.type);
      const left = object.left as number;
      const top = object.top as number;
      const width = (object.width as number) * ((object.scaleX as number) ?? 1);
      const height = (object.height as number) * ((object.scaleY as number) ?? 1);
      expect(left).toBeGreaterThanOrEqual(0);
      expect(top).toBeGreaterThanOrEqual(0);
      expect(left + width).toBeLessThanOrEqual(FRAME_WIDTH + 1);
      expect(top + height).toBeLessThanOrEqual(layout.frame.height + 1);
    }
  });

  it('builds a new layout every time, so one use never changes the next', () => {
    const first = STARTERS[0]!.build();
    first.objects.pop();

    expect(STARTERS[0]!.build().objects.length).toBe(first.objects.length + 1);
  });

  it('has four starters with their own names', () => {
    expect(STARTERS.map((starter) => starter.label)).toEqual(['Welcome', 'Big sale', 'Announcement', 'Newsletter']);
  });
});

describe('picture addresses in a layout', () => {
  const layout = (src: unknown, inner?: unknown): Layout => ({
    objects: [
      { type: 'StaticImage', metadata: { src } },
      { type: 'StaticVector', src, objects: [{ type: 'StaticImage', metadata: { src: inner ?? src } }] },
    ],
    background: { type: 'color', value: '#fff' },
    frame: { width: 1, height: 1 },
  });

  it('are written as paths when they are this site\'s, wherever they are in the layout', () => {
    const fixed = withRelativePictureAddresses(layout('http://localhost:5090/v1/site/email-library/images/abc'), 'http://localhost:5090');

    expect(JSON.stringify(fixed)).not.toContain('localhost');
    expect(fixed.objects[0]!.metadata).toEqual({ src: '/v1/site/email-library/images/abc' });
    expect((fixed.objects[1]!.objects as Layout['objects'])[0]!.metadata).toEqual({ src: '/v1/site/email-library/images/abc' });
  });

  it('are left alone when they are another site\'s, already paths, or a look-alike of this one', () => {
    for (const src of ['https://other.example/v1/x', '/v1/x', 'http://localhost:5090.evil.example/v1/x', 'data:image/png;base64,AAAA']) {
      expect(withRelativePictureAddresses(layout(src), 'http://localhost:5090')).toEqual(layout(src));
    }
  });

  it('never change what they were given', () => {
    const original = layout('http://localhost:5090/v1/x');
    const copy = JSON.parse(JSON.stringify(original)) as Layout;

    withRelativePictureAddresses(original, 'http://localhost:5090');

    expect(original).toEqual(copy);
  });

  it('leave the words and colours of the design as they are, even when they look like an address', () => {
    const drawn: Layout = {
      objects: [{ type: 'StaticText', metadata: { text: 'http://localhost:5090/v1/x', fill: '#fff' } }],
      background: { type: 'color', value: '#fff' },
      frame: { width: 1, height: 1 },
    };

    expect(withRelativePictureAddresses(drawn, 'http://localhost:5090').objects[0]!.metadata).toEqual({ text: 'http://localhost:5090/v1/x', fill: '#fff' });
  });
});
