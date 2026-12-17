-- =============================================
-- 16 - Username + PIN sign-in for staff
--  * app_users.username      - what the person types on the sign-in page
--  * pin_failed_attempts / pin_locked_until - lockout after repeated wrong PINs
-- The PIN itself is never stored here. It is turned into a long password by the
-- pin-login / set-user-pin functions and held (hashed) by Supabase Auth.
-- Safe to re-run.
-- =============================================

ALTER TABLE public.app_users ADD COLUMN IF NOT EXISTS username text;
ALTER TABLE public.app_users ADD COLUMN IF NOT EXISTS pin_failed_attempts integer NOT NULL DEFAULT 0;
ALTER TABLE public.app_users ADD COLUMN IF NOT EXISTS pin_locked_until timestamptz;

-- Usernames are stored lowercase and are unique within the business.
CREATE UNIQUE INDEX IF NOT EXISTS app_users_username_unique
  ON public.app_users (org_id, lower(username))
  WHERE username IS NOT NULL;
