# Run LiveKit locally

You’ll need Docker Compose and Node.js 19 or newer.

## 1. Configure LiveKit

In `livekit-docker/livekit.yaml`, replace `<local-ip>` with your computer’s LAN IP and set `<apikey>` and `<secret>` to values of your choice. Put the same API key and secret in `livekit-docker/egress.yaml`. LiveKit uses the LAN IP for media connections; `localhost` is not suitable for `rtc.node_ip`.

## 2. Start the services

From the repository root, run:

```sh
mkdir -p livekit-docker/recordings
docker compose -f livekit-docker/docker-compose.yaml up -d
```

## 3. Start the recorder and create a room

In a second terminal, start the recorder with the same API credentials:

```sh
cd livekit-recorder
npm install
LIVEKIT_URL=http://localhost:7880 \
LIVEKIT_API_KEY=your-api-key \
LIVEKIT_API_SECRET=your-api-secret \
npm start
```

Replace the example credentials with the values from the LiveKit configuration. Auto room creation is disabled, so in another terminal create the room before anyone joins:

```sh
curl -X POST http://127.0.0.1:3000/rooms \
  -H 'Content-Type: application/json' \
  -d '{"roomName":"demo-room"}'
```

Then ask the recorder to create a join token for that room:

```sh
curl -X POST http://127.0.0.1:3000/tokens \
  -H 'Content-Type: application/json' \
  -d '{"roomName":"demo-room","identity":"demo-user"}'
```

Copy the `token` value from the response.

## 4. Join from LiveKit Meet

Open [LiveKit Meet’s custom connection page](https://meet.livekit.io/?tab=custom). Set the URL to `ws://localhost:7880` and paste in the token you just created. Use the same computer that’s running Docker and the recorder.

Recordings are saved in `livekit-docker/recordings`.

## Stop the services

From the repository root, stop LiveKit with:

```sh
docker compose -f livekit-docker/docker-compose.yaml down
```

Stop the recorder with `Ctrl+C` in its terminal.