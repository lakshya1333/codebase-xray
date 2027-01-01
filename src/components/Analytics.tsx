'use client';
import { Analytics as VercelAnalytics } from '@vercel/analytics/next';

/** Page views only. Query strings are dropped because they carry share-link ids, file paths and searches. */
export function Analytics() {
  return <VercelAnalytics beforeSend={(event) => ({ ...event, url: event.url.split(/[?#]/)[0] })} />;
}
