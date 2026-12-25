export const TOPIC = 'video.engagement';

/** event: {id, type: 'comment'|'like', videoId, actorId, text?}. Keyed by videoId so one video's events stay ordered. */
export const publishEngagement = (broker, event) => broker.produce(TOPIC, event.videoId, event);

export class InMemoryAlertStore {
  constructor() { this.alerts = new Map(); }
  // Dedupe and store are ONE operation (a conditional put in a real DB), so there is no gap to crash in.
  async addIfAbsent(eventId, alert) {
    if (this.alerts.has(eventId)) return false;
    this.alerts.set(eventId, alert);
    return true;
  }
}

/** creatorOf(videoId) -> userId | undefined. Returns the handler to pass to broker.consume. */
export const alertHandler = ({ store, creatorOf }) => async ({ value: e }) => {
  const creatorId = await creatorOf(e.videoId);
  if (!creatorId || creatorId === e.actorId) return; // unknown video or self-engagement: nothing to alert, still commit
  await store.addIfAbsent(e.id, { eventId: e.id, creatorId, videoId: e.videoId, type: e.type, actorId: e.actorId });
};
