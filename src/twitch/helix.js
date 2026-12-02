import { twitchConfig } from '../config.js';
import { getValidAccessToken } from './auth.js';

const BASE = 'https://api.twitch.tv/helix';

async function request(method, path, { query, body, retry = true } = {}) {
  const { clientId } = twitchConfig();
  const token = await getValidAccessToken();
  const url = new URL(BASE + path);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    }
  }
  const res = await fetch(url, {
    method,
    headers: {
      'Client-Id': clientId,
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && retry) {
    return request(method, path, { query, body, retry: false });
  }
  if (!res.ok) {
    throw new Error(`Helix ${method} ${path} -> ${res.status}: ${await res.text()}`);
  }
  if (res.status === 204) return null;
  return res.json();
}

export async function getSelf() {
  const json = await request('GET', '/users');
  return json?.data?.[0] ?? null;
}

// POST /channel_points/custom_rewards  (user token, channel:manage:redemptions; Affiliate/Partner only)
export async function createCustomReward(broadcasterId, reward) {
  return request('POST', '/channel_points/custom_rewards', {
    query: { broadcaster_id: broadcasterId },
    body: {
      title: reward.title,
      cost: reward.cost,
      prompt: reward.prompt,
      is_enabled: true,
      is_user_input_required: false,
      should_redemptions_skip_request_queue: false, // keep queue so we can fulfill/refund
    },
  });
}

export async function listCustomRewards(broadcasterId) {
  return request('GET', '/channel_points/custom_rewards', {
    query: { broadcaster_id: broadcasterId },
  });
}

// PATCH /channel_points/custom_rewards  (user token, channel:manage:redemptions; app that created reward)
export async function updateCustomReward(broadcasterId, rewardId, reward) {
  return request('PATCH', '/channel_points/custom_rewards', {
    query: { broadcaster_id: broadcasterId, id: rewardId },
    body: {
      title: reward.title,
      cost: reward.cost,
      prompt: reward.prompt,
      is_enabled: true,
      should_redemptions_skip_request_queue: false,
    },
  });
}

// DELETE /channel_points/custom_rewards  (user token, channel:manage:redemptions; app that created reward)
export async function deleteCustomReward(broadcasterId, rewardId) {
  return request('DELETE', '/channel_points/custom_rewards', {
    query: { broadcaster_id: broadcasterId, id: rewardId },
  });
}

// PATCH /channel_points/custom_rewards/redemptions  status: FULFILLED | CANCELED
export async function updateRedemptionStatus({ broadcasterId, rewardId, redemptionId, status }) {
  return request('PATCH', '/channel_points/custom_rewards/redemptions', {
    query: { broadcaster_id: broadcasterId, reward_id: rewardId, id: redemptionId },
    body: { status },
  });
}

// POST /chat/messages  (chat:write; sender = broadcaster here)
export async function sendChatMessage({ broadcasterId, senderId, message }) {
  return request('POST', '/chat/messages', {
    body: {
      broadcaster_id: broadcasterId,
      sender_id: senderId,
      message: message.slice(0, 500),
    },
  });
}

// POST /eventsub/subscriptions  (WebSocket transport)
export async function createEventSubSubscription({ type, version, condition, sessionId }) {
  return request('POST', '/eventsub/subscriptions', {
    body: {
      type,
      version,
      condition,
      transport: { method: 'websocket', session_id: sessionId },
    },
  });
}
