import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  OutboundCallRequest,
  OutboundCallResult,
  TelephonyPort,
} from '../../domain/ports/telephony.port';

/**
 * Adaptador de telefonía simulado para desarrollo local y CI sin credenciales LiveKit Cloud.
 */
@Injectable()
export class MockTelephonyAdapter implements TelephonyPort {
  private readonly logger = new Logger(MockTelephonyAdapter.name);

  async dispatchOutboundCall(
    request: OutboundCallRequest,
  ): Promise<OutboundCallResult> {
    const suffix = randomUUID().slice(0, 8);
    const roomName = `mock-synerjoy-${request.callId}-${suffix}`;
    const sipParticipantId = `mock-sip-${suffix}`;
    const dispatchId = `mock-dispatch-${suffix}`;

    this.logger.log(
      `[MOCK] Outbound call dispatched callId=${request.callId} tenant=${request.tenantId} campaign=${request.campaignId} room=${roomName}`,
    );

    return {
      roomName,
      sipParticipantId,
      dispatchId,
    };
  }
}
