const COLOMBIA_E164_REGEX = /^\+57[0-9]{10}$/;

/**
 * Value Object para números telefónicos en formato E.164 restringidos a Colombia (+57).
 */
export class PhoneNumberE164 {
  private constructor(private readonly value: string) {}

  static create(raw: string): PhoneNumberE164 {
    const normalized = raw.replace(/[\s\-()]/g, '');
    if (!COLOMBIA_E164_REGEX.test(normalized)) {
      throw new Error(
        `Invalid Colombian E.164 phone number: expected +57 followed by 10 digits`,
      );
    }
    return new PhoneNumberE164(normalized);
  }

  toString(): string {
    return this.value;
  }

  toMasked(): string {
    return `${this.value.slice(0, 5)}*****${this.value.slice(-2)}`;
  }
}
