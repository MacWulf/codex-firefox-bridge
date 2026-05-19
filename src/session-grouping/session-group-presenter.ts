import type { DeliverableBucket } from "./deliverable-group.js";
import type { LogicalSessionGroup } from "./logical-session-group.js";

export type SessionGroupPresentation = {
  capability: "logical-only" | "native-tab-groups" | "external-substitute";
  degraded: boolean;
  reason?: string;
  sessions: Array<{
    sessionId: string;
    title: string;
    tabIds: number[];
    origins: Record<number, "agent" | "user">;
    color?: string;
    collapsed?: boolean;
    nativeGroupId?: number;
  }>;
  deliverables: {
    title: string;
    tabIds: number[];
    color?: string;
    collapsed?: boolean;
    nativeGroupId?: number;
  } | null;
};

export type SessionGroupPresenter = {
  present(input: {
    groups: LogicalSessionGroup[];
    deliverableBucket: DeliverableBucket | null;
  }): Promise<SessionGroupPresentation>;
};

export class LogicalOnlySessionGroupPresenter implements SessionGroupPresenter {
  async present(input: {
    groups: LogicalSessionGroup[];
    deliverableBucket: DeliverableBucket | null;
  }): Promise<SessionGroupPresentation> {
    return {
      capability: "logical-only",
      degraded: true,
      reason: "Native Firefox tabGroups unavailable; using logical Codex grouping that approximates Chrome session and deliverable grouping.",
      sessions: input.groups
        .map((group) => ({
          sessionId: group.sessionId,
          title: group.title,
          tabIds: [...group.tabIds],
          origins: { ...group.tabOrigins },
        }))
        .sort((a, b) => a.sessionId.localeCompare(b.sessionId)),
      deliverables: input.deliverableBucket
        ? {
            title: input.deliverableBucket.title,
            tabIds: [...input.deliverableBucket.tabIds],
          }
        : null,
    };
  }
}
