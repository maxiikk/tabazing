// The Accessibility check's look at form fields asking about the person using the page (WCAG 1.3.5 Identify Input Purpose):
// a field for their name, email, phone, address, birthday, card or sign-in needs the autocomplete token saying so, so that
// browsers fill it in and assistive technology can show it with familiar icons. What a field asks for is guessed from its
// type, name, id, label and placeholder. A token that isn't valid is axe-core's (autocomplete-valid).
(() => {
  const checks = globalThis.__tabazingAccessibilityChecks, common = checks.common;
  const { detail } = common;
  const FOUND_MAX = 100;
  // [token, what its name, id, label or placeholder says] (first match wins: the specific ones go first)
  const PURPOSES = [
    ['cc-number', /card.?(number|no)|cc.?num|credit.?card|kartennummer|numero.?(de.?)?(carte|tarjeta)|αριθμός κάρτας|номер карты/i],
    ['given-name', /first.?name|given.?name|fname|vorname|pr[eé]nom|nombre(?!.*apellido)|όνομα(?!.*χρήστη)|имя(?!.*польз)|prenume/i],
    ['family-name', /last.?name|family.?name|surname|lname|nachname|nom.?de.?famille|apellido|cognome|επώνυμο|фамилия|nume.?de.?familie/i],
    ['email', /e-?mail|courriel|correo|ηλεκτρονικό ταχυδρομείο|почта|דוא"ל|البريد/i],
    ['tel', /phone|mobile|\btel(ephone)?\b|handy|telefon|t[eé]l[eé]phone|tel[eé]fono|τηλέφωνο|телефон|טלפון|هاتف/i],
    ['postal-code', /zip|postal.?code|post.?code|postcode|plz|code.?postal|c[oó]digo.?postal|\bcap\b|τ\.?κ\.?|ταχυδρομικός κώδικας|индекс|cod.?poștal/i],
    ['address-level2', /\bcity\b|town|stadt|ville|ciudad|citt[aà]|πόλη|город|oraș/i],
    ['country-name', /country|\bland\b|pays|pa[ií]s|paese|χώρα|страна|țară/i],
    ['street-address', /street|address|adresse|direcci[oó]n|indirizzo|διεύθυνση|адрес|כתובת|عنوان|adres/i],
    ['bday', /birth|bday|dob\b|geburt|naissance|nacimiento|nascita|γέννησης|рождения/i],
    ['organization', /company|organi[sz]ation|firma|empresa|azienda|εταιρεία|компания/i],
    ['username', /user.?name|login|benutzer|utilisateur|usuario|utente|όνομα χρήστη|логин/i],
    ['name', /\bname\b|full.?name|your.?name|nom\b|nombre|nome|όνομα|имя|שם|الاسم|nume/i],
  ];
  const BY_TYPE = { email: 'email', tel: 'tel', password: 'current-password' };
  const SKIPPED_TYPES = /^(hidden|search|button|submit|reset|image|checkbox|radio|range|color|file|date|time|week|month|number|url)$/;

  const rules = {
    'autocomplete-missing': { impact: 'moderate', criteria: ['1.3.5'], techniques: ['H98'] },
  };

  /** What a field asks for, as an autocomplete token, guessed; null when it seems to be about something else. */
  function purposeOf(field) {
    if (field.localName === 'input' && BY_TYPE[field.type]) return BY_TYPE[field.type];
    const words = [field.name, field.id, field.getAttribute('placeholder'), field.getAttribute('aria-label'), field.labels ? [...field.labels].map(common.textOf).join(' ') : ''].filter(Boolean).join(' ');
    if (!words || /search|query|captcha|coupon|promo|voucher|verification|security.?code|cvc|cvv|otp|one.?time|message|comment|subject/i.test(words)) return null;
    const match = PURPOSES.find(([, pattern]) => pattern.test(words));
    return match ? match[0] : null;
  }
  /** Whether the field's autocomplete says what it's for (a token, not just on or off). */
  function hasToken(field) {
    const tokens = (field.getAttribute('autocomplete') || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    return tokens.length > 0 && !(tokens.length === 1 && /^(on|off)$/.test(tokens[0]));
  }

  async function run(context) {
    const findings = [], checked = [];
    for (const field of document.querySelectorAll('input, select, textarea')) {
      if (context.own(field) || field.disabled || field.readOnly || (field.localName === 'input' && SKIPPED_TYPES.test(field.type)) || !context.shown(field)) continue;
      const token = purposeOf(field);
      if (!token) continue;
      if (!checked.length) checked.push('autocomplete-missing');
      if (hasToken(field)) continue;
      if (findings.length >= FOUND_MAX) { context.notes.push(detail('noteFindingsCapped', { count: FOUND_MAX })); break; }
      findings.push({ rule: 'autocomplete-missing', element: field, outcome: 'fail', details: [detail('detailAutocomplete', { token })] });
    }
    return { findings, checked };
  }

  common.register('forms', { rules, run, purposeOf, hasToken });
})();
