import { updateRedemptionStatus } from './helix.js';
import { log } from '../log.js';

// Settle a channel-points redemption: FULFILLED or CANCELED (refund).
export async function settleRedemption(broadcasterId, rewardId, redemptionId, status) {
  if (!broadcasterId || !rewardId) {
    log.warn('cannot settle redemption without ids', { broadcasterId, rewardId });
    return;
  }
  await updateRedemptionStatus({ broadcasterId, rewardId, redemptionId, status });
}
