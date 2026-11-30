import {chooseImage} from './image-picker.js?v=1';

const endpoint = '/api/abend/menu-cards';
const headings = ['Rubrik','Produkt','Variante','Menge','Preis','Beschreibung','Herkunft','Zutaten','Zusatzstoffe','Allergene'];
const newId = () => crypto.randomUUID();
const decimals = cents => cents == null ? '' : (cents / 100).toFixed(2).replace('.', ',');
const price = (value, optional = false) => {
  const str = String(value ?? '').trim();
  if (optional && !str) return null;
  if (!/^\d{1,4}(?:[,.]\d{1,2})?$/.test(str)) throw new Error('Bitte Preise in Euro eingeben, zum Beispiel 3,50.');
  return Math.round(Number(str.replace(',', '.')) * 100);
};
const blankVariant = () => ({id:newId(), label:'', unit:'', priceCents:null});
const blankSection = () => ({id:newId(), name:'', note:'', defaultStandId:'', entries:[]});
const variantText = variant => [variant.label,variant.unit].filter(Boolean).join(' · ') || 'Preis';
const productFields = [
  ['name','Produktname',100], ['origin','Hersteller oder Herkunft',160], ['description','Kurzbeschreibung',1200],
  ['ingredients','Zutaten',1200], ['additives','Zusatzstoffe',1200], ['allergens','Allergene',1200],
  ['story','Geschichte zum Produkt',2400], ['imageAlt','Alternativtext zum Bild',200]
];

export function importMenuRows(input, library) {
  const sections = [];
  const draft = structuredClone(library);
  const byName = new Map(draft.products.map(product => [product.name.toLocaleLowerCase('de'), product]));
  const rows = input.trim().split(/\r?\n/).filter(line=>line.trim());
  if (rows[0]?.split('\t')[0].trim() === headings[0]) rows.shift();
  if (!rows.length) throw new Error('Bitte Produktzeilen als Tabelle einfügen.');
  rows.forEach((line,index) => {
    const [sectionName,name,label,unit,amount,description,origin,ingredients,additives,allergens] = line.split('\t').map(cell=>cell.trim());
    if (!sectionName || !name || !amount) throw new Error('Rubrik, Produkt und Preis fehlen in Datenzeile ' + (index + 1) + '.');
    let section = sections.find(section=>section.name===sectionName);
    if (!section) {
      section = {...blankSection(),name:sectionName};
      sections.push(section);
    }
    const productName = name.toLocaleLowerCase('de');
    let product = byName.get(productName);
    if (!product) {
      product = {id:newId(), name, description, origin, ingredients, additives, allergens};
      byName.set(productName, product);
      draft.products.push(product);
    }
    let entry = section.entries.find(entry=>entry.productId===product.id);
    if (!entry) {
      entry = {id:newId(),productId:product.id,showStory:false,variants:[]};
      section.entries.push(entry);
    }
    entry.variants.push({id:newId(), label, unit, priceCents:price(amount)});
  });
  return {draft,sections};
}

