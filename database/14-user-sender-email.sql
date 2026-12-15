-- Per-user sending email.
-- Quotes, invoices and other customer emails a team member sends go out from this address and are CC'd to it.
-- When blank, their sign-in email (app_users.email) is used.
ALTER TABLE public.app_users ADD COLUMN IF NOT EXISTS sender_email text;
