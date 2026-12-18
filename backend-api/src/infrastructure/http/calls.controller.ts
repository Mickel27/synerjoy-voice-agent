import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  NotFoundException,
  Optional,
  Param,
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  DispatchOutboundCallOutput,
  DispatchOutboundCallUseCase,
  DuplicateDispatchError,
  InvalidDestinationPhoneError,
} from '../../application/calls/dispatch-outbound-call.use-case';
import {
  CallReportRepositoryPort,
  PersistedCallTrace,
} from '../../domain/ports/call-report.repository.port';
import {
  ActiveCallState,
  CallStateStorePort,
} from '../../domain/ports/call-state-store.port';
import { CALL_STATE_STORE_PORT } from '../cache/redis.tokens';
import { CALL_REPORT_REPOSITORY_PORT } from '../persistence/database.tokens';
import { DispatchOutboundCallDto } from './calls.dto';

export interface CallTraceResponse {
  callId: string;
  tenantId: string;
  liveState: ActiveCallState | null;
  persisted: PersistedCallTrace | null;
}

@ApiTags('Calls')
@Controller('calls')
export class CallsController {
  constructor(
    private readonly dispatchOutboundCall: DispatchOutboundCallUseCase,
    @Inject(CALL_STATE_STORE_PORT)
    private readonly callStateStore: CallStateStorePort,
    @Optional()
    @Inject(CALL_REPORT_REPOSITORY_PORT)
    private readonly callReportRepository?: CallReportRepositoryPort,
  ) {}

  @Post('outbound')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary:
      'Encola una llamada saliente para despacho asíncrono (BullMQ -> LiveKit Cloud SIP / Mock)',
  })
  @ApiResponse({ status: 202, description: 'Llamada encolada para despacho' })
  @ApiResponse({ status: 400, description: 'Payload o número E.164 inválido' })
  @ApiResponse({ status: 409, description: 'Clave de idempotencia duplicada' })
  async enqueueOutbound(
    @Body() dto: DispatchOutboundCallDto,
  ): Promise<DispatchOutboundCallOutput> {
    try {
      return await this.dispatchOutboundCall.execute({
        tenantId: dto.tenantId,
        campaignId: dto.campaignId,
        contactId: dto.contactId,
        destinationE164: dto.destinationE164,
        agentType: dto.agentType ?? 'intent',
        maxConcurrency: dto.maxConcurrency,
        idempotencyKey: dto.idempotencyKey,
        metadata: dto.metadata,
      });
    } catch (error) {
      if (error instanceof InvalidDestinationPhoneError) {
        throw new BadRequestException(error.message);
      }
      if (error instanceof DuplicateDispatchError) {
        throw new ConflictException(error.message);
      }
      throw error;
    }
  }

  @Get(':tenantId/:callId/state')
  @ApiOperation({
    summary: 'Consulta el estado efímero en vivo de una llamada en Redis',
  })
  @ApiResponse({ status: 200, description: 'Estado actual de la llamada' })
  @ApiResponse({ status: 404, description: 'Llamada no encontrada o expirada' })
  async getCallState(
    @Param('tenantId') tenantId: string,
    @Param('callId') callId: string,
  ): Promise<ActiveCallState> {
    const state = await this.callStateStore.getState(tenantId, callId);
    if (!state) {
      throw new NotFoundException(
        `Call state not found for tenant=${tenantId}, callId=${callId}`,
      );
    }
    return state;
  }

  @Get(':tenantId/:callId/trace')
  @ApiOperation({
    summary:
      'Consulta la trazabilidad integral de una llamada (estado vivo + transiciones Redis + CDR, acuerdos, tokens y audit_logs RLS en PostgreSQL)',
  })
  @ApiResponse({
    status: 200,
    description: 'Trazabilidad completa de la llamada',
  })
  @ApiResponse({
    status: 404,
    description: 'Llamada no encontrada en Redis ni en PostgreSQL',
  })
  async getCallTrace(
    @Param('tenantId') tenantId: string,
    @Param('callId') callId: string,
  ): Promise<CallTraceResponse> {
    const [liveState, persisted] = await Promise.all([
      this.callStateStore.getState(tenantId, callId),
      this.callReportRepository?.getCallTrace
        ? this.callReportRepository.getCallTrace(tenantId, callId)
        : Promise.resolve(null),
    ]);

    if (!liveState && !persisted) {
      throw new NotFoundException(
        `Call trace not found for tenant=${tenantId}, callId=${callId}`,
      );
    }

    return {
      callId,
      tenantId,
      liveState,
      persisted,
    };
  }
}
