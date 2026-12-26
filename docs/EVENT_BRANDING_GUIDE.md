# Event Branding & Image Dimensions Guide (Graphic Design Committee)

Official asset specification for IEEE EMBS CUSB event campaigns hosted on `portal.embs.ieeecusb.org`.

Templates with pixel-exact safe zones are located in [`docs/design-templates/`](./design-templates/) (`.svg` vector files for Adobe Illustrator, Figma, Canva, or Inkscape) and [`public/design-templates/`](../public/design-templates/) (`.png` overlay layers for Photoshop).

---

## Quick Reference Table

| Asset | Field in Campaign Settings | Exact Canvas Size | Aspect Ratio | Safe Zone (Keep Text & Logos Inside) | Accepted Formats | Max File Size |
| --- | --- | --- | --- | --- | --- | --- |
| **Campaign Header Banner** | `headerImageUrl` | **`1200 × 400 px`** | `3 : 1` | **`960 × 280 px`** (centered — `120 px` L/R, `60 px` T/B margin) | PNG, JPG, WEBP | **2 MB** (aim for `< 350 KB`) |
| **Campaign Logo (Horizontal)** | `logoUrl` (recommended) | **`800 × 320 px`** | `5 : 2` | **`704 × 224 px`** (centered — `48 px` padding on all sides) | Transparent PNG or WEBP | **1 MB** (aim for `< 150 KB`) |
| **Campaign Logo (Square Emblem)** | `logoUrl` (alternative) | **`512 × 512 px`** | `1 : 1` | **`416 × 416 px`** (centered — `48 px` padding on all sides) | Transparent PNG or WEBP | **1 MB** (aim for `< 150 KB`) |

---

## 1. Campaign Header Banner (`headerImageUrl`)

**Templates:**
- Vector (Figma / Illustrator / Canva): [`campaign-header-banner-template-1200x400.svg`](./design-templates/campaign-header-banner-template-1200x400.svg)
- Raster Overlay (Photoshop): [`campaign-header-banner-template-1200x400.png`](../public/design-templates/campaign-header-banner-template-1200x400.png)

### Where This Image Appears
1. **Confirmation & Booking Emails**: Rendered full-bleed at `600 × 200 px` (`2x` retina from `1200 × 400 px`) at the top of every registration and session booking email, above a `4 px` accent divider bar.
2. **Public Registration & Session Booking Pages (`/e/[slug]/*`)**: Rendered inside the event hero banner container (`max-width: 896 px` desktop, down to `328 px` on `360 px` mobile screens) with `object-cover` framing.

### Safe Zones Explained
Because the banner renders both as a `3:1` email header and as a responsive web banner on narrow mobile screens:
- **Outer Bleed Zone (`1200 × 400 px`)**: Extend background artwork, solid brand color (`#772583` or campaign color), textures, or subtle patterns all the way to the edges. Never place text, dates, partner logos, or faces in this outer band.
- **Email & Desktop Safe Area (`1080 × 320 px`, `60 px` L/R, `40 px` T/B)**: Always visible on email clients and desktop browsers.
- **Universal Safe Zone (`960 × 280 px`, `120 px` L/R, `60 px` T/B)**: **Keep ALL text, event titles, dates, and logos strictly inside this box.** Nothing inside `960 × 280 px` will ever be clipped on mobile, tablet, desktop, or email clients.

### Design Rules
- Avoid tiny body text (`< 24 px` at `1200 px` width becomes unreadable on `360 px` mobile screens and Gmail mobile).
- If no header banner is uploaded, the platform automatically falls back to a clean solid IEEE EMBS Purple (`#772583`) banner displaying the campaign title.
- Keep file size under `350 KB` (JPG at 85% quality or optimized PNG/WEBP) so emails load instantaneously on mobile data.

---

## 2. Campaign Logo (`logoUrl`)

**Templates:**
- Horizontal lockup (recommended):
  - Vector: [`campaign-logo-horizontal-template-800x320.svg`](./design-templates/campaign-logo-horizontal-template-800x320.svg)
  - Raster: [`campaign-logo-horizontal-template-800x320.png`](../public/design-templates/campaign-logo-horizontal-template-800x320.png)
- Square emblem / badge (alternative):
  - Vector: [`campaign-logo-square-template-512x512.svg`](./design-templates/campaign-logo-square-template-512x512.svg)
  - Raster: [`campaign-logo-square-template-512x512.png`](../public/design-templates/campaign-logo-square-template-512x512.png)

### Where This Image Appears
1. **Confirmation Emails**: Centered above the greeting at `220 px` max width (auto height).
2. **Public Event Pages (`/e/[slug]/*`)**: Displayed inside the white event header card at `40–48 px` height (`h-10` / `h-12`, auto width).

### Dark-Mode & Light-Mode Email Rules (Important!)
Email clients (Gmail iOS/Android, Apple Mail, Outlook) automatically switch the email card background between **white (`#FFFFFF`)** in light mode and **dark charcoal (`#2A2A2A`)** in dark mode:
- **Always export on a transparent background (PNG or WEBP)** — avoid a harsh white rectangle box unless intentionally designed as a rounded badge/pill.
- **Avoid pure black (`#000000`) or pure white (`#FFFFFF`) text/strokes alone** — pure black disappears in dark-mode Gmail, and pure white disappears in light mode.
- **Best practice**: Use high-contrast mid-tone/brand colors (e.g., IEEE EMBS Purple `#772583`, CUBES Gold `#FFC627`, IEEE Blue `#00629B`), OR add a subtle light-colored pill/halo behind dark wordmarks so the logo stays crisp on both `#FFFFFF` and `#2A2A2A`.
- Keep all artwork inside the **`48 px` clear-space safe zone** so the logo never looks cramped against borders or dividers.

---

## 3. Accent Color (`accentColor`)

- Optional hex color (e.g., `#FFC627` for CUBES Gold, `#00629B` for IEEE Blue, or default `#772583` EMBS Purple).
- Used for email divider lines, subtle badges, and secondary highlights on `/e/[slug]/*` while keeping the top navigation bar strictly solid IEEE EMBS Purple (`#772583`) per brand policy.
- Ensure at least `4.5:1` contrast when paired with dark or white text.

---

## 4. Export Checklist Before Handing Off to Event Lead

- [ ] **Header Banner**: `1200 × 400 px`, PNG/JPG/WEBP, `< 2 MB` (target `< 350 KB`), all text/logos inside the centered `960 × 280 px` safe zone, template guide layer hidden before export.
- [ ] **Logo**: `800 × 320 px` (horizontal) or `512 × 512 px` (square), transparent PNG/WEBP, `< 1 MB`, artwork inside `48 px` margin, verified readable on both `#FFFFFF` and `#2A2A2A` backgrounds.
- [ ] **No unapproved gradients** on platform-branded surfaces; clean solid IEEE EMBS palette colors where appropriate.
