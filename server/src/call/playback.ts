// Marks acknowledge playback, even after OpenAI has finished generating.
export class Playback {
  private readonly marks = new Map<string, { itemId: string; endMs: number }>();
  private readonly items = new Map<string, { sentMs: number; playedMs: number }>();
  private sequence = 0;

  queue(itemId: string, durationMs: number): string {
    const item = this.items.get(itemId) || { sentMs: 0, playedMs: 0 };
    item.sentMs += durationMs;
    this.items.set(itemId, item);
    const name = `audio-${++this.sequence}`;
    this.marks.set(name, { itemId, endMs: item.sentMs });
    return name;
  }
  acknowledge(name: string | undefined): void {
    const mark = name === undefined ? undefined : this.marks.get(name);
    if (name === undefined || !mark) return;
    const item = this.items.get(mark.itemId);
    if (item) item.playedMs = Math.max(item.playedMs, mark.endMs);
    this.marks.delete(name);
  }
  interrupt(): { itemId: string; audioEndMs: number }[] {
    const pendingIds = new Set([...this.marks.values()].map(mark => mark.itemId));
    const cutoffs = [...pendingIds].map(itemId => ({ itemId, audioEndMs: Math.floor(this.items.get(itemId)?.playedMs || 0) }));
    // Clear before sending Twilio clear: marks returned for discarded audio must be ignored.
    this.marks.clear();
    this.items.clear();
    return cutoffs;
  }
  get pending(): boolean { return this.marks.size > 0; }
}
