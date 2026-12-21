import { $, api, openPage, params, seed, status } from './account-page.js';
import './clientlogic.js';

// Old profile links must not start a private journal read on the way through.
// Only pass the opaque public ID, never the old query string.
if (params.has('participant') || location.hash === '#identity') {
  const target = new URL('/identity', location.origin);
  if (params.has('participant')) target.searchParams.set('participant', params.get('participant'));
  location.replace(target);
} else {
  let noteId = crypto.randomUUID();
  // The scene needs a place's address to open deep enough to show it. The
  // server sends each linked place's address beside the names.
  let addresses = {};
  function sceneHref(node) {
    const at = addresses[node];
    return '/app?node=' + encodeURIComponent(node) + (at ? '&at=' + encodeURIComponent(at) : '');
  }
  function link(node) {
    const a = document.createElement('a');
    a.textContent = node.replace(/-\d+$/, '');
    a.href = sceneHref(node);
    return a;
  }
  function renderChanges(changes) {
    const {eventLine, foldRipples} = globalThis.EnfoldedClient;
    const recap = $('recap');
    recap.replaceChildren();
    const events = changes.map(change => {
      const {event_id: id, node, text, phase, source_event_id} = change;
      const narration = phase && {text, phase, receiver: node, source_event_id};
      return {id, node, ...eventLine({id, narration}, text)};
    });
    for (const event of foldRipples(events)) {
      const row = document.createElement('article');
      const line = document.createElement('p');
      const destination = link(event.node);
      const lead = 'At ' + destination.textContent + ', ';
      // An intervention already names this destination. Keep its full
      // wording in the evidence and leave unverified prose untouched.
      const compact = event.records && event.text.startsWith(lead);
      line.append(destination, ' — ', compact ? event.text.slice(lead.length) : event.text);
      const details = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = 'Event details';
      details.append(summary);
      for (const record of event.records || [event]) {
        const source = document.createElement('p');
        const evidence = document.createElement('a');
        evidence.textContent = 'Recorded event #' + record.id;
        evidence.href = sceneHref(record.receiver || event.node);
        source.append(record.text, ' ', evidence);
        details.append(source);
      }
      row.append(line, details);
      recap.append(row);
    }
    if (!events.length) recap.textContent = 'No material changes recorded at your saved places or investigations yet.';
  }
  async function load() {
    const data = await api('/journal/data?seed=' + encodeURIComponent(seed));
    addresses = data.addresses || {};
    $('journal').hidden = false;
    const profile = data.profile;
    globalThis.EnfoldedContributions?.render($('contributions'), data, link);
    $('clear-home').hidden = !profile.home;
    $('home-label').replaceChildren();
    if (profile.home) $('home-label').append('Home bookmark: ', link(profile.home.node));
    else $('home-label').textContent = 'No home bookmark chosen.';
    $('notes').replaceChildren();
    for (const note of data.notes) {
      const card = document.createElement('article'); card.className = 'note';
      card.append(link(note.node));
      const text = document.createElement('p'); text.textContent = note.text; card.append(text);
      const edit = document.createElement('button'); edit.textContent = 'Edit note';
      edit.onclick = () => { noteId = note.id; $('place').value = note.node; $('note').value = note.text; $('note').focus(); };
      const remove = document.createElement('button'); remove.textContent = 'Delete note';
      remove.onclick = async () => { try { await api('/journal/note', {...note, text: ''}); await load(); status('Private note deleted.'); } catch (e) { status(e.message); } };
      card.append(edit, ' ', remove); $('notes').append(card);
    }
    if (!data.notes.length) $('notes').textContent = 'Your first question can begin here.';
    renderChanges(data.recap);
  }
  $('place').value = params.get('node') || localStorage.getItem('nw_last_node') || '';
  $('note-form').onsubmit = async event => {
    event.preventDefault();
    const button = event.currentTarget.querySelector('button[type="submit"]');
    if (button.disabled) return;
    button.disabled = true;
    try { await api('/journal/note', {id: noteId, node: $('place').value, text: $('note').value});
      noteId = crypto.randomUUID(); $('note').value = ''; await load(); status('Private note saved.');
    } catch (e) { status(e.message); } finally { button.disabled = false; }
  };
  $('home').onclick = async () => {
    try { await api('/profile/home', {node: $('place').value}); await load(); status('Private home bookmark saved.'); }
    catch (e) { status(e.message); }
  };
  $('clear-home').onclick = async () => {
    try { await api('/profile/home', {node: ''}); await load(); status('Home bookmark removed.'); }
    catch (e) { status(e.message); }
  };
  openPage(async () => {
    await load();
    status('Your journal is private.');
    if (location.hash === '#contributions' && !$('contributions').hidden) {
      $('contributions').focus();
      $('contributions').scrollIntoView({ block: 'start' });
    }
  });
}
