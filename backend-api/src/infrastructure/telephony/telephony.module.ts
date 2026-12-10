import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AgentDispatchClient,
  SipClient,
  WebhookReceiver,
} from 'livekit-server-sdk';
import { EnvConfig } from '../config/env.schema';
import {
  LiveKitSipAdapter,
  normalizeLiveKitHttpUrl,
} from './livekit-sip.adapter';
import { MockTelephonyAdapter } from './mock-telephony.adapter';
import {
  LIVEKIT_WEBHOOK_RECEIVER,
  TELEPHONY_PORT,
} from './telephony.tokens';

@Global()
@Module({
  providers: [
    MockTelephonyAdapter,
    {
      provide: TELEPHONY_PORT,
      inject: [ConfigService, MockTelephonyAdapter],
      useFactory: (
        config: ConfigService<EnvConfig, true>,
        mockAdapter: MockTelephonyAdapter,
      ) => {
        const provider = config.get('TELEPHONY_PROVIDER', { infer: true });
        if (provider !== 'livekit') {
          return mockAdapter;
        }

        const httpUrl = normalizeLiveKitHttpUrl(
          config.get('LIVEKIT_URL', { infer: true }),
        );
        const apiKey = config.get('LIVEKIT_API_KEY', { infer: true });
        const apiSecret = config.get('LIVEKIT_API_SECRET', { infer: true });
        const sipOutboundTrunkId = config.get('LIVEKIT_SIP_OUTBOUND_TRUNK_ID', {
          infer: true,
        });
        const agentName = config.get('LIVEKIT_AGENT_NAME', { infer: true });

        const agentDispatchClient = new AgentDispatchClient(
          httpUrl,
          apiKey,
          apiSecret,
        );
        const sipClient = new SipClient(httpUrl, apiKey, apiSecret);

        return new LiveKitSipAdapter(agentDispatchClient, sipClient, {
          sipOutboundTrunkId,
          agentName,
        });
      },
    },
    {
      provide: LIVEKIT_WEBHOOK_RECEIVER,
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvConfig, true>) => {
        const apiKey = config.get('LIVEKIT_API_KEY', { infer: true });
        const apiSecret = config.get('LIVEKIT_API_SECRET', { infer: true });
        if (!apiKey || !apiSecret) {
          return null;
        }
        return new WebhookReceiver(apiKey, apiSecret);
      },
    },
  ],
  exports: [TELEPHONY_PORT, LIVEKIT_WEBHOOK_RECEIVER],
})
export class TelephonyModule {}
