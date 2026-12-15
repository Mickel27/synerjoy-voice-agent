import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { signInternalPayload } from '../../domain/security/hmac-signature';
import { EnvConfig } from '../config/env.schema';
import { InternalHmacGuard } from './internal-hmac.guard';

describe('InternalHmacGuard', () => {
  const secret = 'synerjoy-unit-test-secret';
  const configMock = {
    get: jest.fn().mockReturnValue(secret),
  } as unknown as ConfigService<EnvConfig, true>;

  const guard = new InternalHmacGuard(configMock);

  function buildContext(rawBody: string, headers: Record<string, string>) {
    return {
      switchToHttp: () => ({
        getRequest: () => ({
          rawBody: Buffer.from(rawBody, 'utf8'),
          headers,
        }),
      }),
    } as unknown as ExecutionContext;
  }

  it('allows requests with valid HMAC signature and fresh timestamp', () => {
    const rawBody = JSON.stringify({ callId: 'call-1' });
    const headers = signInternalPayload(rawBody, secret);

    expect(guard.canActivate(buildContext(rawBody, { ...headers }))).toBe(true);
  });

  it('throws UnauthorizedException when signature is missing or invalid', () => {
    const rawBody = JSON.stringify({ callId: 'call-1' });

    expect(() => guard.canActivate(buildContext(rawBody, {}))).toThrow(
      UnauthorizedException,
    );

    expect(() =>
      guard.canActivate(
        buildContext(rawBody, {
          'x-synerjoy-timestamp': String(Math.floor(Date.now() / 1000)),
          'x-synerjoy-signature': 'deadbeef',
        }),
      ),
    ).toThrow(UnauthorizedException);
  });
});
