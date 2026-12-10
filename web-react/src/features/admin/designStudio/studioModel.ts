// What the design studio offers and how a design is measured. Plain TypeScript, no React and no canvas library, so every rule here
// is tested without drawing anything.

import { IMAGE_TYPES, MAX_IMAGE_BYTES } from '@/features/content/richText/emailImages';
import type { Layout, LayoutObject } from './sdk';

/**
 * An email shows a picture at most 552 pixels wide (the server's "large"); the canvas is twice that, so the picture is sharp on a
 * screen with a high pixel density and is still one file of the size the server accepts.
 */
export const FRAME_WIDTH = 1104;
export const DEFAULT_HEIGHT = 1500;
export const MIN_HEIGHT = 400;
export const MAX_HEIGHT = 3000;

export const FONTS = ['Arial', 'Georgia', 'Verdana', 'Trebuchet MS', 'Tahoma', 'Times New Roman', 'Courier New', 'Impact'] as const;

/** Colours the swatches offer (a person may also choose any other with the colour picker). */
export const COLORS = [
  '#1a1d21', '#ffffff', '#374151', '#6b7280', '#1f7a55', '#15803d', '#0f766e', '#1d4ed8',
  '#7e22ce', '#be185d', '#b91c1c', '#c2410c', '#f59e0b', '#fde68a', '#fbfaf6', '#dbeafe',
] as const;

export type ShapeId = 'square' | 'circle' | 'triangle' | 'star' | 'heart' | 'line' | 'arrow';

export interface Shape {
  id: ShapeId;
  label: string;
  /** An SVG path in a box of 200 by 200 (a line is a thin bar). */
  path: string;
  /** How wide it is when added, in canvas pixels. */
  width: number;
}

export const SHAPES: readonly Shape[] = [
  { id: 'square', label: 'Square', path: 'M0 0H200V200H0Z', width: 360 },
  { id: 'circle', label: 'Circle', path: 'M100 0A100 100 0 1 1 99.9 0Z', width: 360 },
  { id: 'triangle', label: 'Triangle', path: 'M100 0L200 200H0Z', width: 360 },
  { id: 'star', label: 'Star', path: 'M100 0L124 70H200L138 114L162 188L100 142L38 188L62 114L0 70H76Z', width: 360 },
  { id: 'heart', label: 'Heart', path: 'M100 190C20 130 0 90 0 55C0 20 28 0 55 0C77 0 92 12 100 28C108 12 123 0 145 0C172 0 200 20 200 55C200 90 180 130 100 190Z', width: 360 },
  { id: 'line', label: 'Line', path: 'M0 0H600V8H0Z', width: 700 },
  { id: 'arrow', label: 'Arrow', path: 'M0 70H120V20L200 100L120 180V130H0Z', width: 360 },
];

export type TextPresetId = 'heading' | 'subheading' | 'body';

export interface TextPreset {
  id: TextPresetId;
  label: string;
  text: string;
  fontSize: number;
  bold: boolean;
}

export const TEXT_PRESETS: readonly TextPreset[] = [
  { id: 'heading', label: 'Add a heading', text: 'Your heading', fontSize: 110, bold: true },
  { id: 'subheading', label: 'Add a subheading', text: 'A line that says more', fontSize: 64, bold: true },
  { id: 'body', label: 'Add body text', text: 'Write what you want to tell people here.', fontSize: 42, bold: false },
];

/** An item for the canvas library's `add`: text, in the colour and size the preset names. */
export function textItem(preset: TextPreset, fill = '#1a1d21'): LayoutObject {
  return {
    type: 'StaticText',
    width: Math.min(900, FRAME_WIDTH - 120),
    metadata: {
      text: preset.text,
      fontSize: preset.fontSize,
      fontFamily: 'Arial',
      fontWeight: preset.bold ? 700 : 400,
      textAlign: 'center',
      fill,
    },
  };
}

/** An item for `add`: a shape in a colour. */
export function shapeItem(shape: Shape, fill: string): LayoutObject {
  return {
    type: 'StaticPath',
    width: 200,
    height: shape.id === 'line' ? 8 : 200,
    scaleX: shape.width / (shape.id === 'line' ? 600 : 200),
    scaleY: shape.width / (shape.id === 'line' ? 600 : 200),
    metadata: { value: shape.path, fill },
  };
}

