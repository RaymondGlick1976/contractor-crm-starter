-- =====================================================================
-- Send Portal — portal-access links + send log
-- ---------------------------------------------------------------------
-- Lets staff email a customer a direct link to their portal. Reuses the
-- existing auth_tokens + portal-verify -> session mechanism; a token_type
-- 'portal_access' is long-lived (~30 days), multi-use and revocable. The
-- token value stays a random uuid_generate_v4() (never derived from the
-- customer id), same as magic links.
-- Safe to run more than once.
-- =====================================================================
SET search_path = public, extensions;

-- Customers imported without a real email can be flagged so Send Portal skips them
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS email_is_placeholder boolean NOT NULL DEFAULT false;

-- auth_tokens: long-lived, revocable, multi-open portal links
ALTER TABLE public.auth_tokens
  ADD COLUMN IF NOT EXISTS revoked_at     timestamptz,
  ADD COLUMN IF NOT EXISTS last_opened_at timestamptz,
  ADD COLUMN IF NOT EXISTS open_count     integer NOT NULL DEFAULT 0;

ALTER TABLE public.auth_tokens DROP CONSTRAINT IF EXISTS auth_tokens_token_type_check;
ALTER TABLE public.auth_tokens
  ADD CONSTRAINT auth_tokens_token_type_check
  CHECK (token_type IN ('magic_link','session','portal_access'));

CREATE INDEX IF NOT EXISTS idx_auth_tokens_portal
  ON public.auth_tokens(customer_id, token_type)
  WHERE token_type = 'portal_access';

-- One row per delivery attempt
CREATE TABLE IF NOT EXISTS public.portal_sends (
  id          uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  org_id      uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  token_id    uuid REFERENCES public.auth_tokens(id) ON DELETE SET NULL,
  channel     varchar(10) NOT NULL CHECK (channel IN ('email','sms')),  -- only 'email' is used now
  to_address  text NOT NULL,
  status      varchar(10) NOT NULL CHECK (status IN ('sent','failed')),
  error       text,
  sent_by     uuid,            -- auth.users id of the staff member (no cross-schema FK)
  created_at  timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_portal_sends_customer
  ON public.portal_sends(org_id, customer_id, created_at DESC);

DROP TRIGGER IF EXISTS aa_fill_org_id ON public.portal_sends;
CREATE TRIGGER aa_fill_org_id BEFORE INSERT ON public.portal_sends
  FOR EACH ROW EXECUTE FUNCTION public.fill_org_id('customer_id', 'customers');

ALTER TABLE public.portal_sends ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.portal_sends;
CREATE POLICY tenant_isolation ON public.portal_sends FOR ALL TO authenticated
  USING (org_id = (SELECT current_org_id()))
  WITH CHECK (org_id = (SELECT current_org_id()));
