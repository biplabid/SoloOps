---
name: SoloOps
colors:
  surface: '#f8f9ff'
  surface-dim: '#cbdbf5'
  surface-bright: '#f8f9ff'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#eff4ff'
  surface-container: '#e5eeff'
  surface-container-high: '#dce9ff'
  surface-container-highest: '#d3e4fe'
  on-surface: '#0b1c30'
  on-surface-variant: '#464555'
  inverse-surface: '#213145'
  inverse-on-surface: '#eaf1ff'
  outline: '#777587'
  outline-variant: '#c7c4d8'
  surface-tint: '#4d44e3'
  primary: '#3525cd'
  on-primary: '#ffffff'
  primary-container: '#4f46e5'
  on-primary-container: '#dad7ff'
  inverse-primary: '#c3c0ff'
  secondary: '#565e74'
  on-secondary: '#ffffff'
  secondary-container: '#dae2fd'
  on-secondary-container: '#5c647a'
  tertiary: '#005338'
  on-tertiary: '#ffffff'
  tertiary-container: '#006e4b'
  on-tertiary-container: '#67f4b7'
  error: '#ba1a1a'
  on-error: '#ffffff'
  error-container: '#ffdad6'
  on-error-container: '#93000a'
  primary-fixed: '#e2dfff'
  primary-fixed-dim: '#c3c0ff'
  on-primary-fixed: '#0f0069'
  on-primary-fixed-variant: '#3323cc'
  secondary-fixed: '#dae2fd'
  secondary-fixed-dim: '#bec6e0'
  on-secondary-fixed: '#131b2e'
  on-secondary-fixed-variant: '#3f465c'
  tertiary-fixed: '#6ffbbe'
  tertiary-fixed-dim: '#4edea3'
  on-tertiary-fixed: '#002113'
  on-tertiary-fixed-variant: '#005236'
  background: '#f8f9ff'
  on-background: '#0b1c30'
  surface-variant: '#d3e4fe'
typography:
  headline-xl:
    fontFamily: Plus Jakarta Sans
    fontSize: 30px
    fontWeight: '700'
    lineHeight: 38px
  headline-xl-mobile:
    fontFamily: Plus Jakarta Sans
    fontSize: 24px
    fontWeight: '700'
    lineHeight: 32px
  headline-lg:
    fontFamily: Plus Jakarta Sans
    fontSize: 22px
    fontWeight: '600'
    lineHeight: 28px
  headline-md:
    fontFamily: Plus Jakarta Sans
    fontSize: 18px
    fontWeight: '600'
    lineHeight: 24px
  body-lg:
    fontFamily: Inter
    fontSize: 15px
    fontWeight: '400'
    lineHeight: 22px
  body-md:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: '400'
    lineHeight: 18px
  body-sm:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: '400'
    lineHeight: 16px
  metric-display:
    fontFamily: JetBrains Mono
    fontSize: 26px
    fontWeight: '600'
    lineHeight: 32px
  metric-display-mobile:
    fontFamily: JetBrains Mono
    fontSize: 20px
    fontWeight: '600'
    lineHeight: 26px
  label-mono-md:
    fontFamily: JetBrains Mono
    fontSize: 12px
    fontWeight: '500'
    lineHeight: 16px
  label-mono-xs:
    fontFamily: JetBrains Mono
    fontSize: 10px
    fontWeight: '500'
    lineHeight: 12px
  label-ui:
    fontFamily: Inter
    fontSize: 11px
    fontWeight: '600'
    lineHeight: 14px
rounded:
  sm: 0.125rem
  DEFAULT: 0.25rem
  md: 0.375rem
  lg: 0.5rem
  xl: 0.75rem
  full: 9999px
spacing:
  gutter: 1rem
  gutter-desktop: 1.25rem
  margin: 1rem
  margin-desktop: 1.5rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 0.75rem
  space-lg: 1rem
  space-xl: 1.5rem
---

