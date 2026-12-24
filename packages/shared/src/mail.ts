import nodemailer from 'nodemailer';

/** headers: extra ones such as List-Unsubscribe (RFC 8058); never From, To or Subject. */
export interface Mail { to: string; subject: string; text: string; headers?: Record<string, string> }
export interface Mailer { send(mail: Mail): Promise<void> }

export function createSmtpMailer(url: string, from: string): Mailer {
  const transport = nodemailer.createTransport(url);
  return { send: async m => { await transport.sendMail({ from, ...m }); } };
}

/** Test double: keeps sent mail in memory. */
export class MemoryMailer implements Mailer {
  sent: Mail[] = [];
  async send(m: Mail) { this.sent.push(m); }
  last(to?: string) { return [...this.sent].reverse().find(m => !to || m.to === to); }
  /** The token query parameter from the newest mail's link. */
  tokenFrom(to?: string) { return /token=([\w-]+)/.exec(this.last(to)?.text ?? '')?.[1]; }
}
