import { randomUUID } from 'node:crypto';
import { AgentDispatchClient, SipClient } from 'livekit-server-sdk';
import {
  OutboundCallRequest,
  OutboundCallResult,
  TelephonyPort,
} from '../domain/ports';

export interface LiveKitAgentDispatchLike {
  createDispatch(
    roomName: string,
    agentName: string,
    options?: { metadata?: string },
  ): Promise<{ id: string }>;
}

export interface LiveKitSipClientLike {
  createSipParticipant(
    sipTrunkId: string,
    number: string,
    roomName: string,
    opts?: {
      participantIdentity?: string;
      participantName?: string;
      participantMetadata?: string;
      playDialtone?: boolean;
      krispEnabled?: boolean;
      waitUntilAnswered?: boolean;
    },
  ): Promise<{ participantId: string; sipCallId: string }>;
}

export interface LiveKitDialerOptions {
  sipOutboundTrunkId: string;
  intentAgentName: string;
  ragAgentName: string;
}

export function normalizeLiveKitHttpUrl(url: string): string {
  if (url.startsWith('wss://')) {
    return `https://${url.slice('wss://'.length)}`;
  }
  if (url.startsWith('ws://')) {
    return `http://${url.slice('ws://'.length)}`;
  }
  return url;
}

function sanitizeSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'x';
}

export class LiveKitSipDialerAdapter implements TelephonyPort {
  constructor(
    private readonly agentDispatchClient: LiveKitAgentDispatchLike,
    private readonly sipClient: LiveKitSipClientLike,
    private readonly options: LiveKitDialerOptions,
  ) {}

  static fromCredentials(params: {
    livekitUrl: string;
    apiKey: string;
    apiSecret: string;
    sipOutboundTrunkId: string;
    intentAgentName: string;
    ragAgentName: string;
  }): LiveKitSipDialerAdapter {
    const httpUrl = normalizeLiveKitHttpUrl(params.livekitUrl);
    return new LiveKitSipDialerAdapter(
      new AgentDispatchClient(httpUrl, params.apiKey, params.apiSecret),
      new SipClient(httpUrl, params.apiKey, params.apiSecret),
      {
        sipOutboundTrunkId: params.sipOutboundTrunkId,
        intentAgentName: params.intentAgentName,
        ragAgentName: params.ragAgentName,
      },
    );
  }

  async dispatchOutboundCall(
    request: OutboundCallRequest,
  ): Promise<OutboundCallResult> {
    const roomName = [
      'synerjoy',
      sanitizeSegment(request.campaignId),
      sanitizeSegment(request.callId),
      randomUUID().slice(0, 6),
    ].join('-');

    const agentName =
      request.agentType === 'rag'
        ? this.options.ragAgentName
        : this.options.intentAgentName;

    const dispatchMetadata = JSON.stringify({
      callId: request.callId,
      tenantId: request.tenantId,
      campaignId: request.campaignId,
      contactId: request.contactId,
      agentType: request.agentType,
      ...request.metadata,
    });

    const dispatch = await this.agentDispatchClient.createDispatch(
      roomName,
      agentName,
      { metadata: dispatchMetadata },
    );

    const participantMetadata = JSON.stringify({
      callId: request.callId,
      tenantId: request.tenantId,
      campaignId: request.campaignId,
      contactId: request.contactId,
      agentType: request.agentType,
      ...(request.metadata.leaseId ? { leaseId: request.metadata.leaseId } : {}),
      ...(request.metadata.concurrencyResource
        ? { concurrencyResource: request.metadata.concurrencyResource }
        : {}),
    });

    const sipParticipant = await this.sipClient.createSipParticipant(
      this.options.sipOutboundTrunkId,
      request.destinationE164,
      roomName,
      {
        participantIdentity: `contact-${sanitizeSegment(request.contactId)}`,
        participantName: request.metadata.nombre_deudor ?? request.contactId,
        participantMetadata,
        playDialtone: false,
        krispEnabled: true,
        waitUntilAnswered: false,
      },
    );

    return {
      roomName,
      sipParticipantId:
        sipParticipant.participantId || sipParticipant.sipCallId,
      dispatchId: dispatch.id,
    };
  }
}

export class MockTelephonyDialerAdapter implements TelephonyPort {
  async dispatchOutboundCall(
    request: OutboundCallRequest,
  ): Promise<OutboundCallResult> {
    const suffix = randomUUID().slice(0, 8);
    return {
      roomName: `mock-room-${request.callId.slice(0, 12)}-${suffix}`,
      sipParticipantId: `mock-sip-${suffix}`,
      dispatchId: `mock-dispatch-${suffix}`,
    };
  }
}
