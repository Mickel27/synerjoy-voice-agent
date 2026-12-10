import {
  LiveKitAgentDispatchLike,
  LiveKitSipAdapter,
  LiveKitSipClientLike,
  normalizeLiveKitHttpUrl,
} from './livekit-sip.adapter';

describe('LiveKitSipAdapter', () => {
  const agentDispatchMock: jest.Mocked<LiveKitAgentDispatchLike> = {
    createDispatch: jest.fn(),
  };

  const sipClientMock: jest.Mocked<LiveKitSipClientLike> = {
    createSipParticipant: jest.fn(),
  };

  const adapter = new LiveKitSipAdapter(agentDispatchMock, sipClientMock, {
    sipOutboundTrunkId: 'ST_outbound_123',
    agentName: 'synerjoy-cobranza-agent',
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('normalizes ws/wss URLs to http/https for LiveKit REST clients', () => {
    expect(normalizeLiveKitHttpUrl('wss://synerjoy.livekit.cloud')).toBe(
      'https://synerjoy.livekit.cloud',
    );
    expect(normalizeLiveKitHttpUrl('ws://localhost:7880')).toBe(
      'http://localhost:7880',
    );
    expect(normalizeLiveKitHttpUrl('https://synerjoy.livekit.cloud')).toBe(
      'https://synerjoy.livekit.cloud',
    );
  });

  it('dispatches agent and creates SIP participant with expected metadata', async () => {
    agentDispatchMock.createDispatch.mockResolvedValue({ id: 'AD_001' });
    sipClientMock.createSipParticipant.mockResolvedValue({
      participantId: 'PA_001',
      sipCallId: 'SCL_001',
    });

    const result = await adapter.dispatchOutboundCall({
      callId: 'call-99',
      tenantId: 'tenant-1',
      campaignId: 'camp-2026',
      contactId: 'contact-7',
      destinationE164: '+573001234567',
      agentType: 'intent',
      metadata: {
        nombre_deudor: 'Ana Perez',
        leaseId: 'lease-abc',
      },
    });

    expect(result.roomName).toMatch(/^synerjoy-camp-2026-call-99-[a-f0-9]{6}$/);
    expect(result.sipParticipantId).toBe('PA_001');
    expect(result.dispatchId).toBe('AD_001');

    expect(agentDispatchMock.createDispatch).toHaveBeenCalledWith(
      result.roomName,
      'synerjoy-cobranza-agent',
      {
        metadata: JSON.stringify({
          callId: 'call-99',
          tenantId: 'tenant-1',
          campaignId: 'camp-2026',
          contactId: 'contact-7',
          agentType: 'intent',
          nombre_deudor: 'Ana Perez',
          leaseId: 'lease-abc',
        }),
      },
    );

    expect(sipClientMock.createSipParticipant).toHaveBeenCalledWith(
      'ST_outbound_123',
      '+573001234567',
      result.roomName,
      {
        participantIdentity: 'contact-contact-7',
        participantName: 'Ana Perez',
        participantMetadata: JSON.stringify({
          callId: 'call-99',
          tenantId: 'tenant-1',
          campaignId: 'camp-2026',
          contactId: 'contact-7',
          leaseId: 'lease-abc',
        }),
        playDialtone: false,
        krispEnabled: true,
        waitUntilAnswered: false,
      },
    );
  });

  it('propagates errors when LiveKit SIP call fails', async () => {
    agentDispatchMock.createDispatch.mockResolvedValue({ id: 'AD_002' });
    sipClientMock.createSipParticipant.mockRejectedValue(
      new Error('LiveKit SIP 503'),
    );

    await expect(
      adapter.dispatchOutboundCall({
        callId: 'call-100',
        tenantId: 'tenant-1',
        campaignId: 'camp-2026',
        contactId: 'contact-8',
        destinationE164: '+573001234567',
        agentType: 'rag',
        metadata: {},
      }),
    ).rejects.toThrow('LiveKit SIP 503');
  });
});
