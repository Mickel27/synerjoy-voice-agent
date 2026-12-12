import {
  BadRequestException,
  CallHandler,
  ExecutionContext,
} from '@nestjs/common';
import { lastValueFrom, of, throwError } from 'rxjs';
import { HttpMetricsInterceptor } from './http-metrics.interceptor';
import { MetricsService } from './metrics.service';

describe('HttpMetricsInterceptor', () => {
  const metricsServiceMock = {
    recordHttpRequest: jest.fn(),
  } as unknown as jest.Mocked<MetricsService>;

  const interceptor = new HttpMetricsInterceptor(metricsServiceMock);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  function createHttpContext(options: {
    type?: string;
    method?: string;
    path?: string;
    routePath?: string;
    statusCode?: number;
  }): ExecutionContext {
    const request = {
      method: options.method ?? 'GET',
      path: options.path ?? '/health',
      route: options.routePath ? { path: options.routePath } : undefined,
    };
    const response = {
      statusCode: options.statusCode ?? 200,
    };

    return {
      getType: () => options.type ?? 'http',
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => response,
      }),
    } as unknown as ExecutionContext;
  }

  it('skips recording for non-http execution contexts', async () => {
    const ctx = createHttpContext({ type: 'rpc' });
    const next: CallHandler = { handle: () => of('ok') };

    const result = await lastValueFrom(interceptor.intercept(ctx, next));

    expect(result).toBe('ok');
    expect(metricsServiceMock.recordHttpRequest).not.toHaveBeenCalled();
  });

  it('skips recording for /metrics endpoint', async () => {
    const ctx = createHttpContext({ path: '/metrics' });
    const next: CallHandler = { handle: () => of('metrics-body') };

    const result = await lastValueFrom(interceptor.intercept(ctx, next));

    expect(result).toBe('metrics-body');
    expect(metricsServiceMock.recordHttpRequest).not.toHaveBeenCalled();
  });

  it('records duration and status code on successful HTTP request', async () => {
    const ctx = createHttpContext({
      method: 'POST',
      path: '/calls/outbound',
      routePath: '/calls/outbound',
      statusCode: 202,
    });
    const next: CallHandler = { handle: () => of({ queued: true }) };

    await lastValueFrom(interceptor.intercept(ctx, next));

    expect(metricsServiceMock.recordHttpRequest).toHaveBeenCalledWith(
      'POST',
      '/calls/outbound',
      202,
      expect.any(Number),
    );
  });

  it('records Nest HttpException status code on error', async () => {
    const ctx = createHttpContext({
      method: 'POST',
      path: '/calls/outbound',
      statusCode: 200,
    });
    const next: CallHandler = {
      handle: () => throwError(() => new BadRequestException('invalid')),
    };

    await expect(
      lastValueFrom(interceptor.intercept(ctx, next)),
    ).rejects.toThrow(BadRequestException);

    expect(metricsServiceMock.recordHttpRequest).toHaveBeenCalledWith(
      'POST',
      '/calls/outbound',
      400,
      expect.any(Number),
    );
  });

  it('records 500 when an untyped error is thrown', async () => {
    const ctx = createHttpContext({
      method: 'GET',
      path: '/calls/t1/c1/state',
    });
    const next: CallHandler = {
      handle: () => throwError(() => new Error('boom')),
    };

    await expect(
      lastValueFrom(interceptor.intercept(ctx, next)),
    ).rejects.toThrow('boom');

    expect(metricsServiceMock.recordHttpRequest).toHaveBeenCalledWith(
      'GET',
      '/calls/t1/c1/state',
      500,
      expect.any(Number),
    );
  });
});
