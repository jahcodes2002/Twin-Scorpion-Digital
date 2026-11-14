import { AlertCircle, CheckCircle2, Clock, PauseCircle, Archive, CircleDot } from 'lucide-react';

interface StatusTextProps {
  status: string;
}

const STATUS_MAP: Record<string, { label: string; colorClass: string; kind: 'ok' | 'warn' | 'err' | 'muted' | 'info' }> = {
  active: { label: 'Active', colorClass: 'text-emerald-400', kind: 'ok' },
  completed: { label: 'Completed', colorClass: 'text-emerald-400', kind: 'ok' },
  paid: { label: 'Paid', colorClass: 'text-emerald-400', kind: 'ok' },
  development: { label: 'In Development', colorClass: 'text-sky-400', kind: 'info' },
  design: { label: 'Design', colorClass: 'text-sky-400', kind: 'info' },
  in_progress: { label: 'In Progress', colorClass: 'text-sky-400', kind: 'info' },
  discovery: { label: 'Discovery', colorClass: 'text-amber-400', kind: 'warn' },
  review: { label: 'In Review', colorClass: 'text-amber-400', kind: 'warn' },
  pending: { label: 'Pending', colorClass: 'text-amber-400', kind: 'warn' },
  lead: { label: 'Lead', colorClass: 'text-amber-400', kind: 'warn' },
  open: { label: 'Open', colorClass: 'text-amber-400', kind: 'warn' },
  overdue: { label: 'Overdue', colorClass: 'text-red-400', kind: 'err' },
  past_due: { label: 'Past Due', colorClass: 'text-red-400', kind: 'err' },
  urgent: { label: 'Urgent', colorClass: 'text-red-400', kind: 'err' },
  paused: { label: 'Paused', colorClass: 'text-slate-400', kind: 'muted' },
  on_hold: { label: 'On Hold', colorClass: 'text-slate-400', kind: 'muted' },
  draft: { label: 'Draft', colorClass: 'text-slate-400', kind: 'muted' },
  low: { label: 'Low', colorClass: 'text-slate-400', kind: 'muted' },
  normal: { label: 'Normal', colorClass: 'text-sky-400', kind: 'info' },
  archived: { label: 'Archived', colorClass: 'text-slate-500', kind: 'muted' },
  cancelled: { label: 'Cancelled', colorClass: 'text-slate-500', kind: 'muted' },
};

export function StatusText({ status }: StatusTextProps) {
  const cfg = STATUS_MAP[status] || {
    label: status.replace(/_/g, ' '),
    colorClass: 'text-slate-300',
    kind: 'muted' as const,
  };

  const Icon =
    cfg.kind === 'ok'
      ? CheckCircle2
      : cfg.kind === 'err'
      ? AlertCircle
      : cfg.kind === 'warn'
      ? Clock
      : cfg.kind === 'info'
      ? CircleDot
      : status === 'archived' || status === 'cancelled'
      ? Archive
      : PauseCircle;

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${cfg.colorClass}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{cfg.label}</span>
    </span>
  );
}
