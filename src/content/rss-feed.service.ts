import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@mikro-orm/nestjs';
import { EntityManager, EntityRepository } from '@mikro-orm/postgresql';
import { RssFeed } from './entities/rss-feed.entity';
import { RssFeedSchema } from '../infrastructure/database/schemas/content.schema';
import { canonicalizeUrl, InvalidUrlError } from './url-canonicalizer';
import { resolvePublicHttpUrl, UnsafeUrlError } from './url-safety';
import {
  isForeignKeyViolation,
  isUniqueViolation,
} from '../infrastructure/database/errors';

const DUPLICATE_URL_MESSAGE = 'RSS feed with this URL already exists';
const ATTACHED_SOURCE_MESSAGE =
  'RSS feed is attached to a line-up slot; remove it from the line-up first';

@Injectable()
export class RssFeedService {
  constructor(
    @InjectRepository(RssFeedSchema)
    private readonly feedRepo: EntityRepository<RssFeed>,
    private readonly em: EntityManager,
  ) {}

  async findById(id: string): Promise<RssFeed | null> {
    return this.feedRepo.findOne({ id });
  }

  async create(input: { name: string; url: string }): Promise<RssFeed> {
    const url = await this.canonicalPublicUrl(input.url);
    const existing = await this.feedRepo.findOne({ url });
    if (existing) throw new ConflictException(DUPLICATE_URL_MESSAGE);

    const feed = new RssFeed(input.name, url);
    this.em.persist(feed);
    try {
      await this.em.flush();
    } catch (err: unknown) {
      if (isUniqueViolation(err)) {
        throw new ConflictException(DUPLICATE_URL_MESSAGE);
      }
      throw err;
    }
    return feed;
  }

  async update(
    id: string,
    changes: { name?: string; url?: string },
  ): Promise<RssFeed> {
    const feed = await this.feedRepo.findOne({ id });
    if (!feed) throw new NotFoundException('RSS feed not found');

    let canonicalUrl: string | null = null;
    if (changes.url !== undefined) {
      canonicalUrl = await this.canonicalPublicUrl(changes.url);
      if (canonicalUrl !== feed.url) {
        const duplicate = await this.feedRepo.findOne({ url: canonicalUrl });
        if (duplicate && duplicate.id !== feed.id) {
          throw new ConflictException(DUPLICATE_URL_MESSAGE);
        }
      }
    }

    if (changes.name !== undefined) feed.name = changes.name;
    if (canonicalUrl !== null && canonicalUrl !== feed.url) {
      feed.url = canonicalUrl;
      // Conditional headers and cooldown belong to the previous URL, not this one.
      feed.etag = null;
      feed.lastModified = null;
      feed.lastFetchedAt = null;
      feed.fetchStartedAt = null;
      feed.fetchCooldownUntil = null;
      feed.fetchClaimId = null;
    } else if (canonicalUrl !== null) {
      feed.url = canonicalUrl;
    }
    try {
      await this.em.flush();
    } catch (err: unknown) {
      if (isUniqueViolation(err)) {
        throw new ConflictException(DUPLICATE_URL_MESSAGE);
      }
      throw err;
    }
    return feed;
  }

  async remove(id: string): Promise<void> {
    const feed = await this.feedRepo.findOne({ id });
    if (!feed) throw new NotFoundException('RSS feed not found');
    this.em.remove(feed);
    try {
      await this.em.flush();
    } catch (err: unknown) {
      if (isForeignKeyViolation(err)) {
        throw new ConflictException(ATTACHED_SOURCE_MESSAGE);
      }
      throw err;
    }
  }

  private async canonicalPublicUrl(raw: string): Promise<string> {
    let canonical: string;
    try {
      canonical = canonicalizeUrl(raw);
    } catch (err: unknown) {
      if (err instanceof InvalidUrlError) {
        throw new BadRequestException(err.message);
      }
      throw err;
    }
    try {
      await resolvePublicHttpUrl(canonical);
    } catch (err: unknown) {
      if (err instanceof UnsafeUrlError) {
        throw new BadRequestException(err.message);
      }
      throw err;
    }
    return canonical;
  }
}
