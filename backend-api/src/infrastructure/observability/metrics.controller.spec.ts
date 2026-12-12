import type { Response } from 'express';
import { MetricsController } from './metrics.controller';
import { MetricsService } from './metrics.service';

describe('MetricsController', () => {
  const metricsServiceMock = {
    getMetrics: jest.fn(),
    getContentType: jest.fn(),
  } as unknown as jest.Mocked<MetricsService>;

  const controller = new MetricsController(metricsServiceMock);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('writes Prometheus metrics with the service content type', async () => {
    metricsServiceMock.getMetrics.mockResolvedValueOnce(
      '# HELP synerjoy_http_requests_total\n',
    );
    metricsServiceMock.getContentType.mockReturnValueOnce(
      'text/plain; version=0.0.4; charset=utf-8',
    );

    const sendMock = jest.fn();
    const statusMock = jest.fn().mockReturnValue({ send: sendMock });
    const setHeaderMock = jest.fn();
    const res = {
      setHeader: setHeaderMock,
      status: statusMock,
    } as unknown as Response;

    await controller.getMetrics(res);

    expect(setHeaderMock).toHaveBeenCalledWith(
      'Content-Type',
      'text/plain; version=0.0.4; charset=utf-8',
    );
    expect(statusMock).toHaveBeenCalledWith(200);
    expect(sendMock).toHaveBeenCalledWith(
      '# HELP synerjoy_http_requests_total\n',
    );
  });
});
