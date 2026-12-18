import { signInternalPayload } from '../domain/hmac-signature';
import {
  ComplianceClientPort,
  DialerAuthorizeRequest,
  DialerAuthorizeResponse,
} from '../domain/ports';

export class BackendComplianceClient implements ComplianceClientPort {
  private readonly baseUrl: string;

  constructor(
    baseUrl: string,
    private readonly internalSecret: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  async authorizeOutboundCall(
    request: DialerAuthorizeRequest,
  ): Promise<DialerAuthorizeResponse> {
    if (!this.baseUrl) {
      return { allowed: true };
    }

    const rawBody = JSON.stringify(request);
    const signedHeaders = signInternalPayload(rawBody, this.internalSecret);
    const response = await this.fetchImpl(
      `${this.baseUrl}/internal/dialer/authorize`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-correlation-id': request.callId,
          ...signedHeaders,
        },
        body: rawBody,
      },
    );

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      throw new Error(
        `Backend compliance authorization failed (${response.status}): ${errorText}`,
      );
    }

    return (await response.json()) as DialerAuthorizeResponse;
  }
}
