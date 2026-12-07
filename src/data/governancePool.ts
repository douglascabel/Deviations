import pool from './governancePool.json';

export type Board = 'departures' | 'arrivals';

export interface GovernanceItem {
  id: string;
  board: Board;
  /** BODY / TREATY column: at most 5 characters. */
  code: string;
  /** INITIATIVE column: at most 16 characters. */
  initiative: string;
  title: string;
  body: string;
  /** TARGET column: a four-digit year. */
  target: string;
  /** Status cycle, advanced one step per day. */
  statuses: string[];
  dossier: string;
  /** Arrivals only: the schedule history. */
  slipped?: string;
  sourceLabel: string;
  sourceUrl: string;
  /** Set on entries added by the weekly refresh (ISO date). */
  addedAt?: string;
}

/**
 * The satirical database. Edit `governancePool.json` by hand, or let the weekly
 * "Refresh board content" workflow propose additions as a pull request.
 * `npm run validate-pool` checks every rule the board depends on.
 */
export const GOVERNANCE_POOL = pool as GovernanceItem[];
