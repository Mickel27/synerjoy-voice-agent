import {
  Counter,
  Histogram,
  Registry,
  collectDefaultMetrics,
} from 'prom-client';
import { DialerMetricsRecorder } from '../application/process-outbound-call.use-case';

export class DialerMetrics implements DialerMetricsRecorder {
  public readonly registry: Registry;
  private readonly dispatchesTotal: Counter<'provider' | 'agent_type' | 'outcome'>;
  private readonly dispatchDurationSeconds: Histogram<
    'provider' | 'agent_type' | 'outcome'
  >;
  private readonly complianceBlocksTotal: Counter<'tenant_id' | 'reason'>;
  private readonly concurrencyRejectionsTotal: Counter<'tenant_id' | 'resource'>;
  private readonly cpsRejectionsTotal: Counter<'tenant_id' | 'campaign_id'>;

  constructor(collectDefaults = true) {
    this.registry = new Registry();
    this.registry.setDefaultLabels({ service: 'outbound-dialer' });

    if (collectDefaults) {
      collectDefaultMetrics({ register: this.registry });
    }

    this.dispatchesTotal = new Counter({
      name: 'synerjoy_dialer_dispatches_total',
      help: 'Total outbound calls dispatched by outbound-dialer',
      labelNames: ['provider', 'agent_type', 'outcome'],
      registers: [this.registry],
    });

    this.dispatchDurationSeconds = new Histogram({
      name: 'synerjoy_dialer_dispatch_duration_seconds',
      help: 'Outbound call dispatch latency in seconds',
      labelNames: ['provider', 'agent_type', 'outcome'],
      buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
      registers: [this.registry],
    });

    this.complianceBlocksTotal = new Counter({
      name: 'synerjoy_dialer_compliance_blocks_total',
      help: 'Calls blocked or deferred by Ley 2300 / DNC / attempts policy',
      labelNames: ['tenant_id', 'reason'],
      registers: [this.registry],
    });

    this.concurrencyRejectionsTotal = new Counter({
      name: 'synerjoy_dialer_concurrency_rejections_total',
      help: 'Dispatch attempts rejected due to full shared concurrency pool',
      labelNames: ['tenant_id', 'resource'],
      registers: [this.registry],
    });

    this.cpsRejectionsTotal = new Counter({
      name: 'synerjoy_dialer_cps_rejections_total',
      help: 'Dispatch attempts rejected due to campaign CPS rate limit',
      labelNames: ['tenant_id', 'campaign_id'],
      registers: [this.registry],
    });
  }

  recordDispatch(
    provider: string,
    agentType: string,
    outcome: 'success' | 'error',
    durationSeconds: number,
  ): void {
    this.dispatchesTotal.inc({ provider, agent_type: agentType, outcome });
    this.dispatchDurationSeconds.observe(
      { provider, agent_type: agentType, outcome },
      durationSeconds,
    );
  }

  recordComplianceBlock(tenantId: string, reason: string): void {
    this.complianceBlocksTotal.inc({ tenant_id: tenantId, reason });
  }

  recordConcurrencyRejection(tenantId: string, resource: string): void {
    this.concurrencyRejectionsTotal.inc({ tenant_id: tenantId, resource });
  }

  recordCpsRejection(tenantId: string, campaignId: string): void {
    this.cpsRejectionsTotal.inc({
      tenant_id: tenantId,
      campaign_id: campaignId,
    });
  }
}
