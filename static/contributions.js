// Private Journal only. Both counts and the list come from credited records,
// never inferred from a display name, activity, or the current set of rooms.
(() => {
  function total(number, singular, plural) {
    const label = document.createElement('span');
    const count = document.createElement('strong');
    count.textContent = number.toLocaleString();
    label.append(count, ' ', number === 1 ? singular : plural);
    return label;
  }

  function render(section, {achievements}, link) {
    section.replaceChildren();
    section.hidden = achievements === undefined;
    if (section.hidden) return;
    const heading = document.createElement('h2');
    heading.textContent = 'My contributions';
    section.append(heading);
    if (achievements === null) {
      const message = document.createElement('p');
      message.textContent = 'Your contribution totals and recent solves are unavailable right now.';
      section.append(message);
      return;
    }
    const {solved, constellations, recent} = achievements;
    const totals = document.createElement('div');
    totals.className = 'totals';
    totals.append(total(solved, 'puzzle solved', 'puzzles solved'),
      total(constellations, 'constellation finished', 'constellations finished'));
    const note = document.createElement('p');
    note.className = 'muted';
    note.textContent = 'Your correct answers count, including renewed questions. You finish a constellation by solving the last room or system when the set first lights.';
    section.append(totals, note);
    if (!recent.length) return;

    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Recent contributions';
    const list = document.createElement('ul');
    for (const item of recent) {
      const row = document.createElement('li');
      row.append(item.kind === 'constellation' ? 'Finished the constellation at ' : 'Solved a puzzle at ', link(item.node));
      const stamp = new Date(item.recorded_at.replace(' ', 'T') + 'Z');
      if (Number.isFinite(stamp.getTime())) {
        const time = document.createElement('time');
        time.dateTime = stamp.toISOString();
        time.textContent = stamp.toLocaleDateString(undefined, {dateStyle: 'medium'});
        row.append(' · ', time);
      }
      list.append(row);
    }
    details.append(summary, list);
    section.append(details);
  }

  globalThis.EnfoldedContributions = {render};
})();
