-- Percentage options are figured on the base price plus any attribute marked "counts as base price"
-- (e.g. a building's Size), and an item can price an attribute Each / Square Feet / Linear Feet / Percentage.
-- Safe to run more than once.
SET search_path = public, extensions;

ALTER TABLE public.pricing_attributes
  ADD COLUMN IF NOT EXISTS counts_as_base_price boolean NOT NULL DEFAULT false;

-- Widen the price type check so all four values save (no-op where there was no check)
ALTER TABLE public.catalog_item_attributes DROP CONSTRAINT IF EXISTS catalog_item_attributes_pricing_type_check;
ALTER TABLE public.catalog_item_attributes ADD CONSTRAINT catalog_item_attributes_pricing_type_check
  CHECK (pricing_type IN ('each','sqft','linft','percentage'));
