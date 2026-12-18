import {
  StoryClaimOwnershipGuard,
  StoryClaimLostError,
} from './story-claim.guard';

describe('StoryClaimGuard', () => {
  it('resolves while the ownership check reports the claim is held', async () => {
    const ownsClaim = jest.fn().mockResolvedValue(true);
    const guard = new StoryClaimOwnershipGuard(ownsClaim);

    await expect(guard.assertHeld()).resolves.toBeUndefined();
    expect(ownsClaim).toHaveBeenCalledTimes(1);
    expect(guard.isLost).toBe(false);
  });

  it('checks ownership fresh on every checkpoint', async () => {
    const ownsClaim = jest.fn().mockResolvedValue(true);
    const guard = new StoryClaimOwnershipGuard(ownsClaim);

    await guard.assertHeld();
    await guard.assertHeld();

    expect(ownsClaim).toHaveBeenCalledTimes(2);
  });

  it('marks itself lost and throws StoryClaimLostError when ownership is gone', async () => {
    const ownsClaim = jest.fn().mockResolvedValue(false);
    const guard = new StoryClaimOwnershipGuard(ownsClaim);

    await expect(guard.assertHeld()).rejects.toBeInstanceOf(
      StoryClaimLostError,
    );
    expect(guard.isLost).toBe(true);
  });

  it('does not query again after the claim is known to be lost', async () => {
    const ownsClaim = jest
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const guard = new StoryClaimOwnershipGuard(ownsClaim);

    await expect(guard.assertHeld()).rejects.toBeInstanceOf(
      StoryClaimLostError,
    );
    await expect(guard.assertHeld()).rejects.toBeInstanceOf(
      StoryClaimLostError,
    );

    expect(ownsClaim).toHaveBeenCalledTimes(1);
    expect(guard.isLost).toBe(true);
  });

  it('stops without a query once marked lost out of band', async () => {
    const ownsClaim = jest.fn().mockResolvedValue(true);
    const guard = new StoryClaimOwnershipGuard(ownsClaim);

    guard.markLost();

    expect(guard.isLost).toBe(true);
    await expect(guard.assertHeld()).rejects.toBeInstanceOf(
      StoryClaimLostError,
    );
    expect(ownsClaim).not.toHaveBeenCalled();
  });

  it('propagates a check failure without treating it as a lost claim', async () => {
    const ownsClaim = jest
      .fn()
      .mockRejectedValueOnce(new Error('database unavailable'))
      .mockResolvedValueOnce(true);
    const guard = new StoryClaimOwnershipGuard(ownsClaim);

    await expect(guard.assertHeld()).rejects.toThrow('database unavailable');
    expect(guard.isLost).toBe(false);
    await expect(guard.assertHeld()).resolves.toBeUndefined();
  });
});
