# LiveKit recorder server

`livekit-recorder` runs a local HTTP server for room creation, recording, egress management, and join-token issuance. Room creation starts the existing automatic MP4 and per-track audio recordings.

## Configure and run

The server requires Node.js 19 or newer and the existing `livekit-server-sdk` dependency.

```sh
npm install
LIVEKIT_URL=http://localhost:7880 \
LIVEKIT_API_KEY=your-api-key \
LIVEKIT_API_SECRET=your-api-secret \
npm start
```

The server listens on `127.0.0.1:3000` by default. Set `PORT` to change the port and `HOST` to change the bind address. Keep the default local bind unless remote access is intended.

The LiveKit egress service must have `/out` mounted to the host directory where recordings should be stored. Files are written under `/out/meetings/<room-name>/`; the API does not expose arbitrary filesystem paths.

## API

All request bodies are JSON objects. Room names use letters, numbers, dots, underscores, and hyphens; identities can additionally contain `@` and `:`. Invalid JSON or identifiers return `400`; LiveKit SDK errors return `502`. Ending a room returns `409` if a recording fails or does not complete before the 60-second per-recording timeout; the room is left intact in those cases.

### Create a room with automatic recording

```sh
curl -X POST http://127.0.0.1:3000/rooms \
  -H 'Content-Type: application/json' \
  -d '{"roomName":"demo-room"}'
```

### Start a room-composite MP4 egress

This operation can be used to start another composite recording for an existing room.

```sh
curl -X POST http://127.0.0.1:3000/rooms/demo-room/egress \
  -H 'Content-Type: application/json' \
  -d '{"layout":"grid"}'
```

### List egress jobs

Filters are optional; `active` must be `true` or `false` when provided.

```sh
curl 'http://127.0.0.1:3000/egress?roomName=demo-room&active=true'
```

### Stop an egress job

```sh
curl -X POST http://127.0.0.1:3000/egress/EGRESS_ID/stop
```

### End a room

Active egresses are stopped and polled until each reports completion. The room is deleted only after all of them complete successfully.

```sh
curl -X POST http://127.0.0.1:3000/rooms/demo-room/end
```

### Issue a room-join token

The TTL defaults to `1h`; supported duration suffixes are `s`, `m`, `h`, and `d`.

```sh
curl -X POST http://127.0.0.1:3000/tokens \
  -H 'Content-Type: application/json' \
  -d '{"roomName":"demo-room","identity":"demo-user","ttl":"1h"}'
```

## Tests

```sh
npm test
```