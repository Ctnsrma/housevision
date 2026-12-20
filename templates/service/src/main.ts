import { createLogger, startHttpApp } from '@housevision/shared';
import { readConfig } from './config.js';
import { buildApp } from './app.js';

const config = readConfig();
const logger = createLogger({ service: config.SERVICE_NAME, level: config.LOG_LEVEL });
const app = buildApp({ config, logger });

await startHttpApp(app, config.PORT, async () => {
  // close pools, channels, relays here
});
