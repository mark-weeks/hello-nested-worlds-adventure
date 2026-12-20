// Optional product analytics (PostHog), off unless the server says otherwise.
//
// The operator turns it on with two settings on the server; this file then
// learns the project token, the host and this player's id from
// /analytics/config. Until that answer says `enabled`, no analytics code is
// even downloaded: the SDK and its session recorder live in their own chunk.
//
// What is kept out of PostHog:
//   - text typed into any field (the recorder masks every input);
//   - traveler chat, which is private between the people in it: the chat log
//     carries `ph-no-capture`, so it is neither replayed nor read on a click;
//   - the invitation key and invited name, should either ever appear in a URL;
//   - console output and network requests, which can carry both.
// Lines the player sent to a place or traveler are blocked the same way.
// Recording also stops whenever the participation notice reopens.
// The page's security policy allows scripts from this server only, so the
// recorder is bundled here and nothing is loaded from PostHog at run time.

import { withKey } from "./auth.js";

const SECRET_PARAMS = ["key", "name"];

// Remove the invitation key and name from one URL-shaped string. Anything
// that is not a URL comes back unchanged.
export function scrubUrl(value) {
  if (typeof value !== "string" || !/[?&](key|name)=/.test(value)) return value;
  try {
    const url = new URL(value, "https://enfolded.invalid");
    for (const param of SECRET_PARAMS) url.searchParams.delete(param);
    return value.startsWith("/") ? `${url.pathname}${url.search}${url.hash}` : url.toString();
  } catch {
    return value.replace(/([?&])(key|name)=[^&#]*/g, "$1$2=removed");
  }
}

// PostHog's before_send hook: every string property passes through scrubUrl,
// whichever property a future SDK version puts an address in.
export function scrubEvent(event) {
  if (!event || paused) return null;
  for (const bag of [event.properties, event.$set, event.$set_once]) {
    if (!bag) continue;
    for (const [name, value] of Object.entries(bag)) {
      if (typeof value === "string") bag[name] = scrubUrl(value);
    }
  }
  return event;
}

export function analyticsOptions(config) {
  return {
    api_host: config.host,
    defaults: "2026-08-30",
    person_profiles: "identified_only",
    disable_external_dependency_loading: true,
    disable_surveys: true,
    opt_in_site_apps: false,
    capture_performance: false,
    enable_recording_console_log: false,
    before_send: scrubEvent,
    session_recording: {
      maskAllInputs: true,
      recordHeaders: false,
      recordBody: false,
      // The scene is drawn on a canvas; without this a replay of it is blank.
      // Two small frames a second keep the upload light on a tester's line.
      captureCanvas: { recordCanvas: true, canvasFps: 2, canvasQuality: "0.3" },
      canvasCapture: { resolutionScale: 0.5 },
    },
  };
}

let started = false;
let paused = false;
let client = null;
let ask = null;

// While the participation notice is in front of the player nothing is
// recorded or sent: they have not agreed to the text they are reading. When
// it closes, the server is asked again, and only an answer that says
// `enabled` (it refuses until the notice is accepted) resumes recording.
export async function noticeChanged(open) {
  if (!client) return;
  if (open) {
    paused = true;
    client.stopSessionRecording();
    return;
  }
  try {
    const response = await ask(withKey("/analytics/config"));
    const config = response.ok ? await response.json() : null;
    if (!config || config.enabled !== true || !paused) return;
    paused = false;
    client.startSessionRecording();
  } catch { /* still paused */ }
}
if (typeof document !== "undefined") {
  document.addEventListener("enfolded:notice", event => { noticeChanged(event.detail?.open === true); });
}

// Called once the participation notice has been answered. Never throws and
// never delays the app: every failure leaves analytics off.
export async function startAnalytics(fetcher = globalThis.fetch,
                                     load = () => Promise.all([
                                       import("posthog-js/dist/module.no-external"),
                                       import("posthog-js/dist/posthog-recorder"),
                                     ]).then(([sdk]) => sdk.default)) {
  if (started) return false;
  try {
    const response = await fetcher(withKey("/analytics/config"));
    if (!response.ok) return false;
    const config = await response.json();
    if (!config || config.enabled !== true || !config.key || !config.host || !config.distinct_id) {
      return false;
    }
    const posthog = await load();
    if (started) return false;
    started = true;
    client = posthog;
    ask = fetcher;
    posthog.init(config.key, analyticsOptions(config));
    posthog.identify(config.distinct_id);
    return true;
  } catch {
    return false;
  }
}

export function resetAnalyticsForTests() { started = false; paused = false; client = null; ask = null; }
