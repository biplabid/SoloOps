import theme from './stitch-theme.json';

export const stitchTheme = theme;

/** Planner activity categories — keys match the Tailwind `cat-*` colours. */
export const PLANNER_CATEGORIES = [
  { id: 'job_hunt', label: 'Job Hunt', token: 'cat-job-hunt' },
  { id: 'client_delivery', label: 'Client Delivery', token: 'cat-client-delivery' },
  { id: 'interview_prep', label: 'Interview Prep', token: 'cat-interview-prep' },
  { id: 'admin_tax', label: 'Admin/Tax', token: 'cat-admin-tax' },
] as const;

export type PlannerCategoryId = (typeof PLANNER_CATEGORIES)[number]['id'];

/** The five primary workflows from DESIGN.md §4. */
/**
 * The six workflows, in the order the design specifies them.
 *
 * The Tax & Compliance Vault was previously routed but absent from this list,
 * which made a whole screen unreachable by clicking -- a nav list is the
 * app's only index of itself, so anything missing here does not exist as far
 * as a user is concerned.
 */
export const NAV_ITEMS = [
  { id: 'command', label: 'Command', path: '/', icon: 'space_dashboard', subtitle: 'Command Center' },
  { id: 'studio', label: 'Studio', path: '/studio', icon: 'auto_awesome', subtitle: 'CV & JD Studio' },
  { id: 'pipeline', label: 'Pipeline', path: '/pipeline', icon: 'dashboard_customize', subtitle: 'Job Pipeline' },
  { id: 'planner', label: 'Planner', path: '/planner', icon: 'event_note', subtitle: 'Work & Hunt Planner' },
  { id: 'finance', label: 'Finance', path: '/finance', icon: 'account_balance_wallet', subtitle: 'Income & Invoicing' },
  { id: 'tax', label: 'Tax', path: '/tax', icon: 'verified_user', subtitle: 'Tax & Compliance Vault' },
] as const;
