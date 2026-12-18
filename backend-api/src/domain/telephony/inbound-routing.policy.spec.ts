import {
  matchTenantDidRule,
  normalizeAgentTypeHint,
  normalizePhoneToE164,
  parseInboundSipHeaders,
  resolveInboundRouting,
} from './inbound-routing.policy';

describe('inbound-routing.policy', () => {
  describe('normalizePhoneToE164', () => {
    it('extracts and normalizes SIP URIs, tel URIs, and local Colombian numbers', () => {
      expect(
        normalizePhoneToE164('sip:+573001234567@synerjoy.pstn.twilio.com'),
      ).toBe('+573001234567');
      expect(normalizePhoneToE164('tel:+57 300 123 4567')).toBe('+573001234567');
      expect(normalizePhoneToE164('3001234567')).toBe('+573001234567');
      expect(normalizePhoneToE164('573001234567')).toBe('+573001234567');
      expect(normalizePhoneToE164('0014155551234')).toBe('+14155551234');
      expect(normalizePhoneToE164('')).toBe('');
    });
  });

  describe('normalizeAgentTypeHint', () => {
    it('maps synonyms for intent and rag agents', () => {
      expect(normalizeAgentTypeHint('RAG')).toBe('rag');
      expect(normalizeAgentTypeHint('generative_rag')).toBe('rag');
      expect(normalizeAgentTypeHint('synerjoy-voicebot-rag')).toBe('rag');
      expect(normalizeAgentTypeHint('intent')).toBe('intent');
      expect(normalizeAgentTypeHint('agente1')).toBe('intent');
      expect(normalizeAgentTypeHint('unknown')).toBeUndefined();
    });
  });

  describe('parseInboundSipHeaders', () => {
    it('normalizes sip.h.* attributes and extracts routing hints', () => {
      const parsed = parseInboundSipHeaders({
        'sip.h.X-Synerjoy-Tenant': 'synerjoy-demo',
        'sip.h.X-Synerjoy-Campaign': 'camp-uuid-1',
        'X-Agent-Type': 'rag',
        'sip.h.x-ivr-document': '1020308912',
        'X-Synerjoy-Obligation': 'OBL-2026-88412',
      });

      expect(parsed.tenantHint).toBe('synerjoy-demo');
      expect(parsed.campaignId).toBe('camp-uuid-1');
      expect(parsed.agentType).toBe('rag');
      expect(parsed.documentLast4).toBe('8912');
      expect(parsed.obligationRef).toBe('OBL-2026-88412');
      expect(parsed.normalizedHeaders['x-synerjoy-tenant']).toBe('synerjoy-demo');
    });
  });

  describe('matchTenantDidRule', () => {
    it('matches DID from object map and returns routing overrides', () => {
      const result = matchTenantDidRule(
        {
          defaultCountryPrefix: '+57',
          inboundDids: {
            '+14155550199': { agentType: 'rag', campaignId: 'camp-9' },
          },
        },
        '+14155550199',
      );

      expect(result).toEqual({
        matched: true,
        rule: { agentType: 'rag', campaignId: 'camp-9' },
      });
    });

    it('matches DID from string array', () => {
      const result = matchTenantDidRule(
        { inboundDids: ['+576015550100'] },
        '+576015550100',
      );
      expect(result).toEqual({ matched: true });
    });
  });

  describe('resolveInboundRouting', () => {
    it('prioritizes SIP header over DID rule and tenant default', () => {
      const decision = resolveInboundRouting({
        headerAgentType: 'rag',
        didRule: { agentType: 'intent', campaignId: 'camp-did' },
        tenantDefaultAgentType: 'intent',
        headerCampaignId: 'camp-hdr',
      });

      expect(decision).toEqual({
        agentType: 'rag',
        campaignId: 'camp-hdr',
        routingReason: 'sip_header',
      });
    });

    it('falls back to DID rule and then platform default intent', () => {
      expect(
        resolveInboundRouting({
          didRule: { agentType: 'rag', campaignId: 'camp-did' },
        }),
      ).toEqual({
        agentType: 'rag',
        campaignId: 'camp-did',
        routingReason: 'did_rule',
      });

      expect(resolveInboundRouting({})).toEqual({
        agentType: 'intent',
        campaignId: undefined,
        routingReason: 'platform_default',
      });
    });
  });
});
