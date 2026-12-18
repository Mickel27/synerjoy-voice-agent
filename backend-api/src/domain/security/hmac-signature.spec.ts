import {
  signInternalPayload,
  verifyInternalSignature,
} from './hmac-signature';

describe('hmac-signature', () => {
  const secret = 'test-internal-secret-value';
  const rawBody = JSON.stringify({ callId: 'call-1', status: 'completed' });

  it('signs and verifies a valid payload within timestamp skew', () => {
    const nowSec = 1_765_000_000;
    const headers = signInternalPayload(rawBody, secret, nowSec);

    const result = verifyInternalSignature({
      rawBody,
      timestampHeader: headers['x-synerjoy-timestamp'],
      signatureHeader: headers['x-synerjoy-signature'],
      secret,
      nowSec: nowSec + 30,
    });

    expect(result).toEqual({ valid: true });
  });

  it('rejects expired timestamps beyond allowed skew', () => {
    const nowSec = 1_765_000_000;
    const headers = signInternalPayload(rawBody, secret, nowSec - 400);

    const result = verifyInternalSignature({
      rawBody,
      timestampHeader: headers['x-synerjoy-timestamp'],
      signatureHeader: headers['x-synerjoy-signature'],
      secret,
      nowSec,
    });

    expect(result).toEqual({ valid: false, reason: 'timestamp_expired' });
  });

  it('rejects tampered payloads or wrong secret', () => {
    const nowSec = 1_765_000_000;
    const headers = signInternalPayload(rawBody, secret, nowSec);

    expect(
      verifyInternalSignature({
        rawBody: '{"callId":"tampered"}',
        timestampHeader: headers['x-synerjoy-timestamp'],
        signatureHeader: headers['x-synerjoy-signature'],
        secret,
        nowSec,
      }),
    ).toEqual({ valid: false, reason: 'invalid_signature' });

    expect(
      verifyInternalSignature({
        rawBody,
        timestampHeader: headers['x-synerjoy-timestamp'],
        signatureHeader: headers['x-synerjoy-signature'],
        secret: 'wrong-secret',
        nowSec,
      }),
    ).toEqual({ valid: false, reason: 'invalid_signature' });
  });

  it('rejects missing or non-integer timestamps', () => {
    expect(
      verifyInternalSignature({
        rawBody,
        secret,
      }),
    ).toEqual({ valid: false, reason: 'missing_headers' });

    expect(
      verifyInternalSignature({
        rawBody,
        timestampHeader: 'not-a-number',
        signatureHeader: 'abc',
        secret,
      }),
    ).toEqual({ valid: false, reason: 'invalid_timestamp' });
  });
});
