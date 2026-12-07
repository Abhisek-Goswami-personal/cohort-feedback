# Changelog

## Unreleased

- **Sign out is always there:** the owner view's **Sign out** button now sits at the top of the page. Before, it was in the filter bar, which stays hidden until the first answer arrives, so a new owner had no way to sign out except closing the tab. With Cloudflare Access, it ends the Access session too.
- 24 tests.

## 1.1.0 (2026-12-07)

- **Your own questions:** `FORM_CONFIG.questions` renames the built-in questions, `hide` hides optional ones, and `fields` adds up to 20 (text, long, choice, yesno, scale, number), required or optional, for every product or just one. Answers show in the owner view and as `x_<id>` CSV columns.
- **Privacy notice link:** `privacy_url` adds a link to the consent line.
- **Owner view:** one clear empty state with a link to the form.
- **Small phones:** labels stay on one line at 360 px.
- **examples/sync_feedback.py:** copies answers into your own SQLite database; skips answers it already copied.
- 23 tests.

## 1.0.0 (2026-12-06)

- Feedback form in about a minute, with roles, products and pages, a 1 to 5 rating and lawyer fields for legal errors.
- Cohorts of 20, created automatically.
- Testimonials only with consent, shown only when featured.
- A receipt for every answer.
- Owner view behind a password: cohort averages, filters, featuring and CSV download.
- No accounts, cookies, trackers or IP addresses.
