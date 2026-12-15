import { resolveConcurrencySlot } from './concurrency-pool.policy';

describe('concurrency-pool.policy', () => {
  it('splits 4 concurrent slots into 2+2 dedicated pools in fixed_2_2 mode', () => {
    const config = {
      maxConcurrency: 4,
      mode: 'fixed_2_2' as const,
      inboundPriority: true,
    };

    expect(
      resolveConcurrencySlot(config, { agentType: 'intent', direction: 'outbound' }),
    ).toEqual({
      resource: 'pool:agent:intent',
      limit: 2,
      mode: 'fixed_2_2',
    });

    expect(
      resolveConcurrencySlot(config, { agentType: 'rag', direction: 'inbound' }),
    ).toEqual({
      resource: 'pool:agent:rag',
      limit: 2,
      mode: 'fixed_2_2',
    });
  });

  it('uses a single shared pool of 4 in dynamic mode when no inbound reservation is set', () => {
    const config = {
      maxConcurrency: 4,
      mode: 'dynamic' as const,
      inboundPriority: true,
      inboundReservedSlots: 0,
    };

    expect(
      resolveConcurrencySlot(config, { agentType: 'intent', direction: 'outbound' }),
    ).toEqual({
      resource: 'pool:shared:calls',
      limit: 4,
      mode: 'dynamic',
    });
  });

  it('reserves inbound slots from outbound ceiling when inboundPriority is enabled in dynamic mode', () => {
    const config = {
      maxConcurrency: 4,
      mode: 'dynamic' as const,
      inboundPriority: true,
      inboundReservedSlots: 1,
    };

    expect(
      resolveConcurrencySlot(config, { agentType: 'intent', direction: 'outbound' }),
    ).toEqual({
      resource: 'pool:shared:calls',
      limit: 3,
      mode: 'dynamic',
    });

    expect(
      resolveConcurrencySlot(config, { agentType: 'rag', direction: 'inbound' }),
    ).toEqual({
      resource: 'pool:shared:calls',
      limit: 4,
      mode: 'dynamic',
    });
  });
});
