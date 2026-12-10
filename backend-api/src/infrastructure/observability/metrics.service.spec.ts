import { MetricsService } from './metrics.service';

describe('MetricsService', () => {
  it('records HTTP, telephony, concurrency, and webhook metrics in Prometheus format', async () => {
    const service = new MetricsService();

    service.recordHttpRequest('get', '/health', 200, 0.012);
    service.recordCallDispatch('livekit', 'intent', 'success', 0.35);
    service.recordConcurrencyRejection('tenant-1', 'camp-1');
    service.recordLiveKitWebhook('participant_joined', 'processed');

    const output = await service.getMetrics();

    expect(service.getContentType()).toContain('text/plain');
    expect(output).toContain(
      'synerjoy_http_requests_total{method="GET",route="/health",status_code="200"} 1',
    );
    expect(output).toContain(
      'synerjoy_outbound_calls_dispatched_total{provider="livekit",agent_type="intent",status="success"} 1',
    );
    expect(output).toContain(
      'synerjoy_concurrency_limit_rejected_total{tenant_id="tenant-1",campaign_id="camp-1"} 1',
    );
    expect(output).toContain(
      'synerjoy_livekit_webhooks_received_total{event="participant_joined",status="processed"} 1',
    );
  });
});
