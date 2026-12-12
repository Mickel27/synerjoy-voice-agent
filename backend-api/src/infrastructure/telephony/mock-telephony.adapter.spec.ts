import { MockTelephonyAdapter } from './mock-telephony.adapter';

describe('MockTelephonyAdapter', () => {
  const adapter = new MockTelephonyAdapter();

  it('returns deterministic mock room, sipParticipantId and dispatchId', async () => {
    const result = await adapter.dispatchOutboundCall({
      callId: 'call-500',
      tenantId: 'tenant-1',
      campaignId: 'camp-1',
      contactId: 'contact-1',
      destinationE164: '+573001234567',
      agentType: 'intent',
      metadata: { source: 'test' },
    });

    expect(result.roomName).toMatch(/^mock-synerjoy-call-500-[a-f0-9]{8}$/);
    expect(result.sipParticipantId).toMatch(/^mock-sip-[a-f0-9]{8}$/);
    expect(result.dispatchId).toMatch(/^mock-dispatch-[a-f0-9]{8}$/);
  });
});
