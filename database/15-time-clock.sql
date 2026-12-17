-- =====================================================================
-- YOURCRM — part 15: Time Clock
-- Clock in and out by job from a shared kiosk or a phone, breaks,
-- timesheets with an edit history, hours (and labor cost) per deal.
-- Carried over from the original single-business app; adapted for orgs.
-- Safe to run more than once. Only adds things; changes no existing data.
-- =====================================================================
SET search_path = public, extensions;

-- 1. One row per stretch of time. A person's day is a chain of rows:
--    work on job A -> break -> work on job A -> work on job B -> (clocked out).
--    A row with clock_out = NULL is the stretch they are in right now.
CREATE TABLE IF NOT EXISTS time_entries (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id        UUID REFERENCES app_users(id) ON DELETE SET NULL,
  user_name      TEXT NOT NULL,                      -- kept so the name survives if the user is removed
  entry_type     TEXT NOT NULL DEFAULT 'work' CHECK (entry_type IN ('work', 'break')),
  job_id         UUID REFERENCES jobs(id) ON DELETE SET NULL,   -- NULL = general / shop time
  job_label      TEXT,                               -- what the picker showed, e.g. "INV-1042 · Miller kitchen"
  clock_in       TIMESTAMPTZ NOT NULL DEFAULT now(),
  clock_out      TIMESTAMPTZ,
  hourly_rate    NUMERIC(10, 2),                     -- the person's pay rate when the entry was made
  notes          TEXT,
  source         TEXT NOT NULL DEFAULT 'kiosk',      -- 'kiosk' | 'self' | 'manual'
  needs_review   BOOLEAN NOT NULL DEFAULT false,     -- e.g. the person typed in when they left after forgetting to clock out
  edited_at      TIMESTAMPTZ,
  edited_by_name TEXT,
  voided_at      TIMESTAMPTZ,                        -- removed entries are kept, never deleted (payroll records)
  voided_by_name TEXT,
  void_reason    TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (clock_out IS NULL OR clock_out >= clock_in)
);
CREATE INDEX IF NOT EXISTS idx_time_entries_clock_in ON time_entries(org_id, clock_in);
CREATE INDEX IF NOT EXISTS idx_time_entries_user     ON time_entries(user_id, clock_in);
CREATE INDEX IF NOT EXISTS idx_time_entries_job      ON time_entries(job_id);
-- A person can only be in one stretch at a time (stops a double clock-in from two devices)
CREATE UNIQUE INDEX IF NOT EXISTS idx_time_entries_one_open
  ON time_entries(user_id) WHERE clock_out IS NULL AND voided_at IS NULL;

-- 2. Every change a manager makes to an entry: who, when, why, and the before/after values
CREATE TABLE IF NOT EXISTS time_entry_edits (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  entry_id       UUID REFERENCES time_entries(id) ON DELETE CASCADE,
  action         TEXT NOT NULL DEFAULT 'edit',       -- 'add' | 'edit' | 'remove' | 'self-fix'
  edited_by      UUID REFERENCES app_users(id) ON DELETE SET NULL,
  edited_by_name TEXT NOT NULL,
  reason         TEXT NOT NULL,
  before         JSONB,
  after          JSONB,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_time_entry_edits_entry ON time_entry_edits(entry_id);

-- 3. Each business sees only its own entries; org_id is filled in from the team member / entry
DROP TRIGGER IF EXISTS aa_fill_org_id ON time_entries;
CREATE TRIGGER aa_fill_org_id BEFORE INSERT ON time_entries
  FOR EACH ROW EXECUTE FUNCTION fill_org_id('user_id', 'app_users', 'job_id', 'jobs');
DROP TRIGGER IF EXISTS aa_fill_org_id ON time_entry_edits;
CREATE TRIGGER aa_fill_org_id BEFORE INSERT ON time_entry_edits
  FOR EACH ROW EXECUTE FUNCTION fill_org_id('entry_id', 'time_entries');

ALTER TABLE time_entries     ENABLE ROW LEVEL SECURITY;
ALTER TABLE time_entry_edits ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON time_entries;
CREATE POLICY tenant_isolation ON time_entries FOR ALL TO authenticated
  USING (org_id = (SELECT current_org_id())) WITH CHECK (org_id = (SELECT current_org_id()));
DROP POLICY IF EXISTS tenant_isolation ON time_entry_edits;
CREATE POLICY tenant_isolation ON time_entry_edits FOR ALL TO authenticated
  USING (org_id = (SELECT current_org_id())) WITH CHECK (org_id = (SELECT current_org_id()));
-- No DELETE: entries are removed by marking them (voided_at), so the record is kept.
-- Signed-out visitors get nothing.
REVOKE ALL ON time_entries, time_entry_edits FROM anon;
REVOKE ALL ON time_entries, time_entry_edits FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON time_entries, time_entry_edits TO authenticated;
GRANT ALL ON time_entries, time_entry_edits TO service_role;

-- 4. Pay rate per person (only used when "Hours and labor cost" is chosen in Settings).
--    app_users.pin (already there) holds each person's Time Clock PIN for the kiosk.
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS hourly_rate NUMERIC(10, 2);

-- 5. Role toggle: who can open Timesheets, fix entries and turn Kiosk mode on and off.
--    Roles with Manage Users can always do this; the toggle gives it to other roles too.
ALTER TABLE app_roles ADD COLUMN IF NOT EXISTS can_manage_time BOOLEAN DEFAULT false;

-- 6. Stamp the person's current pay rate on each new entry
CREATE OR REPLACE FUNCTION time_entries_set_rate() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, extensions AS $$
BEGIN
  IF NEW.hourly_rate IS NULL AND NEW.user_id IS NOT NULL THEN
    SELECT hourly_rate INTO NEW.hourly_rate FROM app_users WHERE id = NEW.user_id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_time_entries_set_rate ON time_entries;
CREATE TRIGGER trg_time_entries_set_rate BEFORE INSERT ON time_entries
  FOR EACH ROW EXECUTE FUNCTION time_entries_set_rate();

-- 7. One punch = one call. Uses the database's clock (not the tablet's) and does the
--    "end this stretch, start the next" as a single step so a punch can't half-happen.
--    Runs as the signed-in user, so it only ever sees their own business's people and entries.
--    p_action: 'in' | 'switch' | 'break_start' | 'break_end' | 'out'
CREATE OR REPLACE FUNCTION time_clock_punch(
  p_user_id   UUID,
  p_action    TEXT,
  p_job_id    UUID DEFAULT NULL,
  p_job_label TEXT DEFAULT NULL,
  p_source    TEXT DEFAULT 'kiosk'
) RETURNS time_entries
LANGUAGE plpgsql SET search_path = public, extensions AS $$
DECLARE
  v_user     app_users;
  v_open     time_entries;
  v_has_open BOOLEAN;
  v_row      time_entries;
  v_now      TIMESTAMPTZ := now();
