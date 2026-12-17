import { LinkSnapshotService } from './link-snapshot.service';
import { PostMediaCaptureService } from './post-media-capture.service';
import { RedditMaterialService } from './reddit-material.service';
import type { LinkSnapshot } from './types/link-snapshot.types';
import type { CapturedPostMedia } from './types/post-media.types';

function mediaRow(
  sourceUrl: string,
  position: number,
  status: CapturedPostMedia['fetchStatus'] = 'stored',
): CapturedPostMedia {
  return {
    position,
    mediaKind: 'image',
    sourceUrl,
    storedPath: status === 'stored' ? `reddit/images/${position}.jpg` : null,
    sha256: status === 'stored' ? 'a'.repeat(64) : null,
    width: status === 'stored' ? 100 : null,
    height: status === 'stored' ? 100 : null,
    fetchStatus: status,
  };
}

function snapshotOk(): LinkSnapshot {
  return {
    status: 'ok',
    canonicalUrl: 'https://example.com/story',
    finalUrl: 'https://example.com/story',
    title: 'Story',
    siteName: 'Example',
    author: null,
    publishedAt: null,
    text: 'Body',
    truncated: false,
    images: [],
    failureCode: null,
    contentHash: 'hash',
  };
}

describe('RedditMaterialService', () => {
  const media = {
    captureImage: jest.fn<
      Promise<CapturedPostMedia>,
      [string, { position: number; mediaKind: string }]
    >(),
    captureVideoMetadata: jest.fn<CapturedPostMedia, [string, number]>(),
  };
  const linkSnapshots = {
    capture: jest.fn<
      Promise<{ snapshot: LinkSnapshot; media: CapturedPostMedia[] }>,
      [string]
    >(),
  };
  let service: RedditMaterialService;

  beforeEach(() => {
    jest.clearAllMocks();
    media.captureImage.mockImplementation(
      (sourceUrl: string, options: { position: number }) =>
        Promise.resolve(mediaRow(sourceUrl, options.position)),
    );
    media.captureVideoMetadata.mockImplementation(
      (sourceUrl: string, position: number) => ({
        position,
        mediaKind: 'video',
        sourceUrl,
        storedPath: null,
        sha256: null,
        width: null,
        height: null,
        fetchStatus: 'metadata_only',
      }),
    );
    linkSnapshots.capture.mockResolvedValue({
      snapshot: snapshotOk(),
      media: [],
    });
    service = new RedditMaterialService(
      media as unknown as PostMediaCaptureService,
      linkSnapshots as unknown as LinkSnapshotService,
    );
  });

  it('captures image posts in source order and nothing else', async () => {
    const result = await service.prepareForPost({
      kind: 'image',
      image_urls: ['https://i.redd.it/a.jpg', 'https://i.redd.it/b.jpg'],
      url: 'https://www.reddit.com/r/x/comments/abc/post/',
    });

    expect(media.captureImage).toHaveBeenNthCalledWith(
      1,
      'https://i.redd.it/a.jpg',
      { position: 0, mediaKind: 'image' },
    );
    expect(media.captureImage).toHaveBeenNthCalledWith(
      2,
      'https://i.redd.it/b.jpg',
      { position: 1, mediaKind: 'image' },
    );
    expect(result).toEqual({
      linkUrl: null,
      linkSnapshot: null,
      media: [
        mediaRow('https://i.redd.it/a.jpg', 0),
        mediaRow('https://i.redd.it/b.jpg', 1),
      ],
    });
    expect(linkSnapshots.capture).not.toHaveBeenCalled();
  });

  it('preserves gallery order from the fetcher', async () => {
    await service.prepareForPost({
      kind: 'gallery',
      image_urls: [
        'https://i.redd.it/first.jpeg',
        'https://i.redd.it/second.jpeg',
        'https://i.redd.it/third.webp',
      ],
    });

    expect(
      media.captureImage.mock.calls.map((call) => [
        call[0],
        (call[1] as { position: number }).position,
      ]),
    ).toEqual([
      ['https://i.redd.it/first.jpeg', 0],
      ['https://i.redd.it/second.jpeg', 1],
      ['https://i.redd.it/third.webp', 2],
    ]);
  });

  it('does not capture media or snapshots for text posts', async () => {
    await expect(
      service.prepareForPost({ kind: 'text', image_urls: [] }),
    ).resolves.toEqual({
      linkUrl: null,
      linkSnapshot: null,
      media: [],
    });
    expect(media.captureImage).not.toHaveBeenCalled();
    expect(linkSnapshots.capture).not.toHaveBeenCalled();
  });

  it('captures link and reddit-link posts with a canonical link URL', async () => {
    linkSnapshots.capture.mockResolvedValue({
      snapshot: snapshotOk(),
      media: [mediaRow('https://example.com/img.jpg', 0)],
    });

    const result = await service.prepareForPost({
      kind: 'link',
      link_url: 'https://Example.com/story/?utm_source=reddit#frag',
    });

    expect(linkSnapshots.capture).toHaveBeenCalledWith(
      'https://example.com/story',
    );
    expect(result.linkUrl).toBe('https://example.com/story');
    expect(result.linkSnapshot).toEqual(snapshotOk());
    expect(result.media).toEqual([mediaRow('https://example.com/img.jpg', 0)]);

    linkSnapshots.capture.mockResolvedValue({
      snapshot: snapshotOk(),
      media: [],
    });
    await service.prepareForPost({
      kind: 'reddit_link',
      link_url: 'https://www.reddit.com/r/x/comments/def/other/',
    });
    expect(linkSnapshots.capture).toHaveBeenCalledWith(
      'https://www.reddit.com/r/x/comments/def/other',
    );
  });

  it('stores a failed snapshot for link posts without a target URL', async () => {
    const result = await service.prepareForPost({
      kind: 'link',
      link_url: null,
      url: 'https://www.reddit.com/r/x/comments/abc/post/',
    });

    expect(linkSnapshots.capture).not.toHaveBeenCalled();
    expect(result.linkUrl).toBeNull();
    expect(result.linkSnapshot).toMatchObject({
      status: 'failed',
      canonicalUrl: null,
      finalUrl: null,
      text: null,
      failureCode: 'missing_url',
    });
    expect(result.media).toEqual([]);
  });

  it('turns an unexpected snapshot failure into a stored failure status', async () => {
    linkSnapshots.capture.mockRejectedValue(new Error('boom'));

    const result = await service.prepareForPost({
      kind: 'link',
      link_url: 'https://example.com/story',
    });

    expect(result.linkUrl).toBe('https://example.com/story');
    expect(result.linkSnapshot).toMatchObject({
      status: 'failed',
      canonicalUrl: 'https://example.com/story',
      failureCode: 'extraction_failed',
      text: null,
    });
    expect(result.media).toEqual([]);
  });

  it('keeps video entries as metadata only without downloading video', async () => {
    const result = await service.prepareForPost({
      kind: 'video',
      link_url: null,
      url: 'https://www.reddit.com/r/x/comments/abc/post/',
    });

    expect(media.captureImage).not.toHaveBeenCalled();
    expect(media.captureVideoMetadata).toHaveBeenCalledWith(
      'https://www.reddit.com/r/x/comments/abc/post/',
      0,
    );
    expect(result).toEqual({
      linkUrl: null,
      linkSnapshot: null,
      media: [
        {
          position: 0,
          mediaKind: 'video',
          sourceUrl: 'https://www.reddit.com/r/x/comments/abc/post/',
          storedPath: null,
          sha256: null,
          width: null,
          height: null,
          fetchStatus: 'metadata_only',
        },
      ],
    });

    media.captureVideoMetadata.mockClear();
    await service.prepareForPost({ kind: 'video', link_url: null, url: null });
    expect(media.captureVideoMetadata).not.toHaveBeenCalled();
  });

  it('records failed media rows without aborting when a capture throws', async () => {
    media.captureImage
      .mockRejectedValueOnce(new Error('boom'))
      .mockImplementationOnce(
        (sourceUrl: string, options: { position: number }) =>
          Promise.resolve(mediaRow(sourceUrl, options.position)),
      );

    const result = await service.prepareForPost({
      kind: 'gallery',
      image_urls: ['https://i.redd.it/a.jpg', 'https://i.redd.it/b.jpg'],
    });

    expect(result.media).toEqual([
      mediaRow('https://i.redd.it/a.jpg', 0, 'failed'),
      mediaRow('https://i.redd.it/b.jpg', 1),
    ]);
  });
});
