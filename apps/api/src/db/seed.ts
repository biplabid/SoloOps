/**
 * Development seed. Idempotent: re-running replaces the dev user's data.
 *
 * Figures mirror the Stitch screens (24 active applications, $6,400/mo run
 * rate, a Q3 advance-tax instalment due 15 Dec) so the UI can be checked
 * against the designs.
 *
 *   npm run db:seed --workspace @soloops/api
 */
import { config } from '../config.ts';
import { closePool, withTransaction } from './pool.ts';
import { logger } from '../lib/logger.ts';
import { financialYearOf } from '../lib/tax.ts';

const USER_ID = config.DEV_USER_ID;
const FY = financialYearOf();

/** Rupees -> paise. */
const inr = (rupees: number) => Math.round(rupees * 100);
/** Dollars -> cents. */
const usd = (dollars: number) => Math.round(dollars * 100);

async function seed() {
  if (config.isProd) {
    throw new Error('refusing to seed in production (NODE_ENV=production)');
  }

  await withTransaction(async (c) => {
    await c.query(
      `INSERT INTO users (id, email, display_name, home_currency, billing_currency)
       VALUES ($1, 'dev@soloops.local', 'Dev Operator', 'INR', 'USD')
       ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name`,
      [USER_ID],
    );

    // Cascades clear jobs, invoices, blocks, tasks and deductions.
    await c.query('DELETE FROM jobs WHERE user_id = $1', [USER_ID]);
    await c.query('DELETE FROM invoices WHERE user_id = $1', [USER_ID]);
    await c.query('DELETE FROM clients WHERE user_id = $1', [USER_ID]);
    await c.query('DELETE FROM cv_profiles WHERE user_id = $1', [USER_ID]);
    await c.query('DELETE FROM time_blocks WHERE user_id = $1', [USER_ID]);
    await c.query('DELETE FROM tasks WHERE user_id = $1', [USER_ID]);
    await c.query('DELETE FROM timer_sessions WHERE user_id = $1', [USER_ID]);
    await c.query('DELETE FROM deductions WHERE user_id = $1', [USER_ID]);
    await c.query('DELETE FROM advance_tax_payments WHERE user_id = $1', [USER_ID]);

    // ---------------------------------------------------------- clients ----
    const clients = await Promise.all(
      [
        ['Northwind Analytics', 'US', 'USD', usd(95_00)],
        ['Helix Robotics GmbH', 'DE', 'EUR', usd(88_00)],
        ['Kestrel Digital', 'GB', 'GBP', usd(80_00)],
      ].map(([name, country, currency, rate]) =>
        c.query<{ id: string }>(
          `INSERT INTO clients (user_id, name, country_code, is_export, currency,
                                default_rate_minor, default_rate_currency)
           VALUES ($1,$2,$3,TRUE,$4,$5,$4) RETURNING id`,
          [USER_ID, name, country, currency, rate],
        ),
      ),
    );
    const clientIds = clients.map((r) => r.rows[0]!.id);

    // ------------------------------------------------------------- jobs ----
    // 24 opportunities spread across the funnel, matching the dashboard.
    const companies = [
      'Vercel', 'Supabase', 'Linear', 'Stripe', 'Datadog', 'Cloudflare',
      'PlanetScale', 'Railway', 'Render', 'Fly.io', 'Neon', 'Clerk',
      'Resend', 'Temporal', 'Grafana', 'Hashicorp', 'Replicate', 'Modal',
      'Anthropic', 'Notion', 'Figma', 'Retool', 'Airbyte', 'Dagster',
    ];
    const plan: Array<[string, number, number]> = [
      // [stage, count, probability]
      ['sourced', 7, 10],
      ['applied', 8, 25],
      ['screening', 4, 45],
      ['interviewing', 3, 65],
      ['offer', 1, 85],
      ['contracted', 1, 100],
    ];

    let i = 0;
    for (const [stage, count, probability] of plan) {
      for (let n = 0; n < count; n += 1) {
        const company = companies[i % companies.length]!;
        const value = usd(60_000 + ((i * 7919) % 90_000));
        await c.query(
          `INSERT INTO jobs (user_id, company, role, stage, engagement_type, source,
                             location, remote, rate_minor, rate_currency, rate_period,
                             expected_value_usd_minor, probability, ats_score,
                             jd_text, applied_at, next_action_at, next_action_note, tags)
           VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE,$8,'USD','hour',$9,$10,$11,$12,$13,$14,$15,$16)`,
          [
            USER_ID,
            company,
            i % 3 === 0 ? 'Staff Platform Engineer' : i % 3 === 1 ? 'Senior Backend Engineer' : 'Principal SRE',
            stage,
            i % 4 === 0 ? 'full_time' : 'contract',
            (['linkedin', 'referral', 'inbound', 'job_board'] as const)[i % 4],
            ['Remote (US)', 'Remote (EU)', 'Remote (Global)'][i % 3],
            usd(85_00 + (i % 5) * 500),
            value,
            probability,
            // Only stages past application have been tailored.
            stage === 'sourced' ? null : 70 + ((i * 13) % 26),
            `We are looking for an engineer with deep experience in TypeScript, Node.js, Postgres and Kubernetes. You will own distributed systems, CI/CD pipelines and observability. Experience with Google Cloud, Terraform, event driven architecture and ${i % 2 ? 'machine learning' : 'GraphQL'} is strongly preferred. ${5 + (i % 6)}+ years of experience required.`,
            stage === 'sourced' ? null : new Date(Date.now() - (i + 2) * 864e5).toISOString().slice(0, 10),
            i % 5 === 0 ? new Date(Date.now() + ((i % 4) + 1) * 864e5).toISOString() : null,
            i % 5 === 0 ? 'Follow up with the hiring manager' : null,
            ['typescript', 'postgres', 'platform'].slice(0, (i % 3) + 1),
          ],
        );
        i += 1;
      }
    }

    // --------------------------------------------------------------- cv ----
    const { rows: profileRows } = await c.query<{ id: string }>(
      `INSERT INTO cv_profiles (user_id, name, headline, summary, email, links, is_default)
       VALUES ($1,$2,$3,$4,$5,$6,TRUE) RETURNING id`,
      [
        USER_ID,
        'Dev Operator',
        'Staff Platform Engineer - distributed systems, developer experience',
        'Platform engineer with 11 years building and operating high-traffic distributed systems. Led the migration of a 40-service estate to Kubernetes, cutting deploy lead time from days to minutes.',
        'dev@soloops.local',
        JSON.stringify([
          { label: 'GitHub', url: 'https://github.com/example' },
          { label: 'Site', url: 'https://example.com' },
        ]),
      ],
    );
    const profileId = profileRows[0]!.id;

    const blocks: Array<[string, string, string, string, string, string[], string[], boolean]> = [
      [
        'experience', 'Staff Platform Engineer', 'Northwind Analytics', '2022', 'present',
        [
          'Led migration of 40 services to Kubernetes, reducing deploy lead time from 3 days to 11 minutes.',
          'Built an event driven ingestion pipeline on Google Cloud handling 1.2B events/day at p99 under 40ms.',
          'Introduced Terraform modules and CI/CD templates adopted by all 9 product teams.',
        ],
        ['TypeScript', 'Node.js', 'Kubernetes', 'Terraform', 'Google Cloud', 'Postgres', 'distributed systems'],
        true,
      ],
      [
        'experience', 'Senior Backend Engineer', 'Kestrel Digital', '2019', '2022',
        [
          'Rebuilt the billing service on Postgres with exactly-once settlement, eliminating a recurring reconciliation gap.',
          'Cut API p95 latency 62% by replacing N+1 access patterns with batched loaders.',
          'Owned the on-call rotation and the observability stack (Grafana, Prometheus).',
        ],
        ['Postgres', 'GraphQL', 'Node.js', 'Grafana', 'REST API'],
        true,
      ],
      [
        'experience', 'Backend Engineer', 'Helix Robotics GmbH', '2016', '2019',
        [
          'Shipped the telemetry service for a fleet of 4,000 industrial robots.',
          'Built the firmware release pipeline with staged rollouts and automatic rollback.',
        ],
        ['Go', 'message queue', 'unit testing'],
        false,
      ],
      [
        'project', 'SoloOps', 'Personal', '2026', 'present',
        [
          'Freelance operations platform: opportunity CRM, CV tailoring, time blocking and cross-border invoicing.',
          'React, TypeScript and Postgres on Cloud SQL, with a deterministic ATS scoring engine.',
        ],
        ['React', 'TypeScript', 'Cloud SQL', 'prompt engineering', 'large language model'],
        true,
      ],
    ];

    for (const [index, b] of blocks.entries()) {
      await c.query(
        `INSERT INTO cv_blocks (user_id, profile_id, kind, title, organisation,
                                start_date, end_date, bullets, skills, enabled, sort_order)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [USER_ID, profileId, b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], index],
      );
    }

    // ---------------------------------------------------------- planner ----
    const today = new Date();
    const at = (h: number, m = 0) => {
      const d = new Date(today);
      d.setUTCHours(h - 5, m - 30, 0, 0); // 09:00 IST == 03:30 UTC
      return d.toISOString();
    };
    const plannerBlocks: Array<[string, string, string, string, string, boolean]> = [
      ['Job hunt: apply to 5 roles', 'job_hunt', 'done', at(8, 30), at(10, 0), false],
      ['Northwind: ingestion pipeline', 'client_delivery', 'in_progress', at(11, 0), at(13, 30), true],
      ['Interview prep: system design', 'interview_prep', 'planned', at(14, 30), at(16, 0), false],
      ['Live interview: Linear', 'interview_prep', 'planned', at(16, 30), at(17, 30), false],
      ['Advance tax reconciliation', 'admin_tax', 'planned', at(18, 0), at(19, 0), false],
    ];
    for (const [title, category, status, startsAt, endsAt, billable] of plannerBlocks) {
      await c.query(
        `INSERT INTO time_blocks (user_id, title, category, status, starts_at, ends_at,
                                  billable, client_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [USER_ID, title, category, status, startsAt, endsAt, billable, billable ? clientIds[0] : null],
      );
    }

    const tasks: Array<[string, string, string, boolean]> = [
      ['Send Northwind the Q4 statement of work', 'client_delivery', 'high', false],
      ['Update portfolio case study for the Stripe application', 'job_hunt', 'normal', false],
      ['Collect FIRC for INV-2026-017', 'admin_tax', 'urgent', false],
      ['Refresh the Kubernetes section of the CV', 'job_hunt', 'low', true],
    ];
    for (const [title, category, priority, done] of tasks) {
      await c.query(
        `INSERT INTO tasks (user_id, title, category, priority, done, due_on)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [USER_ID, title, category, priority, done, new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10)],
      );
    }

    // --------------------------------------------------------- invoices ----
    const fyStart = Number(FY.slice(0, 4));
    const invoices: Array<[string, number, string, string, string, number, number | null, string]> = [
      // [number, clientIndex, status, issuedOn, dueOn, amountUsd, settledInr, firc]
      ['INV-2026-017', 0, 'paid', `${fyStart}-09-01`, `${fyStart}-09-15`, 6400, inr(532_480), 'firc_issued'],
      ['INV-2026-018', 1, 'paid', `${fyStart}-10-01`, `${fyStart}-10-15`, 5800, inr(486_200), 'inward_received'],
      ['INV-2026-019', 0, 'sent', `${fyStart}-11-01`, `${fyStart}-11-15`, 6400, null, 'pending_inward'],
      ['INV-2026-020', 2, 'overdue', `${fyStart}-10-05`, `${fyStart}-10-20`, 4200, null, 'pending_inward'],
    ];

    for (const [number, ci, status, issuedOn, dueOn, amount, settled, firc] of invoices) {
      const totalMinor = usd(amount);
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO invoices (user_id, number, client_id, status, issued_on, due_on, currency,
                               subtotal_minor, tax_rate_pct, tax_minor, total_minor,
                               fx_rate_to_inr, settled_inr_minor, paid_on, firc_status,
                               firc_reference, wire_routing)
         VALUES ($1,$2,$3,$4,$5,$6,'USD',$7,0,0,$7,83.20,$8,$9,$10,$11,$12) RETURNING id`,
        [
          USER_ID,
          number,
          clientIds[ci],
          status,
          issuedOn,
          dueOn,
          totalMinor,
          settled,
          settled ? dueOn : null,
          firc,
          firc === 'firc_issued' ? `FIRC/${number}` : null,
          JSON.stringify({
            beneficiaryBank: 'HDFC Bank',
            swiftCode: 'HDFCINBB',
            correspondentBank: 'JPMorgan Chase, New York',
            accountLast4: '4417',
            purposeCode: 'P0802',
          }),
        ],
      );
      await c.query(
        `INSERT INTO invoice_line_items (invoice_id, description, quantity, unit,
                                         unit_price_minor, amount_minor, sort_order)
         VALUES ($1,$2,$3,'hour',$4,$5,0)`,
        [rows[0]!.id, 'Platform engineering retainer', amount / 95, usd(95), totalMinor],
      );
      if (settled) {
        await c.query(
          `INSERT INTO invoice_payments (user_id, invoice_id, paid_on, settled_inr_minor, fx_rate_to_inr)
           VALUES ($1,$2,$3,$4,83.20)`,
          [USER_ID, rows[0]!.id, dueOn, settled],
        );
      }
    }

    // -------------------------------------------------------------- tax ----
    await c.query(
      `INSERT INTO tax_settings (user_id, financial_year, lut_active, lut_reference,
                                 lut_valid_from, lut_valid_to, gstin,
                                 savings_pot_inr_minor, cash_receipts_pct)
       VALUES ($1,$2,TRUE,$3,$4,$5,'27AAAPZ1234C1ZV',$6,0)
       ON CONFLICT (user_id) DO UPDATE SET savings_pot_inr_minor = EXCLUDED.savings_pot_inr_minor`,
      [
        USER_ID,
        FY,
        `LUT/${FY}/00412`,
        `${fyStart}-04-01`,
        `${fyStart + 1}-03-31`,
        inr(331_500),
      ],
    );

    const deductions: Array<[string, string, number]> = [
      ['cloud_ai_subscriptions', 'Google Cloud', inr(84_200)],
      ['cloud_ai_subscriptions', 'Anthropic API', inr(31_800)],
      ['hardware', 'Apple India', inr(248_000)],
      ['coworking_internet', 'WeWork + ACT Fibernet', inr(96_400)],
      ['professional_fees', 'CA retainer', inr(60_000)],
    ];
    for (const [category, vendor, amount] of deductions) {
      await c.query(
        `INSERT INTO deductions (user_id, financial_year, category, vendor,
                                 incurred_on, amount_inr_minor, claimable_pct)
         VALUES ($1,$2,$3,$4,$5,$6,1)`,
        [USER_ID, FY, category, vendor, `${fyStart}-07-15`, amount],
      );
    }

    // Q1 and Q2 paid; Q3 deliberately left open so the UI shows the countdown.
    for (const [quarter, amount, paidOn] of [
      ['Q1', inr(38_000), `${fyStart}-06-14`],
      ['Q2', inr(76_000), `${fyStart}-09-14`],
    ] as const) {
      await c.query(
        `INSERT INTO advance_tax_payments (user_id, financial_year, quarter, paid_on,
                                           amount_inr_minor, challan_number)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [USER_ID, FY, quarter, paidOn, amount, `CHLN${quarter}${fyStart}`],
      );
    }
  });

  logger.info({ userId: USER_ID, financialYear: FY }, 'seed complete');
}

try {
  await seed();
  await closePool();
  process.exit(0);
} catch (err) {
  logger.error({ err }, 'seed failed');
  await closePool().catch(() => {});
  process.exit(1);
}
