import {
  LiveKitSipDialerAdapter,
  MockTelephonyDialerAdapter,
  normalizeLiveKitHttpUrl,
} from './telephony.adapter';

describe('telephony.adapter', () => {
  it('normalizes wss/ws URLs to https/http', () => {
    expect(normalizeLiveKitHttpUrl('wss://lk.example.com')).toBe(
      'https://lk.example.com',
    );
    expect(normalizeLiveKitHttpUrl('ws://localhost:7880')).toBe(
      'http://localhost:7880',
    );
  });

  it('routes intent and rag dispatches to the matching LiveKit agent name', async () => {
    const dispatchClient = {
      createDispatch: jest.fn().mockResolvedValue({ id: 'disp-1' }),
    };
    const sipClient = {
      createSipParticipant: jest.fn().mockResolvedValue({
        participantId: 'part-1',
        sipCallId: 'sip-1',
      }),
    };

    const adapter = new LiveKitSipDialerAdapter(dispatchClient, sipClient, {
      sipOutboundTrunkId: 'ST_123',
      intentAgentName: 'synerjoy-cobranza-agent',
      ragAgentName: 'synerjoy-voicebot-rag',
    });

    await adapter.dispatchOutboundCall({
      callId: 'call-1',
      tenantId: 'tenant-1',
      campaignId: 'camp-1',
      contactId: 'cnt-1',
      destinationE164: '+573001234567',
      agentType: 'rag',
      metadata: {
        leaseId: 'lease-1',
        concurrencyResource: 'pool:shared:calls',
      },
    });

    expect(dispatchClient.createDispatch).toHaveBeenCalledWith(
      expect.stringContaining('synerjoy-'),
      'synerjoy-voicebot-rag',
      expect.any(Object),
    );
    expect(sipClient.createSipParticipant).toHaveBeenCalledWith(
      'ST_123',
      '+573001234567',
      expect.any(String),
      expect.objectContaining({
        krispEnabled: true,
        participantMetadata: expect.stringContaining('"concurrencyResource":"pool:shared:calls"'),
      }),
    );
  });

  it('generates mock dispatch result cleanly', async () => {
    const mock = new MockTelephonyDialerAdapter();
    const res = await mock.dispatchOutboundCall({
      callId: 'call-mock-1',
      tenantId: 't1',
      campaignId: 'c1',
      contactId: 'cnt1',
      destinationE164: '+573001234567',
      agentType: 'intent',
      metadata: {},
    });
    expect(res.roomName).toContain('mock-room-');
    expect(res.sipParticipantId).toContain('mock-sip-');
  });
});
