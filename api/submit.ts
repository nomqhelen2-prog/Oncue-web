import { createClient } from "@supabase/supabase-js";

export default async function handler(req: any, res: any) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const { fields } = req.body;
  if (!fields) return res.status(400).json({ error: "Missing fields" });

  // Service key — bypasses RLS, server-side only
  const supabase = createClient(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_KEY!
  );

  // Map form field names → snake_case DB columns
  const record = {
    first_name:       fields["First Name"],
    last_name:        fields["Last Name"],
    email:            fields["Email"],
    whatsapp:         fields["WhatsApp Number"],
    bank_name:        fields["Bank Name"],
    account_holder:   fields["Account Holder"],
    account_number:   fields["Account Number"],
    branch_code:      fields["Branch Code"],
    account_type:     fields["Account Type"],
    whatsapp_group:   fields["WhatsApp Group"],
    job_type:         fields["Job Type"],
    daily_rate:       toNum(fields["Daily Rate (ZAR)"]),
    days_worked:      fields["Days Worked"],
    fixed_rate:       toNum(fields["Fixed Rate (ZAR)"]),
    setup_rate:       toNum(fields["Setup Rate (ZAR)"]),
    day_1_hours: toNum(fields["Day 1 Hours"]), day_1_rate: toNum(fields["Day 1 Rate (ZAR)"]), day_1_date: fields["Day 1 Date"] || null,
    day_2_hours: toNum(fields["Day 2 Hours"]), day_2_rate: toNum(fields["Day 2 Rate (ZAR)"]), day_2_date: fields["Day 2 Date"] || null,
    day_3_hours: toNum(fields["Day 3 Hours"]), day_3_rate: toNum(fields["Day 3 Rate (ZAR)"]), day_3_date: fields["Day 3 Date"] || null,
    day_4_hours: toNum(fields["Day 4 Hours"]), day_4_rate: toNum(fields["Day 4 Rate (ZAR)"]), day_4_date: fields["Day 4 Date"] || null,
    day_5_hours: toNum(fields["Day 5 Hours"]), day_5_rate: toNum(fields["Day 5 Rate (ZAR)"]), day_5_date: fields["Day 5 Date"] || null,
    day_6_hours: toNum(fields["Day 6 Hours"]), day_6_rate: toNum(fields["Day 6 Rate (ZAR)"]), day_6_date: fields["Day 6 Date"] || null,
    day_7_hours: toNum(fields["Day 7 Hours"]), day_7_rate: toNum(fields["Day 7 Rate (ZAR)"]), day_7_date: fields["Day 7 Date"] || null,
    stores_worked:    fields["Stores Worked"],
    labour_total:     toNum(fields["Labour Total (ZAR)"]),
    bought_items:     fields["Bought Items"],
    purchase_details: fields["Purchase Details"],
    purchase_amount:  toNum(fields["Purchase Amount (ZAR)"]),
    fuel_contribution:fields["Fuel Contribution"],
    fuel_amount:      toNum(fields["Fuel Amount (ZAR)"]),
    pre_pay:          fields["Pre-Pay Received"],
    pre_pay_amount:   toNum(fields["Pre-Pay Amount (ZAR)"]),
    total_owed:       toNum(fields["Total Owed (ZAR)"]),
    agreed_to_terms:  !!fields["Agreed to T&Cs"],
    submission_date:  fields["Submission Date"] || new Date().toISOString().split("T")[0],
  };

  const { error } = await supabase.from("invoices").insert([record]);

  if (error) {
    // Database unavailable (e.g. Supabase paused) — email the full submission
    // to the admin so nothing is lost, and tell the user it went through.
    const backedUp = await emailBackup(fields, error.message);
    if (backedUp) return res.status(200).json({ success: true, backup: true });
    return res.status(500).json({ error: error.message });
  }

  // Fire WhatsApp alert if enabled — non-blocking, failure doesn't affect submission
  try {
    const { data: settings } = await supabase
      .from("admin_settings").select("whatsapp_enabled").eq("id", 1).single();

    if (settings?.whatsapp_enabled && process.env.RESEND_API_KEY && process.env.ADMIN_EMAIL) {
      const name   = `${fields["First Name"] ?? ""} ${fields["Last Name"] ?? ""}`.trim();
      const amount = fields["Total Owed (ZAR)"] ?? "N/A";
      const group  = fields["WhatsApp Group"] ?? "N/A";
      const jobDate = fields["Job Date"] ?? fields["Submission Date"] ?? "N/A";

      const baseUrl = process.env.VERCEL_URL
        ? `https://${process.env.VERCEL_URL}`
        : "http://localhost:3000";

      fetch(`${baseUrl}/api/notify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, amount, jobDate, group }),
      }).catch(() => { /* silent fail */ });
    }
  } catch { /* silent fail — never block the invoice submission */ }

  return res.status(200).json({ success: true });
}

function esc(v: unknown): string {
  return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Emails every submitted field to ADMIN_EMAIL. Returns true if Resend accepted it. */
async function emailBackup(fields: Record<string, unknown>, reason: string): Promise<boolean> {
  try {
    const apiKey     = process.env.RESEND_API_KEY;
    const adminEmail = process.env.ADMIN_EMAIL;
    const from       = process.env.RESEND_FROM ?? "onboarding@resend.dev";
    if (!apiKey || !adminEmail) return false;

    const name = `${fields["First Name"] ?? ""} ${fields["Last Name"] ?? ""}`.trim() || "Unknown";
    const rows = Object.entries(fields)
      .filter(([, v]) => v !== "" && v != null)
      .map(([k, v]) => `<tr><td style="padding:6px 12px 6px 0;color:#888;vertical-align:top">${esc(k)}</td><td style="padding:6px 0;font-weight:600">${esc(v)}</td></tr>`)
      .join("");

    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: adminEmail,
        subject: `BACKUP: Invoice from ${name} (not saved to database)`,
        html: `<div style="font-family:sans-serif;max-width:600px">
          <p style="background:#fff3cd;padding:12px;border-radius:4px"><strong>This invoice was NOT saved to the database</strong> (${esc(reason)}).
          Restore Supabase, then re-enter it from the details below.</p>
          <table style="font-size:14px;border-collapse:collapse">${rows}</table></div>`,
      }),
    });
    return r.ok;
  } catch {
    return false;
  }
}

function toNum(val: unknown): number | null {
  const n = parseFloat(String(val));
  return isNaN(n) ? null : n;
}
