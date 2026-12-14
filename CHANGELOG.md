# Changelog

## Unreleased

- Fixed: the previous change made a random value when the Worker started, and Cloudflare refuses that at deploy, so the deploy failed. The fallback salt is now made on first use. A new test fails if the Worker makes random values at start-up.
- **HASH_SALT is never a fixed word.** If the secret is missing or shorter than 16 characters, the form now uses a random salt made when the Worker starts, instead of the word "change-me" that anyone could guess. The form keeps working; the rate limit is looser until you set the secret. The README says how. A test checks both cases.

- Form: new product "Know your data (lab testers)" with two pages, for the team test. With four choices, the tiles sit two per row, so none is cut off on phones.

- **"Phone and computer" for the device.** People who tried a product on both can now say so in the feedback form.
- **Security, from the 10 Dec test.** Server answers carry the same protective headers as the pages. After 10 wrong passwords, every try is refused for 15 minutes, the right password too, so a guesser can't tell when they've got it. A broken request to "Show on site" gets a clear error instead of a crash.
- **Huge requests are refused early.** The form endpoint now refuses a body over 12 KB before reading it (by its declared size, and by counting as it reads), so an oversized request can't use up the server's memory. A test checks both.
- **Ratings as stars in the owner view.** Each answer's rating shows as five drawn stars instead of ●○ text symbols.
- **Cohort line stays in view.** "Cohort N · X of 20 responses" and its progress line now sit in a small frosted bar at the top that stays in view while you fill in the form. The form itself is unchanged. With *Reduce transparency*, *Increase contrast* or no blur support the bar is solid; *Reduce motion* turns off its animation. If the numbers can't load, the bar doesn't show.
- **Email when someone answers.** Optional owner emails through Cloudflare Email Routing: one per new response and one when a cohort is full, with the numbers only (no written answers or names) and a link to the admin page. No mail service or API key; delivered only to your verified address; at most 12 an hour. Off until you set the `NOTIFY_TO` secret. See the README.

- **Sign out is always there:** the owner view's **Sign out** button now sits at the top of the page. Before, it was in the filter bar, which stays hidden until the first answer arrives, so a new owner had no way to sign out except closing the tab. With Cloudflare Access, it ends the Access session too.
- **A cleaner form, same questions.** Every choice is its own tile, and the one you pick turns dark, like the 1 to 5 scale, so it is easy to see. Tiles are at least 46 px tall. Grey hint text is a little darker so it is easier to read. A line under the title says that questions marked * are required. On computers, *What worked well?* and *What should change?* sit side by side. The consent box has an outline that turns dark once ticked. Nothing about what is asked, checked or stored has changed.
- **Owner view on phones:** two cohort cards per row, and each filter label sits beside its list.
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
