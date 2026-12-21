// The account menu and Identity page use the same artwork and saved IDs.
// Only a catalog match can choose an image URL.
export const AVATARS = [
  'lantern', 'leaf', 'star', 'river',
  'moth', 'fox', 'whale', 'owl',
  'compass', 'key', 'lyre', 'prism',
  'pilot', 'scribe', 'scout', 'weaver',
].map(id => ({
  id,
  name: id[0].toUpperCase() + id.slice(1),
  src: '/app/avatars/' + id + '.svg',
}));

export function avatarFor(id) {
  return AVATARS.find(avatar => avatar.id === id);
}

export function initial(name = '') {
  return [...name.trim()][0]?.toUpperCase() || '◈';
}
