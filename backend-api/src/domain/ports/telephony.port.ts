export type CallDirection = 'inbound' | 'outbound';

export interface OutboundCallRequest {
  callId: string;
  tenantId: string;
  campaignId: string;
  contactId: string;
  destinationE164: string;
  agentType: 'intent' | 'rag';
  metadata: Record<string, string>;
}

export interface OutboundCallResult {
  roomName: string;
  sipParticipantId: string;
  dispatchId?: string;
}

/**
 * Puerto hexagonal de telefonía.
 * Fase 1: LiveKit Cloud (LiveKitSipAdapter).
 * Fase 2+: Asterisk PBX / SBC Synerjoy o LiveKit Self-Hosted sin alterar casos de uso.
 */
export interface TelephonyPort {
  dispatchOutboundCall(request: OutboundCallRequest): Promise<OutboundCallResult>;
}
