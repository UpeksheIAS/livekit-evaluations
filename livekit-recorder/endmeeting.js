function delay(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

export class EgressCompletionError extends Error {}

async function waitForCompletion({ egressClient, egressId, pollIntervalMs, timeoutMs, sleep }) {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    const recordings = await egressClient.listEgress({ egressId });
    const status = Array.isArray(recordings) ? recordings[0]?.status : undefined;

    if (status === 3) {
      return;
    }
    if (status === 4 || status === 5) {
      throw new EgressCompletionError(`Recording ${egressId} failed with status ${status}.`);
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new EgressCompletionError(`Timed out waiting for recording ${egressId} to complete.`);
    }
    await sleep(Math.min(pollIntervalMs, remaining));
  }
}

export async function endMeeting({
  roomName,
  egressClient,
  roomService,
  pollIntervalMs = 1000,
  timeoutMs = 60000,
  sleep = delay,
}) {
  const recordings = await egressClient.listEgress({ roomName, active: true });
  const egressIds = recordings.map(recording => recording.egressId);

  for (const egressId of egressIds) {
    await egressClient.stopEgress(egressId);
  }
  for (const egressId of egressIds) {
    await waitForCompletion({ egressClient, egressId, pollIntervalMs, timeoutMs, sleep });
  }

  await roomService.deleteRoom(roomName);
  return { roomName, stoppedEgressIds: egressIds };
}
