// Port: the three SQS verbs the worker needs. Nothing else may depend on the SDK.
// interface Queue { send(body: string); receive(): Promise<{body, receiveCount, receipt}|null>; delete(receipt) }

export class InMemoryQueue {
  // Fake with SQS semantics: a received message is hidden for `visibilityMs`, then reappears
  // (receiveCount+1) unless deleted. `now` is injectable so tests control the clock.
  constructor({ visibilityMs = 30_000, now = () => Date.now() } = {}) {
    Object.assign(this, { visibilityMs, now, msgs: [], seq: 0 });
  }
  async send(body) { this.msgs.push({ body, id: ++this.seq, visibleAt: 0, receiveCount: 0 }); }
  async receive() {
    const m = this.msgs.find((x) => x.visibleAt <= this.now());
    if (!m) return null;
    m.receiveCount++;
    m.visibleAt = this.now() + this.visibilityMs;
    return { body: m.body, receiveCount: m.receiveCount, receipt: m.id };
  }
  async delete(receipt) { this.msgs = this.msgs.filter((x) => x.id !== receipt); }
}
