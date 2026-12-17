import { detectImageFormat } from './image-dimensions';

function png(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0);
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return buffer;
}

function gif(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(10);
  buffer.write('GIF89a', 0, 'ascii');
  buffer.writeUInt16LE(width, 6);
  buffer.writeUInt16LE(height, 8);
  return buffer;
}

function jpeg(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(20);
  buffer[0] = 0xff;
  buffer[1] = 0xd8;
  buffer[2] = 0xff;
  buffer[3] = 0xc0;
  buffer.writeUInt16BE(17, 4);
  buffer[6] = 8;
  buffer.writeUInt16BE(height, 7);
  buffer.writeUInt16BE(width, 9);
  return buffer;
}

function webpVp8x(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(30);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(22, 4);
  buffer.write('WEBP', 8, 'ascii');
  buffer.write('VP8X', 12, 'ascii');
  buffer.writeUInt32LE(10, 16);
  buffer.writeUIntLE(width - 1, 24, 3);
  buffer.writeUIntLE(height - 1, 27, 3);
  return buffer;
}

function webpVp8(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(30);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(22, 4);
  buffer.write('WEBP', 8, 'ascii');
  buffer.write('VP8 ', 12, 'ascii');
  buffer.writeUInt32LE(10, 16);
  buffer[23] = 0x9d;
  buffer[24] = 0x01;
  buffer[25] = 0x2a;
  buffer.writeUInt16LE(width, 26);
  buffer.writeUInt16LE(height, 28);
  return buffer;
}

function webpVp8l(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(30);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(22, 4);
  buffer.write('WEBP', 8, 'ascii');
  buffer.write('VP8L', 12, 'ascii');
  buffer.writeUInt32LE(10, 16);
  buffer[20] = 0x2f;
  const bits = (width - 1) | ((height - 1) << 14);
  buffer.writeUInt32LE(bits >>> 0, 21);
  return buffer;
}

describe('detectImageFormat', () => {
  it('reads PNG dimensions', () => {
    expect(detectImageFormat(png(1080, 720))).toEqual({
      mime: 'image/png',
      extension: 'png',
      width: 1080,
      height: 720,
    });
  });

  it('reads GIF dimensions', () => {
    expect(detectImageFormat(gif(320, 200))).toEqual({
      mime: 'image/gif',
      extension: 'gif',
      width: 320,
      height: 200,
    });
  });

  it('reads JPEG dimensions', () => {
    expect(detectImageFormat(jpeg(800, 600))).toEqual({
      mime: 'image/jpeg',
      extension: 'jpg',
      width: 800,
      height: 600,
    });
  });

  it('reads WebP dimensions for VP8X, VP8 and VP8L variants', () => {
    expect(detectImageFormat(webpVp8x(1200, 630))).toMatchObject({
      mime: 'image/webp',
      extension: 'webp',
      width: 1200,
      height: 630,
    });
    expect(detectImageFormat(webpVp8(640, 480))).toMatchObject({
      mime: 'image/webp',
      extension: 'webp',
      width: 640,
      height: 480,
    });
    expect(detectImageFormat(webpVp8l(77, 55))).toMatchObject({
      mime: 'image/webp',
      extension: 'webp',
      width: 77,
      height: 55,
    });
  });

  it('returns null for HTML, empty and truncated buffers', () => {
    expect(
      detectImageFormat(Buffer.from('<html>not an image</html>')),
    ).toBeNull();
    expect(detectImageFormat(Buffer.alloc(0))).toBeNull();
    expect(detectImageFormat(Buffer.from([0x89, 0x50, 0x4e]))).toBeNull();
  });
});
