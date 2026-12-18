import { format, fromUnixTime } from 'date-fns';

export const AVAILABILITY_STATES = ['available', 'busy', 'offline', 'unknown'];

export const TIME_TICKS = ['00:00', '06:00', '12:00', '18:00', '24:00'];

export const STATE_DOT_CLASSES = {
  available: 'bg-n-teal-9',
  busy: 'bg-n-amber-9',
  offline: 'bg-n-slate-9',
  unknown: 'bg-n-slate-4',
};

export const STATE_FILL_CLASSES = {
  available: 'fill-n-teal-9',
  busy: 'fill-n-amber-9',
  offline: 'fill-n-slate-9',
  unknown: 'fill-n-slate-4',
};

export const STATE_BADGE_CLASSES = {
  available: 'bg-n-teal-3 text-n-teal-11',
  busy: 'bg-n-amber-3 text-n-amber-11',
  offline: 'bg-n-slate-3 text-n-slate-11',
  unknown: 'bg-n-slate-2 text-n-slate-10',
};

export const formatDuration = totalSeconds => {
  const seconds = Math.max(0, Math.round(totalSeconds || 0));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;

  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${remainingSeconds}s`;
  return `${remainingSeconds}s`;
};

export const formatClock = (
  timestamp,
  { withSeconds = false, endOfDay = null } = {}
) => {
  if (endOfDay && timestamp >= endOfDay) {
    return withSeconds ? '24:00:00' : '24:00';
  }

  return format(fromUnixTime(timestamp), withSeconds ? 'HH:mm:ss' : 'HH:mm');
};
