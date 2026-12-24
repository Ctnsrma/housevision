import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { Ajv2020, type ValidateFunction, type ErrorObject } from 'ajv/dist/2020.js';
import addFormatsImport from 'ajv-formats';

/** Event envelope, HLD 4. Routing key = type; consumers dedupe on id. */
export interface EventEnvelope<T = Record<string, unknown>> {
  id: string;
  type: string;
  version: number;
  occurredAt: string;
  producer: string;
  correlationId: string;
  actor?: { userId: string };
  data: T;
}

export const EVENTS_DIR = fileURLToPath(new URL('../events/', import.meta.url));
export const OPENAPI_DIR = fileURLToPath(new URL('../openapi/', import.meta.url));
export const SCHEMAS_DIR = fileURLToPath(new URL('../schemas/', import.meta.url));

const addFormats = (addFormatsImport as unknown as { default?: typeof addFormatsImport }).default ?? addFormatsImport;
const ajv = new Ajv2020({ allErrors: true, strict: true });
(addFormats as unknown as (a: Ajv2020) => void)(ajv);

const load = (file: string) => JSON.parse(readFileSync(EVENTS_DIR + file, 'utf8'));
const envelopeValidator = ajv.compile(load('envelope.json'));
const dataValidators = new Map<string, ValidateFunction>();
for (const file of readdirSync(EVENTS_DIR)) {
  const m = /^(.+)\.v(\d+)\.json$/.exec(file);
  if (m) dataValidators.set(`${m[1]}@${m[2]}`, ajv.compile(load(file)));
}

/** Every known `type@version` pair. */
export const EVENT_SCHEMAS: readonly string[] = [...dataValidators.keys()].sort();
/** Every known event type (any version). */
export const EVENT_TYPES: readonly string[] = [...new Set(EVENT_SCHEMAS.map(k => k.split('@')[0]))];

export type ValidationResult = { ok: true } | { ok: false; errors: string[] };

const fmt = (where: string, errs: ErrorObject[] | null | undefined) =>
  (errs ?? []).map(e => `${where}${e.instancePath || '/'} ${e.message ?? 'invalid'}`);

/** Validate envelope and the data payload against the schema for its type and version. */
export function validateEvent(evt: unknown): ValidationResult {
  if (!envelopeValidator(evt)) return { ok: false, errors: fmt('envelope', envelopeValidator.errors) };
  const e = evt as EventEnvelope;
  const v = dataValidators.get(`${e.type}@${e.version}`);
  if (!v) return { ok: false, errors: [`unknown event ${e.type} v${e.version}`] };
  return v(e.data) ? { ok: true } : { ok: false, errors: fmt('data', v.errors) };
}

/** Build an envelope (id + UTC timestamp filled in) and validate it; throws on invalid. */
export function createEvent<T extends Record<string, unknown>>(
  input: { type: string; version?: number; producer: string; correlationId: string; actor?: { userId: string }; data: T },
): EventEnvelope<T> {
  const evt: EventEnvelope<T> = {
    id: randomUUID(), type: input.type, version: input.version ?? 1,
    occurredAt: new Date().toISOString(), producer: input.producer, correlationId: input.correlationId,
    ...(input.actor ? { actor: input.actor } : {}), data: input.data,
  };
  const r = validateEvent(evt);
  if (!r.ok) throw new Error(`invalid event ${input.type}: ${r.errors.join('; ')}`);
  return evt;
}

// Document schemas (not events): the layout document and its edit commands (design-engine, design-svc, web).
const loadSchema = (file: string) => JSON.parse(readFileSync(SCHEMAS_DIR + file, 'utf8'));
ajv.addSchema(loadSchema('layout.v1.json'));
ajv.addSchema(loadSchema('command.v1.json'));
const layoutValidator = ajv.getSchema('https://housevision.dev/contracts/schemas/layout.v1.json')!;
const commandValidator = ajv.getSchema('https://housevision.dev/contracts/schemas/command.v1.json')!;
ajv.addSchema(loadSchema('realtime.v1.json'));
const RT = 'https://housevision.dev/contracts/schemas/realtime.v1.json#/$defs/';
const realtimeValidators = { client: ajv.getSchema(RT + 'client')!, server: ajv.getSchema(RT + 'server')!, liveChange: ajv.getSchema(RT + 'liveChange')!, userNotice: ajv.getSchema(RT + 'userNotice')! };

/** Shape check for a layout document. Design validity is the design-engine's job (validate()). */
export function validateLayoutDocument(doc: unknown): ValidationResult {
  return layoutValidator(doc) ? { ok: true } : { ok: false, errors: fmt('layout', layoutValidator.errors) };
}
/** Shape check for an edit command before it reaches the engine. */
export function validateCommand(cmd: unknown): ValidationResult {
  return commandValidator(cmd) ? { ok: true } : { ok: false, errors: fmt('command', commandValidator.errors) };
}

/** Shape check for a realtime-gateway frame or a live change on Redis (schemas/realtime.v1.json, ADR-028). */
export function validateRealtime(kind: 'client' | 'server' | 'liveChange' | 'userNotice', msg: unknown): ValidationResult {
  const v = realtimeValidators[kind];
  return v(msg) ? { ok: true } : { ok: false, errors: fmt(kind, v.errors) };
}
