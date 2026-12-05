// The Form filler's work on a page's fields: which ones it fills (visible, enabled and editable; not hidden, read-only,
// file or honeypot fields), what each is for (its autocomplete token, else its type, else its name, id, label,
// placeholder or aria-label in English, Greek, German, French, Spanish or Italian), and filling, clearing, capturing and
// replaying them so that the page's own scripts notice: values go through the browser's own setters, with the input
// and change events a person's typing makes (React, Vue, Angular and Svelte forms update their state).
// Fields inside open shadow roots and same-origin frames count too; frames of other sites are counted as skipped.
// A classic script (after utils/vendor/faker.js and utils/form-data.js): form-filler.js reads it from globalThis.__tabazingFormFields, tests import it.
(() => {
  const VALUE_TYPES = ['text', 'email', 'tel', 'url', 'password', 'number', 'range', 'date', 'time', 'datetime-local', 'month', 'week', 'color'];
  const SKIPPED_TYPES = ['hidden', 'file', 'submit', 'button', 'reset', 'image', 'search'];
  // The autocomplete tokens it fills (a field's last one that is a field name counts: "shipping postal-code").
  const AUTOCOMPLETE = new Set(['name', 'honorific-prefix', 'given-name', 'additional-name', 'family-name', 'nickname', 'username', 'new-password', 'current-password', 'one-time-code',
    'organization', 'organization-title', 'street-address', 'address-line1', 'address-line2', 'address-line3', 'address-level1', 'address-level2', 'country', 'country-name', 'postal-code',
    'cc-name', 'cc-given-name', 'cc-family-name', 'cc-number', 'cc-exp', 'cc-exp-month', 'cc-exp-year', 'cc-csc', 'cc-type', 'bday', 'bday-day', 'bday-month', 'bday-year',
    'sex', 'url', 'email', 'tel', 'tel-country-code', 'tel-national', 'tel-area-code', 'tel-local', 'tel-extension']);
  const AUTOCOMPLETE_ALIASES = { 'cc-given-name': 'given-name', 'cc-family-name': 'family-name', 'tel-area-code': 'tel-national', 'tel-local': 'tel-national', 'tel-extension': 'tel-national' };
  // What a field is for from the words around it, in order (the first that matches wins): lower case, without accents,
  // words split at -, _, . and camelCase. (^| ) and ( |$) are word edges for Greek, which \b doesn't know.
  const HINTS = [
    ['email', /email|(^| )e mail|(^| )mail( |$)|courriel|correo|posta elettronica|ηλεκτρονικ/],
    ['cc-type', /\bcc ?type\b|card ?(type|brand)|kartentyp|kartenart|type de carte|tipo de tarjeta|tipo di carta|τυπος καρτας/],
    ['cc-number', /card ?(number|num|no)\b|cc ?(number|num)\b|credit ?card|kartennummer|numero (de |della )?(la )?(carte|tarjeta|carta)|αριθμος καρτας/],
    ['cc-csc', /\b(cvc|cvv|cvn|csc|cid)\d?\b|security ?code|card ?code|prufnummer|cryptogramme|codigo de seguridad|codice di sicurezza|κωδικος ασφαλειας/],
    ['cc-exp-month', /(\bexp|expir|ablauf|scadenza|caducidad|vencimiento|ληξη).*(month|monat|mois|\bmes\b|mese|μηνας)|(^| )(cc ?)?exp ?(m|mm|month)$/],
    ['cc-exp-year', /(\bexp|expir|ablauf|scadenza|caducidad|vencimiento|ληξη).*(year|jahr|annee|\bano\b|anno|ετος)|(^| )(cc ?)?exp ?(y|yy|yyyy|year)$/],
    ['cc-exp', /expir|\bexp\b|valid (thru|until)|ablauf|gultig bis|scadenza|caducidad|vencimiento|ληξη/],
    ['cc-name', /name on (the )?card|card ?holder|card ?user ?name|\bcc ?u?name\b|card ?name|karteninhaber|titulaire|titular|intestatario|κατοχος/],
    ['iban', /\biban\b/],
    ['bic', /\bbic\b|\bswift\b|\bblz\b|bankleitzahl/],
    ['cc-issuer', /issu(er|ing) ?bank|(card|cc) ?issuer|\bissuer\b|bank ?name|name of (the )?bank|\bbank\b|kreditinstitut|\bbanque\b|\bbanco\b|\bbanca\b|τραπεζα/],
    ['ssn', /\bssn\b|social ?security|national ?(id|insurance)|\bnino\b|tax ?(id|code|number)|steuer ?(id|nummer)|sozialversicherung|rentenversicherung|securite sociale|\bnir\b|\bdni\b|\bnie\b|\bnif\b|codice fiscale|seguridad social|\bamka\b|αμκα|αριθμος ταυτοτητας/],
    ['driver-license', /driv(er|ers|ing)? ?(lic|licen[cs]e)|licen[cs]e ?(no|number)|fuhrerschein|permis de conduire|permiso de conducir|carnet de conducir|patente di guida|\bpatente\b|διπλωμα οδηγησης|αδεια οδηγησης/],
    ['birthplace', /birth ?(pl|place)|place of birth|geburtsort|lieu de naissance|lugar de nacimiento|luogo di nascita|τοπος γεννησης/],
    ['sex', /\bsex\b|\bgender\b|geschlecht|\bsexe\b|\bsexo\b|\bsesso\b|\bgenere\b|(^| )φυλο( |$)/],
    ['income', /income|salary|einkommen|\bgehalt\b|\brevenu|salaire|ingresos|salario|reddito|stipendio|εισοδημα|μισθος/],
    ['username', /user ?name|user ?id|\blogin\b|benutzername|nom d utilisateur|usuario|nome utente|ονομα χρηστη|pseudo/],
    ['organization', /company|organi[sz]ation|\bfirma\b|unternehmen|societe|entreprise|empresa|azienda|societa|εταιρ|employer/],
    ['organization-title', /job ?title|\bposition\b|\bberuf\b|\bposte\b|\bcargo\b|\bruolo\b|θεση εργασιας|occupation|profession/],
    ['honorific-prefix', /honorific|salutation|\banrede\b|civilite|tratamiento|appellativo|προσφωνηση|name ?prefix|^(\d+ )?prefix$/],
    // (a bare "title": a person's when the form asks for their name, else a heading)
    ['title', /^(\d+ )?(your )?(title|titel|titre|titolo|titulo|τιτλος)$/],
    ['postal-code', /\bzip\b|zip ?code|post ?code|postal|\bplz\b|postleitzahl|code postal|codigo postal|\bcap\b|(^| )τ ?κ( |$)|ταχυδρομικος|ταχ ?κωδ/],
    ['address-line2', /address ?(line )?2\b|addr ?2\b|apartment|\bapt\b|\bsuite\b|\bflat\b|wohnung|adresszusatz|appartement|complement|\bpiso\b|interno|οροφος|διαμερισμα/],
    ['street-address', /street|address|adresse|anschrift|strasse|direccion|\bcalle\b|indirizzo|\bvia\b|\brue\b|(^| )οδος|διευθυνση|\baddr\b/],
    ['address-level2', /\bcity\b|\btown\b|\bstadt\b|\bort\b|wohnort|\bville\b|ciudad|localidad|poblacion|citta|comune|localita|(^| )πολη|locality|suburb/],
    ['address-level1', /\bstate\b|province|region|county|bundesland|provincia|departement|regione|(^| )νομος|περιφερεια/],
    ['country', /country|\bland\b|\bpays\b|\bpais\b|paese|nazione|(^| )χωρα/],
    ['fax', /\bfax|telefax|(^| )φαξ/],
    ['tel-work', /(work|office|business|daytime) ?(tele)?phon|work ?tel\b|geschaftlich|dienstlich|telephone (professionnel|bureau)|telefono (del )?(trabajo|lavoro|ufficio)|τηλεφωνο εργασιας|customer ?service|hotline|helpline/],
    ['tel', /phone|\btel\b|telefon|telephone|telefono|mobile|\bcell|handy|portable|movil|cellulare|τηλεφων|κινητο/],
    ['bday', /birth|\bdob\b|geburt|naissance|nacimiento|nascita|γεννησ/],
    ['age', /\bage\b|\balter\b|\bedad\b|\beta\b|ηλικια/],
    ['url', /website|web ?site|homepage|\burl\b|webseite|sitio web|sito web|site web|site internet|ιστοσελιδα|ιστοτοπος/],
    ['one-time-code', /\botp\b|one ?time|verification ?code|\b2 ?fa\b|bestatigungscode|code de verification|codigo de verificacion|codice di verifica|κωδικος επαληθευσης/],
    ['new-password', /pass ?word|passwort|kennwort|mot de passe|contrasena|\bclave\b|parola d ordine|κωδικος προσβασης|συνθηματικο|\bpwd\b/],
    ['name', /full ?name|nombre completo|nome completo|nom complet|vollstandiger name|ονοματεπωνυμο|your ?name|contact ?name/],
    ['middle-initial', /middle ?(initial|init|i)( |$)|initiale du deuxieme prenom/],
    ['additional-name', /middle ?name|zweiter vorname|segundo nombre|secondo nome|deuxieme prenom|πατρωνυμο/],
    ['given-name', /first ?name|given ?name|\bfname\b|forename|vorname|prenom|\bnombre\b|\bnome\b|(^| )ονομα( |$)/],
    ['family-name', /last ?name|surname|family ?name|\blname\b|nachname|familienname|nom de famille|\bnom\b|apellido|cognome|επωνυμο/],
    ['username', /\buser\b/],
    ['name', /\bnames?\b/],
    ['subject', /subject|betreff|\bobjet\b|asunto|oggetto|(^| )θεμα/],
    ['message', /message|comment|nachricht|kommentar|anmerkung|commentaire|mensaje|comentario|messaggio|commento|μηνυμα|σχολι|\bnotes?\b|feedback|description|beschreibung/],
    ['quantity', /\bqty\b|quantity|\bmenge\b|anzahl|quantite|cantidad|quantita|ποσοτητα/],
    ['color-name', /\bcolou?r\b|\bfarbe\b|\bcouleur\b|\bcolore?\b|χρωμα/],
  ];
  // Fields made to catch bots (kept empty by people, who never see them).
  const HONEYPOT = /honey ?pot|(^| )hp( |$)|leave (this |it )?(field )?(blank|empty)|do ?n ?t fill|leer lassen|nicht ausfullen|laisser vide|dejar en blanco|lasciare vuoto|bot ?(field|trap|check)|spam ?trap|anti ?spam/;
  // An option that only asks to choose ("Select…", "-- Bitte wählen --", "Month").
  const PLACEHOLDER_OPTION = /^(-+|\.+|select|choose|please|pick|bitte|wahlen|auswahlen|choisir|selectionn|seleccion|elige|elegir|scegli|seleziona|επιλ|(month|day|year|mm|dd|yy|yyyy|monat|tag|jahr|mois|jour|annee|mes|dia|ano|mese|giorno|anno|μηνας|ημερα|ετος)$)/;
  // Words for a part of a date, in a field's name, id or placeholder.
  const DATE_PARTS = [
    ['year', /(^| )(y|yy|yyyy|year|jahr|annee|ano|anno|aaaa|jjjj|ετος|χρονος)( |$)/],
    ['month', /(^| )(m|mm|mon|month|monat|mois|mes|mese|μηνας)( |$)/],
    ['day', /(^| )(d|dd|day|tag|jour|dia|giorno|gg|jj|tt|ημερα)( |$)/],
  ];
  const MONTH_NAME = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|maerz|marz|mai|okt|dez|fev|avr|juin|juil|aout|ene|abr|ago|dic|gen|mag|giu|lug|ott|ιαν|φεβ|μαρ|απρ|μαι|ιουν|ιουλ|αυγ|σεπ|οκτ|νοε|δεκ)/;
  // Options a select of the sexes or of titles may have for a man or a woman.
  const GENDER_WORDS = {
    m: ['male', 'm', 'man', 'men', 'mann', 'mannlich', 'herr', 'homme', 'masculin', 'monsieur', 'hombre', 'masculino', 'senor', 'sr', 'maschio', 'uomo', 'signor', 'sig', 'mr', 'ανδρας', 'αρρεν', 'κυριος', 'κος'],
    f: ['female', 'f', 'w', 'woman', 'women', 'frau', 'weiblich', 'femme', 'feminin', 'madame', 'mme', 'mlle', 'mujer', 'femenino', 'senora', 'sra', 'srta', 'femmina', 'donna', 'signora', 'sig ra', 'mrs', 'ms', 'miss', 'γυναικα', 'θηλυ', 'κυρια', 'κα'],
  };

  /** Text as the hints read it: lower case, no accents, words apart ("billingFirst_name" -> "billing first name", "02frstname" -> "02 frstname"). */
  const normalize = (text) => String(text ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/(\d)(\p{L})/gu, '$1 $2').toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const viewOf = (element) => element.ownerDocument.defaultView || window;
  const inputType = (element) => (element.localName === 'input' ? String(element.type || 'text').toLowerCase() : element.localName);
  const CONTROLS = 'input, select, textarea, button';
  const UNREAD = new Set(['script', 'style', 'template', 'noscript', 'br', 'hr']);
  // (where the text before a field stops being its label: the form's edges, or a table row's)
  const LABEL_EDGES = new Set(['form', 'fieldset', 'table', 'tbody', 'thead', 'tr', 'ul', 'ol', 'body', 'html']);
  const flat = (text) => String(text).replace(/\s+/g, ' ').trim();

  // The field's own labels: its <label>s and aria-labelledby.
  function explicitLabel(element) {
    const parts = [];
    for (const label of element.labels || []) parts.push(label.textContent);
    const root = element.getRootNode();
    for (const id of (element.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean)) {
      const labelling = root.getElementById ? root.getElementById(id) : null;
      if (labelling) parts.push(labelling.textContent);
    }
    return flat(parts.join(' ')).slice(0, 200);
  }
  const hasOwnLabel = (control) => !!(explicitLabel(control) || control.getAttribute('aria-label') || control.getAttribute('placeholder'));
  /**
   * The short text just before the field: in its parent, else in its grandparent… (a grid's or a table's cell before the
   * field's), passing fields with no label of their own (the other parts of a date), never into another field's.
   */
  function textBefore(element) {
    let node = element;
    for (let depth = 0; depth < 4; depth++) {
      for (let sibling = node.previousSibling; sibling; sibling = sibling.previousSibling) {
        if (sibling.nodeType === 3) { const text = flat(sibling.textContent); if (text) return text.length <= 80 ? text : ''; continue; }
        if (sibling.nodeType !== 1 || UNREAD.has(sibling.localName)) continue;
        if (sibling.matches(CONTROLS)) { if (sibling.type === 'hidden' || !hasOwnLabel(sibling)) continue; return ''; }
        if (sibling.localName === 'label' && sibling.htmlFor && sibling.htmlFor !== element.id) return '';
        if (sibling.querySelector(CONTROLS)) return '';
        const text = flat(sibling.textContent);
        if (text) return text.length <= 80 ? text : '';
      }
      node = node.parentElement;
      if (!node || LABEL_EDGES.has(node.localName)) break;
    }
    return '';
  }
  /** The field's label: its <label>s, aria-labelledby, else the short text just before it. */
  const labelOf = (element) => explicitLabel(element) || textBefore(element).slice(0, 200);
  /** What a saved set knows a field by. */
  function describe(element) {
    return {
      name: element.getAttribute('name') || '', id: element.id || '', autocomplete: (element.getAttribute('autocomplete') || '').trim().toLowerCase(),
      label: labelOf(element) || element.getAttribute('aria-label') || element.getAttribute('placeholder') || '', type: inputType(element),
    };
  }
  function autocompleteKind(element) {
    const tokens = (element.getAttribute('autocomplete') || '').trim().toLowerCase().split(/\s+/);
    for (let i = tokens.length - 1; i >= 0; i--) if (AUTOCOMPLETE.has(tokens[i])) return AUTOCOMPLETE_ALIASES[tokens[i]] || tokens[i];
    return '';
  }
  // What the words about the field say it is for: its name and id, then its labels, its aria-label and title, its placeholder, the text before it.
  function hintKind(element) {
    const sources = [`${element.getAttribute('name') || ''} ${element.id || ''}`, explicitLabel(element), `${element.getAttribute('aria-label') || ''} ${element.getAttribute('title') || ''}`, element.getAttribute('placeholder') || '', textBefore(element)];
    for (const source of sources) {
      const text = normalize(source);
      if (!text) continue;
      for (const [kind, hint] of HINTS) if (hint.test(text)) return kind;
    }
    return '';
  }
  const PERSON_NAMES = ['given-name', 'family-name', 'name', 'additional-name', 'middle-initial'];
  // Whether the field's form (else page) asks for a person's name in another field.
  function asksForName(element) {
    const scope = element.form || element.closest('form') || element.getRootNode();
    return [...scope.querySelectorAll('input, select, textarea')].some((other) => other !== element && PERSON_NAMES.includes(autocompleteKind(other) || hintKind(other)));
  }
  /** Which part of a date a field is ('day', 'month', 'year'), from a select's options, else its name, id or placeholder; '' when it doesn't tell. */
  function datePart(element) {
    if (element.localName === 'select') {
      const real = [...element.options].filter((option) => !isPlaceholderOption(option));
      const numbers = (list) => (list.length && list.every((text) => /^\d+$/.test(text)) ? list.map(Number) : null);
      const texts = real.map((option) => normalize(option.text));
      const values = numbers(texts) || numbers(real.map((option) => option.value.trim()));
      if (real.length >= 10 && real.length <= 12 && texts.filter((text) => MONTH_NAME.test(text)).length >= real.length - 1) return 'month';
      if (values) {
        const low = Math.min(...values), high = Math.max(...values);
        if (low >= 1900 && high <= 2200) return 'year';
        if (low >= 0 && high <= 12 && real.length >= 10 && real.length <= 13) return 'month';
        if (low >= 0 && high >= 28 && high <= 31 && real.length >= 28) return 'day';
      }
    }
    const words = normalize(`${element.getAttribute('name') || ''} ${element.id || ''} ${element.getAttribute('placeholder') || ''}`);
    const parts = DATE_PARTS.filter(([, pattern]) => pattern.test(words)).map(([part]) => part);
    return parts.length === 1 ? parts[0] : '';
  }
  /**
   * What a field is for: an autocomplete token ('given-name', 'postal-code', 'cc-number'…) or one of the filler's own
   * ('middle-initial', 'ssn', 'driver-license', 'tel-work', 'fax', 'cc-issuer'…), else 'checkbox', 'radio', 'message' (a
   * text area), 'choice' (a select), or its type ('number', 'date'…) or 'text' when nothing tells.
   */
  function classify(element) {
    const type = inputType(element);
    if (type === 'checkbox' || type === 'radio') return type;
    const automatic = autocompleteKind(element);
    if (automatic) return automatic;
    if (type === 'password') return 'new-password';
    if (type === 'email') return 'email';
    if (type === 'url') return 'url';
    let hinted = hintKind(element);
    if (hinted === 'title') hinted = asksForName(element) ? 'honorific-prefix' : 'subject';
    if (type === 'tel') return /^(tel|fax)/.test(hinted) ? hinted : 'tel';
    if (type === 'color' || type === 'range') return type;
    if (['date', 'month'].includes(type)) return hinted === 'bday' || hinted === 'cc-exp' ? hinted : type;
    if (['time', 'datetime-local', 'week'].includes(type)) return type;
    // (a birthday or an expiry date in parts: a day, month or year select or box)
    if (hinted === 'bday' || hinted === 'cc-exp') { const part = datePart(element); if (part && !(hinted === 'cc-exp' && part === 'day')) hinted = `${hinted}-${part}`; }
    if (type === 'number') return ['age', 'quantity', 'postal-code', 'income', 'cc-number', 'cc-csc', 'cc-exp-month', 'cc-exp-year', 'bday-day', 'bday-month', 'bday-year', 'one-time-code', 'tel', 'tel-work', 'fax'].includes(hinted) ? hinted : 'number';
    if (hinted === 'new-password') return 'text'; // (a visible text field about a password: a hint, not the password)
    // (a box the words call a country wants its name, unless it is too short for one; a list matches either)
    if (hinted === 'country' && type !== 'select' && !(element.maxLength > 0 && element.maxLength <= 3)) return 'country-name';
    if (hinted) return hinted;
    return type === 'textarea' ? 'message' : type === 'select' ? 'choice' : 'text';
  }
  /** The field's rules, as form-data.js keeps to them. */
  function constraintsOf(element) {
    const attribute = (name) => element.getAttribute(name) ?? '';
    const type = inputType(element);
    return {
      type: VALUE_TYPES.includes(type) ? (type === 'password' ? 'text' : type) : 'text', min: attribute('min'), max: attribute('max'), step: attribute('step'),
      pattern: attribute('pattern'), minLength: attribute('minlength'), maxLength: attribute('maxlength'), placeholder: attribute('placeholder'),
      required: !!element.required, multiline: element.localName === 'textarea',
    };
  }

  // ---------------------------------------------------------------- which fields
  /** Whether a person can see the element: not display:none, invisible, see-through, tiny or pushed off the page. */
  function isShown(element) {
    if (element.closest('[aria-hidden="true"], [inert]')) return false;
    const view = viewOf(element);
    if (typeof element.checkVisibility === 'function') {
      if (!element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    } else {
      for (let node = element; node && node.nodeType === 1; node = node.parentElement) if (view.getComputedStyle(node).display === 'none') return false;
      const style = view.getComputedStyle(element);
      if (style.visibility === 'hidden' || style.visibility === 'collapse' || style.opacity === '0') return false;
    }
    const box = element.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) return false;
    return box.right + view.scrollX > 0 && box.bottom + view.scrollY > 0;
  }
  const isHoneypot = (element) => HONEYPOT.test(normalize([element.getAttribute('name'), element.id, typeof element.className === 'string' ? element.className : '', element.getAttribute('aria-label'), element.getAttribute('placeholder'), labelOf(element)].join(' ')));
  /** Why the filler leaves this field alone ('type', 'disabled', 'readonly', 'hidden', 'honeypot'), else ''. */
  function skipReason(element) {
    const type = inputType(element);
    if (SKIPPED_TYPES.includes(type) || !['input', 'select', 'textarea'].includes(element.localName)) return 'type';
    if (element.disabled || element.matches(':disabled')) return 'disabled';
    if (element.readOnly) return 'readonly';
    if (isHoneypot(element)) return 'honeypot';
    // (a checkbox or radio button drawn by the page and hidden behind its label is filled when the label shows)
    if (!isShown(element) && !((type === 'checkbox' || type === 'radio') && [...(element.labels || [])].some(isShown))) return 'hidden';
    return '';
  }
  const parentOf = (node) => node.parentNode || node.host || null; // (across shadow roots)
  const containsDeep = (container, node) => { for (let at = node; at; at = parentOf(at)) if (at === container) return true; return false; };
  /**
   * The page's form fields in order, those in open shadow roots and same-origin frames too (`within`: only those of that
   * form or element); `skippedFrames`: the shown frames of other sites, which can't be reached.
   */
  function collect(document, { within = null } = {}) {
    const fields = [];
    let skippedFrames = 0;
    const walk = (scope) => {
      for (const element of scope.querySelectorAll('*')) {
        if (element.matches('input, select, textarea')) { if (!within || containsDeep(within, element) || (element.form && element.form === within)) fields.push(element); } else if (element.localName === 'iframe' || element.localName === 'frame') {
          let inner = null;
          try { inner = element.contentDocument; } catch {}
          if (inner && inner.documentElement) { if (!within || containsDeep(within, element)) walk(inner); } else if (!within && isShown(element) && !/^(about:|javascript:|data:)/i.test(element.getAttribute('src') || 'about:')) skippedFrames++;
        }
        if (element.shadowRoot) walk(element.shadowRoot);
      }
    };
    walk(document);
    return { fields, skippedFrames };
  }
  /** The forms worth choosing between: those with fields to fill (open shadow roots' too), in order. */
  function formsOf(document) {
    const forms = [];
    const walk = (scope) => {
      for (const element of scope.querySelectorAll('*')) {
        if (element.localName === 'form') forms.push(element);
        if (element.shadowRoot) walk(element.shadowRoot);
      }
    };
    walk(document);
    const fillable = collect(document).fields.filter((field) => !skipReason(field));
    return forms.filter((form) => fillable.some((field) => field.form === form || containsDeep(form, field)));
  }

  // ---------------------------------------------------------------- setting values as typing does
  function nativeSetter(element, property) {
    for (let prototype = Object.getPrototypeOf(element); prototype; prototype = Object.getPrototypeOf(prototype)) {
      const descriptor = Object.getOwnPropertyDescriptor(prototype, property);
      if (descriptor && descriptor.set) return descriptor.set;
    }
    return null;
  }
  function focusing(element, change) {
    const view = viewOf(element);
    try { element.focus({ preventScroll: true }); } catch {}
    change();
    try { element.blur(); } catch {}
    return view;
  }
  // Sets a value with the element's own (prototype's) setter, not one a framework put on it (React's value tracker), so it
  // sees a change, then fires what typing fires.
  function setValue(element, value) {
    focusing(element, () => {
      const view = viewOf(element);
      const setter = nativeSetter(element, 'value');
      if (setter) setter.call(element, value); else element.value = value;
      const InputEventType = view.InputEvent || view.Event;
      element.dispatchEvent(new InputEventType('input', { bubbles: true, composed: true, inputType: 'insertReplacementText', data: value }));
      element.dispatchEvent(new view.Event('change', { bubbles: true }));
    });
  }
  /** Ticks or unticks a checkbox or radio button with a click, as a person would (frameworks listen to it); a click the page stops: set directly. */
  function setChecked(element, checked) {
    if (element.checked === checked) return;
    element.click();
    if (element.checked === checked) return;
    const view = viewOf(element);
    nativeSetter(element, 'checked').call(element, checked);
    element.dispatchEvent(new view.Event('input', { bubbles: true, composed: true }));
    element.dispatchEvent(new view.Event('change', { bubbles: true }));
  }
  function setSelected(element, values) {
    focusing(element, () => {
      const view = viewOf(element);
      if (element.multiple) for (const option of element.options) option.selected = values.includes(option.value);
      else {
        const index = [...element.options].findIndex((option) => option.value === values[0]);
        nativeSetter(element, 'selectedIndex').call(element, index);
      }
      element.dispatchEvent(new view.Event('input', { bubbles: true, composed: true }));
      element.dispatchEvent(new view.Event('change', { bubbles: true }));
    });
  }
  const isPlaceholderOption = (option) => option.value === '' || (option.index === 0 && PLACEHOLDER_OPTION.test(normalize(option.text)));

  // ---------------------------------------------------------------- filling
  // The values a select's options may say for this kind of field ('7', '07' and 'July' for a month…).
  function wantedOptions(kind, value, someone) {
    const out = [value];
    if (kind === 'country' || kind === 'country-name') out.push(someone.country, someone.countryName);
    if (kind === 'address-level1') out.push(someone.regionCode);
    if (kind === 'sex' || kind === 'honorific-prefix') out.push(...GENDER_WORDS[someone.gender]);
    if (/month|day$/.test(kind) && /^\d+$/.test(value)) out.push(String(Number(value)));
    if (/year$/.test(kind)) out.push(value.slice(-2));
    return out.filter(Boolean).map((text) => normalize(text));
  }
  // The option that says one of the wanted values: the same words, else the same without spaces ("Master Card"), else
  // one that starts with it ("Visa (Preferred)"); for a month or a day, else the one at its place in a list of 12 or 31.
  function chooseOption(real, wanted, kind) {
    const says = (option, test) => [option.value, option.text].some((text) => test(normalize(text)));
    const exact = real.find((option) => says(option, (text) => wanted.includes(text)));
    if (exact) return exact;
    const compact = (text) => text.replace(/ /g, '');
    const words = wanted.filter((text) => text.length >= 3 && !/^\d+$/.test(text));
    const close = real.find((option) => says(option, (text) => text && (words.some((word) => compact(text) === compact(word) || text.startsWith(word + ' ')))));
    if (close) return close;
    const number = Number(wanted[0]);
    if (/month$/.test(kind) && real.length === 12 && number >= 1 && number <= 12) return real[number - 1];
    if (/day$/.test(kind) && real.length === 31 && number >= 1 && number <= 31) return real[number - 1];
    return null;
  }
  /**
   * Fills the fields (collect's) with `generator`'s data for one made-up person; `invalid`: values that break each field's
   * rules where some can (required ones left empty, unticked or unchosen; the password confirmation different). Returns
   * the elements changed.
   */
  function fill(fields, generator, { invalid = false } = {}) {
    const someone = generator.person();
    const { random } = generator;
    const filled = [];
    const groups = new Map(); // radio buttons by form and name
    let password = null;
    const brandOf = (option) => generator.cardBrand(option.text) || generator.cardBrand(option.value);
    // (a card type to choose from: a card of a brand it has, so the type, number and security code agree)
    const typeSelect = fields.find((element) => element.localName === 'select' && !skipReason(element) && classify(element) === 'cc-type');
    if (typeSelect) {
      const brands = [...new Set([...typeSelect.options].filter((option) => !isPlaceholderOption(option)).map(brandOf).filter(Boolean))];
      if (brands.length && !brands.includes(generator.cardBrand(someone.card.brand))) someone.card = generator.card(random.pick(brands));
    }
    for (const element of fields) {
      if (skipReason(element)) continue;
      const kind = classify(element);
      if (kind === 'radio') {
        const key = element.name ? `${element.name}` : element;
        const owner = element.form || element.getRootNode();
        if (!groups.has(owner)) groups.set(owner, new Map());
        const group = groups.get(owner);
        if (!group.has(key)) group.set(key, []);
        group.get(key).push(element);
        continue;
      }
      if (kind === 'checkbox') {
        setChecked(element, invalid ? !element.required && random.chance(0.5) : element.required || random.chance(0.5));
        filled.push(element);
        continue;
      }
      if (element.localName === 'select') {
        const options = [...element.options].filter((option) => !option.disabled && !(option.parentElement && option.parentElement.disabled));
        const real = options.filter((option) => !isPlaceholderOption(option));
        if (invalid && element.required) {
          const empty = options.find(isPlaceholderOption);
          if (empty) { setSelected(element, [empty.value]); filled.push(element); continue; }
        }
        if (!real.length) continue;
        let chosen = null;
        if (kind === 'cc-type') {
          const brand = generator.cardBrand(someone.card.brand);
          chosen = real.find((option) => brandOf(option) === brand) || null;
        } else if (kind !== 'choice') {
          const wanted = wantedOptions(kind, generator.value(kind, { type: 'text' }, someone) || '', someone);
          chosen = chooseOption(real, wanted, kind);
        }
        const values = element.multiple ? [...new Set([random.pick(real), random.pick(real)])].map((option) => option.value) : [(chosen || random.pick(real)).value];
        setSelected(element, values);
        filled.push(element);
        continue;
      }
      const constraints = constraintsOf(element);
      let value;
      if (kind === 'new-password' || kind === 'current-password') {
        // (its confirmation gets the same; with invalid values, the first is too weak and the confirmation another one)
        if (password === null) { value = invalid ? generator.invalid(kind, constraints, someone) : generator.value(kind, constraints, someone); password = value; } else value = invalid ? generator.value(kind, constraints, someone) : password;
      } else {
        value = invalid ? generator.invalid(kind, constraints, someone) : null;
        if (value === null) value = generator.value(kind, constraints, someone);
      }
      if (value === null) continue;
      setValue(element, value);
      filled.push(element);
    }
    for (const group of groups.values()) {
      for (const radios of group.values()) {
        const required = radios.some((radio) => radio.required);
        if (invalid && required) { for (const radio of radios) if (radio.checked) setChecked(radio, false); filled.push(radios[0]); continue; }
        const chosen = random.pick(radios);
        setChecked(chosen, true);
        filled.push(chosen);
      }
    }
    return filled;
  }
  /** Empties the fields (unticks, chooses the select's empty option or its first). Returns the elements changed. */
  function clear(fields) {
    const cleared = [];
    for (const element of fields) {
      if (skipReason(element)) continue;
      const type = inputType(element);
      if (type === 'checkbox' || type === 'radio') { if (element.checked) { setChecked(element, false); cleared.push(element); } continue; }
      if (element.localName === 'select') {
        const empty = [...element.options].find(isPlaceholderOption) || element.options[0];
        if (element.multiple ? [...element.options].some((option) => option.selected) : empty && element.value !== empty.value) { setSelected(element, element.multiple ? [] : [empty.value]); cleared.push(element); }
        continue;
      }
      if (element.value !== '') { setValue(element, ''); cleared.push(element); }
    }
    return cleared;
  }

  // ---------------------------------------------------------------- saved sets
  /**
   * The fields' values as a set keeps them: [{ name, id, autocomplete, label, type, value | checked | values }], checkboxes
   * with their value, a radio group by its chosen button; passwords only with `passwords`. Empty fields are left out.
   */
  function capture(fields, { passwords = false, maxFields = 200, maxValue = 5000 } = {}) {
    const out = [];
    for (const element of fields) {
      if (out.length >= maxFields) break;
      if (skipReason(element)) continue;
      const described = describe(element);
      const type = described.type;
      if (type === 'password' && !passwords) continue;
      if (type === 'checkbox') out.push({ ...described, value: element.value, checked: element.checked });
      else if (type === 'radio') { if (element.checked) out.push({ ...described, value: element.value, checked: true }); } else if (element.localName === 'select' && element.multiple) {
        const values = [...element.selectedOptions].map((option) => option.value.slice(0, maxValue));
        if (values.length) out.push({ ...described, values });
      } else if (element.value !== '') out.push({ ...described, value: element.value.slice(0, maxValue) });
    }
    return out;
  }
  const category = (type) => (type === 'checkbox' || type === 'radio' ? type : type === 'select' ? 'select' : 'value');
  // How well a field matches a saved one: its name 4, id 3, autocomplete 2, label 1 (0: not that field).
  function matchScore(element, saved) {
    const own = describe(element);
    if (category(own.type) !== category(saved.type)) return 0;
    if ((own.type === 'checkbox' || own.type === 'radio') && typeof saved.value === 'string' && element.value !== saved.value) return 0;
    let score = 0;
    if (saved.name && own.name === saved.name) score += 4;
    if (saved.id && own.id === saved.id) score += 3;
    if (saved.autocomplete && own.autocomplete === saved.autocomplete) score += 2;
    if (saved.label && normalize(own.label) === normalize(saved.label)) score += 1;
    return score;
  }
  /**
   * Puts a saved set's values back on the fields, each on the field that matches it best (by name, id, autocomplete and
   * label, so a page drawn again, with new ids, still matches), each field used once. Returns { filled, missing }.
   */
  function apply(fields, saved) {
    const candidates = fields.filter((element) => !skipReason(element));
    const used = new Set();
    const filled = [];
    let missing = 0;
    for (const entry of saved) {
      let best = null, bestScore = 0;
      for (const element of candidates) {
        if (used.has(element)) continue;
        const score = matchScore(element, entry);
        if (score > bestScore) { best = element; bestScore = score; }
      }
      if (!best) { missing++; continue; }
      used.add(best);
      const type = inputType(best);
      if (type === 'checkbox' || type === 'radio') setChecked(best, entry.checked !== false);
      else if (best.localName === 'select') setSelected(best, Array.isArray(entry.values) ? entry.values : [String(entry.value ?? '')]);
      else setValue(best, String(entry.value ?? ''));
      filled.push(best);
    }
    return { filled, missing };
  }

  globalThis.__tabazingFormFields = Object.freeze({
    normalize, labelOf, describe, classify, constraintsOf, isShown, isHoneypot, skipReason, collect, formsOf, setValue, setChecked, setSelected, fill, clear, capture, apply, matchScore,
  });
})();
