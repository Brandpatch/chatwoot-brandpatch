// [brandpatch] The numbers of a sentence, in figures or in words, in Spanish and in
// English. It is for knowing whether one was said again, so a word that is often
// something else («un momento», «no one») is not a number here.

const LISTS = {
  es: {
    ones: 'cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte veintiuno veintidos veintitres veinticuatro veinticinco veintiseis veintisiete veintiocho veintinueve',
    tens: 'treinta cuarenta cincuenta sesenta setenta ochenta noventa',
    hundreds:
      'ciento doscientos trescientos cuatrocientos quinientos seiscientos setecientos ochocientos novecientos',
    others: { un: 1, una: 1, cien: 100, mil: 1000, media: 30 },
  },
  en: {
    ones: 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty',
    tens: 'thirty forty fifty sixty seventy eighty ninety',
    hundreds: 'hundred',
    ordinals:
      'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth',
    others: { thirtieth: 30, thousand: 1000, quarter: 15, half: 30 },
  },
};

const VALUES = Object.fromEntries(
  Object.entries(LISTS).map(([language, lists]) => {
    const read = (words, valueOf) =>
      words.split(' ').map((word, index) => [word, valueOf(index)]);
    const values = new Map([
      ...read(lists.ones, index => index),
      ...read(lists.tens, index => 30 + index * 10),
      ...read(lists.hundreds, index => (index + 1) * 100),
      ...(lists.ordinals ? read(lists.ordinals, index => index + 1) : []),
      ...Object.entries(lists.others),
    ]);
    return [language, values];
  })
);

const PIECE = /\d+(?:[.,:/]\d+)*|[a-z]+/g;
const THOUSANDS = /^\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?$/;
const PRICE = /^\d+[.,]\d{1,2}$/;

// «£50» and «50 libras» are the same, and in «50 por ciento» there is no 100.
const SIGNS = {
  es: { '£': 'libras', $: 'dolares', '€': 'euros', '%': 'porciento' },
  en: { '£': 'pounds', $: 'dollars', '€': 'euros', '%': 'percent' },
};
const SMALL_WORDS = new Set('las los del por una the and'.split(' '));

const fold = (text, language) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[£$€%]/g, sign => ` ${SIGNS[language][sign]} `)
    .replace(/\bpor ciento\b/g, 'porciento');

// «1.500», «19,99», «15:00» and «073».
const readFigures = piece => {
  if (THOUSANDS.test(piece)) {
    return [Number(piece.replace(/[.,](?=\d{3})/g, '').replace(',', '.'))];
  }
  if (PRICE.test(piece)) return [Number(piece.replace(',', '.'))];
  const [first, ...rest] = piece.split(/[.,:/]/);
  if (!rest.length) return first[0] === '0' ? [first, Number(first)] : [first];
  const hour = Number(first);
  const isAfternoon = piece.includes(':') && hour > 12;
  return [
    hour,
    ...(isAfternoon ? [hour - 12] : []),
    ...rest.map(Number).filter(Boolean),
  ];
};

// «Treinta | y cinco», «two hundred | and ten», and not «cinco, seis».
const goesOn = (value, { thousands, rest }) => {
  if (value === 1000) return !thousands;
  if (value === 100 && rest) return rest < 100;
  if (!rest) return thousands > 0;
  if (value >= 100 || !value) return false;
  return rest % 100 === 0 || (value < 10 && rest % 100 >= 20 && !(rest % 10));
};

const join = (value, { thousands, rest }) => {
  if (value === 1000) return { thousands: (rest || 1) * 1000, rest: 0 };
  if (value === 100 && rest) return { thousands, rest: rest * 100 };
  return { thousands, rest: rest + value };
};

/**
 * @param {string} text
 * @param {string} language - `es` or `en`.
 * @returns {Set<string>} With every way to read each one.
 */
export const numbersIn = (text, language) => {
  const line = fold(text, language);
  const found = new Set();
  const add = value => found.add(String(value));
  // A number in words that may go on, and the digits of a code, one by one.
  let open = null;
  let code = '';
  let end = 0;

  const close = () => {
    if (open && !open.isDoubtful) add(open.thousands + open.rest);
    open = null;
  };
  const closeCode = () => {
    if (code.length > 1) readFigures(code).forEach(add);
    code = '';
  };

  [...line.matchAll(PIECE)].forEach(({ 0: piece, index }) => {
    const between = line.slice(end, index);
    end = index + piece.length;
    if (/[^\s-]/.test(between)) close();
    if (/[^\s,.-]/.test(between)) closeCode();

    if (/^\d/.test(piece)) {
      close();
      readFigures(piece).forEach(add);
      if (/^\d+$/.test(piece)) {
        code += piece;
        // «20 mil».
        open = { thousands: 0, rest: Number(piece) };
      } else closeCode();
      return;
    }
    if (open && ['y', 'and'].includes(piece)) return;
    const value = VALUES[language].get(piece);
    if (value === undefined) {
      close();
      closeCode();
      return;
    }
    if (value < 10) code += value;
    else closeCode();
    if (open && goesOn(value, open)) open = join(value, open);
    else {
      close();
      open = {
        thousands: value === 1000 ? 1000 : 0,
        rest: value === 1000 ? 0 : value,
        isDoubtful: value === 1,
      };
    }
  });
  close();
  closeCode();
  return found;
};

/**
 * Whether what the service compared was said again, and the other one heard it. The
 * number has to be in the two texts. Of the rest («15 de enero») it is enough that it
 * was said: when it comes out as another thing the service warns again.
 * @param {string} one - «50», «19.99», «martes», «50 libras».
 * @param {Object} line - `{ said, heard }`, two texts.
 * @param {string[]} languages - The one of each text.
 */
export const isInBoth = (one, { said, heard }, [from, to]) => {
  const wordsOf = text => fold(text, from).match(/[a-z]+|\d+/g) ?? [];
  const isWord = word => /^[a-z]/.test(word) && !VALUES[from].has(word);
  const [words, saidWords] = [wordsOf(one), wordsOf(said)];
  if (!words.length || !heard) return false;
  if (words.some(isWord)) {
    if (` ${saidWords.join(' ')} `.includes(` ${words.join(' ')} `))
      return true;
    const matter = words.filter(
      word => isWord(word) && word.length > 2 && !SMALL_WORDS.has(word)
    );
    if (!matter.every(word => saidWords.includes(word))) return false;
  }
  const numbers = [...numbersIn(one, from)];
  const [inSaid, inHeard] = [numbersIn(said, from), numbersIn(heard, to)];
  return (
    numbers.length > 0 &&
    numbers.every(number => inSaid.has(number) && inHeard.has(number))
  );
};
