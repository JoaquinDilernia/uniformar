-- Las lecturas del reporte se separan por plataforma (Meta / Google). Lo existente queda como Meta.
ALTER TABLE ad_report_analyses ADD COLUMN platform text NOT NULL DEFAULT 'meta' CHECK (platform IN ('meta','google'));
DROP INDEX IF EXISTS ad_report_analyses_range;
CREATE INDEX ad_report_analyses_range ON ad_report_analyses (platform, since, until, created_at DESC);
