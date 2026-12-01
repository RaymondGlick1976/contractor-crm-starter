-- =====================================================================
-- YOURCRM — part 9: multi-day appointments
-- Adds an optional end date so an appointment (e.g. a project that runs
-- Monday-Friday) shows as a date range on the calendar.
-- NULL means a single-day appointment, so existing rows are unaffected.
-- =====================================================================
SET search_path = public, extensions;

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS appointment_end_date date;
