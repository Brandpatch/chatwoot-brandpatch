import { isInBoth, numbersIn } from '../numbers';

describe('numbersIn', () => {
  it.each([
    ['es', 'Son 50 dólares.', '50'],
    ['es', 'Son cincuenta dólares.', '50'],
    ['es', 'treinta y cinco', '35'],
    ['es', 'dos mil ciento veinticinco', '2125'],
    ['es', '20 mil', '20000'],
    ['es', '1.500 pesos', '1500'],
    ['es', '19,99', '19.99'],
    ['es', 'a las 15:00', '3'],
    ['es', 'a las 11:15', '15'],
    ['es', 'cero siete tres', '073'],
    ['en', 'It is $1,500.', '1500'],
    ['en', 'two hundred and ten', '210'],
    ['en', 'fifteen hundred', '1500'],
    ['en', 'January fifteenth', '15'],
    ['en', 'the twenty-first', '21'],
    ['en', 'the 15th', '15'],
    ['en', '0 7 3', '073'],
    ['en', '7442 9018', '74429018'],
    ['en', 'half past four', '30'],
  ])('in %s, «%s» has %s', (language, text, number) => {
    expect([...numbersIn(text, language)]).toContain(number);
  });

  it.each([
    ['es', 'Son cincuenta y cinco.', '50'],
    ['es', 'Son 150.', '50'],
    ['es', 'cinco, seis', '11'],
    ['es', 'Un momento.', '1'],
    ['en', 'fifty-five', '50'],
    ['en', 'No one.', '1'],
    ['en', 'Once a week.', '11'],
  ])('in %s, «%s» has no %s', (language, text, number) => {
    expect([...numbersIn(text, language)]).not.toContain(number);
  });
});

describe('isInBoth', () => {
  const languages = ['es', 'en'];

  it('looks for the number in what was said and in what was heard', () => {
    const isRight = (said, heard) => isInBoth('50', { said, heard }, languages);
    expect(isRight('Son cincuenta.', 'It is $50.')).toBe(true);
    expect(isRight('Son cincuenta.', 'It is $15.')).toBe(false);
    expect(isRight('Son quince.', 'It is $50.')).toBe(false);
    expect(isRight('Son cincuenta.', '')).toBe(false);
  });

  it('looks for what the number is of, too', () => {
    const isRight = (one, said, heard) =>
      isInBoth(one, { said, heard }, languages);
    expect(isRight('50 libras', 'Son £50.', 'It is £50.')).toBe(true);
    expect(isRight('50 libras', 'Cincuenta libras.', 'Fifty pounds.')).toBe(
      true
    );
    expect(isRight('50 libras', '50 minutos.', '50 minutes.')).toBe(false);
    expect(isRight('15 de enero', 'El quince de enero.', 'January 15th.')).toBe(
      true
    );
    expect(isRight('15 de enero', 'El 15 de julio.', 'July 15th.')).toBe(false);
    expect(isRight('3 de la tarde', 'A las 3 de la tarde.', '3 PM.')).toBe(
      true
    );
    expect(isRight('50 por ciento', 'Es el 50%.', 'It is 50%.')).toBe(true);
    expect(isRight('50 por ciento', 'Cincuenta por ciento.', '50%.')).toBe(
      true
    );
    // As it was said, whatever figures the translation has.
    expect(
      isRight('tres cuartos de hora', 'Tres cuartos de hora.', '45 minutes.')
    ).toBe(true);
  });

  it('looks for a word as it was said', () => {
    const isRight = (said, heard) =>
      isInBoth('miércoles', { said, heard }, languages);
    expect(isRight('Repito: el Miércoles.', 'I repeat: Wednesday.')).toBe(true);
    expect(isRight('Está bien.', 'All right.')).toBe(false);
    expect(isRight('Repito: el miércoles.', '')).toBe(false);
  });
});
