import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { createApp } from './index.js';

class SdkValue {
  constructor(values) {
    Object.assign(this, values);
  }
}

class FakeAccessToken {
  constructor(apiKey, apiSecret, options) {
    this.apiKey = apiKey;
    this.apiSecret = apiSecret;
    this.options = options;
  }

  addGrant(grant) {
    this.grant = grant;
  }

  async toJwt() {
    return `jwt:${this.options.identity}:${this.grant.room}:${this.options.ttl}`;
  }
}

const clientSdk = {
  AccessToken: FakeAccessToken,
  AutoTrackEgress: SdkValue,
  EncodedFileOutput: SdkValue,
  EncodedFileType: { MP4: 'MP4' },
  EgressClient: class {},
  FileOutput: SdkValue,
  RoomCompositeEgressRequest: SdkValue,
  RoomEgress: SdkValue,
  RoomServiceClient: class {},
};

async function withServer(t, { roomService, egressClient, ...options } = {}) {
  const server = createServer(createApp({
    env: {
      LIVEKIT_API_KEY: 'test-key',
      LIVEKIT_API_SECRET: 'test-secret',
    },
    clientSdk,
    roomService: roomService || {
      async createRoom() {
        return { name: 'demo-room' };
      },
      async deleteRoom() {},
    },
    egressClient: egressClient || {
      async listEgress() {
        return [];
      },
      async startRoomCompositeEgress() {
        return { egressId: 'egress-1' };
      },
      async stopEgress(egressId) {
        return { egressId };
      },
    },
    ...options,
  }));

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));

  const address = server.address();
  return `http://127.0.0.1:${address.port}`;
}

async function postJson(baseUrl, path, body) {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('creates a room with the existing automatic recording outputs', async t => {
  let createOptions;
  const baseUrl = await withServer(t, {
    roomService: {
      async createRoom(options) {
        createOptions = options;
        return { name: options.name };
      },
      async deleteRoom() {},
    },
  });

  const response = await postJson(baseUrl, '/rooms', { roomName: 'demo-room' });
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { room: { name: 'demo-room' } });
  assert.equal(createOptions.egress.room.fileOutputs[0].filepath,
    '/out/meetings/demo-room/demo-room-video-{time}.mp4');
  assert.equal(createOptions.egress.tracks.filepath,
    '/out/meetings/demo-room/audio/{publisher_identity}-{track_id}-{time}.ogg');
});

test('rejects malformed JSON and invalid room names', async t => {
  const baseUrl = await withServer(t);
  const malformed = await fetch(`${baseUrl}/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{',
  });
  assert.equal(malformed.status, 400);

  const invalid = await postJson(baseUrl, '/rooms', { roomName: '../outside' });
  assert.equal(invalid.status, 400);

  const missing = await fetch(`${baseUrl}/not-a-route`);
  assert.equal(missing.status, 404);
});

test('starts, lists, and stops egress and issues join tokens', async t => {
  const calls = [];
  const baseUrl = await withServer(t, {
    egressClient: {
      async startRoomCompositeEgress(roomName, output, options) {
        calls.push({ type: 'start', roomName, output, options });
        return { egressId: 'egress-1' };
      },
      async listEgress(filters) {
        calls.push({ type: 'list', filters });
        return [{ egressId: 'egress-1' }];
      },
      async stopEgress(egressId) {
        calls.push({ type: 'stop', egressId });
        return { egressId, status: 2 };
      },
    },
  });

  const start = await postJson(baseUrl, '/rooms/demo-room/egress', { layout: 'speaker' });
  assert.equal(start.status, 201);
  assert.equal(calls[0].roomName, 'demo-room');
  assert.equal(calls[0].output.file.filepath,
    '/out/meetings/demo-room/egress/demo-room-video-{time}.mp4');
  assert.deepEqual(calls[0].options, { layout: 'speaker' });

  const list = await fetch(`${baseUrl}/egress?roomName=demo-room&active=true`);
  assert.equal(list.status, 200);
  assert.deepEqual(calls[1].filters, { roomName: 'demo-room', active: true });

  const stop = await fetch(`${baseUrl}/egress/egress-1/stop`, { method: 'POST' });
  assert.equal(stop.status, 200);
  assert.deepEqual(calls[2], { type: 'stop', egressId: 'egress-1' });

  const token = await postJson(baseUrl, '/tokens', {
    roomName: 'demo-room',
    identity: 'demo.user@example.test',
  });
  assert.equal(token.status, 200);
  assert.deepEqual(await token.json(), { token: 'jwt:demo.user@example.test:demo-room:1h' });
});

test('deletes a room only after active egresses complete', async t => {
  const calls = [];
  const baseUrl = await withServer(t, {
    roomService: {
      async deleteRoom(roomName) {
        calls.push({ type: 'delete', roomName });
      },
    },
    egressClient: {
      async listEgress(filters) {
        calls.push({ type: 'list', filters });
        return filters.egressId
          ? [{ egressId: filters.egressId, status: 3 }]
          : [{ egressId: 'egress-1' }, { egressId: 'egress-2' }];
      },
      async stopEgress(egressId) {
        calls.push({ type: 'stop', egressId });
      },
    },
    pollIntervalMs: 0,
  });

  const response = await fetch(`${baseUrl}/rooms/demo-room/end`, { method: 'POST' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    roomName: 'demo-room',
    stoppedEgressIds: ['egress-1', 'egress-2'],
  });
  assert.deepEqual(calls.slice(0, 3), [
    { type: 'list', filters: { roomName: 'demo-room', active: true } },
    { type: 'stop', egressId: 'egress-1' },
    { type: 'stop', egressId: 'egress-2' },
  ]);
  assert.deepEqual(calls.at(-1), { type: 'delete', roomName: 'demo-room' });
});

test('preserves the room when an egress fails or times out', async t => {
  let deleteCount = 0;
  const makeRoomService = () => ({
    async deleteRoom() {
      deleteCount += 1;
    },
  });
  const failedServer = await withServer(t, {
    roomService: makeRoomService(),
    egressClient: {
      async listEgress(filters) {
        return filters.egressId
          ? [{ egressId: filters.egressId, status: 4 }]
          : [{ egressId: 'egress-failed' }];
      },
      async stopEgress() {},
    },
    pollIntervalMs: 0,
  });

  const failed = await fetch(`${failedServer}/rooms/demo-room/end`, { method: 'POST' });
  assert.equal(failed.status, 409);
  assert.match((await failed.json()).error, /failed/);
  assert.equal(deleteCount, 0);

  const timeoutServer = await withServer(t, {
    roomService: makeRoomService(),
    egressClient: {
      async listEgress(filters) {
        return filters.egressId ? [] : [{ egressId: 'egress-pending' }];
      },
      async stopEgress() {},
    },
    pollIntervalMs: 0,
    completionTimeoutMs: 0,
  });

  const timedOut = await fetch(`${timeoutServer}/rooms/demo-room/end`, { method: 'POST' });
  assert.equal(timedOut.status, 409);
  assert.match((await timedOut.json()).error, /Timed out/);
  assert.equal(deleteCount, 0);
});

test('returns a non-success response for LiveKit SDK errors', async t => {
  const baseUrl = await withServer(t, {
    egressClient: {
      async listEgress() {
        throw new Error('LiveKit unavailable');
      },
    },
  });

  const response = await fetch(`${baseUrl}/egress`);
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { error: 'LiveKit unavailable' });
});