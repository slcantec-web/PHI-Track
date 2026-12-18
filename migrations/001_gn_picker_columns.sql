-- Only needed if you ALREADY created the database with the first version of schema.sql.
-- (A fresh install uses schema.sql as-is and can ignore this file.)
--
--   npx wrangler d1 execute phi-field-db --remote --file=./migrations/001_gn_picker_columns.sql
--
-- Run it once. Running it twice fails on the ALTER TABLE lines, which is harmless.

ALTER TABLE covered_areas ADD COLUMN gn_code TEXT;
ALTER TABLE covered_areas ADD COLUMN name_si TEXT;
ALTER TABLE covered_areas ADD COLUMN ds_division TEXT;
ALTER TABLE covered_areas ADD COLUMN district TEXT;

DROP INDEX IF EXISTS idx_areas_unique;
CREATE UNIQUE INDEX IF NOT EXISTS idx_areas_gn_code
    ON covered_areas (gn_code) WHERE gn_code IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_areas_manual
    ON covered_areas (gn_division, phi_range) WHERE gn_code IS NULL;
