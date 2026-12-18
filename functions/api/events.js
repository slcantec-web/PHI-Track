const json = (body, status = 200) => Response.json(body, { status });
const toCount = (v) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

// GET /api/events                -> last 100 days
// GET /api/events?month=YYYY-MM  -> that whole month
export async function onRequestGet({ request, env }) {
  const month = new URL(request.url).searchParams.get("month");
  let stmt;
  if (month) {
    if (!/^\d{4}-\d{2}$/.test(month)) return json({ error: "Invalid month" }, 400);
    stmt = env.DB.prepare(
      "SELECT * FROM field_events WHERE event_date LIKE ? ORDER BY event_date DESC, id DESC LIMIT 5000"
    ).bind(`${month}-%`);
  } else {
    stmt = env.DB.prepare(
      "SELECT * FROM field_events WHERE event_date >= date('now', '-100 days') ORDER BY event_date DESC, id DESC LIMIT 5000"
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
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d.event_date || "")) || !d.event_type || !Number.isInteger(areaId)) {
    return json({ error: "Date, activity type and area are required" }, 400);
  }
  const area = await env.DB.prepare("SELECT id FROM covered_areas WHERE id = ?").bind(areaId).first();
  if (!area) return json({ error: "Unknown GN Division" }, 400);

  const info = await env.DB.prepare(
    `INSERT OR IGNORE INTO field_events
     (client_id, event_date, event_time, event_type, area_id, location_name,
      houses_checked, positive_findings, participants_count, action_status, summary)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      d.client_id || null,
      d.event_date,
      String(d.event_time || ""),
      String(d.event_type),
      areaId,
      String(d.location_name || ""),
      toCount(d.houses_checked),
      toCount(d.positive_findings),
      toCount(d.participants_count),
      String(d.action_status || ""),
      String(d.summary || "")
    )
    .run();

  if (info.meta.changes === 0) return json({ success: true, duplicate: true });
  return json({ success: true, id: info.meta.last_row_id }, 201);
}
