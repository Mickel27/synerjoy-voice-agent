import { BackendComplianceClient } from './backend-compliance.client';

describe('BackendComplianceClient', () => {
  it('sends HMAC-signed POST to /internal/dialer/authorize', async () => {
    const mockFetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ allowed: true }),
    });

    const client = new BackendComplianceClient(
      'http://backend-api:3000/',
      'super-secret-key',
      mockFetch as unknown as typeof fetch,
    );

    const res = await client.authorizeOutboundCall({
      callId: 'c1',
      tenantId: 't1',
      campaignId: 'camp1',
      contactId: 'cnt1',
      destinationE164: '+573001234567',
      agentType: 'intent',
    });

    expect(res).toEqual({ allowed: true });
    expect(mockFetch).toHaveBeenCalledWith(
      'http://backend-api:3000/internal/dialer/authorize',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'content-type': 'application/json',
          'x-synerjoy-timestamp': expect.any(String),
          'x-synerjoy-signature': expect.stringMatching(/^[a-f0-9]{64}$/),
        }),
      }),
    );
  });

  it('throws on non-2xx responses from backend-api', async () => {
    const mockFetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 401,
      text: async () => 'Invalid signature',
    });

    const client = new BackendComplianceClient(
      'http://backend-api:3000',
      'bad-secret',
      mockFetch as unknown as typeof fetch,
    );

    await expect(
      client.authorizeOutboundCall({
        callId: 'c1',
        tenantId: 't1',
        campaignId: 'camp1',
        contactId: 'cnt1',
        destinationE164: '+573001234567',
        agentType: 'intent',
      }),
    ).rejects.toThrow('401');
  });
});
