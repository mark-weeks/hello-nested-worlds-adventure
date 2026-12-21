Section: Changed

- **Place descriptions lead with current conditions and lasting traces**
  (`multiverse/description.py`, `docs/design/visual-language.md`,
  `tests/test_node_description.py`, `tests/test_commit_discover.py`). In the
  owner's Round 6 follow-up, Pale Dawn Mirror's unchanging opening hid a
  repair. Its glass condition now starts the paragraph, 112 characters earlier.
  Across all 15 seed 382 galaxies, a disturbance, settling, fracture or
  completed constellation shown alone now starts after 55–57 characters,
  just after density and drift. A region reads as restless when an alert
  clears its earlier settling, even in the 135 of 148 regions where a solve
  followed by an alert restores the original danger level. Each snapshot
  ends with the original aspect.
  **Verified:** Ruff passed on the changed Python files. 122 focused tests
  passed, including two readers, birth replay and a galaxy action that
  changed density from 418 to 376 at settlement. The seed 382 regression
  tries all four v3 actions independently at each of 4,208 places.
  All 14,795 material changes altered the text. All 2,037 attempts without
  a local effect kept it identical.
  **Irreversibility check:** none — only the read-time wording changes. Birth
  data, golden pins, migrations, chronicle writes, world metadata and era
  names are untouched. No new action or player authority is introduced.