/** An item for `add`: a picture of the library the design keeps, shown from `src` at most `maxWidth` wide. */
export function pictureItem(src: string, size: { width: number; height: number }, maxWidth = 800): LayoutObject {
  const scale = size.width > maxWidth ? maxWidth / size.width : 1;
  return { type: 'StaticImage', width: size.width, height: size.height, scaleX: scale, scaleY: scale, metadata: { src } };
}

/** A canvas with nothing on it. The first object is the library's own "Background" (the frame's colour). */
export function blankLayout(height = DEFAULT_HEIGHT, color = '#ffffff'): Layout {
  return {
    name: 'Untitled design',
    objects: [
      {
        id: 'background',
        name: 'Initial Frame',
        type: 'Background',
        left: 0,
        top: 0,
        width: FRAME_WIDTH,
        height,
        angle: 0,
        opacity: 1,
        originX: 'left',
        originY: 'top',
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        skewX: 0,
        skewY: 0,
        visible: true,
        stroke: null,
        strokeWidth: 0,
        metadata: { fill: color },
      },
    ],
    background: { type: 'color', value: color },
    frame: { width: FRAME_WIDTH, height },
    metadata: { animated: false },
  };
}

/** Whether anything but the frame's own background is on the canvas. */
export function hasContent(layout: Layout | null | undefined): boolean {
  return !!layout && layout.objects.some((object) => object.type !== 'Background');
}

/** The height a person typed, brought into the range the studio allows. Not a number gives the current one back. */
export function clampHeight(value: number, current: number): number {
  if (!Number.isFinite(value)) {
    return current;
  }
  return Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(value)));
}

/** Why this picture file cannot go on the canvas, or null when it can. A design keeps its pictures as the email library does. */
export function pictureFileProblem(file: { type: string; size: number }): string | null {
  if (!(IMAGE_TYPES as readonly string[]).includes(file.type)) {
    return 'Use a PNG, JPEG or GIF picture.';
  }
  if (file.size === 0) {
    return 'That file is empty.';
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return 'A picture can be at most 1 MB. Make it smaller and try again.';
  }
  return null;
}

/** Names of the starter designs, in the order the Templates tab lists them. */
export type StarterId = 'welcome' | 'sale' | 'announcement' | 'newsletter';

interface Piece {
  type: 'text' | 'shape';
  left: number;
  top: number;
  width: number;
  height?: number;
  text?: string;
  fontSize?: number;
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
  fill: string;
  shape?: ShapeId;
}

const textPiece = (text: string, top: number, fontSize: number, fill: string, bold = false, extra: Partial<Piece> = {}): Piece => ({
  type: 'text', left: 72, top, width: FRAME_WIDTH - 144, text, fontSize, bold, align: 'center', fill, ...extra,
});

const rectPiece = (left: number, top: number, width: number, height: number, fill: string): Piece => ({
  type: 'shape', left, top, width, height, fill, shape: 'square',
});

function toObject(piece: Piece): LayoutObject {
  const base = {
    angle: 0, stroke: '#ffffff', strokeWidth: 0, opacity: 1, originX: 'left', originY: 'top',
    flipX: false, flipY: false, skewX: 0, skewY: 0, visible: true, left: piece.left, top: piece.top,
  };
  if (piece.type === 'text') {
    return {
      ...base,
      type: 'StaticText',
      width: piece.width,
      height: (piece.fontSize ?? 40) * 1.2,
      scaleX: 1,
      scaleY: 1,
      metadata: {
        text: piece.text ?? '',
        fontSize: piece.fontSize ?? 40,
        fontFamily: 'Arial',
        fontWeight: piece.bold ? 700 : 400,
        textAlign: piece.align ?? 'center',
        fill: piece.fill,
      },
    };
  }
  const shape = SHAPES.find((candidate) => candidate.id === (piece.shape ?? 'square')) ?? SHAPES[0]!;
  return {
    ...base,
    type: 'StaticPath',
    width: 200,
    height: 200,
    scaleX: piece.width / 200,
    scaleY: (piece.height ?? piece.width) / 200,
    metadata: { value: shape.path, fill: piece.fill },
  };
}

function starter(height: number, color: string, pieces: Piece[]): Layout {
  const layout = blankLayout(height, color);
  layout.objects.push(...pieces.map(toObject));
  return layout;
}

export interface StarterDesign {
  id: StarterId;
  label: string;
  /** The colours of the little picture on its card. */
  swatch: readonly [string, string];
  build: () => Layout;
}

