# Cohort Feedback

A tiny feedback tracker that collects responses in **cohorts of 20**. When a cohort fills up, the next one starts by itself, so you can test a release with 20 people, read what they said, ship a fix, and start the next round.

Plain white and grey, no frameworks, no tracking. It runs on **Cloudflare Workers** with a **D1** database, both on the free plan, and only you can see the responses.

Made for [Haq](https://abhisek-goswami.com/haq/), free for anyone to use under the MIT licence.

## What people answer

| Field | Required | Notes |
| --- | --- | --- |
| Who are you? | yes | A user, a developer, a lawyer or legal aid, business or compliance, or prefer not to say |
| What did you review? | yes | A product from your config, and optionally which part |
| How did you find it? | yes | 1 Poor, 2 Fair, 3 Good, 4 Very good, 5 Excellent |
| What worked well? / What should change? | no | Up to 2,000 characters each |
| Did you spot a legal error? | lawyers only | The law or section, and an official `https://` source |
| You used it on | no | Phone, tablet, computer, or both phone and computer |
| Can we quote this as a testimonial? | yes | Yes or no. With yes: a name and title to show, or "Anonymous" |
| Consent to store the answers | yes | Without it, nothing is saved |

Each response gets a **receipt** (like `cf_k3x9q2m7`), so a person can ask you to delete their answers later.

## What it never stores

- **IP addresses.** Rate limiting uses a salted SHA-256 hash of the IP that changes every day and is deleted after 24 hours.
- **Cookies or trackers.** The form sends nothing until "Send feedback".
- **Names**, unless the person agreed to be quoted and typed one.

The browser language (like `en-IN`) is saved to help with translations, and the form says so.

## Set it up (about 10 minutes)

You need a Cloudflare account and Node.js 18 or newer.

1. **Get the code.** Fork or download this repository, then run `npm install -g wrangler`, followed by `wrangler login`.
2. **Create the database.**
   ```bash
   wrangler d1 create cohort-feedback
   ```
   Copy the `database_id` it prints into `wrangler.jsonc`, replacing `REPLACE_WITH_YOUR_D1_DATABASE_ID`.
3. **Create the tables.**
   ```bash
   npm run db:init:remote
   ```
4. **Set the secret salt** for rate limiting (at least 16 characters of random text, for example the output of `openssl rand -hex 32`). Without it the form still works, but each Worker instance uses its own random salt and the limit gets looser:
   ```bash
   wrangler secret put HASH_SALT
   ```
5. **Describe your products** in `FORM_CONFIG` in `wrangler.jsonc` (see below).
6. **Deploy.**
   ```bash
   npm run deploy
   ```
   The form is live at `https://cohort-feedback.<your-subdomain>.workers.dev`. To use your own domain, add a route in `wrangler.jsonc`, for example `"routes": [{ "pattern": "feedback.example.com", "custom_domain": true }]`.

### Lock the owner view

The responses page (`/admin`) and its API (`/api/admin/*`) are only for you. Pick one of two locks. With neither set up, the owner view stays off.

**Option A: a password (no card needed).**

1. Make a long random password, for example with `openssl rand -hex 32`. Keep it in your password manager.
2. Add it as a **secret** named `ADMIN_TOKEN`: `npx wrangler secret put ADMIN_TOKEN`, or in the dashboard under **Settings → Variables and secrets → Add → Secret**. It must be at least 32 characters.
3. Open `/admin` and enter it. It stays in that browser tab only. Tap **Sign out** at the top of the page, or close the tab, to sign out.

After 10 wrong tries in 15 minutes, that visitor is locked out until the window passes.

**Option B: Cloudflare Access (stronger).** Access asks for your email and a one-time code before the page even loads, and the Worker checks Access's signed token too. Zero Trust's free plan may ask for a card. If both options are set, Access is used.

1. In the Cloudflare dashboard, open **Zero Trust → Access → Applications → Add an application → Self-hosted**.
2. Name it *Cohort Feedback admin*. Add two paths on your feedback domain: `/admin` and `/api/admin/*`.
3. Add a policy: **Allow**, with **Emails** set to your own email address.
4. Save, then copy the application's **Audience (AUD) tag**.
5. In `wrangler.jsonc`, set `ACCESS_TEAM_DOMAIN` to your team domain, like `yourteam.cloudflareaccess.com`, and `ACCESS_AUD` to the AUD tag. Deploy again.

**Sign out** at the top of the page ends your Access session too.

Open `/admin`, sign in, and you see every cohort with its average rating, all responses with filters, legal errors in red, and a CSV download. **Feature** a quotable response to add it to the public testimonials feed.

### Get an email for each new response (optional)

The Worker can email you when someone answers, and again when a cohort is full. It uses Cloudflare's own Email Routing: no mail service, no API key, and Cloudflare only delivers to addresses you have verified, so it cannot mail anyone else. The email has the numbers only (cohort, rating, who answered, what they reviewed, and a flag if a lawyer reported a legal error) and a link to `/admin`. Written answers and names stay in the database.

1. In the Cloudflare dashboard, open your domain → **Email** → **Email Routing**, and enable it. Cloudflare adds the DNS records it needs.
2. Under **Destination addresses**, add the inbox you want the emails in, and click the link Cloudflare sends you.
3. In the Worker → **Settings** → **Variables and secrets**, add a **Secret** named `NOTIFY_TO` with that address.
4. Set `NOTIFY_FROM` in `wrangler.jsonc` to any address on your domain, such as `feedback@your-domain`, and deploy.

Do steps 1 and 2 before you deploy the `send_email` binding: without Email Routing the deploy can fail. Without `NOTIFY_TO`, nothing is sent. At most `NOTIFY_MAX` emails an hour; the "cohort full" email always goes out. To stop the emails, delete the `NOTIFY_TO` secret.

## Configure

All settings are `vars` in `wrangler.jsonc`.

| Setting | Default | Meaning |
| --- | --- | --- |
| `COHORT_SIZE` | `20` | Responses per cohort |
| `RATE_MAX` | `5` | Most responses from one person… |
| `RATE_WINDOW` | `10` | …within this many minutes |
| `ADMIN_TOKEN` | secret | Password for the owner view (option A), 32+ characters |
| `ACCESS_TEAM_DOMAIN` | empty | Your Cloudflare Access team domain |
| `ACCESS_AUD` | empty | Your Access application's AUD tag |
| `NOTIFY_FROM` | your domain | Sender address for owner emails |
| `NOTIFY_TO` | secret | Your verified inbox for owner emails; no emails without it |
| `NOTIFY_MAX` | `12` | Most owner emails an hour |
| `FORM_CONFIG` | see below | Title, intro, privacy line and products, as JSON |

`FORM_CONFIG` example:

```json
{
  "title": "How was Haq?",
  "intro": "Tell us how it went. It takes about a minute.",
  "privacy": "Answers are kept to improve Haq and are never sold or shared.",
  "privacy_url": "https://example.com/privacy#feedback",
  "products": [
    { "id": "app", "label": "The Haq app", "pages": [{ "id": "report", "label": "Report" }] },
    { "id": "website", "label": "The website", "pages": [] }
  ]
}
```

`privacy_url` is optional: when set (https only), the consent line ends with a **Privacy notice** link to your full notice. Change the link text with `privacy_link`.

### Change the questions and add your own

Everything below lives in `FORM_CONFIG`; no code changes are needed.

- **Rename a built-in question** with `questions`. Keys: `role`, `product`, `rating`, `liked`, `change`, `device`, `quote`.
- **Hide an optional one** with `hide`: any of `device`, `liked`, `change`.
- **Add your own** with `fields` (up to 20). Each needs an `id` (lowercase letters, numbers and `_`, starting with a letter), a `label` and a `type`:

| `type` | Shows | Extra settings |
| --- | --- | --- |
| `text` | One line, up to 120 characters | |
| `long` | A text box, up to 2,000 characters | |
| `choice` | Buttons, one answer | `options`: a list of answers |
| `yesno` | Yes or No | |
| `scale` | 1 to 5 | `scale_labels`: five words, any can be `""` |
| `number` | A number | `min`, `max` |

Any field can also have `required: true`, a `hint` shown under the question, and `products: ["app"]` to ask it only for those products.

```json
{
  "questions": { "rating": "How would you rate it overall?" },
  "hide": ["device"],
  "fields": [
    { "id": "found_us", "label": "How did you hear about us?", "type": "choice", "options": ["A friend", "LinkedIn", "Search"], "required": true },
    { "id": "team_size", "label": "Team size", "type": "number", "min": 1, "max": 500, "hint": "Rough is fine." }
  ]
}
```

Answers to your own questions show in the owner view under each response, and the CSV gets one column per question, named `x_<id>`. Removing a field later keeps the answers already given. Older databases get the storage for these answers by themselves the first time they are used.

### Link to it with the product filled in

Add `?product=` and `&page=` with your config's IDs:

```
https://feedback.example.com/?product=app&page=report
```


## Copy answers into your own database

`examples/sync_feedback.py` downloads every answer with your owner password and adds the new ones to a SQLite database. Python 3 only, nothing to install, safe to run again:

```bash
export FEEDBACK_URL="https://feedback.example.com"
export FEEDBACK_TOKEN="your owner password"
python3 examples/sync_feedback.py feedback.db --dry-run
python3 examples/sync_feedback.py feedback.db
```

Full guide, with PostgreSQL and MySQL notes: [Connect your database and test](https://abhisek-goswami.com/cohort-feedback/kb/your-database/). All docs: [Cohort Feedback knowledge base](https://abhisek-goswami.com/cohort-feedback/kb/).

## Show testimonials on your site

`GET /api/testimonials` returns only responses where the person said yes **and** you pressed **Feature**: name or "Anonymous", title, role, rating, what worked well, and the month. No receipts, no exact dates. Add `?product=app` to filter. It allows cross-origin requests, so any site can show them.

## API

| Method and path | Who | What |
| --- | --- | --- |
| `GET /api/config` | anyone | Form settings, and the cohort being filled: `{ cohort, filled, size, total }` |
| `POST /api/feedback` | anyone, same site | Saves a response. Returns `{ id, cohort, seq, size, complete }`, or `422` with field errors, or `429` when rate limited |
| `GET /api/testimonials` | anyone | Featured, consented testimonials |
| `GET /api/admin/responses` | owner | All responses and cohort summaries. `?cohort=2` to filter, `&format=csv` for a spreadsheet |
| `POST /api/admin/feature` | owner | `{ id, featured }` adds or removes a testimonial from the public feed |

## Develop and test

```bash
npm test                  # 24 tests: validation, cohorts, rate limits, owner locks, testimonials, your own questions
npm run db:init           # local database
npm run dev               # http://localhost:8787
```

The tests run the real Worker against an in-memory SQLite database shaped like D1, so the cohort numbering is tested in SQL, not just in JavaScript.

## Delete a response

Someone sends you their receipt? Run:

```bash
wrangler d1 execute cohort-feedback --remote --command "DELETE FROM responses WHERE id = 'cf_k3x9q2m7'"
```

## Security

- Strict Content Security Policy with no inline scripts or styles, HSTS, `frame-ancestors 'none'`, and no third-party requests.
- Posts must come from the same site, as JSON, under 12 KB.
- Text is trimmed, capped, and cleaned of control and direction-changing characters. The admin view escapes everything, and the CSV export defuses spreadsheet formulas.
- A hidden field catches simple bots, which get a quiet "thanks" and nothing is saved.
- Owner emails go only to a verified address, carry no written answers or names, cannot be steered by form input (no header injection), are capped per hour, and never block or fail a saved answer.
- The owner API fails closed. With Access, it checks the token's signature, audience, issuer and expiry. With a password, it compares in constant time and locks out a visitor after 10 wrong tries in 15 minutes.

Found a problem? Open an issue, or for anything sensitive, email the address on [abhisek-goswami.com](https://abhisek-goswami.com).

## Licence

MIT. See [LICENSE](LICENSE).
