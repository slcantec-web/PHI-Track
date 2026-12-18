const json = (body, status = 200) => Response.json(body, { status });
const toCount = (v) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

// GET /api/vaccines                -> last 100 days
// GET /api/vaccines?month=YYYY-MM  -> that whole month
export async function onRequestGet({ request, env }) {
  const month = new URL(request.url).searchParams.get("month");
  let stmt;
  if (month) {
    if (!/^\d{4}-\d{2}$/.test(month)) return json({ error: "Invalid month" }, 400);
    stmt = env.DB.prepare(
      "SELECT * FROM vaccine_records WHERE record_date LIKE ? ORDER BY record_date DESC, id DESC LIMIT 5000"
    ).bind(`${month}-%`);
  } else {
    stmt = env.DB.prepare(
      "SELECT * FROM vaccine_records WHERE record_date >= date('now', '-100 days') ORDER BY record_date DESC, id DESC LIMIT 5000"
    );
  }
  const { results } = await stmt.all();
  return json(results);
}

export async function onRequestPost({ request, env }) {
  let d;
  try {
    d = await request.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }

  const areaId = Number(d.area_id);
  const doses = toCount(d.doses_given);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d.record_date || "")) || !d.vaccine_type || !Number.isInteger(areaId) || doses < 1) {
    return json({ error: "Date, vaccine, area and doses (1 or more) are required" }, 400);
  }
  const area = await env.DB.prepare("SELECT id FROM covered_areas WHERE id = ?").bind(areaId).first();
  if (!area) return json({ error: "Unknown GN Division" }, 400);

  const info = await env.DB.prepare(
    `INSERT OR IGNORE INTO vaccine_records
     (client_id, record_date, area_id, clinic_location, vaccine_type, batch_number, doses_given, wastage_count, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      d.client_id || null,
      d.record_date,
      areaId,
      String(d.clinic_location || ""),
      String(d.vaccine_type),
      String(d.batch_number || ""),
      doses,
      toCount(d.wastage_count),
      String(d.notes || "")
    )
    .run();

  if (info.meta.changes === 0) return json({ success: true, duplicate: true });
  return json({ success: true, id: info.meta.last_row_id }, 201);
}
