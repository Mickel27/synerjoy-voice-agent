import { randomUUID } from 'node:crypto';
import {
  AgentKind,
  ConcurrencyMode,
  resolveConcurrencySlot,
} from '../../domain/concurrency/concurrency-pool.policy';
import { CallReportRepositoryPort } from '../../domain/ports/call-report.repository.port';
import { CallStateStorePort } from '../../domain/ports/call-state-store.port';
import { ConcurrencyLimiterPort } from '../../domain/ports/concurrency-limiter.port';
import {
  normalizePhoneToE164,
  parseInboundSipHeaders,
  resolveInboundRouting,
} from '../../domain/telephony/inbound-routing.policy';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ResolveInboundCallInput {
  roomName: string;
  fromNumber?: string;
  toNumber?: string;
  livekitSipCallId?: string;
  trunkId?: string;
  participantIdentity?: string;
  tenantId?: string;
  tenantSlug?: string;
  agentType?: AgentKind;
  sipHeaders?: Record<string, string>;
}

export interface ResolveInboundCallDefaults {
  maxConcurrency: number;
  concurrencyMode: ConcurrencyMode;
  inboundPriority: boolean;
  inboundReservedSlots: number;
  callStateTtlSeconds: number;
  defaultTenantSlug: string;
  intentAgentName: string;
  ragAgentName: string;
}

export interface ResolveInboundCallMetrics {
  recordInboundCallResolved(
    agentType: string,
    status: 'accepted' | 'rejected_concurrency' | 'unknown_caller',
  ): void;
  recordConcurrencyRejection(tenantId: string, campaignId: string): void;
}

export interface ResolveInboundCallOutput {
  accepted: boolean;
  reason?: string;
  callId: string;
  tenantId: string;
  tenantSlug: string;
  tenantName?: string;
  campaignId?: string;
  contactId?: string;
  agentId?: string;
  agentType: AgentKind;
  livekitAgentName: string;
  direction: 'inbound';
  callerIdentified: boolean;
  fromNumber: string;
  toNumber: string;
  routingReason: string;
  leaseId?: string;
  concurrencyResource: string;
  concurrencyLimit: number;
  activeConcurrency: number;
  contactMetadata?: Record<string, string>;
  sipHeaders: Record<string, string>;
}

export class ResolveInboundCallUseCase {
  constructor(
    private readonly repository: CallReportRepositoryPort,
    private readonly callStateStore: CallStateStorePort,
    private readonly concurrencyLimiter: ConcurrencyLimiterPort,
    private readonly defaults: ResolveInboundCallDefaults,
    private readonly metrics?: ResolveInboundCallMetrics,
    private readonly idGenerator: () => string = () => randomUUID(),
    private readonly nowProvider: () => Date = () => new Date(),
  ) {}

