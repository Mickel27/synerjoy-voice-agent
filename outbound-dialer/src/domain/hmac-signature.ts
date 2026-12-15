import { createHmac } from 'node:crypto';

export interface SignedHeaders {
  'x-synerjoy-timestamp': string;
  'x-synerjoy-signature': string;
}

export function signInternalPayload(
  rawBody: string,
  secret: string,
  timestampSec = Math.floor(Date.now() / 1000),
): SignedHeaders {
  const signature = createHmac('sha256', secret)
    .update(`${timestampSec}.${rawBody}`)
    .digest('hex');

  return {
    'x-synerjoy-timestamp': String(timestampSec),
    'x-synerjoy-signature': signature,
  };
}
