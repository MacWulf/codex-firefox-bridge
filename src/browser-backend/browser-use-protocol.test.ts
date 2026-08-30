import assert from "node:assert/strict";
import test from "node:test";

import {
  normalizeBrowserActionResult,
  parseBrowserUseRequest,
  planBrowserAction,
} from "./browser-use-protocol.js";

test("maps current browser methods onto Waterfox commands", () => {
  const cases = [
    ["attach", "attachTab"],
    ["detach", "detachTab"],
    ["executeCdpWithCachedExpression", "executeCdp"],
    ["getTabs", "getTabs"],
  ] as const;

  for (const [method, expectedCommand] of cases) {
    const request = parseBrowserUseRequest({ id: 1, method, params: { session_id: "session-1" } });
    const plan = planBrowserAction(request);
    assert.equal(plan.command.command, expectedCommand);
    assert.equal(plan.command.session_id, "session-1");
  }
});

test("returns native values and preserves cached execution shape", () => {
  assert.deepEqual(
    normalizeBrowserActionResult("getTabs", { ok: true, value: [{ id: 7, url: "https://example.com" }] }),
    [{ id: 7, url: "https://example.com" }],
  );
  assert.deepEqual(
    normalizeBrowserActionResult("executeCdpWithCachedExpression", { ok: true, value: { result: 42 } }),
    { kind: "executed", result: { result: 42 } },
  );
});

test("does not advertise page APIs the signed Waterfox add-on cannot execute", () => {
  const info = normalizeBrowserActionResult("getInfo", {
    ok: true,
    value: { name: "Firefox", type: "extension", metadata: {} },
  }) as { apiSupportOverrides: Record<string, boolean> };

  assert.equal(info.apiSupportOverrides["Tab.screenshot"], false);
  assert.equal(info.apiSupportOverrides["Tab.playwright"], false);
  assert.equal(info.apiSupportOverrides["Tab.goto"], false);
});

test("turns Waterfox failures into actionable request errors", () => {
  assert.throws(
    () => normalizeBrowserActionResult("executeCdp", {
      ok: false,
      message: "Remote debugging is unavailable.",
      hint: "Use a supported browser action.",
    }),
    /Remote debugging is unavailable\. Use a supported browser action\./,
  );
});
