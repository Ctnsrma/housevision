/**
 * The notification catalog (FR-NOT-01, ADR-029): which events notify whom, on which channels by default, and what the
 * notification says. Recipients are worked out in notifier.ts; this file is the words and the defaults.
 */

export const TYPES = [
  'mention', 'reply', 'review_requested', 'review_outcome', 'designs_ready', 'generation_failed', 'project_archived', 'project_deleted',
  'access_paused', 'billing', 'export_ready',
] as const;
export type NotificationType = (typeof TYPES)[number];

/** instant: one email each (within the hourly cap); digest: collected into the daily email; off: none. */
export type EmailMode = 'instant' | 'digest' | 'off';
export interface ChannelPrefs { inApp: boolean; email: EmailMode }

export interface TypeInfo {
  label: string;
  /** FR-NOT-14: cannot be turned off (security, billing, legally required). */
  mandatory: boolean;
  defaults: ChannelPrefs;
}

export const CATALOG: Record<NotificationType, TypeInfo> = {
  mention: { label: 'Someone mentions you in a comment', mandatory: false, defaults: { inApp: true, email: 'instant' } },
  reply: { label: 'Replies in threads you wrote in', mandatory: false, defaults: { inApp: true, email: 'digest' } },
  review_requested: { label: 'You are asked to review a design', mandatory: false, defaults: { inApp: true, email: 'instant' } },
  review_outcome: { label: 'A review you are part of is approved, sent back or closed', mandatory: false, defaults: { inApp: true, email: 'instant' } },
  designs_ready: { label: 'Designs you asked for are ready', mandatory: false, defaults: { inApp: true, email: 'instant' } },
  generation_failed: { label: 'Design generation you asked for failed', mandatory: false, defaults: { inApp: true, email: 'digest' } },
  project_archived: { label: 'A project you are in is archived', mandatory: false, defaults: { inApp: true, email: 'digest' } },
  // A notice that a project, with its designs, will be deleted permanently: data the member may need, so it always goes.
  project_deleted: { label: 'A project you are in is moved to the trash', mandatory: true, defaults: { inApp: true, email: 'instant' } },
  access_paused: { label: "Your access to a project is paused or restored by its Owner's plan", mandatory: false, defaults: { inApp: true, email: 'instant' } },
  // FR-NOT-14, FR-BIL-20, 21: notices before a charge and about failed payments always go.
  billing: { label: 'Your plan and payments: upcoming renewals and failed payments', mandatory: true, defaults: { inApp: true, email: 'instant' } },
  // FR-EXP-20. Exports take seconds, so the in-app notice is enough by default; email can be turned on.
  export_ready: { label: 'An export you asked for is ready to download', mandatory: false, defaults: { inApp: true, email: 'off' } },
};

export const isType = (t: string): t is NotificationType => (TYPES as readonly string[]).includes(t);

/** What one notification says. groupKey: unread notifications with the same key are combined (FR-NOT-17). */
export interface Content {
  type: NotificationType;
  /** null: about the account, not a project (billing); no membership check. */
  projectId: string | null;
  title: string;
  body: string;
  /** A path in the web app (FR-NOT-02); the page checks access again when it opens (FR-NOT-03). */
  link: string;
  groupKey?: string;
}

/** The title once several notifications are combined into one. */
export function groupedTitle(type: NotificationType, count: number, first: string): string {
  if (count < 2) return first;
  switch (type) {
    case 'mention': return `${count} new mentions of you in a comment thread`;
    case 'reply': return `${count} new replies in a thread you wrote in`;
    default: return first;
  }
}

const name = (n: string | undefined) => n?.trim() || 'Someone';
const PLAN_NAMES: Record<string, string> = { free: 'Free', pro: 'Pro', professional: 'Professional' };
const planName = (id: string | undefined) => PLAN_NAMES[id ?? ''] ?? 'paid';
const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (iso: string) => iso.slice(0, 10);