  async execute(
    input: ResolveInboundCallInput,
  ): Promise<ResolveInboundCallOutput> {
    const parsedHeaders = parseInboundSipHeaders(input.sipHeaders);
    const fromNumber = normalizePhoneToE164(input.fromNumber);
    const toNumber = normalizePhoneToE164(input.toNumber);

    const hintIsUuid =
      parsedHeaders.tenantHint !== undefined &&
      UUID_REGEX.test(parsedHeaders.tenantHint);

    const queryTenantId =
      input.tenantId && UUID_REGEX.test(input.tenantId)
        ? input.tenantId
        : hintIsUuid
          ? parsedHeaders.tenantHint
          : undefined;

    const queryTenantSlug =
      input.tenantSlug ??
      (!hintIsUuid ? parsedHeaders.tenantHint : undefined);

    const preferredAgentType = parsedHeaders.agentType ?? input.agentType;

    const context = this.repository.resolveInboundCallContext
      ? await this.repository.resolveInboundCallContext({
          tenantId: queryTenantId,
          tenantSlug: queryTenantSlug,
          defaultTenantSlug: this.defaults.defaultTenantSlug,
          fromNumberE164: fromNumber || undefined,
          toNumberE164: toNumber || undefined,
          campaignId: parsedHeaders.campaignId,
          documentLast4: parsedHeaders.documentLast4,
          obligationRef: parsedHeaders.obligationRef,
          preferredAgentType,
        })
      : null;

    const tenantId =
      context?.tenant.id ??
      input.tenantId ??
      parsedHeaders.tenantHint ??
      this.defaults.defaultTenantSlug;

    const tenantSlug =
      context?.tenant.slug ??
      queryTenantSlug ??
      this.defaults.defaultTenantSlug;

    const routing = resolveInboundRouting({
      headerAgentType: parsedHeaders.agentType,
      requestAgentType: input.agentType,
      didRule: context?.tenant.didRule,
      tenantDefaultAgentType: context?.tenant.defaultAgentType,
      headerCampaignId: parsedHeaders.campaignId,
      contactCampaignId: context?.campaignId ?? context?.contact?.campaignId,
    });

    const livekitAgentName =
      context?.agent?.livekitAgentName ??
      (routing.agentType === 'rag'
        ? this.defaults.ragAgentName
        : this.defaults.intentAgentName);

    const slot = resolveConcurrencySlot(
      {
        maxConcurrency:
          context?.tenant.maxConcurrency ?? this.defaults.maxConcurrency,
        mode:
          context?.tenant.concurrencyMode ?? this.defaults.concurrencyMode,
        inboundPriority:
          context?.tenant.inboundPriority ?? this.defaults.inboundPriority,
        inboundReservedSlots: this.defaults.inboundReservedSlots,
      },
      {
        agentType: routing.agentType,
        direction: 'inbound',
      },
    );

    const callId = this.idGenerator();
    const acquireResult = await this.concurrencyLimiter.acquire(
      {
        tenantId,
        resource: slot.resource,
      },
      slot.limit,
      this.defaults.callStateTtlSeconds,
    );

    if (!acquireResult.acquired) {
      this.metrics?.recordConcurrencyRejection(
        tenantId,
        routing.campaignId ?? 'inbound',
      );
      this.metrics?.recordInboundCallResolved(
        routing.agentType,
        'rejected_concurrency',
      );

      return {
        accepted: false,
        reason: 'CONCURRENCY_LIMIT_REACHED',
        callId,
        tenantId,
        tenantSlug,
        tenantName: context?.tenant.name,
        campaignId: routing.campaignId,
        contactId: context?.contact?.id,
        agentId: context?.agent?.id,
        agentType: routing.agentType,
        livekitAgentName,
        direction: 'inbound',
        callerIdentified: Boolean(context?.contact),
        fromNumber: fromNumber || input.fromNumber || 'unknown',
        toNumber: toNumber || input.toNumber || 'synerjoy-inbound',
        routingReason: routing.routingReason,
        concurrencyResource: slot.resource,
        concurrencyLimit: slot.limit,
        activeConcurrency: acquireResult.currentCount,
        sipHeaders: parsedHeaders.normalizedHeaders,
      };
    }

    const resolvedFrom = fromNumber || input.fromNumber || 'unknown';
    const resolvedTo = toNumber || input.toNumber || 'synerjoy-inbound';
    const callerIdentified = Boolean(context?.contact);

    const stateMetadata: Record<string, string> = {
      direction: 'inbound',
      agentType: routing.agentType,
      fromNumber: resolvedFrom,
      toNumber: resolvedTo,
      routingReason: routing.routingReason,
      callerIdentified: callerIdentified ? 'true' : 'false',
      concurrencyResource: slot.resource,
      ...(acquireResult.leaseId ? { leaseId: acquireResult.leaseId } : {}),
      ...(input.livekitSipCallId
        ? { livekitSipCallId: input.livekitSipCallId }
        : {}),
      ...(input.trunkId ? { trunkId: input.trunkId } : {}),
      ...(input.participantIdentity
        ? { participantIdentity: input.participantIdentity }
        : {}),
    };

    const nowIso = this.nowProvider().toISOString();

    await this.callStateStore.setState(
      {
        callId,
        tenantId,
        campaignId: routing.campaignId ?? 'inbound',
        contactId: context?.contact?.id ?? 'unknown',
        status: 'in_progress',
        attempt: 1,
        roomName: input.roomName,
        updatedAt: nowIso,
        metadata: stateMetadata,
        transitions: [
          {
            from: null,
            to: 'in_progress',
            at: nowIso,
            source: 'inbound_resolve',
            reason: routing.routingReason,
          },
        ],
      },
      this.defaults.callStateTtlSeconds,
    );

    if (this.callStateStore.setRoomReference) {
      await this.callStateStore.setRoomReference(
        input.roomName,
        {
          callId,
          tenantId,
          campaignId: routing.campaignId,
          contactId: context?.contact?.id,
          leaseId: acquireResult.leaseId,
          concurrencyResource: slot.resource,
          direction: 'inbound',
        },
        this.defaults.callStateTtlSeconds,
      );
    }

    this.metrics?.recordInboundCallResolved(
      routing.agentType,
      callerIdentified ? 'accepted' : 'unknown_caller',
    );

    return {
      accepted: true,
      callId,
      tenantId,
      tenantSlug,
      tenantName: context?.tenant.name,
      campaignId: routing.campaignId,
      contactId: context?.contact?.id,
      agentId: context?.agent?.id,
      agentType: routing.agentType,
      livekitAgentName,
      direction: 'inbound',
      callerIdentified,
      fromNumber: resolvedFrom,
      toNumber: resolvedTo,
      routingReason: routing.routingReason,
      leaseId: acquireResult.leaseId,
      concurrencyResource: slot.resource,
      concurrencyLimit: slot.limit,
      activeConcurrency: acquireResult.currentCount,
      contactMetadata: context?.contact?.metadata,
      sipHeaders: parsedHeaders.normalizedHeaders,
    };
  }
}
