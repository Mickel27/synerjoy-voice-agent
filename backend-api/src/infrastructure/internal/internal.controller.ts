import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  AuthorizeDialerCallOutput,
  AuthorizeDialerCallUseCase,
} from '../../application/internal/authorize-dialer-call.use-case';
import {
  RecordCallReportOutput,
  RecordCallReportUseCase,
} from '../../application/internal/record-call-report.use-case';
import {
  ResolveInboundCallOutput,
  ResolveInboundCallUseCase,
} from '../../application/internal/resolve-inbound-call.use-case';
import { InternalHmacGuard } from './internal-hmac.guard';
import {
  AuthorizeDialerCallDto,
  RecordCallReportDto,
  ResolveInboundCallDto,
} from './internal.dto';

@ApiTags('Internal (Signed HMAC)')
@UseGuards(InternalHmacGuard)
@Controller('internal')
export class InternalController {
  constructor(
    private readonly authorizeDialerCall: AuthorizeDialerCallUseCase,
    private readonly recordCallReport: RecordCallReportUseCase,
    private readonly resolveInboundCall: ResolveInboundCallUseCase,
  ) {}

  @Post('inbound/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Resuelve enrutamiento, tenant, contexto del titular y slot de concurrencia compartida para una llamada SIP Inbound',
  })
  @ApiResponse({
    status: 200,
    description: 'Contexto de llamada entrante resuelto (o rechazo por concurrencia)',
  })
  @ApiResponse({ status: 401, description: 'Firma HMAC inválida o expirada' })
  async resolveInbound(
    @Body() dto: ResolveInboundCallDto,
  ): Promise<ResolveInboundCallOutput> {
    return this.resolveInboundCall.execute(dto);
  }

  @Post('dialer/authorize')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Autoriza una marcación saliente desde outbound-dialer (Ley 2300, DNC, cuotas tenant y metadata del contacto)',
  })
  @ApiResponse({ status: 200, description: 'Decisión de autorización y política' })
  @ApiResponse({ status: 401, description: 'Firma HMAC inválida o expirada' })
  async authorizeDialer(
    @Body() dto: AuthorizeDialerCallDto,
  ): Promise<AuthorizeDialerCallOutput> {
    return this.authorizeDialerCall.execute(dto);
  }

  @Post('calls/:callId/report')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Recibe reporte de cierre firmado desde VoiceBot (CDR, transcripción, negociación, acuerdo, tokens, auditoría y reintentos AMD)',
  })
  @ApiResponse({ status: 200, description: 'Reporte persistido y procesado' })
  @ApiResponse({ status: 401, description: 'Firma HMAC inválida o expirada' })
  async reportCall(
    @Param('callId') callId: string,
    @Body() dto: RecordCallReportDto,
  ): Promise<RecordCallReportOutput> {
    return this.recordCallReport.execute({
      ...dto,
      callId,
    });
  }
}
