// Turn a booking form's internal price calculator into a quote.
// Called by booking-submit.js after the customer and deal exist. Never throws:
// a quote problem must not stop the lead from being saved.
//
// Each calculator line becomes one quote line: the linked Library item's name,
// description and photo (or the line label), qty 1, price = the line's amount.
// Lines that come to $0 are left off. The math is kept in the quote's internal notes.
const FormCalculator = require('../../public/js/form-calculator.js');
const utils = require('./utils');

const money = (n) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n || 0);

// Settings of the form's business (service-role client, so always scoped to the form's org)
async function readSettings(supabase, orgId, keys) {
  if (typeof utils.getBusinessSettings === 'function') return utils.getBusinessSettings(supabase, orgId, null, keys);
  const { data } = await supabase.from('settings').select('key, value').eq('org_id', orgId).in('key', keys);
  const out = {};
  keys.forEach(k => { out[k] = ((data || []).find(r => r.key === k) || {}).value || null; });
  return out;
}

async function createQuoteFromForm(supabase, { form, customerId, deal, answers, customerName }) {
  try {
    const orgId = form && form.org_id;
    if (!orgId) return null;
    const calc = form && form.calculator;
    if (!calc || calc.create_quote === false || !FormCalculator.hasFormula(calc)) return null;

    const { data: questions } = await supabase
      .from('booking_form_questions')
      .select('id, prompt, field_type, choice_values')
      .eq('org_id', orgId)
      .eq('form_id', form.id);
    const result = FormCalculator.evaluate(calc, questions || [], answers || {});
    const lines = result.lines.filter(l => Math.round(l.amount * 100) !== 0);
    if (!lines.length) return null;

    // Library items the lines point at
    const itemIds = [...new Set(lines.map(l => l.item_id).filter(Boolean))];
    const items = {};
    if (itemIds.length) {
      const { data } = await supabase.from('items_catalog').select('*').eq('org_id', orgId).in('id', itemIds);
      (data || []).forEach(i => { items[i.id] = i; });
    }

    // Quote defaults from Settings → Quotes and the default terms
    const st = await readSettings(supabase, orgId, ['quotes', 'terms_and_conditions']);
    const qset = st.quotes || {};
    const terms = { value: st.terms_and_conditions || {} };
    const taxRate = (Number.isFinite(Number(qset.default_tax_rate)) ? Number(qset.default_tax_rate) : 6.25) / 100;
    const validDays = parseInt(qset.default_valid_days) || 30;
    const deposit = Number.isFinite(Number(qset.default_deposit)) ? Number(qset.default_deposit) : 50;

    const lineRows = lines.map((l, i) => {
      const item = l.item_id ? items[l.item_id] : null;
      const amount = Math.round((l.op === '-' ? -l.amount : l.amount) * 100) / 100;
      return {
        org_id: orgId,
        unit: (item && item.unit) || 'each',
        catalog_item_id: item ? item.id : null,
        description: (item && item.name) || l.label || `Item ${i + 1}`,
        details: (item && item.description) || null,
        quantity: 1,
        unit_price: amount,
        line_total: amount,
        line_total_low: amount,
        line_total_high: amount,
        is_range_pricing: false,
        photo_url: (item && item.photo_url) || null,
        is_optional: false,
        is_taxable: item ? item.is_taxable !== false : true,
        sort_order: i,
        attribute_selections: [],
        base_price: amount
      };
    });
    const subtotal = Math.round(lineRows.reduce((s, r) => s + r.line_total, 0) * 100) / 100;
    const taxable = lineRows.filter(r => r.is_taxable).reduce((s, r) => s + r.line_total, 0);
    const taxAmount = Math.round(Math.max(0, taxable) * taxRate * 100) / 100;
    const total = Math.round((subtotal + taxAmount) * 100) / 100;

    const schedule = [{ name: 'Deposit', due_description: 'Due upon acceptance', amount_type: 'percentage', amount_value: deposit }];
    if (deposit < 100) schedule.push({ name: 'Balance', due_description: 'Due upon completion', amount_type: 'percentage', amount_value: 100 - deposit });

    const math = result.lines.map((l, i) =>
      `${l.op === '-' ? '−' : '+'} ${l.label || 'Line ' + (i + 1)}: ${l.parts.map(p => `${p.name} (${p.value})`).join(' × ') || '—'} = ${money(l.amount)}`
    ).join('\n');

    const { data: quoteNumber } = await supabase.rpc('generate_quote_number', { p_org: orgId });
    const { data: quote, error: qErr } = await supabase.from('quotes').insert([{
      org_id: orgId,
      quote_number: quoteNumber,
      access_token: require('crypto').randomUUID(),
      customer_id: customerId,
      title: calc.quote_title || form.header_title || form.name || 'Quote',
      status: 'draft',
      quote_type: 'final',
      valid_days: validDays,
      expires_at: new Date(Date.now() + validDays * 86400000).toISOString(),
      deposit_type: 'percentage',
      deposit_value: deposit,
      payment_schedule: schedule,
      terms_and_conditions: (terms && terms.value && terms.value.quote) || null,
      internal_notes: `Created automatically from the "${form.name}" booking form calculator for ${customerName || 'the customer'}.\n\n${math}\n\nCalculator total: ${money(result.total)}`,
      tax_rate: taxRate,
      subtotal, subtotal_low: subtotal, subtotal_high: subtotal,
      tax_amount: taxAmount,
      total, total_low: total, total_high: total,
      packages_enabled: false
    }]).select().single();
    if (qErr) throw qErr;

    const { error: liErr } = await supabase.from('quote_line_items').insert(lineRows.map(r => ({ ...r, quote_id: quote.id })));
    if (liErr) throw liErr;

    // Tie the quote to the lead's deal (this is what puts it in the deal's pipeline)
    await supabase.from('jobs').update({ quote_id: quote.id, estimated_value: total, updated_at: new Date().toISOString() }).eq('org_id', orgId).eq('id', deal.id);

    let emailed = false, emailError = null;
    if (calc.email_quote) {
      try {
        const { sendQuoteEmail } = require('./send-quote-email');
        const res = await sendQuoteEmail(supabase, { quoteId: quote.id }, { orgId });
        emailed = res.statusCode === 200;
        if (!emailed) emailError = res.body;
      } catch (e) { emailError = e.message; }
      if (emailError) console.error('[form-quote] quote email failed:', emailError);
    }

    return { quote, total, emailed, emailError };
  } catch (err) {
    console.error('[form-quote] could not create quote:', err);
    return { error: err.message || String(err) };
  }
}

module.exports = { createQuoteFromForm };