export const content = {
  mention: (p: { projectId: string; designId: string; threadId: string; actor?: string; excerpt?: string }): Content => ({
    type: 'mention', projectId: p.projectId, title: `${name(p.actor)} mentioned you in a comment`, body: p.excerpt ?? '',
    link: `/designs/${p.designId}?thread=${p.threadId}`, groupKey: `thread:${p.threadId}`,
  }),
  reply: (p: { projectId: string; designId: string; threadId: string; actor?: string; excerpt?: string }): Content => ({
    type: 'reply', projectId: p.projectId, title: `${name(p.actor)} replied in a thread you wrote in`, body: p.excerpt ?? '',
    link: `/designs/${p.designId}?thread=${p.threadId}`, groupKey: `thread:${p.threadId}`,
  }),
  reviewRequested: (p: { projectId: string; designId: string; actor?: string }): Content => ({
    type: 'review_requested', projectId: p.projectId, title: `${name(p.actor)} asked you to review a design`,
    body: 'Open the design to approve it or request changes.', link: `/designs/${p.designId}`,
  }),
  approved: (p: { projectId: string; designId: string }): Content => ({
    type: 'review_outcome', projectId: p.projectId, title: 'A design was approved',
    body: 'Every reviewer and the Owner approved the same version. That version can no longer change.', link: `/designs/${p.designId}`,
  }),
  reviewClosed: (p: { projectId: string; designId: string; outcome: 'changes_requested' | 'superseded' | 'cancelled'; actor?: string }): Content => ({
    type: 'review_outcome', projectId: p.projectId, link: `/designs/${p.designId}`,
    ...(p.outcome === 'changes_requested'
      ? { title: `${name(p.actor)} requested changes to a design`, body: 'Open the design to see the comments and submit it again.' }
      : p.outcome === 'superseded'
        ? { title: 'A review was closed because the design changed', body: 'The version under review is no longer the current one. It can be submitted again.' }
        : { title: 'A review was cancelled', body: 'No decision is needed from you.' }),
  }),
  designsReady: (p: { projectId: string; count: number }): Content => ({
    type: 'designs_ready', projectId: p.projectId, title: 'Your designs are ready',
    body: `${p.count} design option${p.count === 1 ? '' : 's'} to compare. Every one passes the hard rules.`, link: `/projects/${p.projectId}?tab=designs`,
  }),
  exportReady: (p: { projectId: string; fileName: string }): Content => ({
    type: 'export_ready', projectId: p.projectId, title: 'Your export is ready',
    // The link opens the app, which checks access and issues a fresh download link (FR-EXP-21).
    body: `${p.fileName} can be downloaded for 7 days.`, link: `/projects/${p.projectId}?tab=sharing`,
  }),
  generationFailed: (p: { projectId: string; reason: string }): Content => ({
    type: 'generation_failed', projectId: p.projectId, title: 'Design generation did not finish', body: p.reason,
    link: `/projects/${p.projectId}?tab=designs`,
  }),
  archived: (p: { projectId: string; actor?: string }): Content => ({
    type: 'project_archived', projectId: p.projectId, title: `${name(p.actor)} archived a project you are in`,
    body: 'It is read-only now. The Owner can restore it.', link: `/projects/${p.projectId}`,
  }),
  deleted: (p: { projectId: string; actor?: string; purgeAt: string }): Content => ({
    type: 'project_deleted', projectId: p.projectId, title: `${name(p.actor)} moved a project you are in to the trash`,
    body: `It and its designs will be deleted permanently on ${p.purgeAt.slice(0, 10)} (UTC) unless the Owner restores it.`,
    link: `/projects/${p.projectId}`,
  }),
  accessPaused: (p: { projectId: string }): Content => ({
    type: 'access_paused', projectId: p.projectId, title: "Your access to a project is paused",
    body: "The project Owner's plan now allows fewer collaborators. Nothing is deleted: your access comes back when the Owner upgrades or makes room.",
    link: '/projects',
  }),
  accessResumed: (p: { projectId: string }): Content => ({
    type: 'access_paused', projectId: p.projectId, title: 'Your access to a project is back',
    body: "The project Owner's plan has room for you again.", link: `/projects/${p.projectId}`,
  }),
  renewalUpcoming: (p: { planId: string; amountPaise: number; chargeAt: string }): Content => ({
    type: 'billing', projectId: null, title: `Your ${planName(p.planId)} plan renews on ${day(p.chargeAt)}`,
    body: `${rupees(p.amountPaise)} (including GST) will be charged on ${day(p.chargeAt)} (UTC). To change or cancel, open Billing before then.`,
    link: '/billing',
  }),
  paymentFailed: (p: { planId?: string; amountPaise?: number; renewal?: boolean; graceUntil?: string; reason?: string }): Content => ({
    type: 'billing', projectId: null, link: '/billing',
    title: p.renewal ? `The renewal of your ${planName(p.planId)} plan did not go through` : 'Your payment did not go through',
    body: [
      p.reason,
      p.renewal && p.graceUntil ? `Your plan's features stay until ${day(p.graceUntil)} (UTC) while we try again; after that the account moves to Free. Nothing is deleted.` : undefined,
      !p.renewal ? 'Nothing was charged and your plan has not changed. You can try again from Billing.' : undefined,
    ].filter(Boolean).join(' '),
  }),
};
