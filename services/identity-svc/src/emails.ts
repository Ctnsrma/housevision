import type { Mail } from '@housevision/shared';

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
  twoFactorOff: (): Template => ({
    subject: 'Two-factor sign-in was turned off',
    text: 'Two-factor sign-in was just turned off for your HouseVision account. If this was not you, reset your password now and contact support.',
  }),
  passwordChanged: (): Template => ({
    subject: 'Your HouseVision password was changed',
    text: 'Your password was just changed and your other sessions were signed out. If this was not you, reset your password immediately.',
  }),
};
