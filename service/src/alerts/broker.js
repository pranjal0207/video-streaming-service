// Port: interface Broker { produce(topic, key, value); consume(topic, groupId, handler) }
// Contract: consume() delivers per-key in order and commits an offset ONLY after handler resolves.
// A throwing handler (or a crash) leaves the offset, so the message is redelivered. => at-least-once.
import { createHash } from 'node:crypto';

export class InMemoryBroker {
  constructor(partitions = 3) {
    this.log = Array.from({ length: partitions }, () => []); // partition -> [{key,value}]
    this.committed = new Map(); // `${group}:${partition}` -> next offset
    this.crashBeforeCommit = false; // test switch: simulate the process dying after handler, before commit
  }
  async produce(topic, key, value) {
    const p = createHash('md5').update(key).digest().readUInt32BE(0) % this.log.length;
    this.log[p].push({ key, value });
  }
  async consume(topic, group, handler) {
    for (let p = 0; p < this.log.length; p++) {
      const id = `${group}:${p}`;
      for (let o = this.committed.get(id) ?? 0; o < this.log[p].length; o++) {
        await handler({ key: this.log[p][o].key, value: this.log[p][o].value, partition: p, offset: o });
        if (this.crashBeforeCommit) { this.crashBeforeCommit = false; throw new Error('crash before commit'); }
        this.committed.set(id, o + 1);
      }
    }
  }
}
