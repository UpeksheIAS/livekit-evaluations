import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AccessToken,
  AutoTrackEgress,
  EncodedFileOutput,
  EncodedFileType,
  EgressClient,
  FileOutput,
  RoomCompositeEgressRequest,
  RoomEgress,
  RoomServiceClient,
} from 'livekit-server-sdk';
import { endMeeting, EgressCompletionError } from './endmeeting.js';
import { createJoinToken } from './tokens.js';

const sdk = {
  AccessToken,
  AutoTrackEgress,
  EncodedFileOutput,
  EncodedFileType,
  EgressClient,
  FileOutput,
  RoomCompositeEgressRequest,
  RoomEgress,
  RoomServiceClient,
};

class HttpError extends Error {
  constructor(message, statusCode) {
    super(message);
    this.statusCode = statusCode;
  }
}

const roomNamePattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const identityPattern = /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,127}$/;
const egressIdPattern = /^[A-Za-z0-9_-]{1,128}$/;

function validateIdentifier(value, pattern, label) {
  if (typeof value !== 'string' || !pattern.test(value)) {
    throw new HttpError(`Invalid ${label}.`, 400);
  }

  return value;
}

function sendJson(response, statusCode, data) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(data, (_key, value) =>
    typeof value === 'bigint' ? value.toString() : value));
}

function readJson(request) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    let length = 0;
    let tooLarge = false;

    request.on('data', chunk => {
      length += chunk.length;
      if (length > 1024 * 1024) {
        tooLarge = true;
      } else {
        chunks.push(chunk);
      }
    });
    request.on('end', () => {
      if (tooLarge) {
        reject(new HttpError('Request body is too large.', 413));
        return;
      }

      if (!chunks.length) {
        resolveBody({});
        return;
      }

      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          throw new Error('Expected a JSON object.');
        }
        resolveBody(body);
      } catch {
        reject(new HttpError('Request body must be a valid JSON object.', 400));
      }
    });
    request.on('error', reject);
  });
}

function getClients({ env, clientSdk, roomService, egressClient }) {
  const apiKey = env.LIVEKIT_API_KEY;
  const apiSecret = env.LIVEKIT_API_SECRET;
  if (!apiKey || !apiSecret) {
    throw new Error('Set LIVEKIT_API_KEY and LIVEKIT_API_SECRET before starting the server.');
  }

  const livekitUrl = env.LIVEKIT_URL || 'http://localhost:7880';
  return {
    apiKey,
    apiSecret,
    roomService: roomService || new clientSdk.RoomServiceClient(livekitUrl, apiKey, apiSecret),
    egressClient: egressClient || new clientSdk.EgressClient(livekitUrl, apiKey, apiSecret),
  };
}

function getActiveFilter(value) {
  if (value === undefined) {
    return undefined;
  }
  if (value === 'true') {
    return true;
  }
  if (value === 'false') {
    return false;
  }
  throw new HttpError('The active query parameter must be true or false.', 400);
}

