-- Deal tags (e.g. "Ads Lead") and the tags a booking form puts on its new leads (additive)
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS tags text[] DEFAULT '{}';
ALTER TABLE booking_forms ADD COLUMN IF NOT EXISTS lead_tags text[] DEFAULT '{}';