## Brand & Style
The design system delivers an executive-grade operational cockpit for independent consultants, solo tech freelancers, and elite remote job seekers. The aesthetic blends Swiss modernism, technical density, and disciplined software architecture. It rejects frivolous decorative gradients in favor of high-signal visual hierarchy, razor-sharp outlines, micro-badges, and instantaneous metric comprehension. 

The emotional signature is composed, surgical, and authoritative—giving a solo operator the feeling of running an enterprise desk of one. The interface marries dark slate utility zones (navigation and contextual tool rails) with clinical, radiant workspaces optimized for sustained deep work, zero visual lag, and high information throughput.

## Colors
The color palette relies on high-contrast role-defined tokens calibrated for quick state evaluation:

- **Canvas & Surface Layering:** The primary application canvas rests on `#F8FAFC`, while elevated workspace modules, tables, and metric containers strictly use pure white `#FFFFFF`. Structural borders leverage `#E2E8F0` for subtle yet definitive architectural separation.
- **Dark Slate Command Rail:** The persistent navigation dock uses `#0F172A` with nested interactive layers at `#1E293B`, creating an anchored anchor zone that visually grounds the screen without bleeding into the data canvas.
- **Primary Brand Indigo (`#4F46E5`):** Used for focal system triggers, active navigation items, progress indications, and core call-to-actions. Hover states darken to `#4338CA`.
- **System States & Metric Semantics:**
  - **Emerald (`#10B981`):** Represents signed contracts, captured revenue, positive pipeline delta, and high ATS resume match scores (>85%).
  - **Amber (`#F59E0B`):** Flags imminent client follow-ups, pending proposals, and upcoming quarterly tax deadlines.
  - **Rose (`#F43F5E`):** Surfaces overdue deliverables, lapsed invoices, rejected submissions, and critical blockers.
- **Data Tints:** Semantic badges utilize 10% opacity fills paired with 100% saturated foreground text and 20% opacity border strokes for legibility at micro scales.

## Typography
The typographic architecture optimizes scanning speed across complex data arrays:

- **Plus Jakarta Sans** provides structural character and modern warmth in section headings and card headers without consuming excessive horizontal tracking.
- **Inter** handles dense data tables, micro-copy, operational inputs, and narrative logs, offering optimal x-height and neutral rendering on pixel-dense displays.
- **JetBrains Mono** is reserved exclusively for tabular numeric values, timestamps, ATS percentage indicators, conversion rates, and financial figures across multi-currency operations (`USD $` and `INR ₹`). Strict tabular alignment ensures zero layout jitter when values re-render or tally live.

## Layout & Spacing
The layout implements a high-density, compact-gutter fluid system designed to minimize scrolling while preventing visual congestion.

- **Desktop Framework (>=1024px):** A fixed 240px dark slate sidebar anchors the left viewport, collapsing into a 64px icon-rail at user preference. The main content surface utilizes an adaptable 12-column grid with a `gutter-desktop` of `1.25rem` (20px) and page margins of `1.5rem` (24px).
- **Tablet (768px - 1023px):** Collapses sidebar to an icon dock. The workspace transitions into an 8-column layout with 16px gutters.
- **Mobile (<768px):** The dark slate navigation transitions into a bottom navigation bar with a secondary slide-over drawer for system controls. Cards and table rows reflow into modular vertical units using `1rem` (16px) canvas margins. Data grids collapse into prioritized key-value feeds.
- **Compact Padding Tokens:** Component paddings leverage `space-xs` (4px) and `space-sm` (8px) for micro-badges and table cells, with `space-md` (12px) and `space-lg` (16px) for card interiors.

## Elevation & Depth
Depth in the design system is produced via structured tonal layering and precise hairline borders rather than heavy atmospheric drops.

