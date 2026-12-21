import { createHttpApp, type Logger } from '@housevision/shared';
import type { Config } from './config.js';

export interface Deps {
  config: Config;
  logger: Logger;
}

/** Build the HTTP app. Keep it free of listen()/process concerns so tests can use app.inject(). */
export function buildApp({ config, logger }: Deps) {
  const app = createHttpApp({ service: config.SERVICE_NAME, logger });

  // Routes are versioned under /v1 (HLD 4); contract: packages/contracts/openapi/__NAME__.yaml
  app.register(async _v1 => {
    // _v1.get('/things/:id', async req => { ... });
  }, { prefix: '/v1' });

  return app;
}
