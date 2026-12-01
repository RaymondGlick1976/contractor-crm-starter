// =============================================
// GOOGLE CALENDAR UPDATE EVENT (staff) — POST ?event_id=&date=&end_date=&time=&title=
// =============================================

const { requireStaff } = require('./utils');
const { gcalRequest } = require('./gcal-utils');

const headers = { 'Content-Type': 'application/json' };

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, headers, body: 'Method not allowed' };
  const auth = await requireStaff(event);
  if (auth.response) return auth.response;

  const { event_id: eventId, date, end_date: endDate, time, title } = event.queryStringParameters || {};
  if (!eventId || !date) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Missing event_id or date' }) };
  }
  try {
    const timeZone = auth.org.timezone || 'America/New_York';
    const isMultiDay = !!endDate && endDate > date;
    let patch;
    if (isMultiDay || !time) {
      // All-day event (single day with no time, or a multi-day range).
      // Google's all-day end date is exclusive, so it is the day after the last day.
      // dateTime/timeZone are nulled so a previously timed event converts cleanly.
      patch = {
        start: { date, dateTime: null, timeZone: null },
        end: { date: addDays(isMultiDay ? endDate : date, 1), dateTime: null, timeZone: null }
      };
    } else {
      const hhmm = time.substring(0, 5);
      const start = parseInt(hhmm.split(':')[0]) * 60 + parseInt(hhmm.split(':')[1]);
      const end = start + 60;
      const endTime = `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
      patch = {
        start: { dateTime: `${date}T${hhmm}:00`, timeZone, date: null },
        end: { dateTime: `${date}T${endTime}:00`, timeZone, date: null }
      };
    }
    if (title) patch.summary = title;
    await gcalRequest(auth.orgId, 'PATCH', `/calendars/primary/events/${encodeURIComponent(eventId)}`, patch);
    return { statusCode: 200, headers, body: JSON.stringify({ success: true }) };
  } catch (err) {
    console.error('GCal update event error:', err);
    return { statusCode: 200, headers, body: JSON.stringify({ success: false, error: err.message }) };
  }
};

// Add days to a YYYY-MM-DD string without timezone drift
function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().split('T')[0];
}
