import {
  AutoTrackEgress,
  EncodedFileType,
  FileOutput,
  RoomCompositeEgressRequest,
  RoomEgress,
  RoomServiceClient,
} from 'livekit-server-sdk';

const apiKey='<apikey>'
const apiSecret='<secret>'
const livekitUrl='ws://localhost:7880'

const roomService = new RoomServiceClient(livekitUrl, apiKey, apiSecret);
async function createMeetingWithAutoRecording(roomName) {
  const folder = `meetings/${roomName}`;

  const room = await roomService.createRoom({
    name: roomName,

    egress: new RoomEgress({
      room: new RoomCompositeEgressRequest({
        roomName,
        layout: "grid",
        fileOutputs: [
          new FileOutput({
            fileType: EncodedFileType.MP4,
            filepath: `/out/${folder}/${roomName}-video-{time}.mp4`,
          }),
        ],
      }),

      tracks: new AutoTrackEgress({
        filepath: `/out/${folder}/audio/{publisher_identity}-{track_id}-{time}.ogg`,
      }),
    }),
  });

  console.log(
    `Room ${room.name} created. Recording to local disk.`
  );

  return room;
}

createMeetingWithAutoRecording("<room-name>")
  .catch(console.error);