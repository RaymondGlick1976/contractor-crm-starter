-- Pricing rules on a variable (all optional; nothing changes until a rule is set):
--   qty_source_attr / qty_divisor + rules.qty_op (divide|multiply|add): quantity follows other attributes
--   rules jsonb: percent_of, min_charge, tiers [{upto, price, pct}], only_with, waive_over
ALTER TABLE public.pricing_attribute_options ADD COLUMN IF NOT EXISTS qty_source_attr text;
ALTER TABLE public.pricing_attribute_options ADD COLUMN IF NOT EXISTS qty_divisor numeric(10,2);
ALTER TABLE public.pricing_attribute_options ADD COLUMN IF NOT EXISTS rules jsonb;
