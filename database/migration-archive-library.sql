-- Migration: archive library items and pricing attributes (hide without deleting)
-- Additive and safe to re-run. Run in the Supabase SQL Editor.

ALTER TABLE public.items_catalog ADD COLUMN IF NOT EXISTS is_archived boolean NOT NULL DEFAULT false;
ALTER TABLE public.pricing_attributes ADD COLUMN IF NOT EXISTS is_archived boolean NOT NULL DEFAULT false;
