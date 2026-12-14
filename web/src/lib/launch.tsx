import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import type { Drop, LaunchMeta, Teammate } from './types';

export const ITEM_PILL: Record<string, string> = { 'Not started': '', 'In progress': 'accent', Waiting: 'warn', Blocked: 'crit', Done: 'good' };
export const STEP_PILL: Record<string, string> = { Idea: '', Planned: '', 'In production': 'accent', Scheduled: 'warn', Live: 'good', Done: 'good', Cancelled: '' };
export const DROP_PILL: Record<string, string> = { Planning: '', 'In progress': 'accent', Launched: 'good', Cancelled: '' };
export const PURPOSE_HELP: Record<string, string> = {
  Awareness: 'Get the brand in front of new people',
  Desire: 'Make people want the pieces before they can buy',
  'Product education': 'Show fit, fabric, how it’s made, how to wear it',
  'Social proof': 'Show real people wearing and rating it',
  Community: 'Bring people into the world around the brand',
  Conversion: 'Turn interest into orders',
  Retention: 'Bring past customers back',
};

export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);
export const todayStr = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
export const shortDate = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '');
export const longDate = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '');
/** "3 wk before launch", "launch day", "2 wk after" */
export function relToLaunch(due: string | null, launch: string | null) {
  if (!due || !launch) return '';
  const d = daysBetween(due, launch);
  if (d === 0) return 'launch day';
  const abs = Math.abs(d);
  const span = abs >= 14 ? `${Math.round(abs / 7)} wk` : `${abs} day${abs === 1 ? '' : 's'}`;
  return d > 0 ? `${span} before launch` : `${span} after launch`;
}
export function dueLabel(due: string | null, done = false) {
  if (!due) return { text: 'No date', late: false };
  const n = daysBetween(todayStr(), due);
  if (done) return { text: shortDate(due), late: false };
  if (n < 0) return { text: `${-n} day${n === -1 ? '' : 's'} late`, late: true };
  if (n === 0) return { text: 'Today', late: false };
  if (n === 1) return { text: 'Tomorrow', late: false };
  if (n < 7) return { text: `In ${n} days`, late: false };
  return { text: shortDate(due), late: false };
}

export function useLaunchMeta() {
  const [drops, setDrops] = useState<Drop[] | null>(null);
  const [meta, setMeta] = useState<LaunchMeta | null>(null);
  const [team, setTeam] = useState<Teammate[]>([]);
  const [err, setErr] = useState('');
  const reload = useCallback(async () => {
    try {
      const [d, t] = await Promise.all([api<{ drops: Drop[] } & LaunchMeta>('/drops'), api<{ team: Teammate[] }>('/team')]);
      setDrops(d.drops); setMeta(d); setTeam(t.team); setErr('');
    } catch (e: any) { setErr(e.message); }
  }, []);
  useEffect(() => { reload(); }, [reload]);
  return { drops, meta, team, err, reload };
}
