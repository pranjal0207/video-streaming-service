// Port: one conditional write. Returns true if written, false if an equal-or-newer version is already there.
// interface Table { setIfNewer(videoId, field, value, version: string): Promise<boolean> }
// Each asset (video / thumbnail) has its own version attribute so they cannot clobber each other.

export class InMemoryTable {
  constructor() { this.items = new Map(); }
  async setIfNewer(videoId, field, value, version) {
    const item = this.items.get(videoId) ?? {};
    if (item[`${field}Version`] !== undefined && item[`${field}Version`] >= version) return false;
    this.items.set(videoId, { ...item, videoId, [field]: value, [`${field}Version`]: version });
    return true;
  }
}
