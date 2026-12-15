import { createHmac, timingSafeEqual } from 'node:crypto';

export const INTERNAL_SIGNATURE_HEADERS = {
  TIMESTAMP: 'x-synerjoy-timestamp',
  SIGNATURE: 'x-synerjoy-signature',
} as const;

const DEFAULT_MAX_SKEW_SECONDS = 300; // 5 minutos contra ataques de replay

export interface SignedHeaders {
  'x-synerjoy-timestamp': string;
  'x-synerjoy-signature': string;
}

export function computeInternalSignature(
  rawBody: string,
  secret: string,
  timestampSec: number,
): string {
  return createHmac('sha256', secret)
    .update(`${timestampSec}.${rawBody}`)
    .digest('hex');
}

export function signInternalPayload(
  rawBody: string,
  secret: string,
  timestampSec = Math.floor(Date.now() / 1000),
): SignedHeaders {
  return {
    'x-synerjoy-timestamp': String(timestampSec),
    'x-synerjoy-signature': computeInternalSignature(
      rawBody,
      secret,
      timestampSec,
    ),
  };
}

export interface VerifyInternalSignatureInput {
  rawBody: string;
  timestampHeader?: string;
  signatureHeader?: string;
  secret: string;
  nowSec?: number;
  maxSkewSec?: number;
}

export interface VerifyInternalSignatureResult {
  valid: boolean;
  reason?:
    | 'missing_headers'
    | 'invalid_timestamp'
    | 'timestamp_expired'
    | 'invalid_signature';
}

export function verifyInternalSignature(
  input: VerifyInternalSignatureInput,
): VerifyInternalSignatureResult {
  if (!input.timestampHeader || !input.signatureHeader) {
    return { valid: false, reason: 'missing_headers' };
  }

  const parsedTs = Number(input.timestampHeader);
  if (!Number.isFinite(parsedTs) || !Number.isInteger(parsedTs)) {
    return { valid: false, reason: 'invalid_timestamp' };
  }

  const nowSec = input.nowSec ?? Math.floor(Date.now() / 1000);
  const maxSkew = input.maxSkewSec ?? DEFAULT_MAX_SKEW_SECONDS;
  if (Math.abs(nowSec - parsedTs) > maxSkew) {
    return { valid: false, reason: 'timestamp_expired' };
  }

  const expected = computeInternalSignature(
    input.rawBody,
    input.secret,
    parsedTs,
  );

  const providedBuf = Buffer.from(input.signatureHeader.trim(), 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (providedBuf.length !== expectedBuf.length) {
    return { valid: false, reason: 'invalid_signature' };
  }

  if (!timingSafeEqual(providedBuf, expectedBuf)) {
    return { valid: false, reason: 'invalid_signature' };
  }

  return { valid: true };
}
