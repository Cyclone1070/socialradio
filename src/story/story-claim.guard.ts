/**
 * Thrown when story preparation or gating finds that the caller no longer owns
 * the channel's story preparation claim. It is cancellation, not a failure:
 * callers must not record a retry mark or gate outage for it.
 */
export class StoryClaimLostError extends Error {
  constructor() {
    super('Story preparation claim was lost');
    this.name = 'StoryClaimLostError';
  }
}

/**
 * Ownership guard for one channel's story preparation run. Prep and gating
 * await `assertHeld` at checkpoints before writes and paid model calls; a
 * caller with no guard (for example an in-process retry) runs unchecked.
 */
export interface StoryClaimGuard {
  /** Rejects with StoryClaimLostError unless this run still owns the claim. */
  assertHeld(): Promise<void>;
}

/**
 * The pipeline worker's guard: each checkpoint asks its ownership check fresh,
 * and a failed renewal can mark it lost between checkpoints without a query.
 */
export class StoryClaimOwnershipGuard implements StoryClaimGuard {
  private lost = false;

  constructor(private readonly ownsClaim: () => Promise<boolean>) {}

  get isLost(): boolean {
    return this.lost;
  }

  /** Stops this guard immediately, e.g. when the renewal update affects no row. */
  markLost(): void {
    this.lost = true;
  }

  async assertHeld(): Promise<void> {
    if (this.lost) throw new StoryClaimLostError();
    if (!(await this.ownsClaim())) {
      this.lost = true;
      throw new StoryClaimLostError();
    }
  }
}
