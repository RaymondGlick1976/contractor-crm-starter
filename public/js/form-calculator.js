// Internal price calculator for booking forms.
// Staff-only: values and totals are never sent to the public form.
//
// booking_form_questions.choice_values (JSONB)
//   dropdown / radio : { "<choice text>": number, ... }
//   checkbox         : { "checked": number }   (value added when ticked; default 1)
//   text / textarea  : not used — the typed answer is read as a number
//
// booking_forms.calculator (JSONB)
//   { lines: [ { label, op: '+'|'-', item_id?, factors: [ { source: '<question id>'|'number', value? } ] } ],
//     create_quote, email_quote, quote_title }
//   item_id = Library item (items_catalog) the line becomes on the auto-created quote
//   Total = sum of lines; each line = its factors multiplied together.

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FormCalculator = factory();
})(typeof window !== 'undefined' ? window : this, function () {
  function parseNumber(v) {
    if (v === null || v === undefined || v === '') return 0;
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    const n = parseFloat(String(v).replace(/[^0-9.\-]/g, ''));
    return isFinite(n) ? n : 0;
  }

  // Numeric value of one question for a given answer
  function questionValue(q, answer) {
    if (!q) return 0;
    const vals = q.choice_values || {};
    if (q.field_type === 'dropdown' || q.field_type === 'radio') {
      if (answer === null || answer === undefined || answer === '') return 0;
      return parseNumber(vals[answer]);
    }
    if (q.field_type === 'checkbox') {
      const on = answer === true || answer === 'true' || answer === 'on';
      if (!on) return 0;
      return vals.checked === undefined || vals.checked === null || vals.checked === '' ? 1 : parseNumber(vals.checked);
    }
    return parseNumber(answer);
  }

  // Returns { total, lines: [{ label, op, parts: [{ name, value, missing }], amount }] }
  function evaluate(calculator, questions, answers) {
    const qMap = {};
    (questions || []).forEach(q => { qMap[q.id] = q; });
    answers = answers || {};
    const out = { total: 0, lines: [] };
    ((calculator && calculator.lines) || []).forEach(line => {
      const factors = line.factors || [];
      const parts = factors.map(f => {
        if (f.source === 'number') return { name: String(parseNumber(f.value)), value: parseNumber(f.value), missing: false };
        const q = qMap[f.source];
        if (!q) return { name: '(deleted question)', value: 0, missing: true };
        return { name: q.prompt, value: questionValue(q, answers[q.id]), missing: false };
      });
      const amount = parts.length ? parts.reduce((p, x) => p * x.value, 1) : 0;
      const sign = line.op === '-' ? -1 : 1;
      out.total += sign * amount;
      out.lines.push({ label: line.label || '', item_id: line.item_id || null, op: line.op === '-' ? '-' : '+', parts, amount });
    });
    out.total = Math.round(out.total * 100) / 100;
    return out;
  }

  function hasFormula(calculator) {
    return !!(calculator && Array.isArray(calculator.lines) && calculator.lines.some(l => (l.factors || []).length));
  }

  return { parseNumber, questionValue, evaluate, hasFormula };
});
