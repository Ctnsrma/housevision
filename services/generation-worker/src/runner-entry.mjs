// Plain-JS entry for engine threads: registers tsx in this thread itself, because Node 20 does not apply loaders
// passed through Worker execArgv to the worker's entry file. Then loads the TypeScript runner.
import { register } from 'tsx/esm/api';

register();
await import('./runner.ts');
