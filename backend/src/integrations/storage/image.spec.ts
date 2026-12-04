import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { crc32 } from 'node:zlib';
import { Logger } from '@nestjs/common';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { DomainError } from '../../core/errors/domain-error.js';
import { coverJpeg, imagesAvailable, loadSharp, photoJpeg, squareJpeg } from './image.js';

// Duck-typed: after vi.resetModules the DomainError class is a fresh copy.
const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: unknown) => (e instanceof Error && 'status' in e && 'code' in e ? `${String((e as DomainError).status)} ${(e as DomainError).code}` : String(e)),
  );

/** A JPEG carrying EXIF (camera, GPS-like copyright text) that must not survive re-encoding. */
async function jpegWithExif(width: number, height: number): Promise<Uint8Array> {
  return new Uint8Array(
    await sharp({ create: { width, height, channels: 3, background: '#3a7' } })
      .withExif({ IFD0: { Copyright: 'secret-owner', Make: 'SpyCam' } })
      .jpeg()
      .toBuffer(),
  );
}

/** A tiny PNG whose header declares width×height pixels (a decompression bomb when large). */
function pngHeader(width: number, height: number): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IEND', Buffer.alloc(0))]));
}

describe('image processing', () => {
  it('avatar: square JPEG up to 512 px, EXIF dropped', async () => {
    const out = await squareJpeg(await jpegWithExif(900, 600));
    const meta = await sharp(out).metadata();
    expect(meta).toMatchObject({ format: 'jpeg', width: 512, height: 512 });
    expect(meta.exif).toBeUndefined();
    expect(Buffer.from(out).includes('secret-owner')).toBe(false);
  });

  it('venue photo: longest side up to 1600 px, never enlarged, EXIF dropped', async () => {
    const big = await sharp(await photoJpeg(await jpegWithExif(2400, 1200))).metadata();
    expect(big).toMatchObject({ width: 1600, height: 800 });
    expect(big.exif).toBeUndefined();
    expect(await sharp(await photoJpeg(await jpegWithExif(300, 200))).metadata()).toMatchObject({ width: 300, height: 200 });
  });

  it('dish photo: exact cover size, EXIF dropped', async () => {
    const meta = await sharp(await coverJpeg(await jpegWithExif(1200, 1200), 800, 600)).metadata();
    expect(meta).toMatchObject({ width: 800, height: 600 });
    expect(meta.exif).toBeUndefined();
  });

  it('refuses a decompression bomb (header declaring 40000×40000) as 415', async () => {
    const bomb = pngHeader(40_000, 40_000);
    expect(await code(squareJpeg(bomb))).toBe('415 unsupported_image');
    expect(await code(photoJpeg(bomb))).toBe('415 unsupported_image');
    expect(await code(coverJpeg(bomb, 800, 600))).toBe('415 unsupported_image');
  });

  it('refuses SVG, garbage and oversized files before decoding', async () => {
    expect(await code(squareJpeg(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')))).toBe('415 unsupported_image');
    expect(await code(photoJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0, 1, 2, 3])))).toBe('415 unsupported_image');
    expect(await code(squareJpeg(new Uint8Array((5 << 20) + 1)))).toBe('413 file_too_large');
  });

  it('reports images as available here', async () => {
    expect(await imagesAvailable()).toBe(true);
  });
});

describe('loadSharp when sharp cannot be loaded', () => {
  it('answers 503 image_processing_unavailable, logs the real error, and retries next time', async () => {
    const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const nowhere = mkdtempSync(`${tmpdir()}/no-sharp-`);
    const missing = () => Promise.reject(new Error("Cannot find package 'sharp' imported from /var/task/main.js"));
    // A fresh module, so the working sharp cached by the tests above is not reused.
    vi.resetModules();
    const fresh = await import('./image.js');
    expect(await code(fresh.loadSharp(missing, [nowhere]))).toBe('503 image_processing_unavailable');
    expect(log).toHaveBeenCalledOnce();
    expect(String(log.mock.calls[0][0])).toContain("Cannot find package 'sharp'");
    // Not cached as a failure: the next upload tries again (and here succeeds).
    expect(typeof (await fresh.loadSharp())).toBe('function');
    log.mockRestore();
  });

  it('accepts the CommonJS shape (require returns the function itself)', async () => {
    vi.resetModules();
    const fresh = await import('./image.js');
    expect(await fresh.loadSharp(() => Promise.resolve(sharp))).toBe(sharp);
    expect(typeof loadSharp).toBe('function');
  });
});
