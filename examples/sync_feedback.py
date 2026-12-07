#!/usr/bin/env python3
"""Copy Cohort Feedback answers into your own SQLite database.

Usage:
  export FEEDBACK_URL="https://feedback.example.com"   # your form's address
  export FEEDBACK_TOKEN="..."                          # your owner password
  python3 sync_feedback.py feedback.db                 # add new answers
  python3 sync_feedback.py feedback.db --dry-run       # show what would be added

Run it as often as you like: answers already copied are skipped.
"""
import json, os, sqlite3, sys, urllib.error, urllib.request

COLUMNS = ["id", "created_at", "cohort", "seq", "role", "product", "page", "page_other", "rating",
           "liked", "change", "legal_error", "legal_ref", "legal_source", "device", "lang",
           "testimonial", "display_name", "display_title", "featured", "extra"]

def fetch(url, token):
    req = urllib.request.Request(url.rstrip("/") + "/api/admin/responses",
                                 headers={"Authorization": "Bearer " + token, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            data = json.load(r)
    except urllib.error.HTTPError as e:
        sys.exit({401: "Wrong password: check FEEDBACK_TOKEN.", 429: "Too many wrong tries: wait 15 minutes."}.get(e.code, f"The tracker answered {e.code}."))
    if not data.get("ok"):
        sys.exit("The tracker said no: " + str(data.get("error", "unknown error")))
    return data["rows"]

def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    dry = "--dry-run" in sys.argv
    url, token = os.environ.get("FEEDBACK_URL"), os.environ.get("FEEDBACK_TOKEN")
    if not args or not url or not token:
        sys.exit(__doc__)
    rows = fetch(url, token)
    db = sqlite3.connect(args[0])
    db.execute(f"CREATE TABLE IF NOT EXISTS feedback ({', '.join(c + (' TEXT PRIMARY KEY' if c == 'id' else '') for c in COLUMNS)})")
    have = {r[0] for r in db.execute("SELECT id FROM feedback")}
    new = [r for r in rows if r["id"] not in have]
    print(f"{len(rows)} answers in the tracker, {len(new)} new.")
    if dry:
        for r in new[:10]:
            print(f"  {r['id']}  cohort {r['cohort']}  rating {r['rating']}  {r['product']}")
        return
    db.executemany(f"INSERT INTO feedback ({', '.join(COLUMNS)}) VALUES ({', '.join('?' * len(COLUMNS))})",
                   [[r.get(c) for c in COLUMNS] for r in new])
    db.commit()
    print(f"Added {len(new)}. Your database now has {db.execute('SELECT COUNT(*) FROM feedback').fetchone()[0]}.")

if __name__ == "__main__":
    main()
