import { ModelImageLoader } from './model-image-loader.service';
import type { StorageService } from '../storage/storage.service';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const JPEG = Buffer.from('ffd8ffe000104a4649460001', 'hex');

describe('ModelImageLoader', () => {
  let read: jest.Mock;
  let loader: ModelImageLoader;

  beforeEach(() => {
    read = jest.fn();
    loader = new ModelImageLoader({ read } as unknown as StorageService);
  });

  it('loads stored raster bytes as ordered base64 model inputs', async () => {
    read.mockImplementation((path: string) =>
      Promise.resolve(path.endsWith('.png') ? PNG : JPEG),
    );

    const images = await loader.load([
      'reddit/images/one.png',
      'reddit/images/two.jpg',
    ]);

    expect(images).toEqual([
      { mediaType: 'image/png', dataBase64: PNG.toString('base64') },
      { mediaType: 'image/jpeg', dataBase64: JPEG.toString('base64') },
    ]);
    expect(read).toHaveBeenNthCalledWith(1, 'reddit/images/one.png');
    expect(read).toHaveBeenNthCalledWith(2, 'reddit/images/two.jpg');
  });

  it('deduplicates paths and skips blank references before reading storage', async () => {
    read.mockResolvedValue(PNG);

    const images = await loader.load([
      'reddit/images/one.png',
      ' ',
      'reddit/images/one.png',
      'reddit/images/two.png',
      'reddit/images/two.png',
    ]);

    expect(images).toHaveLength(2);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('skips unreadable or non-image objects without dropping later images', async () => {
    read
      .mockRejectedValueOnce(new Error('object missing'))
      .mockResolvedValueOnce(Buffer.from('<html>not an image</html>'))
      .mockResolvedValueOnce(JPEG);

    const images = await loader.load([
      'reddit/images/missing.png',
      'reddit/images/broken.png',
      'reddit/images/valid.jpg',
    ]);

    expect(images).toEqual([
      { mediaType: 'image/jpeg', dataBase64: JPEG.toString('base64') },
    ]);
  });
});
