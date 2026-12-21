import { createLogger, createHttpApp, startHttpApp } from '@housevision/shared';
import { readConfig } from './config.js';
import { startWorker } from './worker.js';

const config = readConfig();
const logger = createLogger({ service: config.SERVICE_NAME, level: config.LOG_LEVEL });
const worker = await startWorker(config, logger);
logger.info({ threads: config.CONCURRENCY }, 'generation worker ready');

const app = createHttpApp({ service: config.SERVICE_NAME, logger, healthChecks: { threads: async () => worker.pool.alive } });
await startHttpApp(app, config.PORT, () => worker.close());
