import { useCallback, useEffect, useRef, useState } from "react";
import { betaKey } from "../auth.js";
import { menuStep } from "../account.js";
import { AVATARS, avatarFor, initial } from "../../../static/avatars.js";

const SWITCHED = "This browser is now using a different invitation. Reload this page before changing the avatar.";

// The invitation this page started with. Every tab shares the stored
// invitation, so another tab can change it under this one at any moment:
// before the world welcomes this tab, between a failed read and its retry,
// or while the menu is open. The profile is only ever read and saved under
// this one, and only while the browser still holds it.
const PAGE_KEY = betaKey();
const sameInvitation = () => betaKey() === PAGE_KEY;

// Sound and the player's own things sit in the page corner on the living
// scene and the world map. The right panel keeps what drives play.
export default function AccountBar({ playerName, participantId, seed, node, soundOn, onToggleSound, scoreVolume, onScoreVolume }) {
  const [open, setOpen] = useState(false);
  const [profile, setProfile] = useState(null);
  // "loading", "failed" (the read can be asked again) or "switched" (it cannot).
  const [reading, setReading] = useState("idle");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const root = useRef(null), button = useRef(null), menu = useRef(null);
  const turns = useRef(0);
  // Whether a failed read has been asked again from the open menu.
  const [retried, setRetried] = useState(false);

  const load = useCallback(async () => {
    const turn = ++turns.current;
    const settle = (state, read = null) => { if (turn === turns.current) { setProfile(read); setReading(state); } };
    if (!sameInvitation()) { settle("switched"); return; }
    setReading("loading");
    try {
      const response = await fetch(`/profile?seed=${encodeURIComponent(seed)}`, { headers: { "X-Beta-Key": PAGE_KEY }, cache: "no-store" });
      const data = await response.json();
      if (!response.ok || !data.profile) throw new Error(data.error || "");
      if (sameInvitation()) settle("idle", data.profile); else settle("switched");
    } catch {
      settle(sameInvitation() ? "failed" : "switched");
    }
  }, [seed]);

  // The avatar belongs to the invited participant, known once the shared
  // world has welcomed this tab.
  useEffect(() => {
    setProfile(null); setReading("idle"); setStatus("");
    if (participantId) load();
    return () => { turns.current += 1; };
  }, [participantId, load]);

  const close = useCallback((refocus) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  }, []);

  const items = () => [...(menu.current?.querySelectorAll('[role^="menuitem"]:not(:disabled)') || [])];

  // Opening hands the keyboard to the menu; a press outside it closes it.
  useEffect(() => {
    if (!open) return undefined;
    // A read that failed is asked again each time the menu opens.
    if (participantId && !profile && reading === "failed") { setRetried(true); load(); }
    const all = items();
    (all.find(item => item.getAttribute("aria-checked") === "true") || all[0])?.focus();
    const outside = (event) => { if (!root.current?.contains(event.target)) close(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open, close]);

  // The loading or retry item leaves the menu when the read succeeds. If the keyboard
  // was on it, hand it to the avatar now shown, so Escape and the arrow keys
  // still reach the menu.
  useEffect(() => {
    if (!open || !menu.current || menu.current.contains(document.activeElement)) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    const all = items();
    (all.find(item => item.getAttribute("aria-checked") === "true") || all[0])?.focus();
  }, [open, profile, reading]);

  const onMenuKey = (event) => {
    if (event.key === "Escape") { event.stopPropagation(); close(true); return; }
    if (event.key === "Tab") { close(false); return; }
    const all = items();
    const at = all.indexOf(document.activeElement);
    const next = menuStep(all.length, at, event.key, profile ? AVATARS.length : 0);
    if (next !== at) { event.preventDefault(); all[next]?.focus(); }
  };

  // Only the avatar is sent, so a bio, goals or visibility saved on the
  // Identity page meanwhile stays as it is.
  const choose = async (avatar) => {
    if (busy || !profile || avatar === profile.avatar) return;
    if (!sameInvitation()) { setStatus(SWITCHED); return; }
    setBusy(true); setStatus("");
    try {
      const response = await fetch("/profile/avatar", {
        method: "POST", headers: { "Content-Type": "application/json", "X-Beta-Key": PAGE_KEY },
        body: JSON.stringify({ avatar, seed }),
      });
      const data = await response.json();
      if (await globalThis.EnfoldedParticipation?.recover(response, data)) {
        throw new Error("The participation notice is now accepted. The avatar was not saved. Choose it again.");
      }
      if (!response.ok || !data.profile) throw new Error(data.error || "");
      if (data.profile.id !== profile.id) throw new Error(SWITCHED);
      setProfile(data.profile);
      setStatus("Avatar saved.");
    } catch (error) {
      setStatus(error.message || "The avatar was not saved. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const avatar = avatarFor(profile?.avatar);
  const portrait = avatar ? <img src={avatar.src} alt="" width="40" height="40" />
    : <span aria-hidden="true">{initial(playerName)}</span>;
  const journal = `/journal?seed=${seed}&node=${encodeURIComponent(node.name)}`;
  return <div className="account-bar" role="group" aria-label="Sound and account" ref={root}>
    <button id="btn-sound" className="corner-button" aria-label="Mute sound" aria-pressed={!soundOn}
      title={soundOn ? "Mute sound" : "Sound is muted. Unmute"} onClick={onToggleSound}>
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" />
        {soundOn ? <path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" /> : <path d="M17 9l5 6M22 9l-5 6" />}
      </svg>
    </button>
    <input className="corner-volume" aria-label="Score volume" title="Volume" type="range" min="0" max="1" step=".05"
      value={scoreVolume} onChange={e => onScoreVolume(Number(e.target.value))} />
    <button id="btn-account" className="corner-button avatar" ref={button} aria-haspopup="menu" aria-expanded={open}
      aria-controls="account-menu" aria-label={`Account menu for ${playerName}`} title="Account"
      onClick={() => setOpen(v => !v)}
      onKeyDown={e => { if (e.key === "ArrowDown" && !open) { e.preventDefault(); setOpen(true); } }}>
      {portrait}
    </button>
    {open && <div id="account-menu" className="account-menu" role="menu" aria-label="Account" ref={menu} onKeyDown={onMenuKey}>
      <p className="account-who">{portrait} <b>{playerName}</b></p>
      {/* Reserve the initial focus target until the profile arrives. If the
          player has moved on, the active link keeps focus through the read. */}
      {PAGE_KEY && !profile && !retried && (reading === "idle" || reading === "loading") &&
        <span className="account-label" role="menuitem" tabIndex={-1} aria-disabled="true">Loading avatar…</span>}
      {profile && <div className="account-avatars" role="group" aria-label="Avatar">
        <span className="account-label">Avatar · {avatar?.name || "Choose one"}</span>
        {AVATARS.map(({id, src, name}) => <button key={id} role="menuitemradio" aria-checked={profile.avatar === id}
          aria-label={name} title={name} aria-disabled={busy} onClick={() => choose(id)}>
          <img src={src} alt="" width="42" height="42" />
        </button>)}
      </div>}
      {/* Kept in place while the read is asked again, so the keyboard is not dropped mid-retry. */}
      {!profile && (reading === "failed" || (reading === "loading" && retried)) && <button className="account-retry" role="menuitem"
        aria-disabled={reading === "loading"} onClick={() => { if (reading === "failed") { setRetried(true); load(); } }}>
        {reading === "loading" ? "Loading your avatar…" : "Your avatar could not be loaded. Try again"}</button>}
      <p className="quiet account-status" role="status">{reading === "switched" ? SWITCHED : status}</p>
      <a role="menuitem" href="/identity">Identity <small>Name and public profile</small></a>
      <a role="menuitem" href={journal}>Journal</a>
      <a role="menuitem" href="/privacy">Privacy &amp; recording</a>
      <a role="menuitem" href="/guide">Player's Guide ↗</a>
      <a role="menuitem" href="/ideas">Ideas</a>
    </div>}
  </div>;
}
