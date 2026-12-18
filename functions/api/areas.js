const json = (body, status = 200) => Response.json(body, { status });
const str = (v, max = 200) => String(v ?? "").trim().slice(0, max);

// record_count = how many field events + vaccine entries use this area.
// The app locks areas with entries; DELETE enforces the same rule on the server.
export async function onRequestGet({ env }) {
  const { results } = await env.DB.prepare(
    `SELECT a.*,
            (SELECT COUNT(*) FROM field_events e WHERE e.area_id = a.id)
          + (SELECT COUNT(*) FROM vaccine_records v WHERE v.area_id = a.id) AS record_count
       FROM covered_areas a
      ORDER BY a.gn_division ASC`
  ).all();
  return json(results);
}

// POST one area (object) or several at once (array of up to 200 objects).
// Already-added GN divisions are skipped, not duplicated.
export async function onRequestPost({ request, env }) {
  let data;
  try {
    data = await request.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }

  const list = Array.isArray(data) ? data : [data];
  if (list.length === 0 || list.length > 200) {
    return json({ error: "Send between 1 and 200 areas at a time" }, 400);
  }

  const stmts = [];
  for (const a of list) {
    const gn = str(a && a.gn_division);
    if (!gn) return json({ error: "GN Division name is required" }, 400);
    stmts.push(
      env.DB.prepare(
        `INSERT OR IGNORE INTO covered_areas
         (gn_code, gn_division, name_si, ds_division, district, phi_range, target_population, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        str(a.gn_code, 30) || null,
        gn,
        str(a.name_si),
        str(a.ds_division),
        str(a.district),
        str(a.phi_range),
        Math.max(0, Math.floor(Number(a.target_population) || 0)),
        str(a.notes, 500)
      )
    );
  }

  const results = await env.DB.batch(stmts);
  const added = results.reduce((n, r) => n + (r.meta.changes || 0), 0);
  if (added === 0) {
    return json(
      { error: list.length === 1 ? "This GN Division is already added" : "Those GN Divisions are already added" },
      409
    );
  }
  return json({ success: true, added, skipped: list.length - added }, 201);
}

// DELETE /api/areas?id=123 — only allowed while the area has no records.
export async function onRequestDelete({ request, env }) {
  const id = Number(new URL(request.url).searchParams.get("id"));
  if (!Number.isInteger(id)) return json({ error: "Invalid id" }, 400);

  const used = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM field_events WHERE area_id = ?1)
          + (SELECT COUNT(*) FROM vaccine_records WHERE area_id = ?1) AS n`
  ).bind(id).first();
  if (used && used.n > 0) {
    return json({ error: "This area already has records, so it can't be removed" }, 409);
  }

  await env.DB.prepare("DELETE FROM covered_areas WHERE id = ?").bind(id).run();
  return json({ success: true });
}
