import { useCallback, useEffect, useRef, useState } from "react";
import { withKey } from "../auth.js";
import { AVATARS, avatarGlyph, menuStep } from "../account.js";

// Sound and the player's own things sit in the page corner on the living
// scene and the world map. The right panel keeps what drives play.
export default function AccountBar({ playerName, participantId, seed, node, soundOn, onToggleSound, scoreVolume, onScoreVolume }) {
  const [open, setOpen] = useState(false);
  const [profile, setProfile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const root = useRef(null), button = useRef(null), menu = useRef(null);

  const readProfile = useCallback(async () => {
    const response = await fetch(withKey(`/profile?seed=${encodeURIComponent(seed)}`), { cache: "no-store" });
    const data = await response.json();
    if (!response.ok || !data.profile) throw new Error(data.error || "");
    return data.profile;
  }, [seed]);

  // The avatar belongs to the invited participant, known once the shared
  // world has welcomed this tab.
  useEffect(() => {
    let current = true;
    setProfile(null);
    if (participantId) readProfile().then(p => { if (current) setProfile(p); }, () => {});
    return () => { current = false; };
  }, [participantId, readProfile]);

  const close = useCallback((refocus) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  }, []);

  const items = () => [...(menu.current?.querySelectorAll('[role^="menuitem"]:not(:disabled)') || [])];

  // Opening hands the keyboard to the menu; a press outside it closes it.
  useEffect(() => {
    if (!open) return undefined;
    const all = items();
    (all.find(item => item.getAttribute("aria-checked") === "true") || all[0])?.focus();
    const outside = (event) => { if (!root.current?.contains(event.target)) close(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open, close]);

  const onMenuKey = (event) => {
    if (event.key === "Escape") { event.stopPropagation(); close(true); return; }
    if (event.key === "Tab") { close(false); return; }
    const all = items();
    const at = all.indexOf(document.activeElement);
    const next = menuStep(all.length, at, event.key);
    if (next !== at) { event.preventDefault(); all[next]?.focus(); }
  };

  // A save sends the whole profile, so the rest is read fresh first: the
  // Journal page may have changed the bio or goals since this menu opened.
  const choose = async (avatar) => {
    if (busy || avatar === profile?.avatar) return;
    setBusy(true); setStatus("");
    try {
      const latest = await readProfile();
      const response = await fetch(withKey("/profile/save"), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bio: latest.bio, goals: latest.goals, avatar, published: latest.published, seed }),
      });
      const data = await response.json();
      if (await globalThis.EnfoldedParticipation?.recover(response, data)) {
        throw new Error("The participation notice is now accepted. The avatar was not saved. Choose it again.");
      }
      if (!response.ok || !data.profile) throw new Error(data.error || "");
      setProfile(data.profile);
      setStatus("Avatar saved.");
    } catch (error) {
      setStatus(error.message || "The avatar was not saved. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const glyph = avatarGlyph(profile?.avatar, playerName);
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
      <span aria-hidden="true">{glyph}</span>
    </button>
    {open && <div id="account-menu" className="account-menu" role="menu" aria-label="Account" ref={menu} onKeyDown={onMenuKey}>
      <p className="account-who"><span aria-hidden="true">{glyph}</span> <b>{playerName}</b></p>
      {profile && <div className="account-avatars" role="group" aria-label="Avatar">
        <span className="account-label" aria-hidden="true">Avatar</span>
        {AVATARS.map(([id, mark, label]) => <button key={id} role="menuitemradio" aria-checked={profile.avatar === id}
          aria-label={label} title={label} disabled={busy} onClick={() => choose(id)}><span aria-hidden="true">{mark}</span></button>)}
      </div>}
      <p className="quiet account-status" role="status">{status}</p>
      <a role="menuitem" href={`${journal}#identity`}>Identity <small>Name and public profile</small></a>
      <a role="menuitem" href={journal}>Journal</a>
      <a role="menuitem" href="/guide">Player's Guide ↗</a>
      <a role="menuitem" href="/ideas">Ideas</a>
    </div>}
  </div>;
}
