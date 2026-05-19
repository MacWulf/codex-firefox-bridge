import { EventForwarder } from "./event-forwarder.js";
import { SessionRegistry } from "./session-registry.js";

export class HeartbeatController {
  constructor(
    private readonly registry: SessionRegistry,
    private readonly events: EventForwarder,
  ) {}

  heartbeat(sessionId: string, now = Date.now()): boolean {
    return this.registry.heartbeat(sessionId, now);
  }

  async cleanup(now = Date.now(), staleAfterMs = 30_000): Promise<Array<{ sessionId: string; tabs: number[] }>> {
    const detached = this.registry.cleanupStale(now, staleAfterMs);
    for (const item of detached) {
      for (const tabId of item.tabs) {
        await this.events.forward({
          sessionId: item.sessionId,
          tabId,
          type: "browser.detached",
          payload: { reason: "heartbeat_timeout" },
        });
      }
    }
    return detached;
  }
}
