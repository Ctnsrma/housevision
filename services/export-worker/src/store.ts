import { createHmac, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rm, writeFile, rename } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';

/**
 * Where export files are kept (ADR-033). Behind this interface so an S3-compatible store can replace the directory
 * without touching the rest; the directory is a Docker volume in compose.
 */
export interface BlobStore {
  put(key: string, data: Buffer): Promise<void>;
  /** null when the file is gone. */
  get(key: string): Promise<Buffer | null>;
  /** The file and anything else kept under its export. */
  delete(key: string): Promise<void>;
}

export class DirectoryStore implements BlobStore {
  private readonly root: string;
  constructor(root: string) { this.root = resolve(root); }
  /** Keys are made by this service (uuid/file-name), but a path never leaves the root whatever the key. */
  private path(key: string) {
    const p = resolve(join(this.root, key));
    if (!p.startsWith(this.root + sep)) throw new Error(`bad blob key ${key}`);
    return p;
  }
  async put(key: string, data: Buffer) {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(`${p}.part`, data);
    await rename(`${p}.part`, p); // a reader never sees half a file
  }
  async get(key: string) {
    try { return await readFile(this.path(key)); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
  }
  async delete(key: string) {
    await rm(dirname(this.path(key)), { recursive: true, force: true }); // the export's own folder
  }
}

export class MemoryStore implements BlobStore {
  readonly files = new Map<string, Buffer>();
  async put(key: string, data: Buffer) { this.files.set(key, data); }
  async get(key: string) { return this.files.get(key) ?? null; }
  async delete(key: string) { this.files.delete(key); }
}

/** FR-EXP-21: a download link is the export id, an expiry and an HMAC over both. */
export class LinkSigner {
  constructor(private readonly secret: string, private readonly baseUrl: string, private readonly ttlHours: number) {}
  private mac(id: string, expires: number) { return createHmac('sha256', this.secret).update(`export:${id}:${expires}`).digest('base64url'); }
  sign(id: string, now: Date): { url: string; expiresAt: string } {
    const expires = Math.floor(now.getTime() / 1000) + this.ttlHours * 3600;
    const url = `${this.baseUrl.replace(/\/$/, '')}/v1/exports/${id}/file?expires=${expires}&sig=${this.mac(id, expires)}`;
    return { url, expiresAt: new Date(expires * 1000).toISOString() };
  }
  /** 'ok', or why not: a bad signature and an expired one get different answers. */
  check(id: string, expires: number, sig: string, now: Date): 'ok' | 'invalid' | 'expired' {
    const want = Buffer.from(this.mac(id, expires)), got = Buffer.from(sig);
    if (want.length !== got.length || !timingSafeEqual(want, got)) return 'invalid';
    return expires * 1000 < now.getTime() ? 'expired' : 'ok';
  }
}
