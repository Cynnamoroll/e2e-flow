import { createGateway } from '@ai-sdk/gateway';
import { defineAgent } from 'eve';
import { defineDynamic } from 'eve/models';
import { gatewayFetch } from './transport.mjs';

export default defineAgent({
  defaultTools: false, tool: false,
  limits: { sessionUsage: () => true, sessionTimeoutMs: 600_000 },
  model: defineDynamic(({ session }) => {
    const model = process.env.FLOW_EVE_MODEL!;
    const provider = createGateway({
      apiKey: process.env.EVE_PRIVATE_GATEWAY_KEY!,
      fetch: gatewayFetch(session.id, model),
    });
    return { model: provider(model), modelContextWindowTokens: 65_536 };
  }),
});
