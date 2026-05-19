import { BrowserControlAdapter } from "./browser-control-adapter.js";
import type { BrowserControlFailure } from "./types.js";

export class FirefoxBrowserControlAdapter extends BrowserControlAdapter {
  getCapabilities(): {
    browser: "firefox";
    supportsChromeDebuggerProtocol: false;
    supportsExtensionNativeMessaging: true;
    supportsRuntimeContentInjection: true;
  } {
    return {
      browser: "firefox",
      supportsChromeDebuggerProtocol: false,
      supportsExtensionNativeMessaging: true,
      supportsRuntimeContentInjection: true,
    };
  }

  override sendCommand(command: string, sessionId?: string, tabId?: number): BrowserControlFailure {
    return {
      ...super.sendCommand(command, sessionId, tabId),
      hint: "Firefox adapter exposes browser-control events through normalized extension/native-host contracts; use a remote-debug bridge for privileged protocol events.",
    };
  }
}
