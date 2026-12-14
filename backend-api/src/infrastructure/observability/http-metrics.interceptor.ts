import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Observable, tap } from 'rxjs';
import { MetricsService } from './metrics.service';

@Injectable()
export class HttpMetricsInterceptor implements NestInterceptor {
  constructor(private readonly metricsService: MetricsService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const httpCtx = context.switchToHttp();
    const request = httpCtx.getRequest<Request>();
    const response = httpCtx.getResponse<Response>();

    if (request.path === '/metrics') {
      return next.handle();
    }

    const startedAt = process.hrtime.bigint();
    const route =
      (request.route as { path?: string } | undefined)?.path ??
      request.path ??
      'unknown';

    const record = (statusCode: number) => {
      const durationSeconds =
        Number(process.hrtime.bigint() - startedAt) / 1_000_000_000;
      this.metricsService.recordHttpRequest(
        request.method,
        route,
        statusCode,
        durationSeconds,
      );
    };

    return next.handle().pipe(
      tap({
        next: () => record(response.statusCode),
        error: (err: { getStatus?: () => number; status?: number }) => {
          const status =
            typeof err?.getStatus === 'function'
              ? err.getStatus()
              : (err?.status ?? 500);
          record(status);
        },
      }),
    );
  }
}
