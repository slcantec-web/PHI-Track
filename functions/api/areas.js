const json = (body, status = 200) => Response.json(body, { status });

export async function onRequestGet({ env }) {
  const { results } = await env.DB.prepare(
    "SELECT * FROM covered_areas ORDER BY gn_division ASC"
  ).all();
  return json(results);
}

export async function onRequestPost({ request, env }) {
  let data;
  try {
    data = await request.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }

  const gn = String(data.gn_division || "").trim();
  const range = String(data.phi_range || "").trim();
  if (!gn || !range) {
    return json({ error: "GN Division and PHI Range are required" }, 400);
  }
  const pop = Math.max(0, Math.floor(Number(data.target_population) || 0));

  try {
    const info = await env.DB.prepare(
      "INSERT INTO covered_areas (gn_division, phi_range, target_population, notes) VALUES (?, ?, ?, ?)"
    )
      .bind(gn, range, pop, String(data.notes || ""))
      .run();
    return json({ success: true, id: info.meta.last_row_id }, 201);
  } catch (e) {
    if (String(e.message).includes("UNIQUE")) {
      return json({ error: "This GN Division is already added" }, 409);
    }
    throw e;
  }
}
