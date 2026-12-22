Section: Fixed

- **Enfolded tabs now show the spiral from the landing page’s social image**
  (`frontend/public/favicon.svg`, `frontend/public/favicon.ico`, rebuilt in `static/app/`).
  At the owner’s request, replaced the cube with the glowing squares from
  [og-image.png](https://github.com/mark-weeks/mark-weeks.github.io/blob/db26181d88959c0e5a38ae74b42e6ddf508af39c/og-image.png).
  Each square turns 14 degrees and spans 75% of the previous one. At tab sizes
  the SVG thickens the outlines and omits the smallest folds to keep the center visible.
  **Verified:** Ruff, Python (4,965 passed, 1 skipped), Vitest (464 passed), bundle
  freshness and installed-wheel smoke passed. A focused Playwright check covered
  8 local routes. All 3 ICO frames (16, 32 and 48 px) matched Chromium’s renders
  of the SVG pixel for pixel.
  **Irreversibility check:** none — only the icons and this entry changed.
  No migrations, world writes, continuity pins or era names changed.
