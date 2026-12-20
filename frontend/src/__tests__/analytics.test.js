import { beforeEach, describe, expect, it } from "vitest";
import { analyticsOptions, resetAnalyticsForTests, scrubEvent, scrubUrl, startAnalytics } from "../analytics.js";

const config = { enabled: true, key: "phc_test", host: "https://us.i.posthog.com", distinct_id: "0123456789abcdef" };
const answer = (body, ok = true) => async () => ({ ok, json: async () => body });

function fakeSdk() {
  const calls = [];
  return { calls, init: (...args) => calls.push(["init", ...args]), identify: id => calls.push(["identify", id]) };
}

describe("product analytics start", () => {
  beforeEach(() => resetAnalyticsForTests());

  it("does not load the SDK when the server says analytics is off", async () => {
    let loaded = 0;
    const load = async () => { loaded += 1; return fakeSdk(); };
    expect(await startAnalytics(answer({ enabled: false }), load)).toBe(false);
    expect(await startAnalytics(answer(config, false), load)).toBe(false);
    expect(await startAnalytics(answer({ ...config, distinct_id: "" }), load)).toBe(false);
    expect(await startAnalytics(async () => { throw new Error("offline"); }, load)).toBe(false);
    expect(loaded).toBe(0);
  });

  it("starts once, with the server's token, host and player id", async () => {
    const sdk = fakeSdk();
    expect(await startAnalytics(answer(config), async () => sdk)).toBe(true);
    expect(await startAnalytics(answer(config), async () => sdk)).toBe(false);
    expect(sdk.calls.map(call => call[0])).toEqual(["init", "identify"]);
    expect(sdk.calls[0][1]).toBe("phc_test");
    expect(sdk.calls[0][2].api_host).toBe("https://us.i.posthog.com");
    expect(sdk.calls[1][1]).toBe("0123456789abcdef");
  });

  it("stays off when the SDK cannot be loaded", async () => {
    expect(await startAnalytics(answer(config), async () => { throw new Error("blocked"); })).toBe(false);
  });
});

describe("what analytics is told to leave out", () => {
  it("loads nothing from outside, masks every input and records no console or network", () => {
    const options = analyticsOptions(config);
    expect(options.disable_external_dependency_loading).toBe(true);
    expect(options.session_recording.maskAllInputs).toBe(true);
    expect(options.session_recording.recordBody).toBe(false);
    expect(options.enable_recording_console_log).toBe(false);
    expect(options.capture_performance).toBe(false);
    expect(options.before_send).toBe(scrubEvent);
  });

  it("removes the invitation key and name from addresses", () => {
    expect(scrubUrl("https://enfolded.example/app?key=nw_secret&name=Ada&depth=3"))
      .toBe("https://enfolded.example/app?depth=3");
    expect(scrubUrl("/history?limit=5&key=nw_secret")).toBe("/history?limit=5");
    expect(scrubUrl("https://enfolded.example/app")).toBe("https://enfolded.example/app");
    expect(scrubUrl("a line about a key")).toBe("a line about a key");
    expect(scrubUrl(7)).toBe(7);
  });

  it("scrubs every string property of an event before it is sent", () => {
    const event = scrubEvent({
      event: "$pageview",
      properties: { $current_url: "https://enfolded.example/app?key=nw_secret", $referrer: "https://enfolded.example/?name=Ada&key=nw_secret", depth: 3 },
      $set: { $initial_current_url: "https://enfolded.example/app?key=nw_secret" },
    });
    expect(JSON.stringify(event)).not.toContain("nw_secret");
    expect(JSON.stringify(event)).not.toContain("Ada");
    expect(event.properties.depth).toBe(3);
    expect(scrubEvent(null)).toBe(null);
  });
});
