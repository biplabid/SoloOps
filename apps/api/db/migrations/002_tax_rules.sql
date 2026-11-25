-- Statutory parameters for FY 2026-27.
--
-- !! UNVERIFIED DEFAULTS !!
-- These figures encode the Section 44ADA / GST-LUT / Sections 208-211 model
-- that the Tax & Compliance Vault screen presents. They were entered from
-- general knowledge of the regime and have NOT been checked against the
-- current Finance Act, nor reviewed by a chartered accountant. verified_by and
-- verified_on are deliberately left NULL, and /api/tax reports the row as
-- unverified so the UI can say so. Correct the figures here, bump the FY row,
-- and no application code changes.
--
-- All money is INR paise (minor units): 1 lakh rupees = 10,000,000 paise.

INSERT INTO tax_rule_sets (financial_year, rules) VALUES (
  '2026-27',
  '{
    "financialYear": "2026-27",
    "presumptive44adaLimitInrMinor": 500000000,
    "presumptive44adaLimitHigherInrMinor": 750000000,
    "presumptiveCashReceiptsCap": 0.05,
    "presumptiveProfitRate": 0.5,
    "gstServiceThresholdInrMinor": 200000000,
    "advanceTaxSchedule": [
      { "quarter": "Q1", "dueOn": "2026-06-15", "cumulativeShare": 0.15 },
      { "quarter": "Q2", "dueOn": "2026-09-15", "cumulativeShare": 0.45 },
      { "quarter": "Q3", "dueOn": "2026-12-15", "cumulativeShare": 0.75 },
      { "quarter": "Q4", "dueOn": "2027-03-15", "cumulativeShare": 1.0 }
    ],
    "regimes": [
      {
        "regime": "new",
        "standardDeductionInrMinor": 0,
        "rebateLimitInrMinor": 120000000,
        "slabs": [
          { "upToInrMinor": 40000000,  "ratePct": 0 },
          { "upToInrMinor": 80000000,  "ratePct": 5 },
          { "upToInrMinor": 120000000, "ratePct": 10 },
          { "upToInrMinor": 160000000, "ratePct": 15 },
          { "upToInrMinor": 200000000, "ratePct": 20 },
          { "upToInrMinor": 240000000, "ratePct": 25 },
          { "upToInrMinor": null,      "ratePct": 30 }
        ],
        "surchargeThresholds": [
          { "aboveInrMinor": 500000000,  "ratePct": 10 },
          { "aboveInrMinor": 1000000000, "ratePct": 15 },
          { "aboveInrMinor": 2000000000, "ratePct": 25 }
        ],
        "cessPct": 4
      },
      {
        "regime": "old",
        "standardDeductionInrMinor": 0,
        "rebateLimitInrMinor": 50000000,
        "slabs": [
          { "upToInrMinor": 25000000,  "ratePct": 0 },
          { "upToInrMinor": 50000000,  "ratePct": 5 },
          { "upToInrMinor": 100000000, "ratePct": 20 },
          { "upToInrMinor": null,      "ratePct": 30 }
        ],
        "surchargeThresholds": [
          { "aboveInrMinor": 500000000,  "ratePct": 10 },
          { "aboveInrMinor": 1000000000, "ratePct": 15 },
          { "aboveInrMinor": 2000000000, "ratePct": 25 },
          { "aboveInrMinor": 5000000000, "ratePct": 37 }
        ],
        "cessPct": 4
      }
    ]
  }'::jsonb
) ON CONFLICT (financial_year) DO NOTHING;
