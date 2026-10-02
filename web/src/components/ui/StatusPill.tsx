import { Badge, type BadgeTone } from './Badge';

/**
 * Colour map covering every status enum in @strata/shared. Unknown values render slate.
 * green = good, amber = needs attention, blue = in flight, red = failed/ended.
 */
const STATUS_TONES: Record<string, BadgeTone> = {
  ACTIVE: 'green',
  VERIFIED: 'green',
  APPROVED: 'green',
  PROCESSED: 'green',
  PAID: 'green',
  REIMBURSED: 'green',
  ONBOARDING: 'blue',
  SIGNED: 'blue',
  SENT: 'blue',
  ISSUED: 'blue',
  PENDING: 'amber',
  PENDING_APPROVAL: 'amber',
  SUBMITTED: 'amber',
  REQUIRED: 'amber',
  OFFBOARDING: 'violet',
  DRAFT: 'slate',
  CANCELLED: 'slate',
  TERMINATED: 'red',
  REJECTED: 'red',
  DENIED: 'red',
  EXPIRED: 'red',
  OVERDUE: 'red',
  SUSPENDED: 'red',
};

export interface StatusPillProps {
  status: string;
}

export function StatusPill({ status }: StatusPillProps) {
  return <Badge tone={STATUS_TONES[status] ?? 'slate'}>{status.replace(/_/g, ' ')}</Badge>;
}
