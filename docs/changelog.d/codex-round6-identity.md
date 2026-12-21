Section: Fixed

- **Keep names, portraits and place descriptions current in the browser**
  (`frontend/src/App.jsx`, `frontend/src/components/AccountBar.jsx`,
  `frontend/public/`, rebuilt `static/app/`, `static/identity.html`,
  `static/identity.js`, `static/guide.html`,
  `server/handlers.py`, `persistence/participants.py`). The owner’s Round 6
  follow-up expands four emoji to 16 illustrated choices while retaining
  saved IDs. The account menu saves immediately. Identity previews before
  saving and offers a separate name edit on servers that support it. A
  taken name stays editable without publishing a draft. The editor
  shows the server’s name limit and explains that players can reuse
  earlier names. Empty, whitespace-only and overlong names now get
  the same accessible feedback. The decorative avatar checkmark has
  empty alternate text. The world follows live name changes and an
  old invitation cannot replace the current name on return. Tabs use
  Enfolded’s icon in SVG or ICO format.
  Returning to Elder River Instrument once showed a polished surface
  after someone engraved it. Cached visits now refresh the destination.
  A nearby puzzle solve can change the visible region’s description
  without travel. Material arrivals share a read within a 250 ms window.
  **Verified:** 51 focused server tests and wheel checks passed. Chromium
  loaded all 16 choices at 320 pixels, decoded both icon formats and
  preserved a saved choice on reload. A combined two-tab check updated
  the live account name and retained the avatar and position on return.
  On review, 9 account unit tests and 5 guide tests passed. The Node 20
  bundle rebuilt identically. Of 19 focused Chromium tests, 18 passed
  on the first run and one scene load passed on retry after a 5 s timeout.
  Three invalid names sent no requests. Correcting the entry to a
  32-character name sent one save.
  See the PR for the full test record and companion server changes.
  **Irreversibility check:** none — public artwork, an expanded avatar
  allowlist, name display and existing place reads. No migration, new
  chronicle write path, birth or golden change, world metadata pin or
  era bank change. The companion name service owns migration 0036.
