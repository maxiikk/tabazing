// The Form filler's fake data, without a page: a seedable generator (the same seed and locale give the same data) of
// people, addresses, phone numbers, cards, dates, numbers and text, in the formats of seven locales, which keeps to a
// field's constraints (min, max, step, pattern, minlength, maxlength), and the invalid values that test a form's checks.
// Everything is made up: emails are at example.com/.org/.net, US numbers are in 555-01xx, UK ones in 07700 900xxx, and
// the cards are the payment providers' test numbers.
// A classic script: form-filler.js (in pages) reads it from globalThis.__tabazingFormData, tests import it for that.
(() => {
  const DAY = 86_400_000;
  const UK_LETTERS = 'ABDEFGHJLNPQRSTUWXYZ';
  const SYMBOLS = '!#$%&*?@';
  // Test card numbers the payment providers publish (each passes the Luhn check, none can be charged).
  const TEST_CARDS = Object.freeze([
    { brand: 'Visa', number: '4242424242424242', csc: 3 },
    { brand: 'Visa', number: '4111111111111111', csc: 3 },
    { brand: 'Mastercard', number: '5555555555554444', csc: 3 },
    { brand: 'Mastercard', number: '2223003122003222', csc: 3 },
    { brand: 'American Express', number: '378282246310005', csc: 4 },
    { brand: 'Discover', number: '6011111111111117', csc: 3 },
  ]);
  // Per locale: names (given ones by gender; a family name is one for both, or [his, hers]), streets and how an address
  // is written, cities [name, region, postcode, area code], phone numbers, the country, companies, job titles, dates
  // as people write them, and sentences for messages. In templates # is a digit, % a digit but 0, @ a capital letter.
  const LOCALES = Object.freeze({
    'en-US': {
      given: { m: ['James', 'Michael', 'Robert', 'David', 'William', 'Daniel', 'Ethan', 'Noah'], f: ['Mary', 'Jennifer', 'Linda', 'Emily', 'Sarah', 'Olivia', 'Ava', 'Grace'] },
      family: ['Smith', 'Johnson', 'Williams', 'Brown', 'Jones', 'Garcia', 'Miller', 'Davis', 'Wilson', 'Anderson', 'Taylor', 'Moore'],
      streets: ['Maple Street', 'Oak Avenue', 'Pine Street', 'Cedar Lane', 'Elm Street', 'Washington Avenue', 'Lake Drive', 'Park Avenue'],
      address: '{number} {street}', line2: 'Apt {small}',
      cities: [['New York', 'NY', '100##', '212'], ['Los Angeles', 'CA', '900##', '213'], ['Chicago', 'IL', '606##', '312'], ['Houston', 'TX', '770##', '713'],
        ['Seattle', 'WA', '981##', '206'], ['Boston', 'MA', '021##', '617'], ['Denver', 'CO', '802##', '303'], ['Austin', 'TX', '787##', '512']],
      phone: '({area}) 555-01##', country: ['US', 'United States', '+1'], date: 'MM/DD/YYYY',
      companies: ['Northwind Traders', 'Bluebird Analytics', 'Riverside Media', 'Summit Health Partners', 'Brightline Software'],
      titles: ['Product Manager', 'Software Engineer', 'Marketing Director', 'Account Executive', 'Designer'],
      sentences: ['Please leave the package at the front desk.', 'I would like to know more about your plans for small teams.', 'The order arrived on time and everything works well.',
        'Could you call me back tomorrow morning?', 'We are planning an event for about forty people in June.', 'Thanks for the quick reply, that solves it.'],
    },
    'en-GB': {
      given: { m: ['Oliver', 'George', 'Harry', 'Jack', 'Thomas', 'Charlie', 'Arthur', 'Alfie'], f: ['Amelia', 'Olivia', 'Isla', 'Emily', 'Sophie', 'Grace', 'Poppy', 'Freya'] },
      family: ['Smith', 'Jones', 'Taylor', 'Brown', 'Williams', 'Wilson', 'Evans', 'Thomas', 'Roberts', 'Walker', 'Wright', 'Hughes'],
      streets: ['High Street', 'Station Road', 'Church Lane', 'Victoria Road', 'Mill Lane', 'Park Road', 'The Crescent', 'Queens Road'],
      address: '{number} {street}', line2: 'Flat {small}',
      cities: [['London', 'Greater London', 'E% #@@'], ['Manchester', 'Greater Manchester', 'M% #@@'], ['Birmingham', 'West Midlands', 'B% #@@'], ['Leeds', 'West Yorkshire', 'LS% #@@'],
        ['Bristol', 'Bristol', 'BS% #@@'], ['Edinburgh', 'Scotland', 'EH% #@@'], ['Cardiff', 'Wales', 'CF% #@@'], ['Oxford', 'Oxfordshire', 'OX% #@@']],
      phone: '07700 900###', country: ['GB', 'United Kingdom', '+44'], date: 'DD/MM/YYYY',
      companies: ['Thames Valley Consulting', 'Kingfisher Design Ltd', 'Northern Lights Media', 'Albion Logistics', 'Hartley & Sons'],
      titles: ['Project Manager', 'Software Developer', 'Head of Marketing', 'Accountant', 'Office Manager'],
      sentences: ['Please leave the parcel with a neighbour if I am out.', 'I would like to book a table for four on Saturday evening.', 'The delivery was quick and the item is exactly as described.',
        'Could you ring me back after lunch?', 'We are organising a workshop for about twenty people in spring.', 'Many thanks for sorting this out so quickly.'],
    },
    'el-GR': {
      given: { m: ['Γιώργος', 'Νίκος', 'Δημήτρης', 'Κώστας', 'Γιάννης', 'Παναγιώτης', 'Αλέξανδρος', 'Χρήστος'], f: ['Μαρία', 'Ελένη', 'Κατερίνα', 'Σοφία', 'Αναστασία', 'Δέσποινα', 'Χριστίνα', 'Ιωάννα'] },
      family: [['Παπαδόπουλος', 'Παπαδοπούλου'], ['Παπαδάκης', 'Παπαδάκη'], 'Οικονόμου', 'Γεωργίου', 'Νικολάου', 'Βασιλείου', ['Καραγιάννης', 'Καραγιάννη'],
        'Αθανασίου', ['Μαυρίδης', 'Μαυρίδου'], 'Ιωάννου', ['Αντωνίου', 'Αντωνίου'], ['Δημητρίου', 'Δημητρίου']],
      streets: ['Ερμού', 'Πανεπιστημίου', 'Σταδίου', 'Αθηνάς', 'Τσιμισκή', 'Εγνατίας', 'Κηφισίας', 'Αγίου Νικολάου'],
      address: '{street} {number}', line2: '{small}ος όροφος',
      cities: [['Αθήνα', 'Αττική', '10% ##'], ['Θεσσαλονίκη', 'Κεντρική Μακεδονία', '54% ##'], ['Πάτρα', 'Δυτική Ελλάδα', '26% ##'], ['Ηράκλειο', 'Κρήτη', '71% ##'],
        ['Λάρισα', 'Θεσσαλία', '41% ##'], ['Βόλος', 'Θεσσαλία', '38% ##'], ['Ιωάννινα', 'Ήπειρος', '45% ##'], ['Χανιά', 'Κρήτη', '73% ##']],
      phone: '69# ### ####', country: ['GR', 'Ελλάδα', '+30'], date: 'DD/MM/YYYY',
      companies: ['Αιγαίο Λογισμικό Α.Ε.', 'Ολύμπια Εμπορική Ο.Ε.', 'Ελαιώνας Τροφίμων Α.Ε.', 'Ποσειδών Ναυτιλιακή Ε.Π.Ε.', 'Ακρόπολις Σύμβουλοι'],
      titles: ['Υπεύθυνος Έργου', 'Προγραμματιστής', 'Διευθυντής Πωλήσεων', 'Λογίστρια', 'Γραφίστας'],
      sentences: ['Παρακαλώ αφήστε το δέμα στη ρεσεψιόν.', 'Θα ήθελα περισσότερες πληροφορίες για τα πακέτα σας.', 'Η παραγγελία έφτασε στην ώρα της και όλα λειτουργούν σωστά.',
        'Μπορείτε να με καλέσετε αύριο το πρωί;', 'Οργανώνουμε μια εκδήλωση για περίπου σαράντα άτομα τον Ιούνιο.', 'Ευχαριστώ για τη γρήγορη απάντηση.'],
    },
    'de-DE': {
      given: { m: ['Lukas', 'Maximilian', 'Jonas', 'Felix', 'Paul', 'Leon', 'Finn', 'Elias'], f: ['Anna', 'Sophie', 'Marie', 'Lena', 'Hannah', 'Emilia', 'Mia', 'Clara'] },
      family: ['Müller', 'Schmidt', 'Schneider', 'Fischer', 'Weber', 'Meyer', 'Wagner', 'Becker', 'Schulz', 'Hoffmann', 'Koch', 'Richter'],
      streets: ['Hauptstraße', 'Bahnhofstraße', 'Gartenstraße', 'Schillerstraße', 'Goethestraße', 'Lindenweg', 'Kirchplatz', 'Bergstraße'],
      address: '{street} {number}', line2: 'Wohnung {small}',
      cities: [['Berlin', 'Berlin', '10###'], ['Hamburg', 'Hamburg', '20###'], ['München', 'Bayern', '80###'], ['Köln', 'Nordrhein-Westfalen', '50###'],
        ['Frankfurt am Main', 'Hessen', '60###'], ['Stuttgart', 'Baden-Württemberg', '70###'], ['Leipzig', 'Sachsen', '04###'], ['Dresden', 'Sachsen', '01###']],
      phone: '015% #######', country: ['DE', 'Deutschland', '+49'], date: 'DD.MM.YYYY',
      companies: ['Müller & Partner GmbH', 'Nordlicht AG', 'Sonnenweg Logistik GmbH', 'Alpenblick Software KG', 'Rheinwerk Beratung'],
      titles: ['Projektleiterin', 'Softwareentwickler', 'Vertriebsleiter', 'Buchhalterin', 'Grafikdesigner'],
      sentences: ['Bitte das Paket beim Nachbarn abgeben, falls ich nicht da bin.', 'Ich hätte gern mehr Informationen zu Ihren Tarifen.', 'Die Bestellung kam pünktlich an und alles funktioniert.',
        'Können Sie mich morgen Vormittag zurückrufen?', 'Wir planen eine Veranstaltung für etwa vierzig Personen im Juni.', 'Vielen Dank für die schnelle Antwort.'],
    },
    'fr-FR': {
      given: { m: ['Lucas', 'Hugo', 'Louis', 'Gabriel', 'Arthur', 'Jules', 'Raphaël', 'Léo'], f: ['Emma', 'Louise', 'Chloé', 'Léa', 'Camille', 'Manon', 'Inès', 'Jade'] },
      family: ['Martin', 'Bernard', 'Dubois', 'Thomas', 'Robert', 'Richard', 'Petit', 'Durand', 'Leroy', 'Moreau', 'Lefèvre', 'Garnier'],
      streets: ['rue de la Paix', 'avenue Victor Hugo', 'boulevard Saint-Michel', 'rue des Lilas', 'place de la République', 'rue du Moulin', 'allée des Tilleuls', 'rue Pasteur'],
      address: '{number} {street}', line2: 'Appartement {small}',
      cities: [['Paris', 'Île-de-France', '7500%'], ['Lyon', 'Auvergne-Rhône-Alpes', '6900%'], ['Marseille', 'Provence-Alpes-Côte d’Azur', '1300%'], ['Toulouse', 'Occitanie', '3100%'],
        ['Nice', 'Provence-Alpes-Côte d’Azur', '0600%'], ['Nantes', 'Pays de la Loire', '4400%'], ['Bordeaux', 'Nouvelle-Aquitaine', '3300%'], ['Lille', 'Hauts-de-France', '5900%']],
      phone: '06 ## ## ## ##', country: ['FR', 'France', '+33'], date: 'DD/MM/YYYY',
      companies: ['Lumière & Fils SARL', 'Atelier Provence SAS', 'Horizon Conseil', 'Les Jardins de Loire', 'Bleu Marine Technologies'],
      titles: ['Chef de projet', 'Développeuse', 'Directeur commercial', 'Comptable', 'Graphiste'],
      sentences: ['Merci de déposer le colis à l’accueil.', 'Je souhaiterais en savoir plus sur vos offres.', 'La commande est arrivée à temps et tout fonctionne bien.',
        'Pourriez-vous me rappeler demain matin ?', 'Nous organisons un événement pour une quarantaine de personnes en juin.', 'Merci pour votre réponse rapide.'],
    },
    'es-ES': {
      given: { m: ['Hugo', 'Martín', 'Lucas', 'Mateo', 'Pablo', 'Alejandro', 'Daniel', 'Leo'], f: ['Lucía', 'Sofía', 'Martina', 'María', 'Paula', 'Julia', 'Valeria', 'Carmen'] },
      family: ['García', 'Rodríguez', 'González', 'Fernández', 'López', 'Martínez', 'Sánchez', 'Pérez', 'Gómez', 'Ruiz', 'Díaz', 'Moreno'],
      twoFamilyNames: true,
      streets: ['Calle Mayor', 'Gran Vía', 'Calle de Alcalá', 'Avenida de la Constitución', 'Calle del Sol', 'Paseo de Gracia', 'Calle Real', 'Plaza de España'],
      address: '{street}, {number}', line2: 'Piso {small}',
      cities: [['Madrid', 'Madrid', '280##'], ['Barcelona', 'Cataluña', '080##'], ['Valencia', 'Comunidad Valenciana', '460##'], ['Sevilla', 'Andalucía', '410##'],
        ['Zaragoza', 'Aragón', '500##'], ['Málaga', 'Andalucía', '290##'], ['Bilbao', 'País Vasco', '480##'], ['Granada', 'Andalucía', '180##']],
      phone: '6## ### ###', country: ['ES', 'España', '+34'], date: 'DD/MM/YYYY',
      companies: ['Soluciones Iberia S.L.', 'Mediterránea Digital S.A.', 'Olivares del Sur', 'Grupo Atlántico', 'Talleres Navarro S.L.'],
      titles: ['Jefa de proyecto', 'Desarrollador', 'Director comercial', 'Contable', 'Diseñadora gráfica'],
      sentences: ['Por favor, dejen el paquete en recepción.', 'Me gustaría recibir más información sobre sus tarifas.', 'El pedido llegó a tiempo y todo funciona bien.',
        '¿Podrían llamarme mañana por la mañana?', 'Estamos organizando un evento para unas cuarenta personas en junio.', 'Gracias por la respuesta tan rápida.'],
    },
    'it-IT': {
      given: { m: ['Leonardo', 'Francesco', 'Alessandro', 'Lorenzo', 'Mattia', 'Andrea', 'Tommaso', 'Riccardo'], f: ['Sofia', 'Giulia', 'Aurora', 'Alice', 'Ginevra', 'Emma', 'Beatrice', 'Chiara'] },
      family: ['Rossi', 'Russo', 'Ferrari', 'Esposito', 'Bianchi', 'Romano', 'Colombo', 'Ricci', 'Marino', 'Greco', 'Bruno', 'Gallo'],
      streets: ['Via Roma', 'Via Garibaldi', 'Corso Italia', 'Via Mazzini', 'Piazza del Duomo', 'Via Dante', 'Viale dei Mille', 'Via Verdi'],
      address: '{street}, {number}', line2: 'Interno {small}',
      cities: [['Roma', 'Lazio', '001##'], ['Milano', 'Lombardia', '201##'], ['Napoli', 'Campania', '801##'], ['Torino', 'Piemonte', '101##'],
        ['Firenze', 'Toscana', '501##'], ['Bologna', 'Emilia-Romagna', '401##'], ['Venezia', 'Veneto', '301##'], ['Palermo', 'Sicilia', '901##']],
      phone: '3## ### ####', country: ['IT', 'Italia', '+39'], date: 'DD/MM/YYYY',
      companies: ['Officine Rossi S.r.l.', 'Tecnologie Adriatiche S.p.A.', 'Studio Bianchi & Associati', 'Terre di Toscana', 'Vela Blu Consulting'],
      titles: ['Responsabile di progetto', 'Sviluppatrice', 'Direttore commerciale', 'Contabile', 'Grafico'],
      sentences: ['Per favore, lasciate il pacco in portineria.', 'Vorrei ricevere maggiori informazioni sulle vostre offerte.', 'L’ordine è arrivato in tempo e tutto funziona bene.',
        'Potreste richiamarmi domani mattina?', 'Stiamo organizzando un evento per circa quaranta persone a giugno.', 'Grazie per la risposta veloce.'],
    },
  });
  const LOCALE_IDS = Object.freeze(Object.keys(LOCALES));

  /** The locale of the data for a language tag ('de-AT' -> 'de-DE', 'en' -> 'en-US', 'en-IE' -> 'en-GB'); en-US for others. */
  function localeFor(language) {
    const tag = String(language || '').trim().replace(/_/g, '-').toLowerCase();
    const exact = LOCALE_IDS.find((id) => id.toLowerCase() === tag);
    if (exact) return exact;
    const [base, region] = tag.split('-');
    if (base === 'en') return ['gb', 'ie', 'uk'].includes(region) ? 'en-GB' : 'en-US';
    return LOCALE_IDS.find((id) => id.split('-')[0] === base) || 'en-US';
  }

  // ---------------------------------------------------------------- randomness
  /** A number from a seed (a number, or any text: hashed), the same each time. */
  function seedNumber(seed) {
    if (Number.isInteger(seed)) return seed >>> 0;
    let hash = 2166136261;
    for (const character of String(seed ?? '')) { hash ^= character.codePointAt(0); hash = Math.imul(hash, 16777619); }
    return hash >>> 0;
  }
  // mulberry32: small, fast and good enough for test data.
  function randomFrom(seed) {
    let state = seedNumber(seed);
    const next = () => {
      state = (state + 0x6D2B79F5) >>> 0;
      let value = state;
      value = Math.imul(value ^ (value >>> 15), value | 1);
      value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
    const int = (min, max) => min + Math.floor(next() * (max - min + 1));
    const pick = (list) => list[int(0, list.length - 1)];
    const chance = (probability) => next() < probability;
    return { next, int, pick, chance };
  }

  // ---------------------------------------------------------------- text helpers
  const GREEK = { α: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', θ: 'th', ι: 'i', κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'x', ο: 'o', π: 'p', ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', φ: 'f', χ: 'ch', ψ: 'ps', ω: 'o' };
  /** Text in plain Latin letters, as an email address or a user name would have it ('Γιώργος Müller' -> 'giorgos muller'). */
  function latin(text) {
    const plain = String(text).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ß/g, 'ss').replace(/ου/g, 'ou').replace(/[αβγδεζηθικλμνξοπρσςτυφχψω]/g, (letter) => GREEK[letter]);
    return plain.replace(/[^a-z0-9 ]+/g, '');
  }
  const slug = (text) => latin(text).trim().replace(/\s+/g, '-');
  const fillTemplate = (random, template) => template.replace(/[#%@]/g, (symbol) => (symbol === '#' ? String(random.int(0, 9)) : symbol === '%' ? String(random.int(1, 9)) : random.pick(UK_LETTERS)));
  const pad = (number, length = 2) => String(number).padStart(length, '0');
  const decimalsOf = (number) => { const match = /(?:\.(\d+))?(?:e([+-]\d+))?$/i.exec(String(number)); return Math.max(0, (match[1] ? match[1].length : 0) - (match[2] ? Number(match[2]) : 0)); };

  /** Whether a card number passes the Luhn check (spaces and dashes left out). */
  function luhnValid(number) {
    const digits = String(number).replace(/[\s-]/g, '');
    if (!/^\d{12,19}$/.test(digits)) return false;
    let sum = 0;
    for (let i = 0; i < digits.length; i++) {
      let digit = Number(digits[digits.length - 1 - i]);
      if (i % 2) { digit *= 2; if (digit > 9) digit -= 9; }
      sum += digit;
    }
    return sum % 10 === 0;
  }

  // ---------------------------------------------------------------- pattern
  /** Whether `text` is all that `pattern` (an HTML pattern attribute) matches; null when the pattern isn't valid. */
  function matchesPattern(pattern, text) {
    for (const flags of ['v', 'u']) {
      try { return new RegExp('^(?:' + pattern + ')$', flags).test(text); } catch {}
    }
    return null;
  }
  const RANGES = { digit: [[48, 57]], word: [[65, 90], [97, 122], [48, 57]], letter: [[65, 90], [97, 122]], upper: [[65, 90]], lower: [[97, 122]], space: [[32, 32]] };
  const ESCAPES = { d: RANGES.digit, w: RANGES.word, s: RANGES.space, D: RANGES.letter, W: [[45, 45]], S: RANGES.letter };
  const CONTROL = { n: '\n', t: '\t', r: '\r', f: '\f', v: '\v', 0: '\0' };
  // A pattern as a tree: { alternatives: [[{ kind: 'text' | 'set' | 'group', ..., min, max }]] }. Throws on what it can't read.
  function parsePattern(pattern) {
    const characters = Array.from(pattern);
    let index = 0;
    const peek = () => characters[index];
    const property = () => {
      if (peek() !== '{') return 'L';
      const end = characters.indexOf('}', index);
      const name = characters.slice(index + 1, end).join('');
      index = end + 1;
      return name;
    };
    const propertyRanges = (name) => (/^(N|Nd|Number|Decimal_Number)$/.test(name) ? RANGES.digit : /^(Lu|Uppercase_Letter)$/.test(name) ? RANGES.upper : /^(Ll|Lowercase_Letter)$/.test(name) ? RANGES.lower : RANGES.letter);
    // one escaped thing, after the backslash: { ranges } or { text }
    const escape = () => {
      const character = characters[index++];
      if (character === undefined) throw new Error('trailing backslash');
      if (ESCAPES[character]) return { ranges: ESCAPES[character] };
      if (character === 'p' || character === 'P') { const name = property(); return { ranges: character === 'p' ? propertyRanges(name) : [[45, 45]] }; }
      if (character === 'b' || character === 'B') return { text: '' };
      if (character in CONTROL) return { text: CONTROL[character] };
      if (character === 'u' && peek() === '{') { const end = characters.indexOf('}', index); const code = parseInt(characters.slice(index + 1, end).join(''), 16); index = end + 1; return { text: String.fromCodePoint(code) }; }
      if (character === 'u' || character === 'x') { const length = character === 'u' ? 4 : 2; const code = parseInt(characters.slice(index, index + length).join(''), 16); index += length; return { text: String.fromCodePoint(code) }; }
      return { text: character };
    };
    const set = () => {
      const negated = peek() === '^';
      if (negated) index++;
      const ranges = [];
      let first = true;
      while (index < characters.length && (peek() !== ']' || first)) {
        first = false;
        let character = characters[index++];
        let from;
        if (character === '\\') { const escaped = escape(); if (escaped.ranges) { ranges.push(...escaped.ranges); continue; } from = escaped.text.codePointAt(0); } else if (character === '[') { continue; } else from = character.codePointAt(0);
        if (peek() === '-' && characters[index + 1] !== undefined && characters[index + 1] !== ']') {
          index++;
          character = characters[index++];
          const to = character === '\\' ? escape().text.codePointAt(0) : character.codePointAt(0);
          ranges.push([from, Math.max(from, to)]);
        } else ranges.push([from, from]);
      }
      if (peek() !== ']') throw new Error('unclosed set');
      index++;
      return { kind: 'set', ranges, negated };
    };
    const quantify = (item) => {
      let min = 1, max = 1;
      const character = peek();
      if (character === '?') { min = 0; max = 1; index++; } else if (character === '*') { min = 0; max = 4; index++; } else if (character === '+') { min = 1; max = 5; index++; } else if (character === '{') {
        const match = /^\{(\d+)(,(\d*))?\}/.exec(characters.slice(index).join(''));
        if (match) {
          min = Number(match[1]);
          max = match[2] ? (match[3] ? Number(match[3]) : min + 4) : min;
          index += Array.from(match[0]).length;
        }
      }
      if (peek() === '?' && (min !== 1 || max !== 1)) index++;
      return { ...item, min, max };
    };
    const alternatives = () => {
      const options = [[]];
      while (index < characters.length) {
        const character = characters[index++];
        if (character === ')') { index--; break; }
        if (character === '|') { options.push([]); continue; }
        let item;
        if (character === '^' || character === '$') continue;
        if (character === '(') {
          let skip = false;
          if (peek() === '?') {
            index++;
            const next = characters[index++];
            if (next === '=' || next === '!') skip = true;
            else if (next === '<' && (peek() === '=' || peek() === '!')) { index++; skip = true; } else if (next === '<') { while (index < characters.length && characters[index] !== '>') index++; index++; }
          }
          const inner = alternatives();
          if (peek() !== ')') throw new Error('unclosed group');
          index++;
          item = skip ? { kind: 'text', text: '' } : { kind: 'group', alternatives: inner };
        } else if (character === '[') item = set();
        else if (character === '\\') { const escaped = escape(); item = escaped.ranges ? { kind: 'set', ranges: escaped.ranges, negated: false } : { kind: 'text', text: escaped.text }; } else if (character === '.') item = { kind: 'set', ranges: RANGES.word, negated: false };
        else item = { kind: 'text', text: character };
        options[options.length - 1].push(quantify(item));
      }
      return options;
    };
    const tree = alternatives();
    if (index < characters.length) throw new Error('unbalanced');
    return tree;
  }
  const PRINTABLE = [[48, 57], [65, 90], [97, 122], [45, 45], [95, 95]];
  function fromRanges(random, ranges) {
    const sizes = ranges.map(([from, to]) => to - from + 1);
    let at = random.int(0, sizes.reduce((total, size) => total + size, 0) - 1);
    for (let i = 0; i < ranges.length; i++) { if (at < sizes[i]) return String.fromCodePoint(ranges[i][0] + at); at -= sizes[i]; }
    return '';
  }
  function writePattern(random, options) {
    return random.pick(options).map((item) => {
      let out = '';
      const times = random.int(item.min, item.max);
      for (let i = 0; i < times; i++) {
        if (item.kind === 'text') out += item.text;
        else if (item.kind === 'group') out += writePattern(random, item.alternatives);
        else if (!item.negated) out += fromRanges(random, item.ranges);
        else {
          const inside = (code) => item.ranges.some(([from, to]) => code >= from && code <= to);
          const allowed = PRINTABLE.flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, offset) => from + offset)).filter((code) => !inside(code));
          out += allowed.length ? String.fromCodePoint(random.pick(allowed)) : '';
        }
      }
      return out;
    }).join('');
  }
  /** A text `pattern` matches (and within the lengths), else null (a pattern it can't read, or no luck in 40 tries). */
  function fromPattern(random, pattern, { minLength = 0, maxLength = Infinity } = {}) {
    let tree;
    try { tree = parsePattern(pattern); } catch { return null; }
    for (let attempt = 0; attempt < 40; attempt++) {
      const text = writePattern(random, tree);
      if (text.length >= minLength && text.length <= maxLength && matchesPattern(pattern, text)) return text;
    }
    return null;
  }

  // ---------------------------------------------------------------- numbers, dates and times
  // A value within [low, high] on the step from base (step 'any': two decimals), else null when none is.
  function stepValue(random, { low, high, step, base }) {
    if (!(high >= low)) return null;
    if (step === 'any') return Math.round((low + random.next() * (high - low)) * 100) / 100;
    const decimals = Math.max(decimalsOf(step), decimalsOf(base));
    const first = Math.ceil((low - base) / step - 1e-9), last = Math.floor((high - base) / step + 1e-9);
    if (last < first) return null;
    return Number((base + random.int(first, last) * step).toFixed(decimals));
  }
  const number = (value) => (value === '' || value === null || value === undefined ? NaN : Number(value));
  const stepOf = (step, fallback) => (String(step).toLowerCase() === 'any' ? 'any' : number(step) > 0 ? number(step) : fallback);
  const formatNumber = (value, step) => (step === 'any' ? String(value) : String(Number(value.toFixed(Math.max(decimalsOf(step), decimalsOf(value))))));
  // Whether a number field takes this value: within its min and max, and on its step.
  function allowsNumber(value, { min, max, step }) {
    const low = number(min), high = number(max), by = stepOf(step, 1);
    if ((Number.isFinite(low) && value < low) || (Number.isFinite(high) && value > high) || !Number.isFinite(value)) return false;
    if (by === 'any') return true;
    const steps = (value - (Number.isFinite(low) ? low : 0)) / by;
    return Math.abs(steps - Math.round(steps)) < 1e-9;
  }

  // Monday of ISO week 1 of a year, in days since 1970-01-01.
  const weekOneMonday = (year) => { const fourth = Date.UTC(year, 0, 4) / DAY; return fourth - ((new Date(fourth * DAY).getUTCDay() + 6) % 7); };
  // The kinds of date and time fields, each as a number of steps' units: days, months, weeks (Mondays), seconds.
  const TIME_TYPES = {
    date: {
      read: (text) => (/^\d{4,}-\d\d-\d\d$/.test(text) ? Date.parse(text + 'T00:00:00Z') / DAY : NaN),
      write: (units) => new Date(units * DAY).toISOString().slice(0, 10), step: 1, scale: 1,
    },
    month: {
      read: (text) => { const match = /^(\d{4,})-(\d\d)$/.exec(text); return match ? (Number(match[1]) - 1970) * 12 + Number(match[2]) - 1 : NaN; },
      write: (units) => `${1970 + Math.floor(units / 12)}-${pad((((units % 12) + 12) % 12) + 1)}`, step: 1, scale: 1,
    },
    week: {
      read: (text) => { const match = /^(\d{4,})-W(\d\d)$/.exec(text); return match ? (weekOneMonday(Number(match[1])) + (Number(match[2]) - 1) * 7 - 4) / 7 : NaN; },
      write: (units) => {
        const monday = units * 7 + 4, thursday = new Date((monday + 3) * DAY), year = thursday.getUTCFullYear();
        return `${year}-W${pad(Math.floor((monday - weekOneMonday(year)) / 7) + 1)}`;
      },
      step: 1, scale: 1,
    },
    time: {
      read: (text) => { const match = /^(\d\d):(\d\d)(?::(\d\d)(?:\.\d+)?)?$/.exec(text); return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] || 0) : NaN; },
      write: (units, step) => { const seconds = ((Math.round(units) % 86400) + 86400) % 86400; const out = `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}`; return step % 60 || seconds % 60 ? `${out}:${pad(seconds % 60)}` : out; },
      step: 60, scale: 1,
    },
    'datetime-local': {
      read: (text) => (/^\d{4,}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?$/.test(text) ? Date.parse(text + 'Z') / 1000 : NaN),
      write: (units, step) => { const iso = new Date(Math.round(units) * 1000).toISOString(); return step % 60 || Math.round(units) % 60 ? iso.slice(0, 19) : iso.slice(0, 16); },
      step: 60, scale: 1,
    },
  };
  const isTimeType = (type) => Object.prototype.hasOwnProperty.call(TIME_TYPES, type);

  // ---------------------------------------------------------------- the generator
  /**
   * A generator of fake data: the same `seed` and `locale` give the same data (`now`: the day dates count from).
   * `person()` is one made-up person, consistent with themselves (their email is made of their name, their postcode
   * belongs to their city); `value(kind, constraints, person)` a field's value; `invalid(kind, constraints, person)` one
   * that breaks it, or null when no value can.
   */
  function createGenerator({ seed = Date.now(), locale = 'en-US', now = Date.now() } = {}) {
    const random = randomFrom(seed);
    const id = LOCALES[locale] ? locale : localeFor(locale);
    const data = LOCALES[id];
    const today = Math.floor(now / DAY);
    const nowDate = new Date(now);

    function password(minLength = 0, maxLength = Infinity) {
      const length = Math.min(Math.max(14, minLength), maxLength);
      if (length < 4) return Array.from({ length }, () => random.int(0, 9)).join('');
      const pools = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', SYMBOLS];
      const characters = pools.map((pool) => random.pick(pool));
      while (characters.length < length) characters.push(random.pick(random.chance(0.7) ? pools[random.int(0, 1)] : pools[random.int(2, 3)]));
      for (let i = characters.length - 1; i > 0; i--) { const j = random.int(0, i); [characters[i], characters[j]] = [characters[j], characters[i]]; }
      return characters.join('');
    }
    function person() {
      const gender = random.chance(0.5) ? 'm' : 'f';
      const given = random.pick(data.given[gender]);
      const familyOf = () => { const family = random.pick(data.family); return Array.isArray(family) ? family[gender === 'm' ? 0 : 1] : family; };
      let family = familyOf();
      if (data.twoFamilyNames) { let second = familyOf(); while (second === family) second = familyOf(); family += ' ' + second; }
      const [city, region, postcodeTemplate, area] = random.pick(data.cities);
      const street = data.address.replace('{number}', String(random.int(1, 180))).replace('{street}', random.pick(data.streets));
      const company = random.pick(data.companies);
      const handle = `${latin(given).replace(/\s+/g, '')}.${latin(family).split(' ')[0]}`;
      const suffix = random.chance(0.5) ? String(random.int(1, 99)) : '';
      const birthday = today - random.int(18 * 365 + 5, 80 * 365);
      const card = random.pick(TEST_CARDS);
      const expiry = new Date(Date.UTC(nowDate.getUTCFullYear() + random.int(1, 5), random.int(0, 11), 1));
      return {
        gender, given, family, name: `${given} ${family}`, middle: random.pick(data.given[gender].filter((name) => name !== given)),
        email: `${handle}${suffix}@${random.pick(['example.com', 'example.org', 'example.net'])}`,
        username: `${handle.replace('.', random.pick(['.', '_', '']))}${suffix || random.int(1, 99)}`,
        password: password(),
        phone: fillTemplate(random, data.phone.replace('{area}', area || '')),
        street, line2: data.line2.replace('{small}', String(random.int(1, 9))), city, region, postcode: fillTemplate(random, postcodeTemplate),
        country: data.country[0], countryName: data.country[1], countryCode: data.country[2],
        company, title: random.pick(data.titles), website: `https://www.${slug(company).replace(/-(s-?r-?l|s-?p-?a|gmbh|ag|kg|sas|sarl|ltd|inc|s-?l|s-?a|a-?e|o-?e|e-?p-?e)$/, '').slice(0, 40)}.example`,
        birthday: TIME_TYPES.date.write(birthday),
        card: { brand: card.brand, number: card.number, csc: Array.from({ length: card.csc }, () => random.int(0, 9)).join(''), month: expiry.getUTCMonth() + 1, year: expiry.getUTCFullYear() },
        otp: String(random.int(100000, 999999)),
      };
    }
    const sentence = () => random.pick(data.sentences);
    const words = (count) => sentence().replace(/[.?!;¿¡]/g, '').split(/\s+/).slice(0, count).join(' ');
    // A date as written in `format` ('DD/MM/YYYY', 'MM-DD-YY', 'JJJJ-MM-TT'…), from the placeholder, else the locale's.
    function writeDate(isoDate, format) {
      const [year, month, day] = isoDate.split('-');
      const tokens = /^([a-zα-ω]+)([./ -])([a-zα-ω]+)\2([a-zα-ω]+)$/i.exec((format || '').trim());
      const pattern = tokens ? [tokens[1], tokens[3], tokens[4]] : null;
      const write = (token) => {
        const letter = token[0].toLowerCase();
        if (/[yjaε]/.test(letter)) return token.length <= 2 ? year.slice(-2) : year;
        if (/[mμ]/.test(letter)) return month;
        return day;
      };
      if (pattern && pattern.every((token) => /^([yjaε]{2,4}|[mμ]{1,2}|[dtgjhη]{1,2})$/i.test(token))) return pattern.map(write).join(tokens[2]);
      return data.date.replace('YYYY', year).replace('MM', month).replace('DD', day);
    }
    // A number field's value; default ranges by what it is for.
    function numberValue(kind, constraints) {
      const step = stepOf(constraints.step, 1);
      const defaults = { age: [18, 80], quantity: [1, 5], 'bday-day': [1, 28], 'bday-month': [1, 12], 'cc-exp-month': [1, 12], 'postal-code': [10000, 99999] }[kind] || (constraints.type === 'range' ? [0, 100] : [1, 100]);
      const min = number(constraints.min), max = number(constraints.max);
      let low = Number.isFinite(min) ? min : defaults[0], high = Number.isFinite(max) ? max : defaults[1];
      if (Number.isFinite(min) && !Number.isFinite(max)) high = Math.max(min, defaults[1] >= min ? defaults[1] : min + 100);
      if (Number.isFinite(max) && !Number.isFinite(min)) low = Math.min(max, defaults[0] <= max ? defaults[0] : max - 100);
      if (!Number.isFinite(min) && !Number.isFinite(max) && kind === 'bday-year') { low = nowDate.getUTCFullYear() - 80; high = nowDate.getUTCFullYear() - 18; }
      if (!Number.isFinite(min) && !Number.isFinite(max) && kind === 'cc-exp-year') { low = nowDate.getUTCFullYear() + 1; high = low + 4; }
      const base = Number.isFinite(min) ? min : 0;
      const value = stepValue(random, { low, high, step, base });
      return value === null ? null : formatNumber(value, step);
    }
    // A date or time field's value within its min and max, on its step.
    function timeValue(kind, constraints) {
      const type = TIME_TYPES[constraints.type];
      const min = type.read(constraints.min || ''), max = type.read(constraints.max || '');
      const unitsOfDay = (day) => (constraints.type === 'date' ? day : constraints.type === 'month' ? type.read(TIME_TYPES.date.write(day).slice(0, 7)) : constraints.type === 'week' ? Math.floor((day - 4) / 7) : constraints.type === 'time' ? 0 : day * 86400);
      let low, high;
      if (constraints.type === 'time') { low = 8 * 3600; high = 18 * 3600; } else if (kind === 'bday') { low = unitsOfDay(today - 80 * 365); high = unitsOfDay(today - 18 * 365 - 5); } else if (kind === 'cc-exp') { low = unitsOfDay(today + 31); high = unitsOfDay(today + 5 * 365); } else { low = unitsOfDay(today - 365); high = unitsOfDay(today + 365); }
      // (the usual range where the field allows it, else the field's own, else as wide as usual from its one end)
      const span = high - low;
      if (Number.isFinite(min) && Number.isFinite(max)) { low = Math.max(low, min); high = Math.min(high, max); if (low > high) { low = min; high = max; } } else if (Number.isFinite(min)) { if (high < min) { low = min; high = min + span; } else low = Math.max(low, min); } else if (Number.isFinite(max)) { if (low > max) { high = max; low = max - span; } else high = Math.min(high, max); }
      const step = stepOf(constraints.step, type.step);
      const value = stepValue(random, { low, high, step: step === 'any' ? 1 : step, base: Number.isFinite(min) ? min : 0 });
      if (value === null) return null;
      return type.write(value, step === 'any' ? 1 : step);
    }
    // Fits a text to the field's pattern and lengths: the value itself when it does, else one from the pattern, else cut or lengthened.
    function fit(value, constraints) {
      const minLength = number(constraints.minLength) > 0 ? number(constraints.minLength) : 0;
      const maxLength = number(constraints.maxLength) >= 0 ? number(constraints.maxLength) : Infinity;
      if (constraints.pattern && matchesPattern(constraints.pattern, value) === false) {
        const made = fromPattern(random, constraints.pattern, { minLength, maxLength });
        if (made !== null) return made;
      }
      let out = value;
      if (out.length > maxLength) out = Array.from(out).slice(0, maxLength).join('').trim();
      while (out.length < minLength) out += (out ? ' ' : '') + sentence();
      if (out.length > maxLength) out = Array.from(out).slice(0, maxLength).join('');
      return out;
    }

    /**
     * The value of a field of this `kind` (an autocomplete token, or what form-fields.js found it is for), within
     * `constraints` ({ type, min, max, step, pattern, minLength, maxLength, placeholder }). A string, or null when none fits.
     */
    function value(kind, constraints = {}, someone = person()) {
      const type = constraints.type || 'text';
      if (type === 'color') return '#' + Array.from({ length: 3 }, () => pad(random.int(0, 255).toString(16))).join('');
      if (isTimeType(type)) {
        if (kind === 'cc-exp' && type === 'month') return timeValue(kind, constraints) && `${someone.card.year}-${pad(someone.card.month)}`;
        if (kind === 'bday' && type === 'date' && !constraints.min && !constraints.max) return someone.birthday;
        return timeValue(kind, constraints);
      }
      const maxLength = number(constraints.maxLength);
      const [year, month, day] = someone.birthday.split('-');
      let out;
      switch (kind) {
        case 'given-name': out = someone.given; break;
        case 'family-name': out = someone.family; break;
        case 'additional-name': out = someone.middle; break;
        case 'name': case 'cc-name': out = someone.name; break;
        case 'nickname': out = someone.given; break;
        case 'email': out = someone.email; break;
        case 'username': out = someone.username; break;
        case 'new-password': case 'current-password': return password(number(constraints.minLength) || 0, maxLength >= 0 ? maxLength : Infinity);
        case 'tel': case 'tel-national': out = someone.phone; break;
        case 'tel-country-code': out = someone.countryCode; break;
        case 'organization': out = someone.company; break;
        case 'organization-title': out = someone.title; break;
        case 'street-address': out = constraints.multiline ? `${someone.street}\n${someone.line2}` : someone.street; break;
        case 'address-line1': out = someone.street; break;
        case 'address-line2': case 'address-line3': out = someone.line2; break;
        case 'address-level2': out = someone.city; break;
        case 'address-level1': out = someone.region; break;
        case 'postal-code': out = someone.postcode; break;
        case 'country': out = someone.country; break;
        case 'country-name': out = someone.countryName; break;
        case 'cc-number': out = someone.card.number; break;
        case 'cc-csc': out = someone.card.csc; break;
        case 'cc-type': out = someone.card.brand; break;
        case 'cc-exp': {
          const long = /y{4}|a{4}|j{4}/i.test(constraints.placeholder || '') || (maxLength >= 7 && !/y{2}|a{2}|j{2}/i.test(constraints.placeholder || ''));
          out = `${pad(someone.card.month)}/${long ? someone.card.year : String(someone.card.year).slice(-2)}`;
          break;
        }
        case 'cc-exp-month': out = pad(someone.card.month); break;
        case 'cc-exp-year': out = maxLength === 2 ? String(someone.card.year).slice(-2) : String(someone.card.year); break;
        case 'bday': out = writeDate(someone.birthday, constraints.placeholder); break;
        case 'bday-day': out = day; break;
        case 'bday-month': out = month; break;
        case 'bday-year': out = year; break;
        case 'age': out = String(Math.floor((today - TIME_TYPES.date.read(someone.birthday)) / 365.25)); break;
        case 'quantity': out = String(random.int(1, 5)); break;
        case 'url': out = someone.website; break;
        case 'one-time-code': out = maxLength > 0 && maxLength < 6 ? someone.otp.slice(0, maxLength) : someone.otp; break;
        case 'subject': out = words(random.int(3, 5)); break;
        case 'message': out = random.chance(0.5) ? sentence() : `${sentence()} ${sentence()}`; break;
        default: out = constraints.multiline ? sentence() : words(random.int(2, 3));
      }
      // (a number field: what the field is for when that is a number it allows, a card's or a postcode's digits, else a number in its range)
      if (type === 'number' || type === 'range') {
        const digits = String(out).replace(/[\s()-]/g, '');
        if (/^\d{1,19}$/.test(digits) && allowsNumber(Number(digits), constraints)) return digits;
        return numberValue(kind, { ...constraints, type });
      }
      if (type === 'email' && kind !== 'email') out = someone.email;
      if (type === 'tel' && !/^(tel|tel-national|tel-country-code)$/.test(kind)) out = someone.phone;
      if (type === 'url' && kind !== 'url') out = someone.website;
      return fit(out, constraints);
    }

    /**
     * A value that breaks this field's rules, to test how the form says so: a wrong email, a number out of range or off
     * its step, a text too short or not matching its pattern, a card number failing the Luhn check, a date that has passed.
     * '' empties a required field; null: no value would be wrong (the field is filled as usual).
     */
    function invalid(kind, constraints = {}, someone = person()) {
      const type = constraints.type || 'text';
      const minLength = number(constraints.minLength), maxLength = number(constraints.maxLength);
      if (type === 'number' || type === 'range') {
        const min = number(constraints.min), max = number(constraints.max), step = stepOf(constraints.step, 1);
        const by = step === 'any' ? 1 : step;
        if (type === 'number' && Number.isFinite(max)) return formatNumber(max + by, by);
        if (type === 'number' && Number.isFinite(min)) return formatNumber(min - by, by);
        if (type === 'number' && step !== 'any' && by > 0) return formatNumber((Number.isFinite(min) ? min : 0) + by * random.int(1, 9) + by / 2, by / 2);
        return constraints.required ? '' : null;
      }
      if (isTimeType(type)) {
        const kindOf = TIME_TYPES[type], min = kindOf.read(constraints.min || ''), max = kindOf.read(constraints.max || ''), step = stepOf(constraints.step, kindOf.step);
        const by = step === 'any' ? kindOf.step : step;
        if (Number.isFinite(max)) return kindOf.write(max + by, by);
        if (Number.isFinite(min)) return kindOf.write(min - by, by);
        if (kind === 'bday' && type === 'date') return TIME_TYPES.date.write(today + random.int(1, 300));
        if (kind === 'cc-exp' && type === 'month') return TIME_TYPES.month.write(TIME_TYPES.month.read(TIME_TYPES.date.write(today).slice(0, 7)) - random.int(1, 24));
        return constraints.required ? '' : null;
      }
      if (type === 'color') return null;
      if (constraints.pattern) {
        for (let attempt = 0; attempt < 20; attempt++) {
          const candidate = random.pick(['abc', '123', '!!', 'x y z', '0000000000000', 'ÄÖÜ']);
          if (matchesPattern(constraints.pattern, candidate) === false) return candidate;
        }
      }
      if (minLength > 1) return 'abcdefghijklmnopqrstuvwxyz'.slice(0, Math.max(1, Math.min(minLength - 1, random.int(1, 3))));
      switch (kind) {
        case 'email': return random.pick([someone.email.replace('@', ' at '), someone.email.split('@')[0] + '@', '@' + someone.email.split('@')[1], someone.email.replace('@', '@@')]);
        case 'url': return random.pick(['not a web address', 'www', 'http//example']);
        case 'tel': case 'tel-national': return random.pick(['abc', '12', '+++']);
        case 'cc-number': { const digits = someone.card.number; return digits.slice(0, -1) + ((Number(digits.slice(-1)) + 1) % 10); }
        case 'cc-csc': return '1';
        case 'cc-exp': return `${pad(random.int(1, 12))}/${String(nowDate.getUTCFullYear() - random.int(1, 5)).slice(-2)}`;
        case 'cc-exp-month': return '13';
        case 'cc-exp-year': return String(nowDate.getUTCFullYear() - random.int(1, 5));
        case 'postal-code': return '!!!';
        case 'new-password': case 'current-password': return '123';
        case 'bday': return writeDate(TIME_TYPES.date.write(today + random.int(1, 300)), constraints.placeholder);
        case 'age': return '-1';
        case 'quantity': return '0';
        case 'given-name': case 'family-name': case 'name': case 'cc-name': return constraints.required ? '' : '12345';
      }
      if (Number.isFinite(maxLength) && maxLength >= 0) return 'x'.repeat(maxLength + 5);
      return constraints.required ? '' : null;
    }

    return { seed, locale: id, random, person, value, invalid, sentence, password };
  }

  globalThis.__tabazingFormData = Object.freeze({
    LOCALE_IDS, TEST_CARDS, localeFor, seedNumber, randomFrom, latin, luhnValid, matchesPattern, fromPattern, createGenerator, TIME_TYPES,
  });
})();