BEGIN
  SELECT * INTO v_user FROM app_users WHERE id = p_user_id AND is_active IS TRUE;
  IF NOT FOUND THEN RAISE EXCEPTION 'That person was not found or is not active.'; END IF;

  SELECT * INTO v_open FROM time_entries
   WHERE user_id = p_user_id AND clock_out IS NULL AND voided_at IS NULL
   ORDER BY clock_in DESC LIMIT 1 FOR UPDATE;
  v_has_open := FOUND;

  IF p_action = 'in' THEN
    IF v_has_open THEN RAISE EXCEPTION '% is already clocked in.', v_user.name; END IF;
    INSERT INTO time_entries (user_id, user_name, entry_type, job_id, job_label, clock_in, source)
    VALUES (p_user_id, v_user.name, 'work', p_job_id, p_job_label, v_now, p_source) RETURNING * INTO v_row;

  ELSIF p_action = 'switch' THEN
    IF NOT v_has_open OR v_open.entry_type <> 'work' THEN RAISE EXCEPTION '% is not clocked in on a job.', v_user.name; END IF;
    UPDATE time_entries SET clock_out = v_now WHERE id = v_open.id;
    INSERT INTO time_entries (user_id, user_name, entry_type, job_id, job_label, clock_in, source)
    VALUES (p_user_id, v_user.name, 'work', p_job_id, p_job_label, v_now, p_source) RETURNING * INTO v_row;

  ELSIF p_action = 'break_start' THEN
    IF NOT v_has_open OR v_open.entry_type <> 'work' THEN RAISE EXCEPTION '% is not clocked in.', v_user.name; END IF;
    UPDATE time_entries SET clock_out = v_now WHERE id = v_open.id;
    -- the break row remembers the job so "End break" goes back to it
    INSERT INTO time_entries (user_id, user_name, entry_type, job_id, job_label, clock_in, source)
    VALUES (p_user_id, v_user.name, 'break', v_open.job_id, v_open.job_label, v_now, p_source) RETURNING * INTO v_row;

  ELSIF p_action = 'break_end' THEN
    IF NOT v_has_open OR v_open.entry_type <> 'break' THEN RAISE EXCEPTION '% is not on a break.', v_user.name; END IF;
    UPDATE time_entries SET clock_out = v_now WHERE id = v_open.id;
    INSERT INTO time_entries (user_id, user_name, entry_type, job_id, job_label, clock_in, source)
    VALUES (p_user_id, v_user.name, 'work', v_open.job_id, v_open.job_label, v_now, p_source) RETURNING * INTO v_row;

  ELSIF p_action = 'out' THEN
    IF NOT v_has_open THEN RAISE EXCEPTION '% is not clocked in.', v_user.name; END IF;
    UPDATE time_entries SET clock_out = v_now WHERE id = v_open.id RETURNING * INTO v_row;

  ELSE
    RAISE EXCEPTION 'Unknown time clock action: %', p_action;
  END IF;

  RETURN v_row;
END $$;
REVOKE ALL ON FUNCTION time_clock_punch(UUID, TEXT, UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION time_clock_punch(UUID, TEXT, UUID, TEXT, TEXT) TO authenticated, service_role;
