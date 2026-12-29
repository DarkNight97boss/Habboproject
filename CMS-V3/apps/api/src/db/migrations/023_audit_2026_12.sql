-- Audit 2026-12.
-- 1) Consegna shop idempotente PER PASSO: elenco dei passi già erogati per l'ordine
--    (es. "credits,diamonds"). Un retry del webhook Stripe riprende da dove si era
--    fermato invece di ri-accreditare tutto.
ALTER TABLE cms_v3_shop_orders ADD COLUMN IF NOT EXISTS delivery_steps VARCHAR(120) NOT NULL DEFAULT '';

-- 2) GET /community/photos ordina per timestamp: senza indice ogni richiesta pubblica
--    scandiva e ordinava l'intera tabella.
ALTER TABLE camera_web ADD INDEX IF NOT EXISTS idx_camera_web_timestamp (`timestamp`);