export function createApp({
  env = process.env,
  clientSdk = sdk,
  roomService: suppliedRoomService,
  egressClient: suppliedEgressClient,
  pollIntervalMs = 1000,
  completionTimeoutMs = 60000,
} = {}) {
  const { apiKey, apiSecret, roomService, egressClient } = getClients({
    env,
    clientSdk,
    roomService: suppliedRoomService,
    egressClient: suppliedEgressClient,
  });

  return async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      let segments;
      try {
        segments = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
      } catch {
        throw new HttpError('Invalid URL path.', 400);
      }

      if (request.method === 'POST' && segments.length === 1 && segments[0] === 'rooms') {
        const body = await readJson(request);
        const roomName = validateIdentifier(body.roomName, roomNamePattern, 'room name');
        const folder = `meetings/${roomName}`;
        const room = await roomService.createRoom({
          name: roomName,
          egress: new clientSdk.RoomEgress({
            room: new clientSdk.RoomCompositeEgressRequest({
              roomName,
              layout: 'grid',
              fileOutputs: [
                new clientSdk.FileOutput({
                  fileType: clientSdk.EncodedFileType.MP4,
                  filepath: `/out/${folder}/${roomName}-video-{time}.mp4`,
                }),
              ],
            }),
            tracks: new clientSdk.AutoTrackEgress({
              filepath: `/out/${folder}/audio/{publisher_identity}-{track_id}-{time}.ogg`,
            }),
          }),
        });
        sendJson(response, 201, { room });
        return;
      }

      if (request.method === 'POST' && segments.length === 3 && segments[0] === 'rooms' && segments[2] === 'egress') {
        const roomName = validateIdentifier(segments[1], roomNamePattern, 'room name');
        const body = await readJson(request);
        const layout = body.layout === undefined ? 'grid' : body.layout;
        if (typeof layout !== 'string' || !layout.trim() || layout.length > 64) {
          throw new HttpError('Layout must be a non-empty string of at most 64 characters.', 400);
        }

        const filepath = `/out/meetings/${roomName}/egress/${roomName}-video-{time}.mp4`;
        const egress = await egressClient.startRoomCompositeEgress(roomName, {
          file: new clientSdk.EncodedFileOutput({
            fileType: clientSdk.EncodedFileType.MP4,
            filepath,
          }),
        }, { layout });
        sendJson(response, 201, { egress });
        return;
      }

      if (request.method === 'GET' && segments.length === 1 && segments[0] === 'egress') {
        const filters = {};
        if (url.searchParams.has('roomName')) {
          filters.roomName = validateIdentifier(url.searchParams.get('roomName'), roomNamePattern, 'room name');
        }
        if (url.searchParams.has('egressId')) {
          filters.egressId = validateIdentifier(url.searchParams.get('egressId'), egressIdPattern, 'egress ID');
        }
        const active = getActiveFilter(url.searchParams.get('active') ?? undefined);
        if (active !== undefined) {
          filters.active = active;
        }
        const egress = await egressClient.listEgress(filters);
        sendJson(response, 200, { egress });
        return;
      }

      if (request.method === 'POST' && segments.length === 3 && segments[0] === 'egress' && segments[2] === 'stop') {
        const egressId = validateIdentifier(segments[1], egressIdPattern, 'egress ID');
        const egress = await egressClient.stopEgress(egressId);
        sendJson(response, 200, { egress });
        return;
      }

      if (request.method === 'POST' && segments.length === 3 && segments[0] === 'rooms' && segments[2] === 'end') {
        const roomName = validateIdentifier(segments[1], roomNamePattern, 'room name');
        const result = await endMeeting({
          roomName,
          egressClient,
          roomService,
          pollIntervalMs,
          timeoutMs: completionTimeoutMs,
        });
        sendJson(response, 200, result);
        return;
      }

      if (request.method === 'POST' && segments.length === 1 && segments[0] === 'tokens') {
        const body = await readJson(request);
        const roomName = validateIdentifier(body.roomName, roomNamePattern, 'room name');
        const identity = validateIdentifier(body.identity, identityPattern, 'identity');
        const ttl = body.ttl === undefined ? '1h' : body.ttl;
        if (typeof ttl !== 'string' || !/^[1-9]\d*[smhd]$/.test(ttl)) {
          throw new HttpError('TTL must be a positive duration such as 1h or 30m.', 400);
        }

        const token = await createJoinToken({
          AccessTokenClass: clientSdk.AccessToken,
          apiKey,
          apiSecret,
          roomName,
          identity,
          ttl,
        });
        sendJson(response, 200, { token });
        return;
      }

      throw new HttpError('Route not found.', 404);
    } catch (error) {
      const statusCode = error instanceof HttpError
        ? error.statusCode
        : error instanceof EgressCompletionError
          ? 409
          : 502;
      sendJson(response, statusCode, { error: error.message || 'Operation failed.' });
    }
  };
}

export function startServer({ env = process.env } = {}) {
  const port = env.PORT === undefined ? 3000 : Number(env.PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('PORT must be an integer between 0 and 65535.');
  }

  const host = env.HOST || '127.0.0.1';
  const server = createServer(createApp({ env }));
  server.listen(port, host, () => {
    const address = server.address();
    console.log(`LiveKit recorder listening at http://${host}:${address.port}`);
  });
  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    startServer();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}