/** Four ready layouts, in the page's own green and cream. Text is meant to be replaced. */
export const STARTERS: readonly StarterDesign[] = [
  {
    id: 'welcome',
    label: 'Welcome',
    swatch: ['#1f7a55', '#fbfaf6'],
    build: () =>
      starter(1300, '#fbfaf6', [
        rectPiece(0, 0, FRAME_WIDTH, 520, '#1f7a55'),
        textPiece('Welcome aboard', 150, 120, '#ffffff', true),
        textPiece('We are glad you are here', 330, 56, '#fde68a'),
        textPiece('Here is what to expect', 640, 72, '#1a1d21', true),
        textPiece('One short email a week with ideas you can use. No noise, and you can leave whenever you like.', 780, 46, '#374151', false, { left: 140, width: FRAME_WIDTH - 280 }),
        rectPiece(380, 1030, 344, 110, '#1f7a55'),
        textPiece('Get started', 1056, 52, '#ffffff', true, { left: 380, width: 344 }),
      ]),
  },
  {
    id: 'sale',
    label: 'Big sale',
    swatch: ['#b91c1c', '#fde68a'],
    build: () =>
      starter(1400, '#fde68a', [
        rectPiece(0, 0, FRAME_WIDTH, 300, '#b91c1c'),
        textPiece('SUMMER SALE', 90, 130, '#ffffff', true),
        textPiece('Up to', 420, 64, '#1a1d21'),
        textPiece('50% OFF', 500, 260, '#b91c1c', true),
        textPiece('On everything in the shop, this weekend only.', 850, 54, '#1a1d21', false, { left: 140, width: FRAME_WIDTH - 280 }),
        rectPiece(330, 1080, 444, 120, '#1a1d21'),
        textPiece('Shop now', 1108, 60, '#ffffff', true, { left: 330, width: 444 }),
      ]),
  },
  {
    id: 'announcement',
    label: 'Announcement',
    swatch: ['#1d4ed8', '#dbeafe'],
    build: () =>
      starter(1200, '#dbeafe', [
        rectPiece(112, 150, FRAME_WIDTH - 224, 900, '#ffffff'),
        textPiece('Big news', 240, 130, '#1d4ed8', true),
        rectPiece(452, 420, 200, 10, '#1d4ed8'),
        textPiece('We have something to share', 500, 62, '#1a1d21', true, { left: 180, width: FRAME_WIDTH - 360 }),
        textPiece('Tell people what is new, why it matters and what they can do next, in a few short lines.', 680, 44, '#374151', false, { left: 180, width: FRAME_WIDTH - 360 }),
      ]),
  },
  {
    id: 'newsletter',
    label: 'Newsletter',
    swatch: ['#1a1d21', '#ffffff'],
    build: () =>
      starter(1500, '#ffffff', [
        rectPiece(0, 0, FRAME_WIDTH, 200, '#1a1d21'),
        textPiece('The Weekly', 56, 100, '#ffffff', true),
        textPiece('This week', 290, 56, '#1f7a55', true, { align: 'left', left: 90, width: 600 }),
        textPiece('The main story goes here', 380, 78, '#1a1d21', true, { align: 'left', left: 90, width: FRAME_WIDTH - 180 }),
        textPiece('A few sentences that draw people in and make them want to read more.', 560, 42, '#374151', false, { align: 'left', left: 90, width: FRAME_WIDTH - 180 }),
        rectPiece(90, 800, FRAME_WIDTH - 180, 6, '#e5e7eb'),
        textPiece('Also in this issue', 860, 56, '#1f7a55', true, { align: 'left', left: 90, width: 700 }),
        textPiece('A second story, a link people may like, a tip for the week.', 960, 42, '#374151', false, { align: 'left', left: 90, width: FRAME_WIDTH - 180 }),
      ]),
  },
];

/**
 * The canvas library writes a picture's address in full (`http://host/v1/…`). Kept like that, a design saved on one address would
 * look for its pictures at that address for ever, so a layout is saved and opened with the addresses of this site written as paths.
 * Nested groups are followed. Anything that is not a plain string address of this origin is left as it is. Never changes its argument.
 */
export function withRelativePictureAddresses(layout: Layout, origin: string): Layout {
  const prefix = `${origin}/`;
  const fix = (value: unknown): unknown => {
    if (typeof value === 'string') {
      return value.startsWith(prefix) ? value.slice(origin.length) : value;
    }
    if (Array.isArray(value)) {
      return value.map(fix);
    }
    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([key, inner]) => [key, key === 'src' || key === 'objects' || key === 'metadata' ? fix(inner) : inner]),
      );
    }
    return value;
  };
  return fix(layout) as Layout;
}
