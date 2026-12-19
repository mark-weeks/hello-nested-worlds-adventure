// Works a tumbler seal's code out from the tries its question lists, the way
// a player does: the code is the one arrangement every listed answer fits.
const COUNT = {none: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6};

export function tumblerCode(prompt) {
  const [, length, symbols] = /Its code is (\w+) different digits, each from 1 to (\d)/.exec(prompt);
  const tries = [...prompt.matchAll(/((?:\d )+\d): (\w+) in place, (\w+) misplaced/g)]
    .map(([, digits, placed, misplaced]) => ({digits: digits.split(' '), placed: COUNT[placed], misplaced: COUNT[misplaced]}));
  const fits = [];
  const build = code => {
    if (code.length < COUNT[length]) {
      for (let d = 1; d <= Number(symbols); d++) if (!code.includes(String(d))) build([...code, String(d)]);
      return;
    }
    const ok = tries.every(({digits, placed, misplaced}) => {
      const right = digits.filter((d, i) => code[i] === d).length;
      return right === placed && digits.filter(d => code.includes(d)).length - right === misplaced;
    });
    if (ok) fits.push(code.join(''));
  };
  build([]);
  if (fits.length !== 1) throw new Error(`the tries leave ${fits.length} codes: ${prompt}`);
  return fits[0];
}
