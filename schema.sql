-- PHI Field Diary — Cloudflare D1 (SQLite) schema
-- Apply locally:  npx wrangler d1 execute phi-field-db --local  --file=./schema.sql
-- Apply to cloud: npx wrangler d1 execute phi-field-db --remote --file=./schema.sql

-- 1. Master list of covered GN Divisions / PHI Ranges
CREATE TABLE IF NOT EXISTS covered_areas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    gn_division TEXT NOT NULL,
    phi_range TEXT NOT NULL,
    target_population INTEGER DEFAULT 0,
    notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_areas_unique
    ON covered_areas (gn_division, phi_range);

-- 2. Immunization / Vaccine Clinic Records
--    client_id is generated on the phone; it makes offline re-sync safe
--    (the same record can never be saved twice).
CREATE TABLE IF NOT EXISTS vaccine_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id TEXT UNIQUE,
    record_date TEXT NOT NULL,
    area_id INTEGER NOT NULL,
    clinic_location TEXT,
    vaccine_type TEXT NOT NULL,
    batch_number TEXT,
    doses_given INTEGER NOT NULL DEFAULT 0,
    wastage_count INTEGER NOT NULL DEFAULT 0,
    notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (area_id) REFERENCES covered_areas(id)
);
CREATE INDEX IF NOT EXISTS idx_vaccine_date ON vaccine_records (record_date);

-- 3. Daily Field Events & Inspections
CREATE TABLE IF NOT EXISTS field_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id TEXT UNIQUE,
    event_date TEXT NOT NULL,
    event_time TEXT,
    event_type TEXT NOT NULL,
    area_id INTEGER NOT NULL,
    location_name TEXT,
    houses_checked INTEGER DEFAULT 0,
    positive_findings INTEGER DEFAULT 0,
    participants_count INTEGER DEFAULT 0,
    action_status TEXT,
    summary TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (area_id) REFERENCES covered_areas(id)
);
CREATE INDEX IF NOT EXISTS idx_events_date ON field_events (event_date);
