import { createClient } from "@supabase/supabase-js";

/**
 * GET /api/keepalive
 * Called weekly by a Vercel cron (see vercel.json). Runs a tiny query so the
 * free-tier Supabase project never counts as inactive and gets paused.
 * If the query fails (e.g. project already paused), emails ADMIN_EMAIL.
 */
export default async function handler(req: any, res: any) {
  // Vercel sends "Authorization: Bearer <CRON_SECRET>" when CRON_SECRET is set
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers?.authorization !== `Bearer ${secret}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  let failure: string | null = null;
  try {
    const supabase = createClient(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_KEY!
    );
    const { error } = await supabase
      .from("invoices")
      .select("id", { count: "exact", head: true });
    if (error) failure = error.message;
  } catch (err: any) {
    failure = err?.message ?? "Unknown error";
  }

  if (!failure) return res.status(200).json({ ok: true });

  // Alert the admin that the database is unreachable
  try {
    const apiKey     = process.env.RESEND_API_KEY;
    const adminEmail = process.env.ADMIN_EMAIL;
    const from       = process.env.RESEND_FROM ?? "onboarding@resend.dev";
    if (apiKey && adminEmail) {
      await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from,
          to: adminEmail,
          subject: "ALERT: OnCue database is not responding",
          html: `<p>The weekly database check failed:</p><p><code>${failure}</code></p>
                 <p>If the Supabase project is paused, restore it from the Supabase dashboard.
                 Submissions made while it is down are emailed to you as a backup.</p>`,
        }),
      });
    }
  } catch { /* nothing more we can do */ }

  return res.status(500).json({ ok: false, error: failure });
}
