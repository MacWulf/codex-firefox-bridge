import type { BrowserControlEvent } from "./types.js";

export type BrowserControlEventListener = (event: BrowserControlEvent) => void | Promise<void>;

export class EventForwarder {
  readonly #listeners = new Set<BrowserControlEventListener>();
  readonly #now: () => number;

  constructor(now: () => number = () => Date.now()) {
    this.#now = now;
  }

  addListener(listener: BrowserControlEventListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async forward(input: {
    sessionId: string;
    tabId: number;
    type?: string;
    payload?: unknown;
  }): Promise<BrowserControlEvent> {
    const event: BrowserControlEvent = {
      sessionId: input.sessionId,
      tabId: input.tabId,
      type: input.type?.trim() || "browser.unknown",
      payload: input.payload ?? null,
      timestamp: this.#now(),
    };

    await Promise.allSettled([...this.#listeners].map((listener) => safeCall(listener, event)));
    return event;
  }
}

async function safeCall(listener: BrowserControlEventListener, event: BrowserControlEvent): Promise<void> {
  await listener(event);
}
