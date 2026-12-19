-- Internal price calculator for booking forms (additive)
-- choice_values: per-answer numbers for a question (staff only)
-- calculator: formula lines for the form (staff only)
ALTER TABLE booking_form_questions ADD COLUMN IF NOT EXISTS choice_values JSONB;
ALTER TABLE booking_forms ADD COLUMN IF NOT EXISTS calculator JSONB;
