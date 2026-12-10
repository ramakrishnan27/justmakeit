import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_IMAGE_BYTES } from '@/features/content/richText/emailImages';
import { dataUrlBytes, packPicture, pictureFileName } from './packPicture';

/** A `data:` address that holds this many bytes. */
const dataUrlOf = (bytes: number, type = 'image/png') => `data:${type};base64,${Buffer.alloc(bytes, 7).toString('base64')}`;

describe('the size of a data address', () => {
  it('is the size of what it holds, with or without padding', () => {
    expect(dataUrlBytes(dataUrlOf(0))).toBe(0);
    expect(dataUrlBytes(dataUrlOf(1))).toBe(1);
    expect(dataUrlBytes(dataUrlOf(2))).toBe(2);
    expect(dataUrlBytes(dataUrlOf(3))).toBe(3);
    expect(dataUrlBytes(dataUrlOf(1000))).toBe(1000);
    expect(dataUrlBytes('not an address')).toBe(0);
  });
});

describe('the name of the picture file', () => {
  it('is the design\'s name in letters and digits, cut short, or "design" when nothing is left', () => {
    expect(pictureFileName('Summer Sale! 2026')).toBe('summer-sale-2026');
    expect(pictureFileName('  --  ')).toBe('design');
    expect(pictureFileName('')).toBe('design');
    expect(pictureFileName('a'.repeat(200))).toHaveLength(60);
    expect(pictureFileName('Ünïcode')).toBe('n-code');
  });
});

describe('making the one picture an email carries', () => {
  afterEach(() => vi.restoreAllMocks());

  it('keeps a PNG that is within the limit exactly as it is', async () => {
    const packed = await packPicture(dataUrlOf(5000), 'welcome');

    expect(packed?.type).toBe('image/png');
    expect(packed?.file.name).toBe('welcome.png');
    expect(packed?.file.type).toBe('image/png');
    expect(packed?.file.size).toBe(5000);
  });

  it('accepts a picture of exactly the limit and not one byte more', async () => {
    expect((await packPicture(dataUrlOf(MAX_IMAGE_BYTES), 'x'))?.type).toBe('image/png');
  });

  describe('when the PNG is too heavy', () => {
    const heavy = dataUrlOf(MAX_IMAGE_BYTES + 10);

    function stubBrowser(sizeOf: (width: number, quality: number) => number | null) {
      class FakeImage {
        width = 1000;
        height = 2000;
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_value: string) {
          queueMicrotask(() => this.onload?.());
        }
      }
      vi.stubGlobal('Image', FakeImage);

      const drawn: Array<{ width: number; quality: number; type: string }> = [];
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
      vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, callback, type, quality) {
        drawn.push({ width: this.width, quality: quality as number, type: type as string });
        const size = sizeOf(this.width, quality as number);
        callback(size === null ? null : new Blob([new Uint8Array(size)], { type: type as string }));
      });
      return drawn;
    }

    it('tries a JPEG at the best quality first and keeps the first that fits', async () => {
      const drawn = stubBrowser(() => 500_000);

      const packed = await packPicture(heavy, 'big');

      expect(packed?.type).toBe('image/jpeg');
      expect(packed?.file.name).toBe('big.jpg');
      expect(packed?.file.type).toBe('image/jpeg');
      expect(drawn).toEqual([{ width: 1000, quality: 0.92, type: 'image/jpeg' }]);
    });

    it('lowers the quality, then the width, until it fits', async () => {
      const drawn = stubBrowser((width, quality) => (width === 800 && quality === 0.82 ? 900_000 : MAX_IMAGE_BYTES + 1));

      const packed = await packPicture(heavy, 'big');

      expect(packed?.type).toBe('image/jpeg');
      expect(packed?.file.size).toBe(900_000);
      expect(drawn.map((step) => `${step.width}@${step.quality}`)).toEqual(['1000@0.92', '1000@0.82', '1000@0.72', '800@0.92', '800@0.82']);
    });

    it('gives up (null) when even the smallest does not fit, rather than send something the server refuses', async () => {
      const drawn = stubBrowser(() => MAX_IMAGE_BYTES + 1);

      expect(await packPicture(heavy, 'big')).toBeNull();
      expect(drawn).toHaveLength(9);
    });

    it('gives up when the browser cannot make a JPEG', async () => {
      stubBrowser(() => null);

      expect(await packPicture(heavy, 'big')).toBeNull();
    });

    it('gives up when there is no canvas to draw on', async () => {
      stubBrowser(() => 1);
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);

      expect(await packPicture(heavy, 'big')).toBeNull();
    });
  });
});
