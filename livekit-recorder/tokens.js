import { AccessToken } from 'livekit-server-sdk';

export async function createJoinToken({
  AccessTokenClass = AccessToken,
  apiKey,
  apiSecret,
  roomName,
  identity,
  ttl = '1h',
}) {
  const token = new AccessTokenClass(apiKey, apiSecret, { identity, ttl });
  token.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: true,
    canSubscribe: true,
  });

  return token.toJwt();
}