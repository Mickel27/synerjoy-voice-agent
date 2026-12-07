import { Controller, Get, HttpCode, HttpStatus, ServiceUnavailableException } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  CheckReadinessUseCase,
  ReadinessReport,
} from '../../application/health/check-readiness.use-case';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(private readonly checkReadiness: CheckReadinessUseCase) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Liveness probe del servicio backend-api' })
  @ApiResponse({ status: 200, description: 'Servicio activo' })
  liveness() {
    return {
      status: 'ok',
      service: 'backend-api',
      timestamp: new Date().toISOString(),
    };
  }

  @Get('ready')
  @ApiOperation({
    summary: 'Readiness probe verificando PostgreSQL (pgvector) y Redis',
  })
  @ApiResponse({ status: 200, description: 'Todas las dependencias activas' })
  @ApiResponse({ status: 503, description: 'Una o más dependencias caídas' })
  async readiness(): Promise<ReadinessReport> {
    const report = await this.checkReadiness.execute();
    if (report.status !== 'ok') {
      throw new ServiceUnavailableException(report);
    }
    return report;
  }
}
