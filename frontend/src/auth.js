// Beta invite-key plumbing.
//
// Testers arrive on a URL like `/app?key=nw_<hex>&name=Alice`. The static
// shell loads ungated, but every data / WebSocket call is gated behind the
// invite key, so the app has to read the key out of its own URL and forward
// it. The key is stashed in localStorage so it survives client-side
// navigation (and page reloads without the query string).

import "../../static/clientlogic.js";

const KEY_STORE = "nw_beta_key";

const params = new URLSearchParams(
  typeof location !== "undefined" ? location.search : "",
);

const urlKey = params.get("key");
// What this tab remembers for one viewer (the threshold they stood at, the
// chat lines they were shown, the text they had not sent) does not pass to another invitation opened in
// the same tab.
try {
  if (urlKey && typeof localStorage !== "undefined" && typeof sessionStorage !== "undefined"
      && urlKey !== localStorage.getItem(KEY_STORE)) {
    sessionStorage.removeItem("nw_threshold");
    sessionStorage.removeItem("nw_chat_lines");
    sessionStorage.removeItem("nw_puzzle_echoes");
    sessionStorage.removeItem("nw_drafts");
  }
} catch { /* storage unavailable: nothing was remembered */ }
const invitedName = globalThis.EnfoldedClient.rememberInvite(
  params, typeof localStorage !== "undefined" ? localStorage : null,
);
if (urlKey && typeof localStorage !== "undefined") {
  // The shared entry rule has saved the key and name for full-page returns.
  if (typeof history !== "undefined" && typeof location !== "undefined") {
    const address = new URL(location.href);
    address.searchParams.delete("key");
    address.searchParams.delete("name");
    history.replaceState(null, "", address);
  }
}

export function betaKey() {
  if (typeof localStorage !== "undefined") {
    const stored = localStorage.getItem(KEY_STORE);
    if (stored) return stored;
  }
  return urlKey || "";
}

// A short mark of the invitation in use, for telling one viewer's remembered
// state from another's without keeping the key beside it. Every tab shares
// the stored invitation, so a tab compares this mark on each read: another
// tab may have changed the invitation since. Not a secret and not a proof:
// thirty-two bits of a hash, enough to notice a different invitation.
export function inviteMark() {
  let hash = 0x811c9dc5;
  for (const ch of betaKey()) hash = Math.imul(hash ^ ch.codePointAt(0), 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, "0");
}

// Append `?key=` (or `&key=`) to a same-origin URL when a beta key is present.
// No-op when the gate is off (no key), so local dev URLs stay clean.
export function withKey(url) {
  const key = betaKey();
  if (!key) return url;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}key=${encodeURIComponent(key)}`;
}

// Player name suggested by the invite URL (`&name=`), if any.
export function urlName() {
  return invitedName;
}
