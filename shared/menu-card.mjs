const fail = message => { throw Object.assign(new Error(message), {status:400}); };

function text(value, limit, required = false) {
  const result = String(value ?? '').trim();
  if (result.length > limit || required && !result) fail('Bitte die Pflichtfelder und Textlängen der Karte prüfen.');
  return result;
}

function id(value) {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9-]{0,89}$/i.test(value)) fail('Ungültige Kennung in der Karte.');
  return value;
}

function price(value) {
  if (!Number.isInteger(value) || value < 0 || value > 100000) fail('Bitte einen gültigen Preis eingeben.');
  return value;
}

function rows(value, clean, limit) {
  if (!Array.isArray(value) || value.length > limit || value.some(row=>!row||typeof row!=='object'||Array.isArray(row))) fail('Die Liste in der Karte ist ungültig oder zu lang.');
  const result = value.map(clean);
  if (new Set(result.map(row => row.id)).size !== result.length) fail('Ein Eintrag ist in der Karte doppelt vorhanden.');
  return result;
}

const key = value => ({id:id(value), _key:value});
const optionalId = value => value ? id(value) : '';

function cleanProduct(product) {
  const imageUrl = text(product.imageUrl, 1000);
  if (imageUrl && !/^https:\/\/cdn\.sanity\.io\/images\/[a-z0-9-]+\/[a-z0-9_-]+\/[a-zA-Z0-9._-]+$/.test(imageUrl)) {
    fail('Bitte ein hochgeladenes Sanity-Bild verwenden.');
  }
  return {
    ...key(product.id), name:text(product.name, 100, true), origin:text(product.origin, 160),
    description:text(product.description, 1200), ingredients:text(product.ingredients, 1200),
    additives:text(product.additives, 1200), allergens:text(product.allergens, 1200),
    story:text(product.story, 2400), imageUrl, imageAlt:text(product.imageAlt, 200)
  };
}

function cleanEntry(entry, productIds) {
  const productId = id(entry.productId);
  if (!productIds.has(productId)) fail('Ein Produkt fehlt in den Stammdaten der Karte.');
  const variants = rows(entry.variants, variant => ({
    ...key(variant.id), label:text(variant.label, 80), unit:text(variant.unit, 40),
    priceCents:price(variant.priceCents)
  }), 12);
  if (!variants.length) fail('Jedes Produkt auf der Karte braucht mindestens eine Preiszeile.');
  return {...key(entry.id), productId, showStory:entry.showStory === true, variants};
}

function cleanCard(card, productIds) {
  const sections = rows(card.sections, section => ({
    ...key(section.id), name:text(section.name, 80, true), note:text(section.note, 1000),
    defaultStandId:optionalId(section.defaultStandId),
    entries:rows(section.entries, entry => cleanEntry(entry, productIds), 70)
  }), 22);
  const entries = sections.flatMap(section => section.entries);
  if (new Set(entries.map(entry => entry.id)).size !== entries.length) fail('Jede Produktzeile braucht eine eindeutige Kennung.');
  return {
    ...key(card.id), name:text(card.name, 100, true), sections,
    depositCents:card.depositCents == null ? null : price(card.depositCents),
    depositLabel:text(card.depositLabel, 80) || 'Becherpfand',
    footer:text(card.footer, 1500)
  };
}

export function cleanMenuLibrary(input) {
  const products = rows(input.products, cleanProduct, 250);
  const productIds = new Set(products.map(product => product.id));
  const cards = rows(input.cards, card => cleanCard(card, productIds), 60);
  const library = {products, cards};
  if (new TextEncoder().encode(JSON.stringify(library)).length > 750000) fail('Die Kartensammlung ist zu groß.');
  return library;
}

export function cleanMenuSelection(input) {
  if (!input?.cardId) return null;
  return {
    cardId:id(input.cardId),
    entries:rows(input.entries ?? [], entry => ({
      ...key(entry.id),
      ...(entry.showStory == null ? {} : {showStory:entry.showStory === true}),
      ...(entry.standId == null ? {} : {standId:optionalId(entry.standId)}),
      variants:rows(entry.variants ?? [], variant => ({
        ...key(variant.id),
        ...(variant.available === false ? {available:false} : {}),
        ...(variant.priceCents == null ? {} : {priceCents:price(variant.priceCents)})
      }), 12)
    }), 1540)
  };
}

export function compileMenuCard(library, selection, stands) {
  const card = library.cards.find(card => card.id === selection.cardId);
  const issues = [];
  if (!card) return {card:null, issues:[{code:'missing-menu-card', message:'Die ausgewählte Speise- und Getränkekarte fehlt.', refs:[selection.cardId]}]};
  const products = new Map(library.products.map(product => [product.id, product]));
  const overrides = new Map(selection.entries.map(entry => [entry.id, entry]));
  const locations = new Map(stands.map(stand => [stand.id, stand.name]));
  const sections = card.sections.map(section => {
    const entries = section.entries.flatMap(entry => {
      const product = products.get(entry.productId);
      const override = overrides.get(entry.id);
      const variants = entry.variants.flatMap(variant => {
        const change = override?.variants.find(row => row.id === variant.id);
        return change?.available === false ? [] : [{
          id:variant.id, label:variant.label, unit:variant.unit, priceCents:change?.priceCents ?? variant.priceCents
        }];
      });
      if (!product || !variants.length) return [];
      const standId = override?.standId ?? section.defaultStandId;
      if (override?.standId && !locations.has(standId)) issues.push({
        code:'missing-menu-stand', message:product.name + ' ist einem Stand zugeordnet, der an diesem Abend fehlt.', refs:[entry.id, standId]
      });
      return [{
        id:entry.id, name:product.name, origin:product.origin, description:product.description,
        ingredients:product.ingredients, additives:product.additives, allergens:product.allergens,
        story:(override?.showStory ?? entry.showStory) ? product.story : '',
        imageUrl:product.imageUrl, imageAlt:product.imageAlt, stand:locations.get(standId) || '', variants
      }];
    });
    return {id:section.id, name:section.name, note:section.note, entries};
  }).filter(section => section.entries.length);
  return {card:{sections, depositCents:card.depositCents, depositLabel:card.depositLabel, footer:card.footer}, issues};
}
