-- Acceso TechDI unificado (2026-12-02): la cuenta del equipo TechDI entra con la
-- clave central (BOT-TECHDI) y no aparece en la lista de usuarios del cliente.
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_staff boolean NOT NULL DEFAULT false;
