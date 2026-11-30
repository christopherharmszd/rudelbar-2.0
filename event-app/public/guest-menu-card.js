const currency = new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'});
const euros = cents => currency.format(cents / 100);

export function createGuestMenuCard({esc,icon}) {
  function variants(entry) {
    return `<span class="re-card-variants">${entry.variants.map(row=>`<span class="re-card-variant">
      <span>${esc([row.label,row.unit].filter(Boolean).join(' · '))}</span>
      <strong>${esc(euros(row.priceCents))}</strong>
    </span>`).join('')}</span>`;
  }

  function render(card) {
    return `<div class="re-card-menu"><h1>Essen &amp; Trinken</h1>
      ${card.sections.map(section=>`<section class="re-card-section" aria-labelledby="menu-${esc(section.id)}">
        <h2 id="menu-${esc(section.id)}">${esc(section.name)}</h2>
        <ul class="re-card-entries">${section.entries.map(entry=>`<li>
          <button type="button" class="re-card-entry" data-action="menu-card-detail" data-id="${esc(entry.id)}">
            <span class="re-card-item"><strong>${esc(entry.name)}</strong>${entry.stand?`<small>${esc(entry.stand)}</small>`:''}</span>
            ${variants(entry)}${icon('chevron-right')}
          </button>
        </li>`).join('')}</ul>
        ${section.note?`<p class="re-card-note">${esc(section.note)}</p>`:''}
      </section>`).join('')}
      ${card.sections.length&&card.depositCents!=null?`<p class="re-card-deposit"><strong>${esc(card.depositLabel)}</strong><strong>${esc(euros(card.depositCents))}</strong></p>`:''}
      ${card.sections.length&&card.footer?`<p class="re-card-note">${esc(card.footer)}</p>`:''}
      ${!card.sections.length?'<p>Heute sind keine Speisen oder Getränke auf der Karte.</p>':''}
    </div>`;
  }

  function open(card,id,opener) {
    const entry = card.sections.flatMap(section=>section.entries).find(row=>row.id===id);
    if (!entry) return;
    const facts = [['Zutaten',entry.ingredients],['Zusatzstoffe',entry.additives],['Allergene',entry.allergens]].filter(([,value])=>value);
    const node = document.createElement('dialog');
    node.className = 'vm-stand-sheet gr-dialog re-card-sheet';
    node.setAttribute('aria-labelledby','re-menu-product-title');
    node.innerHTML = `<header class="vm-sheet-head"><div><h2 id="re-menu-product-title">${esc(entry.name)}</h2>
      ${entry.origin?`<p>${esc(entry.origin)}</p>`:''}</div><button type="button" data-menu-close aria-label="Produktdetails schließen">×</button></header>
      <div class="vm-sheet-body">
        ${entry.imageUrl?`<img class="vm-stand-photo" src="${esc(entry.imageUrl)}" alt="${esc(entry.imageAlt||entry.name)}">`:''}
        ${entry.description?`<p>${esc(entry.description)}</p>`:''}
        ${variants(entry)}
        ${entry.stand?`<p class="re-location">${icon('map-pin')}<strong>${esc(entry.stand)}</strong></p>`:''}
        ${facts.length?`<dl class="re-card-facts">${facts.map(([label,value])=>`<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`:''}
        ${entry.story?`<section class="re-card-story"><h3>Zur Geschichte</h3><p>${esc(entry.story)}</p></section>`:''}
      </div>`;
    node.querySelector('[data-menu-close]').onclick = () => node.close();
    node.addEventListener('close',()=>{
      node.remove();
      if(opener?.isConnected) opener.focus({preventScroll:true});
    });
    document.body.append(node);
    node.showModal();
  }

  return {render,open};
}
