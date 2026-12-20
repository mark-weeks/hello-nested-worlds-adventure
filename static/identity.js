import { $, api, openPage, params, status } from './account-page.js';

function publication(profile) {
  const label = $('profile-link');
  label.textContent = profile.published ? 'Published as ' + profile.name + '. ' : 'Your profile is unpublished.';
  if (profile.published) {
    const share = document.createElement('a');
    share.textContent = 'View and share your profile';
    share.href = '/identity?participant=' + encodeURIComponent(profile.id);
    label.append(share);
  }
}

async function editIdentity() {
  const { profile } = await api('/profile');
  $('profile-name').textContent = profile.name;
  for (const id of ['bio', 'goals', 'avatar']) $(id).value = profile[id];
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
        avatar: $('avatar').value, published: $('published').checked,
      });
      publication(saved.profile);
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
  const avatar = document.createElement('p');
  avatar.textContent = ({lantern: '🏮', leaf: '🍃', star: '✦', river: '≋'})[profile.avatar] + ' ' + profile.avatar;
  avatar.setAttribute('aria-label', profile.avatar + ' avatar');
  const visitor = $('visitor');
  visitor.replaceChildren(avatar);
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
