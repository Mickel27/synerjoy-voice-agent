import { PhoneNumberE164 } from './phone-number-e164.vo';

describe('PhoneNumberE164', () => {
  it('accepts a valid Colombian E.164 mobile number', () => {
    const phone = PhoneNumberE164.create('+57 300 123 4567');
    expect(phone.toString()).toBe('+573001234567');
    expect(phone.toMasked()).toBe('+5730*****67');
  });

  it('rejects non-Colombian or malformed numbers', () => {
    expect(() => PhoneNumberE164.create('+13001234567')).toThrow();
    expect(() => PhoneNumberE164.create('3001234567')).toThrow();
    expect(() => PhoneNumberE164.create('+57300123')).toThrow();
  });
});
