import { createServer, type Server, type Socket } from 'node:net';

export interface Mail { to: string[]; raw: string; text: string }

/**
 * A minimal SMTP sink (RFC 5321 subset: no auth, no TLS) so the services' real mailer can deliver to the test,
 * the way Mailpit does in development. Messages are kept in memory.
 */
export class SmtpSink {
  readonly mails: Mail[] = [];
  private server?: Server;
  private readonly sockets = new Set<Socket>();
  port = 0;

  async start(): Promise<void> {
    this.server = createServer(socket => this.session(socket));
    await new Promise<void>(resolve => this.server!.listen(0, '127.0.0.1', resolve));
    this.port = (this.server.address() as { port: number }).port;
  }

  async stop(): Promise<void> {
    for (const s of this.sockets) s.destroy();
    await new Promise<void>(resolve => (this.server ? this.server.close(() => resolve()) : resolve()));
  }

  /** Waits for a mail to `to` that matches, and returns it. */
  async waitFor(to: string, match: RegExp, ms = 20_000): Promise<Mail> {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const m = this.mails.find(x => x.to.some(t => t.toLowerCase() === to.toLowerCase()) && match.test(x.text));
      if (m) return m;
      await new Promise(r => setTimeout(r, 100));
    }
    throw new Error(`no mail to ${to} matching ${match} within ${ms} ms (got ${this.mails.length} mails)`);
  }

  private session(socket: Socket) {
    this.sockets.add(socket);
    socket.on('close', () => this.sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    socket.setEncoding('utf8');
    let buffer = '';
    let inData = false;
    let to: string[] = [];
    const say = (line: string) => socket.write(`${line}\r\n`);
    say('220 housevision-test ESMTP');
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      for (;;) {
        if (inData) {
          const end = buffer.indexOf('\r\n.\r\n');
          if (end < 0) return;
          const raw = buffer.slice(0, end).replace(/\r\n\.\./g, '\r\n.');
          buffer = buffer.slice(end + 5);
          inData = false;
          this.mails.push({ to, raw, text: bodyText(raw) });
          to = [];
          say('250 OK queued');
          continue;
        }
        const nl = buffer.indexOf('\r\n');
        if (nl < 0) return;
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 2);
        const verb = line.slice(0, 4).toUpperCase();
        if (verb === 'EHLO' || verb === 'HELO') say('250 housevision-test');
        else if (verb === 'MAIL') { to = []; say('250 OK'); }
        else if (verb === 'RCPT') { to.push(/<([^>]*)>/.exec(line)?.[1] ?? ''); say('250 OK'); }
        else if (verb === 'DATA') { inData = true; say('354 End data with <CR><LF>.<CR><LF>'); }
        else if (verb === 'RSET' || verb === 'NOOP') say('250 OK');
        else if (verb === 'QUIT') { say('221 Bye'); socket.end(); return; }
        else say('502 Command not implemented');
      }
    });
  }
}

/** The decoded body of a single-part message (quoted-printable, base64 or plain). */
export function bodyText(raw: string): string {
  const split = raw.indexOf('\r\n\r\n');
  const head = raw.slice(0, split), body = raw.slice(split + 4);
  const encoding = /^content-transfer-encoding:\s*(\S+)/im.exec(head)?.[1]?.toLowerCase();
  if (encoding === 'base64') return Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8');
  if (encoding === 'quoted-printable') {
    const bytes = body.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
    return Buffer.from(bytes, 'latin1').toString('utf8');
  }
  return body;
}
