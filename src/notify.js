// New-response emails to the owner, sent through Cloudflare Email Routing.
// Off unless set up: a send_email binding named NOTIFY, NOTIFY_FROM (an
// address on your own domain) and NOTIFY_TO (a secret: your verified
// address). Cloudflare only delivers to verified addresses, so a mistake
// cannot mail anyone else. The email carries the numbers only (cohort,
// rating, role, what was reviewed), never the written answers or names:
// read those on the admin page.

const clean = (s) => String(s ?? "").replace(/[\r\n]+/g, " ").replace(/[^\x20-\x7e]/g, "?").slice(0, 200);
const addr = (s) => /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(String(s || "")) ? String(s) : "";

// The email's subject and text. Pure, so it can be tested.
export function notifyText({ cohort, seq, size, rating, role, product, page, legal_error, admin }) {
  const done = seq === size;
  const subject = done
    ? `Cohort ${cohort} is complete: ${seq} of ${size} responses`
    : `New feedback: ${rating}/5, cohort ${cohort} (${seq} of ${size})`;
  const lines = [
    `Cohort ${cohort}: response ${seq} of ${size}.`,
    `Rating: ${rating} of 5`,
    `From: ${role}`,
    `Reviewed: ${product}${page ? `, ${page}` : ""}`,
    ...(legal_error ? ["They flagged a possible legal error. Check it first."] : []),
    ...(done ? ["", "The cohort is full. Time to fix what they found and ship it."] : []),
    "", `Read it: ${admin}`,
    "", "Written answers and names are only on the admin page, not in this email.",
  ];
  return { subject: clean(subject), text: lines.map(clean).join("\r\n") };
}

// A plain-text MIME message.
export function notifyMime({ from, to, subject, text, id, date = new Date() }) {
  return [
    `From: Feedback <${from}>`, `To: <${to}>`, `Subject: ${subject}`,
    `Message-ID: <${clean(id)}@${from.split("@")[1]}>`, `Date: ${date.toUTCString()}`,
    "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: 7bit",
    "Auto-Submitted: auto-generated", "", text, "",
  ].join("\r\n");
}

// At most NOTIFY_MAX emails an hour (default 12), so a flood of answers
// cannot flood the inbox. Never throws: a failed email must not fail a saved answer.
export async function notify(env, info, Email = null) {
  try {
    const from = addr(env.NOTIFY_FROM), to = addr(env.NOTIFY_TO);
    if (!env.NOTIFY || !from || !to) return "off";
    const now = Date.now(), max = parseInt(env.NOTIFY_MAX || "12", 10) || 12;
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM hits WHERE key = 'notify' AND at > ?").bind(now - 3600e3).first();
    if (row && row.n >= max && info.seq !== info.size) return "capped";
    await env.DB.prepare("INSERT INTO hits (key, at) VALUES ('notify', ?)").bind(now).run();
    const { subject, text } = notifyText(info);
    const EmailMessage = Email || (await import("cloudflare:email")).EmailMessage;
    await env.NOTIFY.send(new EmailMessage(from, to, notifyMime({ from, to, subject, text, id: info.id })));
    return "sent";
  } catch {
    return "failed";
  }
}
