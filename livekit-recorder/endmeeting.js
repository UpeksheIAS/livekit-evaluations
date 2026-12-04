import {
  EgressClient,
  RoomServiceClient,
} from "livekit-server-sdk";

const livekitUrl = "http://localhost:7880";
const apiKey='<apikey>'
const apiSecret='<secret>'

const roomName = process.argv[2] || "<room-name>";

const egress = new EgressClient(livekitUrl, apiKey, apiSecret);
const roomService = new RoomServiceClient(
  livekitUrl,
  apiKey,
  apiSecret
);

async function endMeeting() {
  try {
    console.log(`Ending meeting: ${roomName}`);

    // Find active recordings for this room
    const recordings = await egress.listEgress({
      roomName,
      active: true,
    });

    // Stop each active recording
    for (const recording of recordings) {
      console.log(`Stopping recording: ${recording.egressId}`);

      await egress.stopEgress(recording.egressId);

      // Wait until Egress reports that the recording is complete
      let completed = false;

      for (let i = 0; i < 60; i++) {
        await new Promise(resolve => setTimeout(resolve, 1000));

        const info = await egress.listEgress({
          egressId: recording.egressId,
        });

        if (info.length && info[0].status === 3) {
          completed = true;
          break;
        }

        if (info.length && (info[0].status === 4 || info[0].status === 5)) {
          throw new Error(
            `Recording failed. Egress status: ${info[0].status}`
          );
        }
      }

      if (!completed) {
        throw new Error("Timed out waiting for recording completion");
      }

      console.log("Recording completed successfully.");
    }

    // Delete the room only after recording is complete
    await roomService.deleteRoom(roomName);

    console.log(`Room ${roomName} deleted successfully.`);
    console.log("Meeting ended.");

  } catch (error) {
    console.error("Failed to end meeting:", error);
    process.exitCode = 1;
  }
}

endMeeting();
