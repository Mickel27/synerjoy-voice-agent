import { Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  OutboundCallRequest,
  OutboundCallResult,
  TelephonyPort,
} from '../../domain/ports/telephony.port';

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

export interface LiveKitSipAdapterOptions {
  sipOutboundTrunkId: string;
  agentName: string;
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

export class LiveKitSipAdapter implements TelephonyPort {
  private readonly logger = new Logger(LiveKitSipAdapter.name);

  constructor(
    private readonly agentDispatchClient: LiveKitAgentDispatchLike,
    private readonly sipClient: LiveKitSipClientLike,
    private readonly options: LiveKitSipAdapterOptions,
  ) {}

  async dispatchOutboundCall(
    request: OutboundCallRequest,
  ): Promise<OutboundCallResult> {
    const roomName = [
      'synerjoy',
      sanitizeSegment(request.campaignId),
      sanitizeSegment(request.callId),
      randomUUID().slice(0, 6),
    ].join('-');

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
      this.options.agentName,
      { metadata: dispatchMetadata },
    );

    const participantMetadata = JSON.stringify({
      callId: request.callId,
      tenantId: request.tenantId,
      campaignId: request.campaignId,
      contactId: request.contactId,
      ...(request.metadata.leaseId ? { leaseId: request.metadata.leaseId } : {}),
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

    const sipParticipantId =
      sipParticipant.participantId || sipParticipant.sipCallId;

    this.logger.log(
      `LiveKit SIP call dispatched callId=${request.callId} room=${roomName} dispatchId=${dispatch.id} sipParticipantId=${sipParticipantId}`,
    );

    return {
      roomName,
      sipParticipantId,
      dispatchId: dispatch.id,
    };
  }
}
