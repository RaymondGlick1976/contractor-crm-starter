-- =====================================================================
-- YOURCRM — part 8: Team Chat
-- Shared notes for the whole team, optionally tagged to a deal, with
-- file / voice-note attachments, @mentions and an unread badge.
-- Carried over from the original single-business app; adapted for orgs.
-- Safe to run more than once.
-- =====================================================================
SET search_path = public, extensions;

-- Messages. job_id is optional: set when a note is posted from a deal
-- (or tagged to one from the Team Chat page).
CREATE TABLE IF NOT EXISTS public.chat_messages (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id     uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  user_name   text NOT NULL,                       -- kept so the name survives if the member is removed
  body        text NOT NULL DEFAULT '',
  job_id      uuid REFERENCES public.jobs(id) ON DELETE SET NULL,
  attachments jsonb NOT NULL DEFAULT '[]'::jsonb,  -- [{ name, url, path, size, type, kind?, duration? }]
  mentions    uuid[] NOT NULL DEFAULT '{}',        -- app_users.id of everyone @mentioned
  alerted_at  timestamptz,                         -- set once text alerts have gone out
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_chat_messages_org_created ON public.chat_messages(org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_messages_job ON public.chat_messages(job_id);

DROP TRIGGER IF EXISTS aa_fill_org_id ON public.chat_messages;
CREATE TRIGGER aa_fill_org_id BEFORE INSERT ON public.chat_messages
  FOR EACH ROW EXECUTE FUNCTION public.fill_org_id('job_id', 'jobs');

ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.chat_messages;
CREATE POLICY tenant_isolation ON public.chat_messages FOR ALL TO authenticated
  USING (org_id = (SELECT current_org_id())) WITH CHECK (org_id = (SELECT current_org_id()));

-- One row per team member: when they last looked at Team Chat (drives the unread badge)
CREATE TABLE IF NOT EXISTS public.chat_reads (
  user_id      uuid PRIMARY KEY REFERENCES public.app_users(id) ON DELETE CASCADE,
  org_id       uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  last_read_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS aa_fill_org_id ON public.chat_reads;
CREATE TRIGGER aa_fill_org_id BEFORE INSERT ON public.chat_reads
  FOR EACH ROW EXECUTE FUNCTION public.fill_org_id();

ALTER TABLE public.chat_reads ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.chat_reads;
CREATE POLICY tenant_isolation ON public.chat_reads FOR ALL TO authenticated
  USING (org_id = (SELECT current_org_id())) WITH CHECK (org_id = (SELECT current_org_id()));

-- Where to text a team member when they are @mentioned (set in Settings > Team)
ALTER TABLE public.app_users
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS chat_text_alerts boolean DEFAULT true;