- **Base Elevation (Level 0):** Application canvas set to `#F8FAFC`.
- **Card & Modular Surfaces (Level 1):** `#FFFFFF` surfaces bounded by a crisp 1px solid border (`#E2E8F0`). Flat elevation with a micro contact shadow: `box-shadow: 0 1px 2px 0 rgba(15, 23, 42, 0.04)`.
- **Interactive Hover & Drag (Level 2):** Kanban cards and table selection rows lift with `box-shadow: 0 4px 12px -2px rgba(15, 23, 42, 0.08)` and border transition to `#CBD5E1`.
- **Flyouts, Dropdowns & Modals (Level 3):** Clean `#FFFFFF` panels isolated with `box-shadow: 0 10px 25px -5px rgba(15, 23, 42, 0.12), 0 8px 10px -6px rgba(15, 23, 42, 0.04)` with `#E2E8F0` borders.
- **Command Rail (Sidebar):** Rests on `#0F172A` with an internal right-border hairline of `1px solid rgba(255, 255, 255, 0.08)`.

## Shapes
The design system adopts a restrained **Soft (`roundedness: 1`)** geometry. 

- Core interactive buttons, inputs, micro-badges, and filter chips utilize `0.25rem` (4px) corner radii.
- Workspace cards, modal wrappers, and data frames utilize `rounded-lg` (`0.5rem` / 8px).
- Popovers, tooltips, and flyout sheets use `rounded-xl` (`0.75rem` / 12px).
- Circular rounding (`rounded-full`) is strictly restricted to status pulse pips, user avatars, and count indicators.

## Components

### Buttons
- **Primary:** Background `#4F46E5`, white text, 4px border radius. Height 32px (desktop) / 36px (mobile). Padding: 0 12px. Font: Inter 13px weight 500.
- **Secondary / Slate Utility:** White background, 1px border `#E2E8F0`, text `#0F172A`. Hover: `#F1F5F9`.
- **Micro Action:** Height 24px, 4px border radius, padding 0 8px. Font: JetBrains Mono 11px. Designed for inline table actions (e.g., "Log Call", "Send Invoice").

### Micro-Badges & Status Chips
- Height 20px, inline-flex, 4px border radius, padding 0 6px. Font: JetBrains Mono 10px weight 500.
- **High ATS / Paid:** Background `rgba(16, 185, 129, 0.1)`, text `#047857`, border `rgba(16, 185, 129, 0.2)`.
- **Action Required / Tax Due:** Background `rgba(245, 158, 11, 0.1)`, text `#B45309`, border `rgba(245, 158, 11, 0.2)`.
- **Overdue / Dead Lead:** Background `rgba(244, 63, 94, 0.1)`, text `#BE123C`, border `rgba(244, 63, 94, 0.2)`.

### Form Inputs & Filters
- Clean white background, 1px border `#CBD5E1`, 4px radius, height 32px.
- Focus state: Border `#4F46E5`, outline 2px solid `rgba(79, 70, 229, 0.2)`. Text: Inter 13px. Placeholder: `#94A3B8`.
- Multi-currency toggle: Inline segmented switch with JetBrains Mono currency glyphs (`USD $` | `INR ₹`).

### Cards & Metric Tiles
- Pure `#FFFFFF` background, 1px `#E2E8F0` border, 8px radius.
- Padding: 12px 16px. Top micro-header displays category name (Inter 11px uppercase tracking wider) alongside a semantic sparkline or trend badge. Core metric displayed in JetBrains Mono 26px bold.

### Dense Data Tables
- Header: `#F8FAFC` background, 1px border bottom `#E2E8F0`, Inter 11px uppercase, text `#64748B`. Row height: 38px.
- Row hover: `#F8FAFC`. Numeric and currency columns right-aligned in JetBrains Mono 12px. Status badges center-aligned.

### Pipeline Kanban Cards
- Background `#FFFFFF`, 1px `#E2E8F0` border, 6px radius, padding 10px.
- Title in Plus Jakarta Sans 13px weight 600. Company and rate tag aligned in JetBrains Mono 11px. ATS match score surfaced as an upper-right micro-pill.