# Events Module Deployment & `embs.ieeecusb.org` Integration Runbook

Safe, forward-only rollout procedure for the Generalized Multi-Event Management Module (`feat/event-management`) into production (`portal.embs.ieeecusb.org`), plus the public API contract for `embs.ieeecusb.org`.

---

## 1. Required Environment Variables (Vercel / Production)

Add these variables **only** when ready to deploy `feat/event-management`. Existing HR/Portal authentication does **not** use SMTP or Cloudinary.

| Variable | Required? | Purpose |
| --- | --- | --- |
| `FRONTEND_URL` | Required | Canonical portal origin (`https://portal.embs.ieeecusb.org`) embedded into attendee QR check-in URLs (`/events-admin/[slug]/attendees/[id]?scan=1`), attendee self-service ticket links (`/e/[slug]/ticket/[id]?t=...`), and public booking URLs. |
| `SESSION_SECRET` | Required (already set) | Existing portal session secret (at least 16 characters), also used to HMAC-SHA256 sign attendee self-service ticket links. |
| `CLOUDINARY_CLOUD_NAME` | Required (for uploads) | Cloudinary cloud name for attendee ID photos, payment receipts, custom image/PDF uploads, and campaign branding banners/logos. *(Attendance QR codes are never uploaded to Cloudinary.)* |
| `CLOUDINARY_API_KEY` | Required (for uploads) | Cloudinary API key. |
| `CLOUDINARY_API_SECRET` | Required (for uploads) | Cloudinary API secret. |
| `SMTP_HOST` | Required (for emails) | SMTP server hostname (e.g., `smtp.gmail.com` or transactional SMTP). |
| `SMTP_PORT` | Optional (default `587`) | SMTP port (`465` uses TLS automatically; `587` uses STARTTLS). |
| `SMTP_USER` | Required (for emails) | SMTP authentication username. |
| `SMTP_PASS` | Required (for emails) | SMTP authentication password / app password. |
| `SMTP_FROM` | Required (for emails) | Sender display header (e.g., `IEEE EMBS CUSB <events@embs.ieeecusb.org>`). |
| `TESTING` | Local/CI only | Set `TESTING="true"` to completely bypass SMTP (including `transporter.verify()`). Never set to `"true"` in production. |

---

## 2. Safe Forward-Only Neon Migration Checklist

> [!CAUTION]
> Never wipe, truncate, reset, or run `pnpm db:seed` against Neon.

1. **Pre-flight backup / Neon branch check**
   - Create a point-in-time snapshot or disposable staging branch in Neon before applying the migrations.
   - Verify `drizzle/0021_event_management.sql`, `drizzle/0022_event_location_and_email_status.sql`, and `drizzle/0023_session_instructor.sql` contain **only** additive `CREATE TYPE`, `CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, and idempotent `INSERT ... ON CONFLICT DO NOTHING` statements for `universities` and `faculties`.
2. **Test locally first**
   ```bash
   pnpm test
   ```
   Confirm `src/services/__tests__/events-module.integration.test.ts` (uses local Docker Postgres or automatic PGlite fallback) and all existing HR/Portal tests pass 100%.
3. **Apply migrations to Neon (with explicit operator confirmation)**
   ```bash
   pnpm db:migrate
   ```
   Expected output: `3 applied, 21 already up to date.`
4. **Post-migration smoke check**
   - Verify existing `/hr`, `/member`, `/attendee`, and `/leaderboards` pages load identically.
   - Sign in as `master_admin`, click **Events** in the top header bar, create a `draft` test campaign, verify `/e/<slug>/register` returns `404` while `draft`, then publish/verify, test mobile camera Quick QR Check-In over HTTPS (`/events-admin/<slug>/checkin`), and archive/clean up.

---

## 3. Marketing Site (`embs.ieeecusb.org`) Integration Contract

`embs.ieeecusb.org` (Sanity CMS) owns all editorial content (agenda, speakers, sponsors, galleries). It integrates with `portal.embs.ieeecusb.org` in two lightweight ways:

### A. Direct Deep-Links (No Auth Needed)
Copy exact URLs directly from `/events-admin/[slug]` -> **Settings & Sessions**:
- **Event Registration CTA**: `https://portal.embs.ieeecusb.org/e/<slug>/register`
- **Individual Session / Workshop "Book" CTA**: `https://portal.embs.ieeecusb.org/e/<slug>/sessions/<sessionId>`
- **Filtered Category Sessions List**: `https://portal.embs.ieeecusb.org/e/<slug>/sessions?category=<Category>`

### B. Live Availability Feed (`GET /api/public/events/[slug]/availability`)
CORS-enabled (`Access-Control-Allow-Origin: *`, `Cache-Control: public, max-age=15, s-maxage=15, stale-while-revalidate=60`).

Returns `404` if the campaign is in `draft` or `archived` status. For `published` campaigns returns `200`:

```json
{
  "slug": "cubes-2026",
  "title": "CUBES 2026",
  "description": "...",
  "startsAt": "2026-09-19T07:00:00.000Z",
  "endsAt": "2026-09-19T15:00:00.000Z",
  "registrationDeadline": "2026-09-15T20:59:00.000Z",
  "isRegistrationOpen": true,
  "registrationClosedReason": null,
  "isBookingOpen": true,
  "hasSessions": true,
  "requiresNationalId": true,
  "maxRegistrations": 250,
  "registeredCount": 112,
  "remainingRegistrations": 138,
  "registerUrl": "https://portal.embs.ieeecusb.org/e/cubes-2026/register",
  "sessions": [
    {
      "id": "uuid",
      "name": "CV Review",
      "category": "Career",
      "date": "2026-09-19T07:00:00.000Z",
      "durationMinutes": 120,
      "description": "...",
      "slotDurationMinutes": 15,
      "parallelCapacity": 3,
      "bookingLimit": 24,
      "bookedCount": 9,
      "remainingSlots": 15,
      "isFull": false,
      "bookingUrl": "https://portal.embs.ieeecusb.org/e/cubes-2026/sessions/uuid",
      "slots": [
        {
          "start": "2026-09-19T07:00:00.000Z",
          "label": "10:00 AM",
          "capacity": 3,
          "booked": 2,
          "remaining": 1
        }
      ]
    }
  ]
}
```
