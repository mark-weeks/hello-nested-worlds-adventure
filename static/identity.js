import { $, api, openPage, params, status } from './account-page.js';
import { AVATARS, avatarFor, initial } from './avatars.js';

function portrait(avatar, size) {
  const image = new Image(size, size);
  image.src = avatar.src;
  image.alt = avatar.name + ' avatar';
  return image;
}

function avatarChoices(profile) {
  const choices = $('avatars');
  choices.replaceChildren();
  const selected = avatarFor(profile.avatar);
  $('preview').replaceChildren(selected ? portrait(selected, 80) : initial(profile.name));
  for (const avatar of AVATARS) {
    const label = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'avatar';
    radio.required = true;
    radio.value = avatar.id;
    radio.checked = selected === avatar;
    radio.onchange = () => $('preview').replaceChildren(portrait(avatar, 80));
    const image = portrait(avatar, 52);
    image.alt = '';
    label.append(radio, image, avatar.name);
    choices.append(label);
  }
}

function publication(profile) {
  const label = $('profile-link');
  label.textContent = profile.published ? 'Published as ' + $('profile-name').textContent + '. ' : 'Your profile is unpublished.';
  if (profile.published) {
    const share = document.createElement('a');
    share.textContent = 'View and share your profile';
    share.href = '/identity?participant=' + encodeURIComponent(profile.id);
    label.append(share);
  }
}

// A public name has its own save. Editing it must never publish a draft
// or resubmit a stale avatar, and saving a draft must never claim a name.
function nameEditor(profile, limit, formerNames) {
  const edit = $('edit-name'), form = $('name-form'), input = $('traveler-name');
  const feedback = $('name-status'), cancel = $('cancel-name');
  const submit = form.querySelector('button[type="submit"]');
  const current = $('profile-name');
  const choices = $('reserved-names');
  function reservations(names) {
    choices.replaceChildren();
    choices.hidden = true;
    if (!Number.isInteger(limit) || limit <= 1) return;
    $('name-limit').textContent = Array.isArray(names)
      ? `${names.length + 1} of ${limit} names used, including your current one.`
      : `You can use up to ${limit} distinct names, including your current one.`;
    if (!Array.isArray(names) || !names.length) return;
    choices.hidden = false;
    choices.append('Reuse a previous name');
    for (const name of names) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = name;
      button.onclick = () => {
        if (submit.disabled) return;
        input.value = name;
        clearWarning();
        input.focus();
      };
      choices.append(button);
    }
  }
  reservations(formerNames);
  const show = open => {
    edit.setAttribute('aria-expanded', String(open));
    form.hidden = !open;
    input.removeAttribute('aria-invalid');
    feedback.textContent = '';
    if (open) {
      input.value = current.textContent;
      input.focus();
      input.select();
    } else edit.focus();
  };
  edit.hidden = false;
  edit.onclick = () => show(form.hidden);
  cancel.onclick = () => show(false);
  form.onkeydown = event => {
    if (event.key === 'Escape' && !submit.disabled) show(false);
  };
  function clearWarning() {
    input.removeAttribute('aria-invalid');
    feedback.textContent = '';
  }
  input.oninput = clearWarning;
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const name = input.value.trim();
    const expected = current.textContent;
    if (name === expected) { show(false); return; }
    if (!name || [...name].length > 32) {
      feedback.textContent = 'Enter a name with 1 to 32 characters.';
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      return;
    }
    feedback.textContent = 'Checking name…';
    edit.disabled = cancel.disabled = submit.disabled = input.readOnly = true;
    try {
      const {participant, former_names} = await api('/profile/name', {name, expected_name: expected});
      if (participant?.id !== profile.id || !participant.name) throw new Error('Reload to check your current name.');
      current.textContent = participant.name;
      reservations(former_names);
      try { localStorage.setItem('nw_player_name', participant.name); } catch { /* welcome restores it */ }
      publication(profile);
      edit.disabled = false;
      show(false);
      feedback.textContent = 'Name saved.';
    } catch (e) {
      feedback.textContent = e.message;
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      input.select();
    } finally {
      edit.disabled = cancel.disabled = submit.disabled = input.readOnly = false;
    }
  };
}

async function editIdentity() {
  const { profile, can_rename, name_limit, former_names } = await api('/profile');
  $('profile-name').textContent = profile.name;
  if (can_rename) nameEditor(profile, name_limit, former_names);
  for (const id of ['bio', 'goals']) $(id).value = profile[id];
  avatarChoices(profile);
  $('published').checked = profile.published;
  publication(profile);
  $('identity').hidden = false;
  // Keep save and publication feedback beside the button on narrow screens.
  $('profile-form').after($('status'));
  status('');
  $('profile-form').onsubmit = async event => {
    event.preventDefault();
    // An implicit submit or requestSubmit() can have no submitter.
    const button = event.currentTarget.querySelector('button[type="submit"]');
    if (button.disabled) return;
    button.disabled = true;
    try {
      const saved = await api('/profile/save', {
        bio: $('bio').value, goals: $('goals').value,
        avatar: event.currentTarget.elements.avatar.value, published: $('published').checked,
      });
      profile.published = saved.profile.published;
      publication(profile);
      status('Profile saved.');
    } catch (e) { status(e.message); }
    finally { button.disabled = false; }
  };
}

async function publicProfile() {
  if (!params.get('participant')?.trim()) {
    status('This profile link is incomplete.');
    return;
  }
  const { profile } = await api('/profile?participant=' + encodeURIComponent(params.get('participant')));
  document.querySelector('h1').textContent = profile.name;
  if (!profile.published) {
    status('This traveler has not published a profile.');
    return;
  }
  const avatar = avatarFor(profile.avatar);
  const visitor = $('visitor');
  visitor.replaceChildren(avatar ? portrait(avatar, 96) : initial(profile.name));
  for (const [title, value] of [['Bio', profile.bio], ['Goals', profile.goals]]) {
    const heading = document.createElement('h2');
    heading.textContent = title;
    const text = document.createElement('p');
    text.textContent = value;
    visitor.append(heading, text);
  }
  visitor.hidden = false;
  status('Published profile');
}

if (params.has('participant')) {
  $('identity').remove();
  document.querySelector('h1').textContent = 'Traveler profile';
  document.title = 'Traveler profile · Enfolded';
  openPage(publicProfile);
} else {
  openPage(editIdentity);
}
