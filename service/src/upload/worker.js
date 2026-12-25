// After the bytes are in S3 the API calls enqueueUploadReceived(); a worker calls runOnce() in a loop.
// Guarantees: at-least-once delivery from the queue + a done-set keyed by videoId => effect applied once
// (as long as the done-set write and the effect are both idempotent/retryable, see README).

export const enqueueUploadReceived = (queue, { videoId, userId, key }) =>
  queue.send(JSON.stringify({ type: 'upload.received', videoId, userId, key }));

/**
 * @param {{queue, dlq, done: {has(id):Promise<boolean>, add(id):Promise<void>}, handle(job):Promise<void>, maxReceives?: number}} deps
 * @returns 'empty' | 'ok' | 'duplicate' | 'failed' | 'dead'
 */
export async function runOnce({ queue, dlq, done, handle, maxReceives = 3 }) {
  const msg = await queue.receive();
  if (!msg) return 'empty';
  if (msg.receiveCount > maxReceives) { // poison: park it for a human, stop the retry loop
    await dlq.send(msg.body);
    await queue.delete(msg.receipt);
    return 'dead';
  }
  try {
    const job = JSON.parse(msg.body);
    const dup = await done.has(job.videoId);
    if (!dup) { await handle(job); await done.add(job.videoId); }
    await queue.delete(msg.receipt); // delete last: a crash before this line means redelivery, never loss
    return dup ? 'duplicate' : 'ok';
  } catch (err) {
    console.error(`upload job failed (receive ${msg.receiveCount})`, err);
    return 'failed'; // leave it: it reappears after the visibility timeout with receiveCount+1
  }
}
