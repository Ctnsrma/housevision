import nodemailer from 'nodemailer';

export interface Mail { to: string; subject: string; text: string }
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

type Template = Omit<Mail, 'to'>;

export const templates = {
  verify: (name: string, link: string): Template => ({
    subject: 'Verify your HouseVision email',
    text: `Hi ${name},\n\nConfirm your email address to start creating projects:\n${link}\n\nThis link expires in 24 hours. If you did not sign up, ignore this email.`,
  }),
  alreadyRegistered: (link: string): Template => ({
    subject: 'Someone tried to sign up with your email',
    text: `Someone tried to create a HouseVision account with this email address, which already has an account.\n\nIf it was you, log in or reset your password here:\n${link}\n\nIf not, you can ignore this email.`,
  }),
  reset: (link: string): Template => ({
    subject: 'Reset your HouseVision password',
    text: `Use this link to choose a new password:\n${link}\n\nIt works once and expires in 30 minutes. If you did not ask for this, ignore this email; your password is unchanged.`,
  }),
  passwordChanged: (): Template => ({
    subject: 'Your HouseVision password was changed',
    text: 'Your password was just changed and your other sessions were signed out. If this was not you, reset your password immediately.',
  }),
};
