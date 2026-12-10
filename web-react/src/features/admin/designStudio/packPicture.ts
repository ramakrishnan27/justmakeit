// Turns what the canvas exported into the one picture an email carries. The server takes a PNG, a JPEG or a GIF of at most 1 MB, so a
// design that is too heavy as a PNG (a photograph does that) is tried as a JPEG, and then smaller, before the person is told to
// simplify it. Only the browser's own canvas and image are used, and only from a `data:` address, which the page's policy allows.

import { MAX_IMAGE_BYTES } from '@/features/content/richText/emailImages';

/** JPEG qualities to try, best first, and the widths (as a share of the full one) to fall back to. */
const QUALITIES = [0.92, 0.82, 0.72] as const;
const SHRINKS = [1, 0.8, 0.6] as const;

export interface PackedPicture {
  file: File;
  /** The type the file is, which is what the server will find in its bytes. */
  type: 'image/png' | 'image/jpeg';
}

/** The size in bytes of what a `data:` address holds. */
export function dataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',');
  const body = comma < 0 ? '' : dataUrl.slice(comma + 1);
  const padding = body.endsWith('==') ? 2 : body.endsWith('=') ? 1 : 0;
  return Math.floor((body.length * 3) / 4) - padding;
}

function bytesOf(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',');
  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function load(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('The picture could not be read.'));
    image.src = dataUrl;
  });
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * The picture as a file within the limit: the PNG as it is when it fits, otherwise a JPEG (the canvas is white or coloured, never
 * see-through, so nothing is lost), smaller step by step. Null when even the smallest does not fit.
 */
export async function packPicture(png: string, name: string, limit: number = MAX_IMAGE_BYTES): Promise<PackedPicture | null> {
  if (dataUrlBytes(png) <= limit) {
    return { file: new File([bytesOf(png) as BlobPart], `${name}.png`, { type: 'image/png' }), type: 'image/png' };
  }

  const image = await load(png);
  for (const shrink of SHRINKS) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * shrink));
    canvas.height = Math.max(1, Math.round(image.height * shrink));
    const context = canvas.getContext('2d');
    if (!context) {
      return null;
    }
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of QUALITIES) {
      const blob = await toBlob(canvas, 'image/jpeg', quality);
      if (blob && blob.size <= limit) {
        return { file: new File([blob], `${name}.jpg`, { type: 'image/jpeg' }), type: 'image/jpeg' };
      }
    }
  }

  return null;
}

/** A name for the file from the design's name: letters and digits only. */
export function pictureFileName(designName: string): string {
  const slug = designName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug.length > 0 ? slug.slice(0, 60) : 'design';
}
