/**
 * Time Clock - shared helpers
 * Used by /admin/time-clock.html, /admin/timesheets.html, Settings and the deal view.
 *
 * Data model (see database/15-time-clock.sql): one time_entries row per stretch of time,
 * either 'work' (on a job, or general time when job_id is null) or 'break'. clock_out = null
 * means the person is in that stretch now. Punches go through the time_clock_punch() function
 * so they use the database clock and can't half-happen.
 */
(function (root) {
  const DEFAULTS = {
    stages: null,                 // stage_ids whose deals show in the job list; null = the usual production stages
    extra_job_ids: [],            // deals added by hand in Settings, whatever their stage
    general_label: 'Shop / General',
    job_word: 'Job',               // what a job is called on the clock ("Job", "Invoice", "Shop Order"...)
    track_labor_cost: false,      // false = hours only; true = hours and labor cost (needs pay rates)
    paid_breaks: false,           // false = breaks do not count as paid time
    week_start: 0                 // 0 = Sunday, 1 = Monday
  };
  // Stages treated as "in production" until the business picks its own in Settings
  const DEFAULT_STAGE_KEYS = ['materials-ordered', 'building', 'finishing', 'ready-to-install'];
  const OVERTIME_WEEK_MIN = 40 * 60;
  const LONG_SHIFT_MIN = 6 * 60;      // Massachusetts: a shift over 6 hours needs a 30-minute meal break
  const MEAL_BREAK_MIN = 30;
  const STALE_OPEN_HOURS = 14;        // an open punch older than this was probably forgotten

  // ---------- pure helpers (no DOM, no network) ----------

  function mergeSettings(value) {
    const s = Object.assign({}, DEFAULTS, value || {});
    if (!Array.isArray(s.extra_job_ids)) s.extra_job_ids = [];
    if (s.stages !== null && !Array.isArray(s.stages)) s.stages = null;
    s.week_start = Number(s.week_start) === 1 ? 1 : 0;
    s.general_label = String(s.general_label || DEFAULTS.general_label);
    s.job_word = String(s.job_word || DEFAULTS.job_word);
    return s;
  }

  function entryMinutes(entry, now) {
    const start = new Date(entry.clock_in).getTime();
    const end = entry.clock_out ? new Date(entry.clock_out).getTime() : (now ? new Date(now).getTime() : Date.now());
    return Math.max(0, (end - start) / 60000);
  }

  // Local calendar day an entry belongs to (the day it started), as YYYY-MM-DD
  function dayKey(date) {
    const d = new Date(date);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function startOfDay(date) {
    const d = new Date(date);
    d.setHours(0, 0, 0, 0);
    return d;
  }

  function addDays(date, n) {
    const d = new Date(date);
    d.setDate(d.getDate() + n);
    return d;
  }

  // First day (00:00 local) of the work week that holds `date`
  function weekStartOf(date, weekStart) {
    const d = startOfDay(date);
    const diff = (d.getDay() - (weekStart || 0) + 7) % 7;
    return addDays(d, -diff);
  }

  function isPaid(entry, settings) {
    return entry.entry_type === 'work' || !!(settings && settings.paid_breaks);
  }

  function fmtHours(minutes) {
    return (Math.round((minutes || 0) / 60 * 100) / 100).toFixed(2);
  }

  function fmtDuration(minutes) {
    const m = Math.max(0, Math.round(minutes || 0));
    const h = Math.floor(m / 60);
    return h ? `${h}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`;
  }

  function fmtTime(date) {
    return new Date(date).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  function fmtDay(date) {
    return new Date(date).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  }

  function isStaleOpen(entry, now) {
    if (entry.clock_out) return false;
    const n = now ? new Date(now) : new Date();
    return dayKey(entry.clock_in) !== dayKey(n) || entryMinutes(entry, n) > STALE_OPEN_HOURS * 60;
  }

  /**
   * Roll entries up per person.
   * Returns [{ user_id, user_name, days: { 'YYYY-MM-DD': { work, breaks, paid, noMealBreak } },
   *            work, breaks, paid, regular, overtime, cost, flags: [text], entries: [...] }]
   * Overtime is worked out per work week (over 40 paid hours), so a range of several weeks adds up right.
   * Cost = paid hours x the rate stamped on each entry, plus half that rate again for overtime hours.
   */
  function summarize(entries, settings, now) {
    const s = mergeSettings(settings);
    const people = new Map();
    (entries || []).forEach(e => {
      if (e.voided_at) return;
      const key = e.user_id || ('name:' + e.user_name);
      if (!people.has(key)) {
        people.set(key, { user_id: e.user_id, user_name: e.user_name, days: {}, weeks: {}, work: 0, breaks: 0, paid: 0,
          regular: 0, overtime: 0, cost: 0, flags: [], entries: [], open: 0, review: 0, missingRate: false });
      }
      const p = people.get(key);
      const mins = entryMinutes(e, now);
      const dk = dayKey(e.clock_in);
      const wk = dayKey(weekStartOf(e.clock_in, s.week_start));
      const day = p.days[dk] || (p.days[dk] = { work: 0, breaks: 0, paid: 0, segments: [] });
      const week = p.weeks[wk] || (p.weeks[wk] = { paid: 0, cost: 0 });
      if (e.entry_type === 'work') { day.work += mins; p.work += mins; day.segments.push(e); }
      else { day.breaks += mins; p.breaks += mins; }
      if (isPaid(e, s)) {
        day.paid += mins; p.paid += mins; week.paid += mins;
        const rate = e.hourly_rate == null ? null : Number(e.hourly_rate);
        if (rate == null) p.missingRate = true;
        else { const c = mins / 60 * rate; week.cost += c; p.cost += c; }
      }
      if (!e.clock_out && isStaleOpen(e, now)) p.open += 1;
      if (e.needs_review) p.review += 1;
      p.entries.push(e);
    });

    people.forEach(p => {
      Object.values(p.weeks).forEach(w => {
        const ot = Math.max(0, w.paid - OVERTIME_WEEK_MIN);
        p.overtime += ot;
        // overtime premium: half the week's average rate again for each overtime hour
        if (ot > 0 && w.paid > 0) p.cost += (w.cost / w.paid) * ot * 0.5;
      });
      p.regular = p.paid - p.overtime;

      let noBreakDays = 0;
      Object.values(p.days).forEach(day => {
        day.noMealBreak = false;
        if (day.work > LONG_SHIFT_MIN) {
          // longest gap between one work stretch ending and the next one starting
          const segs = day.segments.slice().sort((a, b) => new Date(a.clock_in) - new Date(b.clock_in));
          let longestGap = 0;
          for (let i = 1; i < segs.length; i++) {
            const prevEnd = segs[i - 1].clock_out ? new Date(segs[i - 1].clock_out) : null;
            if (prevEnd) longestGap = Math.max(longestGap, (new Date(segs[i].clock_in) - prevEnd) / 60000);
          }
          if (longestGap < MEAL_BREAK_MIN) { day.noMealBreak = true; noBreakDays += 1; }
        }
        delete day.segments;
      });
      if (p.open) p.flags.push(p.open === 1 ? 'Did not clock out' : `${p.open} punches left open`);
      if (p.review) p.flags.push(p.review === 1 ? '1 entry to review' : `${p.review} entries to review`);
      if (noBreakDays) p.flags.push(noBreakDays === 1 ? 'Over 6 hours with no 30-minute break' : `${noBreakDays} days over 6 hours with no 30-minute break`);
      if (p.overtime > 0) p.flags.push('Overtime');
      delete p.weeks;
    });

    return [...people.values()].sort((a, b) => String(a.user_name).localeCompare(String(b.user_name)));
  }

  /**
   * Roll work time up per job. Breaks are left out. Cost here is hours x rate with no overtime premium
   * (overtime belongs to the week, not to any one job).
   * Returns [{ job_id, job_label, minutes, cost, missingRate, people: { name: minutes } }]
   */
  function summarizeByJob(entries, settings, now) {
    const s = mergeSettings(settings);
    const jobs = new Map();
    (entries || []).forEach(e => {
      if (e.voided_at || e.entry_type !== 'work') return;
      const key = e.job_id || 'general';
      if (!jobs.has(key)) jobs.set(key, { job_id: e.job_id || null, job_label: e.job_id ? (e.job_label || 'Deal') : s.general_label, minutes: 0, cost: 0, missingRate: false, people: {} });
      const j = jobs.get(key);
      const mins = entryMinutes(e, now);
      j.minutes += mins;
      if (e.hourly_rate == null) j.missingRate = true; else j.cost += mins / 60 * Number(e.hourly_rate);
      j.people[e.user_name] = (j.people[e.user_name] || 0) + mins;
      if (e.job_id && e.job_label) j.job_label = e.job_label;
    });
    return [...jobs.values()].sort((a, b) => b.minutes - a.minutes);
  }

  function csvCell(v) {
    const t = v == null ? '' : String(v);
    return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
  }

  const pure = { DEFAULTS, DEFAULT_STAGE_KEYS, OVERTIME_WEEK_MIN, mergeSettings, entryMinutes, dayKey, startOfDay, addDays,
    weekStartOf, isPaid, fmtHours, fmtDuration, fmtTime, fmtDay, isStaleOpen, summarize, summarizeByJob, csvCell };

  // Node (tests) gets the pure helpers only
  if (typeof module !== 'undefined' && module.exports) { module.exports = pure; return; }

  // ---------- browser: data access ----------

  const esc = t => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  async function db() { return await waitForSupabase(); }

  // True when the database update for the time clock has not been run yet
  function isMissingTable(error) {
    const msg = (error && (error.message || '')) + ' ' + (error && (error.code || ''));
    return /42P01|PGRST205|PGRST202|does not exist|Could not find the (table|function)/i.test(msg);
  }

  async function loadSettings() {
    const supabase = await db();
    const { data } = await supabase.from('settings').select('value').eq('key', 'time_clock').maybeSingle();
    return mergeSettings(data && data.value);
  }

  function canManage() {
    const perms = (getCurrentUser() && getCurrentUser().permissions) || {};
    // anyone who can Manage Users can manage the time clock; the role toggle adds it for others
    return !!perms.can_manage_time || !!perms.can_manage_users;
  }

  // Stage ids whose deals show on the clock
  function stageIdsFor(settings, stages) {
    if (Array.isArray(settings.stages)) return settings.stages;
    return (stages || []).filter(st => DEFAULT_STAGE_KEYS.includes(st.automation_key || st.stage_id)).map(st => st.stage_id);
  }

  /**
   * Deals a person can put time on: every deal in the chosen stages plus the ones added by hand.
   * Returns [{ id, label, name, customer, invoice_number, stage }], newest first.
   * The label leads with the invoice number when the deal has an invoice.
   */
  async function loadJobs(settings) {
    const supabase = await db();
    const { data: stages } = await supabase.from('job_stages').select('*').order('sort_order');
    const stageIds = stageIdsFor(settings, stages);
    let jobs = [];
    if (stageIds.length) {
      const { data, error } = await supabase.from('jobs').select('*').in('stage', stageIds).order('created_at', { ascending: false });
      if (error) throw error;
      jobs = data || [];
    }
    const missing = (settings.extra_job_ids || []).filter(id => !jobs.some(j => j.id === id));
    if (missing.length) {
      const { data } = await supabase.from('jobs').select('*').in('id', missing);
      jobs = jobs.concat(data || []);
    }
    return await labelJobs(jobs);
  }

  // Add customer name and invoice number to deals (fetched one after the other; nested joins are unreliable here)
  async function labelJobs(jobs) {
    if (!jobs.length) return [];
    const supabase = await db();
    const custIds = [...new Set(jobs.map(j => j.customer_id).filter(Boolean))];
    const quoteIds = [...new Set(jobs.map(j => j.quote_id).filter(Boolean))];
    const invIds = [...new Set(jobs.map(j => j.invoice_id).filter(Boolean))];
    const customers = {}, invByQuote = {}, invById = {};
    if (custIds.length) {
      const { data } = await supabase.from('customers').select('id, name').in('id', custIds);
      (data || []).forEach(c => { customers[c.id] = c.name; });
    }
    if (quoteIds.length) {
      const { data } = await supabase.from('invoices').select('id, invoice_number, quote_id').in('quote_id', quoteIds);
      (data || []).forEach(i => { if (i.quote_id) invByQuote[i.quote_id] = i.invoice_number; });
    }
    if (invIds.length) {
      const { data } = await supabase.from('invoices').select('id, invoice_number').in('id', invIds);
      (data || []).forEach(i => { invById[i.id] = i.invoice_number; });
    }
    return jobs.map(j => {
      const invoice_number = invById[j.invoice_id] || invByQuote[j.quote_id] || '';
      const customer = customers[j.customer_id] || '';
      const name = j.name || customer || 'Deal';
      let label = invoice_number ? `${invoice_number} · ${name}` : name;
      if (customer && !name.toLowerCase().includes(customer.toLowerCase())) label += ` (${customer})`;
      return { id: j.id, label, name, customer, invoice_number, stage: j.stage };
    });
  }

  // Everyone who can clock in, with the stretch they are in right now (if any)
  async function loadPeople() {
    const supabase = await db();
    const { data: users, error } = await supabase.from('app_users').select('id, name').eq('is_active', true).order('name');
    if (error) throw error;
    const { data: open, error: openErr } = await supabase.from('time_entries').select('*').is('clock_out', null).is('voided_at', null);
    if (openErr) throw openErr;
    const byUser = {};
    (open || []).forEach(e => { byUser[e.user_id] = e; });
    return (users || []).map(u => ({ id: u.id, name: u.name, open: byUser[u.id] || null }));
  }

  // Has this team member been given a Time Clock PIN? (Settings > Team > Edit)
  async function hasPin(userId) {
    const supabase = await db();
    const { data } = await supabase.from('app_users').select('id, pin').eq('id', userId).maybeSingle();
    return !!(data && data.pin);
  }

  async function verifyPin(userId, pin) {
    const supabase = await db();
    const { data } = await supabase.from('app_users').select('id, name').eq('id', userId).eq('pin', pin).eq('is_active', true).maybeSingle();
    return data || null;
  }

  // Is this the PIN of someone allowed to manage the time clock? (used to leave Kiosk mode)
  async function verifyManagerPin(pin) {
    const supabase = await db();
    const { data: users } = await supabase.from('app_users').select('id, name, role_id').eq('pin', pin).eq('is_active', true);
    const roleIds = [...new Set((users || []).map(u => u.role_id).filter(Boolean))];
    if (!roleIds.length) return false;
    const { data: roles } = await supabase.from('app_roles').select('*').in('id', roleIds);
    return (roles || []).some(r => r.can_manage_time || r.can_manage_users || r.can_access_settings);
  }

  async function punch(userId, action, job, source) {
    const supabase = await db();
    const { data, error } = await supabase.rpc('time_clock_punch', {
      p_user_id: userId, p_action: action,
      p_job_id: job && job.id ? job.id : null,
      p_job_label: job && job.id ? job.label : null,
      p_source: source || 'kiosk'
    });
    if (error) throw error;
    return data;
  }

  // Entries that start inside [from, to). Pages through so long ranges are not cut off at 1,000 rows.
  async function loadEntries({ from, to, userId, jobId, includeVoided } = {}) {
    const supabase = await db();
    const all = [];
    for (let page = 0; page < 50; page++) {
      let q = supabase.from('time_entries').select('*').order('clock_in', { ascending: true }).order('id').range(page * 1000, page * 1000 + 999);
      if (!includeVoided) q = q.is('voided_at', null);
      if (from) q = q.gte('clock_in', new Date(from).toISOString());
      if (to) q = q.lt('clock_in', new Date(to).toISOString());
      if (userId) q = q.eq('user_id', userId);
      if (jobId) q = q.eq('job_id', jobId);
      const { data, error } = await q;
      if (error) throw error;
      all.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
    return all;
  }

  async function logEdit(entryId, action, reason, before, after) {
    const supabase = await db();
    const me = getCurrentUser() || {};
    const { error } = await supabase.from('time_entry_edits').insert({
      entry_id: entryId, action, reason, before: before || null, after: after || null,
      edited_by: me.id || null, edited_by_name: me.name || 'Unknown'
    });
    if (error) throw error;
  }

  /**
   * Hours on one deal, for the deal view. Shows total hours and who worked them; shows labor cost too
   * when the business tracks it and the viewer can see financials. Hides `el` when there is no time yet.
   */
  async function mountDealHours(el, jobId, opts = {}) {
    if (!el || !jobId) return;
    const section = opts.section || el;
    try {
      const [settings, entries] = await Promise.all([loadSettings(), loadEntries({ jobId })]);
      const rows = summarizeByJob(entries, settings);
      const job = rows[0];
      if (!job || !job.minutes) { section.style.display = 'none'; return; }
      const showCost = settings.track_labor_cost && hasPermission('can_view_financials');
      const people = Object.entries(job.people).sort((a, b) => b[1] - a[1]);
      el.innerHTML = `
        <div style="display:flex;gap:var(--space-xl);flex-wrap:wrap;margin-bottom:var(--space-sm);">
          <div><div class="text-muted text-sm">Hours on this deal</div><div style="font-size:1.25rem;font-weight:600;">${fmtHours(job.minutes)} h</div></div>
          ${showCost ? `<div><div class="text-muted text-sm">Labor cost${job.missingRate ? ' (some pay rates missing)' : ''}</div><div style="font-size:1.25rem;font-weight:600;">${formatCurrency(job.cost)}</div></div>` : ''}
        </div>
        <div style="font-size:0.875rem;">${people.map(([name, mins]) => `<div style="display:flex;justify-content:space-between;max-width:320px;padding:2px 0;"><span>${esc(name)}</span><span>${fmtHours(mins)} h</span></div>`).join('')}</div>`;
      section.style.display = '';
    } catch (e) {
      section.style.display = 'none';   // never let this break the deal view
    }
  }

  root.TimeClock = Object.assign({}, pure, { esc, isMissingTable, loadSettings, canManage, stageIdsFor, loadJobs, labelJobs,
    loadPeople, hasPin, verifyPin, verifyManagerPin, punch, loadEntries, logEdit, mountDealHours });
})(typeof window !== 'undefined' ? window : globalThis);