export function createMenuCardsUI({state,api,esc,button,dialog,render,toast,save,icons,isEditor}) {
  const stands = selected => (state.resources?.nodes || []).filter(node =>
    node.kind === 'stand' && !node.archived && (!selected || selected.includes(node.id)));
  const currency = new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'});
  const euros = n => currency.format(n/100);
  const library = () => state.menuLibrary || {products:[],cards:[],revision:''};
  const options = (rows,value,label='name') => rows.map(row =>
    `<option value="${esc(row.id)}" ${row.id===value?'selected':''}>${esc(row[label])}</option>`).join('');
  const btn = (label,action,id='') => button(label,action,'secondary small',id?`data-id="${esc(id)}"`:'');
  const op = (label,action,extra='') => `<button type="button" class="btn secondary small" data-menu-op="${action}" ${extra}>${label}</button>`;
  const control = (label,value,attr='') => `<label class="field"><span>${label}</span><input type="text" value="${esc(value)}" ${attr}></label>`;
  const textarea = (label,value,attr='') => `<label class="field"><span>${label}</span><textarea rows="2" ${attr}>${esc(value)}</textarea></label>`;
  const load = async eventId => {
    const {library:value} = await api(endpoint+(eventId?'?abend='+encodeURIComponent(eventId):''));
    state.menuLibrary = value;
  };

  function page() {
    return `<div class="page-head"><div><h1>Karten</h1><p>Pflege die Speise- und Getränkekarten für eure Abende.</p></div><div class="page-actions">${btn('Tabelle einfügen','menu-import')}${button('Karte anlegen','menu-edit')}</div></div>
      ${library().cards.length ? `<div class="card-grid">${library().cards.map(card => `<article class="event-card"><h2>${esc(card.name)}</h2><p>${card.sections.length} Rubriken · ${card.sections.reduce((sum,section)=>sum+section.entries.length,0)} Produkte</p><div class="row-actions">${btn('Karte bearbeiten','menu-edit',card.id)}${btn('Kopieren','menu-copy',card.id)}</div></article>`).join('')}</div>` : '<p class="help-copy">Hier ist noch keine Karte angelegt.</p>'}`;
  }

  function edit(cardId, {copy = false, imported} = {}) {
    const draft = imported?.draft || structuredClone(library());
    const original = draft.cards.find(card=>card.id===cardId);
    const card = original ? structuredClone(original) : {id:newId(),name:'',depositLabel:'Becherpfand',depositCents:null,footer:'',sections:imported?.sections||[]};
    if (copy) {
      card.id = newId();
      card.name = card.name.slice(0,90) + ' (Kopie)';
    }
    const initialIds = new Set(library().products.map(product=>product.id));
    const products = new Map(draft.products.map(product=>[product.id,product]));
    const sections = new Map();
    const entries = new Map();
    const variants = new Map();
    const openItems = new Set(card.sections.slice(0,1).map(section=>section.id));

    function draw(node) {
      const body = node.querySelector('[data-menu-editor]');
      const scroll = node.querySelector('.dialog-body');
      const scrollTop = scroll.scrollTop;
      sections.clear(); entries.clear(); variants.clear();
      body.innerHTML = `<div class="rb-menu-fields">${control('Name der Karte',card.name,'data-card-field="name" required maxlength="100"')}
        ${control('Pfand in €', card.depositText??decimals(card.depositCents),'data-card-field="depositText" inputmode="decimal"')}
        ${control('Pfandbezeichnung',card.depositLabel,'data-card-field="depositLabel" maxlength="80"')}</div>
        ${card.sections.map((section,index)=>{
          sections.set(section.id,section);
          return `<details class="rb-menu-group" data-open-id="${section.id}" ${openItems.has(section.id)?'open':''}><summary>${esc(section.name||'Neue Rubrik')} <small>${section.entries.length} Produkte</small></summary><div class="rb-menu-body" data-section="${section.id}">
            <div class="rb-menu-fields">${control('Rubrik',section.name,'data-section-field="name" required maxlength="80"')}<label class="field"><span>Vorgeschlagener Stand</span><select data-section-field="defaultStandId"><option value="">Kein Vorschlag</option>${options(stands(),section.defaultStandId)}</select></label></div>
            ${textarea('Hinweis zur Rubrik',section.note,'data-section-field="note" maxlength="1000"')}
            ${section.entries.map((entry,position)=>{
              entries.set(entry.id,entry);
              const product = products.get(entry.productId);
              return `<div class="rb-menu-entry" data-entry="${entry.id}"><div class="rb-menu-fields"><label class="field"><span>Produkt</span><select data-entry-field="productId">${options([...products.values()].map(p=>({...p,name:p.name||'Neues Produkt'})).sort((a,b)=>a.name.localeCompare(b.name,'de')),entry.productId)}</select></label><div class="row-actions">${position?op('Hoch','entry-up'):''}${position<section.entries.length-1?op('Runter','entry-down'):''}${op('Von Karte entfernen','entry-remove')}</div></div>
                <details class="rb-menu-product" data-open-id="${entry.id}" ${openItems.has(entry.id)?'open':''}><summary>Produktdetails bearbeiten</summary>
                <div class="rb-menu-fields">${productFields.map(([key,label,limit])=>limit>200?textarea(label,product[key],`data-product-field="${key}" maxlength="${limit}"`):control(label,product[key],`data-product-field="${key}" maxlength="${limit}" ${key==='name'?'required':''}`)).join('')}</div>
                <div class="row-actions">${product.imageUrl?`<img class="rb-menu-thumbnail" src="${esc(product.imageUrl)}" alt="">`:''}${op(product.imageUrl?'Bild ändern':'Bild auswählen','image')}${product.imageUrl?op('Bild entfernen','image-clear'):''}</div>
                <label class="check-line"><input type="checkbox" data-entry-field="showStory" ${entry.showStory?'checked':''}> Geschichte für diese Karte anzeigen</label>
                </details>
                ${entry.variants.map(variant=>{
                  variants.set(variant.id,variant);
                  return `<div class="rb-menu-fields rb-menu-variant" data-variant="${variant.id}">${control('Variante',variant.label,'data-variant-field="label" maxlength="80"')}${control('Menge',variant.unit,'data-variant-field="unit" maxlength="40"')}${control('Preis in €',variant.priceText??decimals(variant.priceCents),'data-variant-field="priceText" inputmode="decimal" required')}${entry.variants.length>1?op('Preiszeile entfernen','variant-remove'):''}</div>`;
                }).join('')}
                ${op('Preiszeile hinzufügen','variant-add')}
              </div>`;
            }).join('')}
            <div class="row-actions">${op('Neues Produkt','product-add')}${products.size?op('Vorhandenes Produkt','product-link'):''}</div>
            <div class="row-actions rb-menu-order">${index?op('Rubrik hoch','section-up'):''}${index<card.sections.length-1?op('Rubrik runter','section-down'):''}${op('Rubrik von der Karte entfernen','section-remove')}</div>
          </div></details>`;
        }).join('')}
        <div class="row-actions">${op('Rubrik hinzufügen','section-add')}</div>
        ${textarea('Hinweis unter der Karte',card.footer,'data-card-field="footer" maxlength="1500"')}`;
      scroll.scrollTop=scrollTop;
    }

    function update(event) {
      const el = event.target;
      if (el.dataset.cardField) card[el.dataset.cardField] = el.value;
      if (el.dataset.sectionField) {
        const section = sections.get(el.closest('[data-section]').dataset.section);
        section[el.dataset.sectionField] = el.value;
        if (el.dataset.sectionField === 'name') el.closest('.rb-menu-group').querySelector('summary').firstChild.textContent = (el.value||'Neue Rubrik')+' ';
      }
      const entry = entries.get(el.closest('[data-entry]')?.dataset.entry);
      if (el.dataset.entryField) {
        entry[el.dataset.entryField] = el.type==='checkbox'?el.checked:el.value;
        if (el.dataset.entryField==='productId'&&event.type==='change') draw(el.closest('dialog'));
      }
      if (el.dataset.productField) products.get(entry.productId)[el.dataset.productField] = el.value;
      if (el.dataset.variantField) variants.get(el.closest('[data-variant]').dataset.variant)[el.dataset.variantField] = el.value;
    }

    async function action(event,node) {
      const trigger = event.target.closest('[data-menu-op]');
      if (!trigger) return;
      const operation = trigger.dataset.menuOp;
      for (const details of node.querySelectorAll('[data-open-id]')) {
        const key = details.dataset.openId;
        if (details.open) openItems.add(key); else openItems.delete(key);
      }
      const section = sections.get(trigger.closest('[data-section]')?.dataset.section);
      const entry = entries.get(trigger.closest('[data-entry]')?.dataset.entry);
      const variant = variants.get(trigger.closest('[data-variant]')?.dataset.variant);
      const move = (list,row,offset) => {
        const index = list.indexOf(row);
        list.splice(index,1);
        list.splice(index+offset,0,row);
      };
      if (operation === 'section-add') {
        const next = blankSection(); card.sections.push(next); openItems.add(next.id);
      }
      if (operation === 'section-remove') card.sections = card.sections.filter(row=>row!==section);
      if (operation === 'section-up') move(card.sections,section,-1);
      if (operation === 'section-down') move(card.sections,section,1);
      if (operation === 'product-add' || operation === 'product-link') {
        const product = operation==='product-add'?{id:newId(),name:''}:products.values().next().value;
        products.set(product.id,product);
        const next = {id:newId(),productId:product.id,showStory:false,variants:[blankVariant()]};
        section.entries.push(next);
        if (operation==='product-add') openItems.add(next.id);
      }
      if (operation === 'entry-up') move(section.entries,entry,-1);
      if (operation === 'entry-down') move(section.entries,entry,1);
      if (operation === 'entry-remove') section.entries=section.entries.filter(other=>other!==entry);
      if (operation === 'variant-add') entry.variants.push(blankVariant());
      if (operation === 'variant-remove') entry.variants=entry.variants.filter(other=>other!==variant);
      if (operation === 'image') {
        const product = products.get(entry.productId);
        const image = await chooseImage({csrf:state.user.csrf,current:product.imageUrl});
        if (image) {
          product.imageUrl=image.url;
          if (!product.imageAlt) product.imageAlt=image.title||'';
        }
      }
      if (operation === 'image-clear') products.get(entry.productId).imageUrl = '';
      draw(node);
    }

    dialog(original&&!copy?'Karte bearbeiten':'Karte anlegen','<div data-menu-editor></div>',async () => {
      const used = new Set(card.sections.flatMap(section=>section.entries.map(entry=>entry.productId)));
      const nextCard = {...card,depositCents:price(card.depositText??decimals(card.depositCents),true),sections:card.sections.map(section=>({
        ...section,entries:section.entries.map(entry=>({...entry,variants:entry.variants.map(variant=>({
          ...variant,priceCents:price(variant.priceText??decimals(variant.priceCents))
        }))}))
      }))};
      const result = await api(endpoint,'PUT',{
        revision:draft.revision,products:[...products.values()].filter(product=>initialIds.has(product.id)||used.has(product.id)),
        cards:original&&!copy?draft.cards.map(row=>row.id===card.id?nextCard:row):[...draft.cards,nextCard]
      });
      state.menuLibrary = result.library;
      render(); toast('Karte gespeichert.');
    },{saveLabel:'Karte speichern',afterOpen:node=>{
      node.classList.add('rb-menu-dialog');
      draw(node); icons();
      node.addEventListener('input',update);
      node.addEventListener('change',update);
      node.addEventListener('click',event=>action(event,node).catch(error=>toast(error.message,true)));
    }});
  }

  function importRows() {
    const node = dialog('Tabelle einfügen',
      `<p class="help-copy">Kopiere die Spalten aus deiner Tabelle. Mehrere Preiszeilen mit derselben Rubrik und demselben Produkt ergeben Varianten. Rubrik, Produkt und Preis sind Pflicht.</p><p class="help-copy">${headings.join(' · ')}</p>${textarea('Produktzeilen', '', 'name="rows" required')}`,
      async fd=>{
        const imported=importMenuRows(fd.get('rows'),library());
        node.addEventListener('close',()=>edit('',{imported}),{once:true});
      },{saveLabel:'Karte prüfen'});
  }

  function eventBlock() {
    const selection = state.current.experience.menuCardSelection;
    const card = library().cards.find(row=>row.id===selection?.cardId);
    const count = card?.sections.reduce((sum,section)=>sum+section.entries.filter(entry=>{
      const overrides=selection.entries.find(row=>row.id===entry.id)?.variants||[];
      return entry.variants.some(variant=>!overrides.some(change=>change.id===variant.id&&change.available===false));
    }).length,0);
    return `<section class="summary-card spaced rb-menu-event"><div class="section-head"><div><h2>Essen &amp; Trinken</h2>
      <p>${card?`${esc(card.name)} · ${count} Produkte`:selection?.cardId?'Die ausgewählte Karte fehlt.':'Wähle eine Karte für diesen Abend.'}</p></div>
      <div class="row-actions">${library().cards.length||selection?.cardId?btn(card?'Karte für den Abend bearbeiten':'Karte auswählen','menu-event'):isEditor()?'<a class="btn secondary small" href="#library/cards">Zu den Karten</a>':''}</div>
      </div>${card ? `<p class="help-copy">${card.sections.map(section=>esc(section.name)).join(' · ')}</p>` : ''}</section>`;
  }

  function editEvent() {
    const exp = state.current.experience;
    const current = exp.menuCardSelection;
    const availableStands = stands(exp.resourceSelection?.standIds||[]);
    const selected = new Set(availableStands.map(row=>row.id));
    const products = new Map(library().products.map(product=>[product.id,product]));
    const body = cardId => {
      const card=library().cards.find(row=>row.id===cardId);
      const overrides=cardId===current?.cardId?current.entries:[];
      if (!card) return '';
      return card.sections.map(section=>`<details class="rb-menu-group" open><summary>${esc(section.name)}</summary><div class="rb-menu-body">
        ${section.entries.map(entry=>{
          const product=products.get(entry.productId);
          const override=overrides.find(row=>row.id===entry.id);
          const stand=override?.standId;
          const suggestion=availableStands.find(row=>row.id===section.defaultStandId);
          return `<fieldset class="rb-menu-entry" data-event-entry="${entry.id}"><legend>${esc(product?.name)}</legend>
            <div class="rb-menu-fields"><label class="field"><span>Ausgabe am Stand</span><select data-event-stand>
              <option value="default" ${stand==null?'selected':''}>${suggestion?'Kartenvorschlag · '+esc(suggestion.name):'Kartenvorschlag verwenden'}</option>
              <option value="" ${stand===''?'selected':''}>Ohne Standangabe</option>${stand&&!selected.has(stand)?`<option value="${esc(stand)}" selected>Stand fehlt in diesem Abend</option>`:''}${options(availableStands,stand)}</select></label>
              ${product?.story?`<label class="field"><span>Geschichte</span><select data-event-story><option value="">Wie auf der Karte</option><option value="yes" ${override?.showStory===true?'selected':''}>Anzeigen</option><option value="no" ${override?.showStory===false?'selected':''}>Ausblenden</option></select></label>`:''}</div>
              ${entry.variants.map(variant=>{
                const change=override?.variants.find(row=>row.id===variant.id);
                return `<div class="rb-menu-fields" data-event-variant="${variant.id}"><label class="check-line"><input data-event-available type="checkbox" ${change?.available===false?'':'checked'}>${esc(variantText(variant))} · ${esc(euros(variant.priceCents))}</label>
                ${control('Abweichender Preis in €',decimals(change?.priceCents),'data-event-price inputmode="decimal" placeholder="Preis der Karte"')}</div>`;
              }).join('')}
            </fieldset>`;
        }).join('')}</div></details>`).join('');
    };
    dialog('Karte für den Abend',
      `<label class="field"><span>Karte</span><select name="cardId"><option value="">Keine eigene Karte auswählen</option>${options(library().cards,current?.cardId)}</select></label>
        <p class="help-copy">Änderungen gelten für diesen Abend. Speichern aktualisiert den Entwurf für die Gästeansicht.</p><div data-event-menu>${body(current?.cardId)}</div>`,
      async (fd,node)=>{
        const cardId=fd.get('cardId');
        const entries=[...node.querySelectorAll('[data-event-entry]')].map(group=>{
          const stand=group.querySelector('[data-event-stand]').value;
          const story=group.querySelector('[data-event-story]')?.value;
          const variants=[...group.querySelectorAll('[data-event-variant]')].map(row=>{
            const available=row.querySelector('[data-event-available]').checked;
            const priceCents=price(row.querySelector('[data-event-price]').value,true);
            return {id:row.dataset.eventVariant,available,priceCents};
          }).filter(row=>!row.available||row.priceCents!==null);
          return {id:group.dataset.eventEntry,standId:stand==='default'?null:stand,showStory:story?story==='yes':null,variants};
        }).filter(row=>row.standId!==null||row.showStory!==null||row.variants.length);
        await save({...exp,menuCardSelection:cardId?{cardId,entries}:null});
        toast('Karte für den Abend gespeichert.');
      },{afterOpen:node=>{
        node.classList.add('rb-menu-dialog');
        node.querySelector('[name=cardId]').addEventListener('change',event=>{
          node.querySelector('[data-event-menu]').innerHTML=body(event.target.value);
        });
      }});
  }

  function handle(action,id) {
    if (action==='menu-import') return importRows();
    if (action==='menu-edit') return edit(id);
    if (action==='menu-copy') return edit(id,{copy:true});
    if (action==='menu-event') return editEvent();
  }

  return {load,page,eventBlock,handle};
}
