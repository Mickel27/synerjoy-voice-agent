import { evaluateLaw2300Compliance } from '../../domain/compliance/law2300.policy';
import { ConcurrencyMode } from '../../domain/concurrency/concurrency-pool.policy';
import { CallReportRepositoryPort } from '../../domain/ports/call-report.repository.port';

export interface AuthorizeDialerCallInput {
  callId: string;
  tenantId: string;
  campaignId: string;
  contactId: string;
  destinationE164: string;
  agentType: 'intent' | 'rag';
}

export interface AuthorizeDialerCallDefaults {
  maxConcurrency: number;
  concurrencyMode: ConcurrencyMode;
  inboundPriority: boolean;
  enforceLaw2300: boolean;
  maxCallsPerSecond: number;
  maxAttemptsPerContact: number;
}

export interface AuthorizeDialerCallOutput {
  allowed: boolean;
  reason?: string;
  retryable?: boolean;
  nextAllowedAt?: string;
  detail?: string;
  policy: {
    maxConcurrency: number;
    concurrencyMode: ConcurrencyMode;
    inboundPriority: boolean;
    enforceLaw2300: boolean;
    maxCallsPerSecond: number;
    maxAttemptsPerContact: number;
  };
  contactMetadata?: Record<string, string>;
}

export class AuthorizeDialerCallUseCase {
  constructor(
    private readonly repository: CallReportRepositoryPort,
    private readonly defaults: AuthorizeDialerCallDefaults,
    private readonly nowProvider: () => Date = () => new Date(),
  ) {}

  async execute(
    input: AuthorizeDialerCallInput,
  ): Promise<AuthorizeDialerCallOutput> {
    const context = await this.repository.getDialerAuthorizationContext(
      input.tenantId,
      input.campaignId,
      input.contactId,
    );

    const policy = {
      maxConcurrency:
        context?.tenantPolicy.maxConcurrency ?? this.defaults.maxConcurrency,
      concurrencyMode:
        context?.tenantPolicy.concurrencyMode ?? this.defaults.concurrencyMode,
      inboundPriority:
        context?.tenantPolicy.inboundPriority ?? this.defaults.inboundPriority,
      enforceLaw2300:
        context?.campaignPolicy?.enforceLaw2300 ?? this.defaults.enforceLaw2300,
      maxCallsPerSecond:
        context?.campaignPolicy?.maxCallsPerSecond ??
        this.defaults.maxCallsPerSecond,
      maxAttemptsPerContact:
        context?.campaignPolicy?.maxAttemptsPerContact ??
        this.defaults.maxAttemptsPerContact,
    };

    const compliance = evaluateLaw2300Compliance({
      now: this.nowProvider(),
      enforceLaw2300: policy.enforceLaw2300,
      isDnc: context?.contact?.isDnc ?? false,
      attemptsCount: context?.contact?.attemptsCount ?? 0,
      maxAttemptsPerContact: policy.maxAttemptsPerContact,
      lastEffectiveContactAt: context?.contact?.lastEffectiveContactAt ?? null,
    });

    if (!compliance.allowed) {
      return {
        allowed: false,
        reason: compliance.reason,
        retryable: compliance.retryable,
        nextAllowedAt: compliance.nextAllowedAt?.toISOString(),
        detail: compliance.detail,
        policy,
      };
    }

    return {
      allowed: true,
      policy,
      contactMetadata: context?.contact?.metadata,
    };
  }
}
