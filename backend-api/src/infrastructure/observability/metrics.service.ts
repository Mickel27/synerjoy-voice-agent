import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  Counter,
  Histogram,
  Registry,
  collectDefaultMetrics,
} from 'prom-client';
import { EnvConfig } from '../config/env.schema';

@Injectable()
export class MetricsService {
  private readonly registry: Registry;
  private readonly httpRequestsTotal: Counter;
  private readonly httpRequestDurationSeconds: Histogram;
  private readonly outboundCallsDispatchedTotal: Counter;
  private readonly outboundCallDispatchDurationSeconds: Histogram;
  private readonly concurrencyLimitRejectedTotal: Counter;
  private readonly livekitWebhooksReceivedTotal: Counter;
  private readonly inboundCallsResolvedTotal: Counter;
  private readonly callOutcomesTotal: Counter;
  private readonly callRetriesTotal: Counter;
  private readonly callStateTransitionsTotal: Counter;

  constructor(config?: ConfigService<EnvConfig, true>) {
    this.registry = new Registry();

    const nodeEnv = config?.get('NODE_ENV', { infer: true }) ?? 'test';
    if (nodeEnv !== 'test') {
      collectDefaultMetrics({
        register: this.registry,
        prefix: 'synerjoy_',
      });
    }

    this.httpRequestsTotal = new Counter({
      name: 'synerjoy_http_requests_total',
      help: 'Total de peticiones HTTP procesadas por backend-api',
      labelNames: ['method', 'route', 'status_code'],
      registers: [this.registry],
    });

    this.httpRequestDurationSeconds = new Histogram({
      name: 'synerjoy_http_request_duration_seconds',
      help: 'Duración de peticiones HTTP en segundos',
      labelNames: ['method', 'route', 'status_code'],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
      registers: [this.registry],
    });

    this.outboundCallsDispatchedTotal = new Counter({
      name: 'synerjoy_outbound_calls_dispatched_total',
      help: 'Total de intentos de despacho de llamadas salientes hacia telefonía',
      labelNames: ['provider', 'agent_type', 'status'],
      registers: [this.registry],
    });

    this.outboundCallDispatchDurationSeconds = new Histogram({
      name: 'synerjoy_outbound_call_dispatch_duration_seconds',
      help: 'Latencia de despacho de llamadas salientes en segundos',
      labelNames: ['provider'],
      buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10],
      registers: [this.registry],
    });

    this.concurrencyLimitRejectedTotal = new Counter({
      name: 'synerjoy_concurrency_limit_rejected_total',
      help: 'Total de rechazos por límite de concurrencia en campañas',
      labelNames: ['tenant_id', 'campaign_id'],
      registers: [this.registry],
    });

    this.livekitWebhooksReceivedTotal = new Counter({
      name: 'synerjoy_livekit_webhooks_received_total',
      help: 'Total de eventos webhook recibidos desde LiveKit Cloud',
      labelNames: ['event', 'status'],
      registers: [this.registry],
    });

    this.inboundCallsResolvedTotal = new Counter({
      name: 'synerjoy_inbound_calls_resolved_total',
      help: 'Total de resoluciones de llamadas entrantes (SIP Inbound)',
      labelNames: ['agent_type', 'status'],
      registers: [this.registry],
    });

    this.callOutcomesTotal = new Counter({
      name: 'synerjoy_calls_outcomes_total',
      help: 'Total de cierres de llamada por dirección, estado final y resultado AMD',
      labelNames: ['direction', 'status', 'amd_result'],
      registers: [this.registry],
    });

    this.callRetriesTotal = new Counter({
      name: 'synerjoy_call_retries_total',
      help: 'Total de decisiones de reintento por motivo y resultado (scheduled, deduplicated, skipped)',
      labelNames: ['reason', 'outcome'],
      registers: [this.registry],
    });

    this.callStateTransitionsTotal = new Counter({
      name: 'synerjoy_call_state_transitions_total',
      help: 'Total de transiciones de estado de llamada por origen y resultado',
      labelNames: ['to_status', 'source'],
      registers: [this.registry],
    });
  }

  recordHttpRequest(
    method: string,
    route: string,
    statusCode: number,
    durationSeconds: number,
  ): void {
    const labels = {
      method: method.toUpperCase(),
      route,
      status_code: String(statusCode),
    };
    this.httpRequestsTotal.inc(labels);
    this.httpRequestDurationSeconds.observe(labels, durationSeconds);
  }

  recordCallDispatch(
    provider: string,
    agentType: string,
    status: 'success' | 'error',
    durationSeconds: number,
  ): void {
    this.outboundCallsDispatchedTotal.inc({
      provider,
      agent_type: agentType,
      status,
    });
    this.outboundCallDispatchDurationSeconds.observe(
      { provider },
      durationSeconds,
    );
  }

  recordConcurrencyRejection(tenantId: string, campaignId: string): void {
    this.concurrencyLimitRejectedTotal.inc({
      tenant_id: tenantId,
      campaign_id: campaignId,
    });
  }

  recordLiveKitWebhook(event: string, status: 'processed' | 'invalid'): void {
    this.livekitWebhooksReceivedTotal.inc({ event, status });
  }

  recordInboundCallResolved(
    agentType: string,
    status: 'accepted' | 'rejected_concurrency' | 'unknown_caller',
  ): void {
    this.inboundCallsResolvedTotal.inc({ agent_type: agentType, status });
  }

  recordCallOutcome(
    direction: 'outbound' | 'inbound',
    status: string,
    amdResult: string,
  ): void {
    this.callOutcomesTotal.inc({
      direction,
      status,
      amd_result: amdResult,
    });
  }

  recordCallRetry(
    reason: string,
    outcome: 'scheduled' | 'deduplicated' | 'exhausted' | 'skipped',
  ): void {
    this.callRetriesTotal.inc({ reason, outcome });
  }

  recordCallStateTransition(toStatus: string, source: string): void {
    this.callStateTransitionsTotal.inc({ to_status: toStatus, source });
  }

  async getMetrics(): Promise<string> {
    return this.registry.metrics();
  }

  getContentType(): string {
    return this.registry.contentType;
  }
}
