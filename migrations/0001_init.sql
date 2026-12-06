-- Cohort Feedback: one table for responses, one for rate limiting.
-- Apply with: npx wrangler d1 migrations apply cohort-feedback --remote

CREATE TABLE IF NOT EXISTS responses (
  id            TEXT PRIMARY KEY,            -- receipt ID shown to the person, e.g. "cf_k3x9q2m7"
  created_at    TEXT NOT NULL,               -- ISO 8601, UTC
  cohort        INTEGER NOT NULL,            -- 1, 2, 3 ... a new cohort starts every COHORT_SIZE responses
  seq           INTEGER NOT NULL,            -- position inside the cohort, 1 .. COHORT_SIZE
  role          TEXT NOT NULL,               -- user | developer | lawyer | business | anonymous
  product       TEXT NOT NULL,               -- id from FORM_CONFIG.products, e.g. "app" or "website"
  page          TEXT,                        -- id from that product's pages, or "other"
  page_other    TEXT,                        -- free text when page = "other"
  rating        INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  liked         TEXT,                        -- what worked well
  change        TEXT,                        -- what should change
  legal_error   INTEGER,                     -- lawyers: 1 = spotted a legal error, 0 = no, NULL = not asked
  legal_ref     TEXT,                        -- law or section
  legal_source  TEXT,                        -- official source link (https)
  device        TEXT,                        -- phone | tablet | computer | NULL
  lang          TEXT,                        -- browser language, e.g. "en-IN"
  testimonial   INTEGER NOT NULL,            -- 1 = may be quoted, 0 = not
  display_name  TEXT,                        -- name to show with a testimonial
  display_title TEXT,                        -- e.g. "Lawyer, Kolkata"
  featured      INTEGER NOT NULL DEFAULT 0,  -- set by the owner in the admin view
  extra         TEXT                         -- answers to your own questions (FORM_CONFIG.fields), as JSON
);

CREATE INDEX IF NOT EXISTS responses_cohort ON responses (cohort, seq);
CREATE INDEX IF NOT EXISTS responses_created ON responses (created_at);

-- Salted, rotating hashes of client IPs, only to slow down spam. Never the IP itself.
CREATE TABLE IF NOT EXISTS hits (
  key TEXT NOT NULL,
  at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS hits_key ON hits (key, at);
