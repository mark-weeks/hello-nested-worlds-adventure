export const $ = id => document.getElementById(id);
export const params = new URLSearchParams(location.search);
const key = localStorage.getItem('nw_beta_key') || '';
export const seed = params.get('seed') || '';
export const status = text => { $('status').textContent = text; };
function checkInvitation() {
  if (key !== (localStorage.getItem('nw_beta_key') || '')) {
    throw new Error('This browser is now using a different invitation. Reload this page to continue.');
  }
}

export async function api(path, body) {
  // Another tab can replace the invitation while a form or request is open.
  checkInvitation();
  const response = await fetch(path, {method: body ? 'POST' : 'GET',
    headers: {'X-Beta-Key': key, 'Content-Type': 'application/json'},
    ...(body ? {body: JSON.stringify({...body, seed})} : {}), cache: 'no-store'});
  const data = await response.json();
  checkInvitation();
  if (response.status === 428 || (response.status === 503 && data.participation_required)) {
    status('Review the participation notice before trying this request again. The request was not saved.');
    if (await globalThis.EnfoldedParticipation.recover(response, data)) {
      throw new Error(body
        ? 'The participation notice is now accepted. Your previous change was not saved. Choose that action again.'
        : 'The participation notice is now accepted. Load this page again to continue.');
    }
  }
  if (!response.ok || data.error) throw new Error(data.error || 'Please try again.');
  return data;
}

// A revised notice can interrupt either page. The retry only re-reads data.
// No interrupted write (including publication) is automatically replayed.
export function openPage(load) {
  const retry = $('retry');
  async function read() {
    retry.hidden = true;
    try { await load(); }
    catch (e) { status(e.message); retry.hidden = false; }
  }
  retry.onclick = read;
  globalThis.EnfoldedParticipation.ensure().then(read).catch(e => status(e.message));
}
