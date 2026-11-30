(async () => {
  const root=document.querySelector('.re-app'),screen=root.querySelector('#re-screen'),nav=root.querySelector('#re-nav');
  const query=new URLSearchParams(location.search),templatePreview=query.get('templatePreview'),preview=query.get('preview')||templatePreview,eventId=preview||query.get('abend'),accessCode=query.get('zugang')||'';
  const {watchLiveUpdates}=await import(preview?'/abend-preview/live-updates.js':'/live-updates.js');
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const icon=name=>`<i data-lucide="${name}" aria-hidden="true"></i>`;
  const button=(label,action,extra='',secondary=false)=>`<button type="button" class="re-btn ${secondary?'re-btn-secondary':''}" data-action="${action}" ${extra}>${label}</button>`;
  const back=()=>`<button type="button" class="re-back" data-action="home">${icon('chevron-left')}Dein Abend</button>`;
  const heading=(kicker,title,lead='')=>`${kicker?`<div class="re-kicker">${esc(kicker)}</div>`:''}<h1>${esc(title).replace(/\n/g,'<br>')}</h1>${lead?`<p class="re-lead">${esc(lead)}</p>`:''}`;
  const locationBox=(place,detail)=>`<div class="re-location">${icon('map-pin')}<div><strong>${esc(place)}</strong>${detail?`<p>${esc(detail)}</p>`:''}</div></div>`;
  const tile=(title,detail,ic,action,extra='')=>`<button type="button" class="re-tile" data-action="${action}" ${extra}><span class="re-icon">${icon(ic)}</span><span class="re-tile-copy"><span class="re-tile-title">${esc(title)}</span><span class="re-tile-sub">${esc(detail)}</span></span>${icon('arrow-right')}</button>`;
  let experience=null,state={name:'',saved:[]},view='welcome',selected='',storageKey='';
  let social,raffle,memoryWall,encounters,account,groups,closedEvent=null,appReady=false,contactState=null,contactError=null;
  let activeEventId=eventId||'',mapView=null,photoMount=null;const mapCamera={zoom:1,panX:0,panY:0};
  const {createGuestMenuCard}=await import(preview?'/abend-preview/guest-menu-card.js?v=1':'/guest-menu-card.js?v=1');
  const menuCard=createGuestMenuCard({esc,icon});
  const hasMenu=()=>experience.menuCard?experience.menuCard.sections.length>0:experience.menu.length>0;
  const {mountGuestMap}=await import(preview?'/abend-preview/guest-map.js?v=games1':'/guest-map.js?v=games1');
  const {stationInteraction}=await import(preview?'/abend-preview/station-actions.js?v=games1':'/station-actions.js?v=games1');
  const {resetGuestApp}=await import(preview?'/abend-preview/guest-reset.js':'/guest-reset.js');
  const {createGuestAccount}=await import(preview?'/abend-preview/guest-access.js?v=195-guest':'/guest-access.js?v=195-guest');
  const {createGuestLive}=await import(preview?'/abend-preview/guest-live.js?v=194-evening':'/guest-live.js?v=194-evening');
  const live=createGuestLive({root,screen,getExperience:()=>experience,getEventId:()=>activeEventId,getName:()=>state.name,accessCode,preview,navigate:(v,id)=>go(v,id),update:()=>render(),onAction:e=>analytics.track(e),onOpenChat:id=>social?.open({conversationId:id}),onOpenWall:(id,seq)=>memoryWall?.open({postId:id.slice(5),noticeSeq:seq}),onOpenRaffle:()=>raffle?.open(),onOpenPair:id=>encounters?.chat(id),getExtraInbox:filters=>[groups?.inbox(filters),social?.tiles(filters),encounters?.tiles(filters)].filter(Boolean).join(''),loadExtraInbox:()=>Promise.allSettled([social?.list(),encounters?.list(),groups?.loadSummary()]),onAuthRequired:()=>account?.invalidate()});
  const {createGuestSocial}=await import(preview?'/abend-preview/guest-social.js?v=195-guest':'/guest-social.js?v=195-guest');
  social=createGuestSocial({api:live.api,ensureSession:options=>account.ensure(options),preview,mark:(id,seq)=>live.mark(id,seq),onName:name=>{state.name=name;save();render();account?.check();}});
  const {createGuestEncounters}=await import(preview?'/abend-preview/guest-encounters.js?v=195-guest':'/guest-encounters.js?v=195-guest');
  encounters=createGuestEncounters({api:live.api,ensureSession:options=>account.ensure(options),isOpen:()=>!!experience,getEventId:()=>activeEventId,preview,mark:(id,seq)=>live.mark(id,seq),editProfile:options=>social.profile(options),openContacts:()=>go('contacts')});
  const {createGuestRaffle}=await import(preview?'/abend-preview/guest-raffle.js?v=195-guest':'/guest-raffle.js?v=195-guest');
  raffle=createGuestRaffle({api:live.api,ensureSession:options=>account.ensure(options),isOpen:()=>!!experience,preview,mark:(id,seq)=>live.mark(id,seq)});
  const {createGuestWall}=await import(preview?'/abend-preview/guest-wall.js?v=194-evening':'/guest-wall.js?v=194-evening');
  memoryWall=createGuestWall({getEventId:()=>activeEventId,accessCode,ensureSession:options=>account.ensure(options),isOpen:()=>!!experience,preview,mark:(id,seq)=>live.mark(id,seq)});
  const {createGuestAnalytics}=await import(preview?'/abend-preview/guest-analytics.js':'/guest-analytics.js');
  const analytics=createGuestAnalytics({getEventId:()=>activeEventId,ensureSession:options=>account.ensure(options),preview,esc,placement:query.get('von')||'',isOpen:()=>!!experience});
  function updateProfileEntry(){
    const entry=root.querySelector('.re-profile-entry');entry.hidden=!appReady||!activeEventId;entry.dataset.status=account?.state.status||'unknown';
    entry.setAttribute('aria-label','Mein Profil'+(account?.state.status==='missing'?(experience?' · Erneut anmelden':' · Gastzugang nicht aktiv'):''));entry.querySelector('.re-profile-attention').hidden=account?.state.status!=='missing';
  }
  async function restartGuest(){await resetGuestApp({logout:()=>live.logout(),storage:localStorage,eventId:activeEventId});analytics.reset();state={name:'',saved:[]};location.reload();}
  account=createGuestAccount({readProfile:()=>live.checkSession(),signIn:name=>live.signIn(name),getName:()=>state.name,isOpen:()=>!!experience,preview,
    onName:name=>{const changed=state.name!==name;state.name=name;save();if(appReady&&experience&&['welcome','name'].includes(view))go('home');else if(appReady&&experience&&changed&&view==='home')render();if(appReady&&experience){live.startNotices();analytics.refresh();}groups?.sessionReady();},
    onChange:()=>updateProfileEntry(),
    features:()=>({wall:experience?.wall?.enabled||closedEvent?.wallEnabled,encounters:experience?.encounters?.enabled,contacts:experience?.encounters?.contactsEnabled||closedEvent?.contactsEnabled}),
    actions:{details:()=>social.profile(),notifications:()=>live.openNoticeSettings(),analysis:()=>analytics.preferences(),wall:()=>memoryWall.open({permissions:true}),contacts:()=>go('contacts'),encounters:()=>encounters.open(),restart:restartGuest}});
  const {createGuestGroups,isRudelInvite}=await import(preview?'/abend-preview/guest-groups.js?v=194-evening':'/guest-groups.js?v=194-evening');
  const initialInvite=!preview&&isRudelInvite(query.get('einladung'))?query.get('einladung'):'';
  groups=createGuestGroups({root,api:live.api,ensureSession:options=>account.ensure(options),navigate:go,update:()=>render(),esc,icon,
    enabled:()=>experience?.features?.rudelGroups===true||!experience&&closedEvent?.rudelGroups===true,ready:()=>account.state.status==='active',
    eventId:()=>activeEventId,accessCode,invite:initialInvite,preview});
  const games=()=>[...experience.equipment.map(g=>({...g,sourceType:'equipment',icon:g.kind==='kicker'?'goal':'puzzle'})),...experience.games.map(g=>({...g,sourceType:'games',icon:'dices'}))];
  const modules=()=>(experience.program||[]).map(item=>({...item,key:item.id,title:item.name}));
  const offers=()=>[...games().filter(g=>g.sourceType==='games'||g.showInDiscover===true).map(g=>({...g,type:'game',category:g.category||'Gemeinsam spielen'})),...modules().map(m=>({...m,type:'program',icon:m.kind==='dj'?'disc-3':m.kind==='karaoke'?'mic-vocal':'sparkles',category:m.category||'Programm'}))];
  const dateLabel=()=>{const e=experience.event;try{return new Intl.DateTimeFormat('de-DE',{weekday:'long',day:'numeric',month:'long'}).format(new Date(e.date+'T12:00:00'))+' · '+e.time;}catch{return e.date+' · '+e.time;}};
  function save(){if(!storageKey)return;try{localStorage.setItem(storageKey,JSON.stringify(state));}catch{}}
  function icons(){globalThis.lucide?.createIcons({attrs:{width:20,height:20}});}
  const arrivalHeading=title=>`<h1 class="re-arrival-title">${esc(title)}</h1><img class="re-gold-underline" src="${asset('underline-gold.png')}" alt="" width="2172" height="724">`;
  function welcome(){return `<section class="re-welcome"><img class="re-photo" src="${asset('rudelbar-wagen.jpeg')}" alt="Der beleuchtete Rudelbar-Wagen" width="1654" height="951"><div class="re-welcome-copy">${arrivalHeading('Schön, dass du da bist.')}<p class="re-arrival-lead">Dein Rudelbar-Abend in ${esc(experience.event.venue)}.</p><p class="re-arrival-date">${esc(dateLabel())}</p>${button('Ich bin dabei','name')}<p class="re-arrival-claim">Gemeinsam. Überall. Rudelbar.</p></div></section>`;}
  function namePage(){
    const privacy=experience.communication?.privacyUrl||'',safePrivacy=/^https:\/\//i.test(privacy)||/^\/(?!\/)/.test(privacy);
    return `<section class="re-arrival-name">${arrivalHeading('Wie heißt du?')}<p class="re-arrival-lead">Dein Vorname reicht fürs Mitmachen.</p><form id="name-form" class="re-form"><div class="re-field"><label for="firstname">Dein Vorname</label><input id="firstname" name="firstname" type="text" maxlength="32" autocomplete="given-name" autocapitalize="words" spellcheck="false" inputmode="text" enterkeyhint="go" placeholder="z. B. Alex" value="${esc(state.name)}" aria-describedby="re-name-privacy" required></div><div class="re-arrival-privacy"><p id="re-name-privacy">Wir nutzen deine Angaben für deine Teilnahme an diesem Abend.</p>${safePrivacy?`<a href="${esc(privacy)}">Datenschutz</a>`:'<button type="button" data-action="privacy">Datenschutz</button>'}</div><button type="submit" class="re-btn">Los geht’s</button></form></section>`;
  }
  function contactsPage(){
    const active=(contactState?.pairs||[]).filter(pair=>pair.state==='active');
    return `<button type="button" class="re-back" data-action="evening">${icon('chevron-left')}Zurück zu Mein Abend</button>`+heading('','In Kontakt bleiben','Hier findest du Menschen wieder, mit denen du nach dem Abend in Kontakt bleiben möchtest. Ihr bestätigt das beide im jeweiligen Gespräch.')
     +(contactError?`<p class="re-error" role="alert">${esc(contactError.message)}</p>`:contactState===null?'<p>Kontakte werden geladen …</p>':active.length?
       `<div class="re-stack re-section">${active.map(pair=>pair.conversationId?tile(pair.name,'Euer Gespräch öffnen','messages-square','contact-chat',`data-id="${esc(pair.conversationId)}"`):`<p>${esc(pair.name)}</p>`).join('')}</div>
        <p>Mit einem persönlichen E-Mail-Link kannst du diese Kontakte später wieder öffnen.</p>${button('E-Mail-Link anfordern','contacts-portal','',true)}`
       :'<p class="re-lead">Du hast noch keine bestätigten Kontakte. Ein Kontakt erscheint hier, sobald ihr beide zugestimmt habt.</p>');
  }
  async function loadContacts(){
    contactState=null;contactError=null;render();
    try{await account.ensure();const value=await live.api('/contacts');if(view==='contacts')contactState=value;}
    catch(error){if(view==='contacts')contactError=error;}
    if(view==='contacts')render();
  }
  function todayOffers(){
    const visible=experience.todayOffers;
    return [
      ...games().filter(g=>visible?visible.includes(g.occurrenceId||g.id):g.sourceType==='games'||g.showInDiscover===true)
        .map(g=>({...g,type:'game'})),
      ...offers().filter(o=>o.type==='program'&&(!visible||visible.includes(o.occurrenceId||o.id)))
    ];
  }
  function home(){
    const selected=todayOffers(),program=selected.filter(o=>o.type==='program');
    const dj=program.find(o=>o.kind==='dj'&&o.detailsEnabled!==false);
    const karaoke=dj&&program.some(o=>o.kind==='karaoke');
    const section=(title,rows)=>rows.length?`<section class="re-home-rows re-section" aria-label="${title}"><h2>${title}</h2>${rows.join('')}</section>`:'';
    const contact=experience.stations?.some(s=>s.enabled!==false&&s.contactEnabled!==false&&s.kind==='message'&&!s.offerId);
    return `<header class="re-home-welcome">${arrivalHeading(`Moin, ${state.name}.`)}${experience.todayIntro?`<p class="re-arrival-lead">${esc(experience.todayIntro)}</p>`:''}</header>`
      +(hasMenu()?tile('Essen & Trinken','Speise- und Getränkekarte','utensils','drinks'):'')
      +section('Programm',program.filter(o=>!karaoke||o.kind!=='karaoke').map(o=>contentTile(o===dj&&karaoke?{...o,title:'DJ, Wunschmusik & Karaoke',name:'DJ, Wunschmusik & Karaoke'}:o)))
      +section('Spielen',selected.filter(o=>o.type==='game').map(contentTile))
      +(experience.raffle?.enabled?section('Gewinnaktionen',[tile('Euer Glücksmoment','','gift','raffle')]):'')
      +(contact?`<div class="re-section"><button type="button" class="re-text-link re-game-bookmark" data-action="stations">${icon('messages-square')} Wünsche & Kontakt</button></div>`:'');
  }
  function locationNames(){
    const fromMenu=(experience.menuCard?.sections||[]).flatMap(s=>s.entries.map(i=>i.stand));
    return [...new Set([...(experience.map?.layout?.booths||[]).map(booth=>booth.title),...fromMenu,...offers().map(o=>o.place),...experience.equipment.map(o=>o.place),...experience.stations.map(s=>s.place)].filter(Boolean))];
  }
  function places(){
    return back()+heading('','Wo ist was?')+`<div class="re-stack re-section">${locationNames().map(place=>{
      const booth=experience.map?.layout?.booths.find(b=>b.title===place);
      const names=[...new Set([...offers().filter(o=>o.place===place).map(o=>o.name),...experience.equipment.filter(o=>o.place===place).map(o=>o.name),...(booth?.offers||[]).map(o=>o.name)].filter(Boolean))];
      const menuThere=experience.menuCard?.sections.some(section=>section.entries.some(entry=>entry.stand===place));
      return `<section class="re-location-list"><h2>${esc(place)}</h2>${names.length?`<p>${esc(names.join(' · '))}</p>`:''}${menuThere?`<button type="button" class="re-text-link re-game-bookmark" data-action="drinks">Essen & Trinken ansehen</button>`:''}</section>`;
    }).join('')}</div>`+(experience.map?button('Dorfplan öffnen','map','',true):'');
  }
  function mapHome(){return `<button type="button" class="re-back" data-action="places">${icon('chevron-left')}Wo ist was?</button><div class="vm-map-intro"><div><h1>${esc(experience.map?.title||'Dorfplan')}</h1></div></div><div data-guest-map></div>`;}
  function photos(){return experience.wall?.enabled?heading('','Fotos vom Abend')+'<div data-photos></div>':back()+heading('','Fotos vom Abend','Für diesen Abend ist die Fotowand geschlossen.');}
  function drinks(){
    if(experience.menuCard)return back()+menuCard.render(experience.menuCard);
    const groups=[...new Set([...(experience.sections||[]).map(s=>s.title),...experience.menu.map(d=>d.category)])].filter(c=>experience.menu.some(i=>i.category===c)),currency=new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'});
    return back()+heading('Am Rudelbar-Wagen.','Was darf’s\nfür dich sein?','Speisen, Getränke und mehr für diesen Abend.')+groups.map(category=>`<div class="re-section-head"><h2>${esc(category)}</h2></div>${experience.menu.filter(d=>d.category===category).map(d=>`<div class="re-menu-row ${d.available===false?'is-unavailable':''}">${d.imageUrl?`<img class="re-drink-image" src="${esc(d.imageUrl)}" alt="${esc(d.name)}" width="64" height="64" loading="lazy">`:''}<div class="re-menu-copy"><strong>${esc(d.name)}</strong><p class="re-small">${esc(d.unit)}${d.available===false?' · Gerade ausverkauft':''}</p>${d.detailsEnabled!==false&&(d.description||d.imageUrl)?`<details class="re-menu-details"><summary>Mehr erfahren</summary>${d.description?`<p>${esc(d.description)}</p>`:''}${d.imageUrl?`<img class="re-detail-photo" src="${esc(d.imageUrl)}" alt="${esc(d.imageAlt||d.name)}">`:''}</details>`:''}</div><span class="re-price">${esc(currency.format(d.priceCents/100))}</span></div>`).join('')}`).join('')+locationBox('Bestellen direkt am Wagen','Das Team freut sich auf dein persönliches Hallo.');
  }
  function detailPhoto(item){return item.imageUrl?`<img class="re-detail-photo" src="${esc(item.imageUrl)}" alt="${esc(item.imageAlt||item.name)}" loading="lazy">`:'';}
  function contentTile(item){return item.detailsEnabled===false?`<article class="re-tile">${item.imageUrl?`<img class="re-content-thumb" src="${esc(item.imageUrl)}" alt="${esc(item.imageAlt||'')}" loading="lazy">`:`<span class="re-icon">${icon(item.icon||'sparkles')}</span>`}<span class="re-tile-copy"><strong class="re-tile-title">${esc(item.name||item.title)}</strong><span class="re-tile-sub">${esc(item.category||'')}</span></span></article>`:tile(item.name||item.title,item.type==='game'?[item.place,item.capacity?'bis zu '+item.capacity+' pro Runde':''].filter(Boolean).join(' · '):[item.place,item.time].filter(Boolean).join(' · '),item.icon,(item.type||item.kind)==='game'?'game':'program',`data-id="${item.id||item.key}"`);}
  function activities(){
    if(!selected)return home();
    return back()+heading('',selected)+`<div class="re-stack re-section">${offers().filter(item=>item.category===selected).map(contentTile).join('')}</div>`;
  }
  function saveButton(kind,id){
    const saved=state.saved.some(row=>row.kind===kind&&row.id===id);
    return `<button type="button" class="re-text-link re-game-bookmark" data-action="bookmark" data-kind="${esc(kind)}" data-id="${esc(id)}" aria-label="Für meinen Abend merken" aria-pressed="${saved}">${icon(saved?'check':'heart')} ${saved?'Gemerkt':'Merken'}</button>`;
  }
  function gameStand(game){
    const places=(experience.map?.layout?.booths||[]).flatMap(booth=>{
      const offer=booth.offers.find(o=>o.id===game.id&&o.type===game.sourceType);
      return offer?[{booth,offer}]:[];
    });
    return places.find(({booth})=>booth.title===game.place)||places[0];
  }
  function game(){
    const g=games().find(g=>g.id===selected);
    if(!g||g.detailsEnabled===false)return activities();
    const stand=gameStand(g)?.booth,place=g.place||stand?.title;
    const guide=(label,copy)=>copy?`<section class="re-game-guide"><h2>${label}</h2><p>${esc(copy)}</p></section>`:'';
    return back()+detailPhoto(g)+heading('',g.name,g.description)
      +(place?locationBox(place,g.host?'Ansprechperson: '+g.host:''):'')
      +`<div class="re-meta">${g.capacity?`<span>Bis zu ${g.capacity} Personen pro Runde</span>`:''}${g.minutes?`<span>Etwa ${g.minutes} Minuten</span>`:''}</div>`
      +guide('Spielmaterial',g.materialNote)+guide('Spielanleitung',g.rules)+guide('Bedienung oder Aufbau',g.setupGuide)
      +(experience.encounters?.enabled&&experience.encounters.playEnabled?`<div class="re-section">${tile('Mitspielende finden','Leute für eine Runde vor Ort finden.','dices','encounters','data-mode="play"')}</div>`:'')
      +`<div class="re-stack re-section">${saveButton('game',g.id)}</div>`
      +stationContact(g.sourceType,g.id,{includeMap:false});
  }
  function program(){
    const m=modules().find(item=>item.key===selected);
    if(!m||m.detailsEnabled===false)return activities();
    const actions=stationContact('program',m.key,{includeMap:false});
    const karaoke=m.kind==='dj'?todayOffers().find(row=>row.kind==='karaoke'):null;
    return back()+detailPhoto(m)+heading(m.time,m.title,m.description||'Komm dazu und genieße den Abend mit uns.')
      +(m.place?locationBox(m.place,m.host?'Ansprechperson: '+m.host:''):'')
      +(actions||'<p class="re-lead">Sprich das Rudelbar-Team einfach vor Ort an.</p>')
      +(karaoke?`<div class="re-section">${stationContact('program',karaoke.id,{includeMap:false})||contentTile(karaoke)}</div>`:'')
      +`<div class="re-section">${saveButton('program',m.key)}</div>`;
  }
  function evening(){
    const items=state.saved.flatMap(s=>{
      const item=(s.kind==='game'?games():modules()).find(row=>row.id===s.id);
      return item?[{...item,type:s.kind}]:[];
    });
    const settings=experience.encounters;
    const ways=settings?.enabled?[
     ...(settings.danceEnabled?[tile('Jemanden zum Tanzen finden','','music-2','encounters','data-mode="dance"')]:[]),
     ...(settings.playEnabled?[tile('Mitspielende finden','Für eine Runde vor Ort.','dices','encounters','data-mode="play"')]:[]),
     ...(settings.datingEnabled?[tile('Offen für ein Kennenlernen','Freiwillig und ab 18.','heart','encounters','data-mode="dating"')]:[]),
     ...(settings.hostedOffers?[tile('Gemeinsam ankommen','Betreute Treffen für diesen Abend.','users-round','encounters','data-mode="hosted"')]:[])
    ]:[];
    return heading('','Mein Abend')
     +(ways.length?`<section class="re-section"><h2>Mit anderen zusammenkommen</h2><div class="re-stack">${ways.join('')}</div></section>`:'')
     +groups.entry()
     +((experience.raffle?.enabled||settings?.contactsEnabled)?`<section class="re-section re-stack">${experience.raffle?.enabled?tile('Meine Lose','Bei einer offenen Verlosung mitmachen oder dein Los ansehen.','ticket','raffle-mine'):''}${settings?.contactsEnabled?tile('In Kontakt bleiben','Bestätigte Kontakte nach dem Abend wiederfinden.','contact-round','contacts'):''}</section>`:'')
     +(items.length?`<section class="re-section"><h2>Gemerkt</h2><div class="re-stack">${items.map(contentTile).join('')}</div></section>`:'');
  }
  function noticeIntro(){
    return heading('','Mitteilungen für deinen Abend','Erfahre, wenn das Team dir antwortet oder es eine Rückmeldung zu deinem Beitrag gibt.')
     +`<div class="re-stack re-section">${button('Mitteilungen einrichten','onboard-notices')}${button('Später','home','',true)}</div>`;
  }
  const safePortrait=url=>/^https:\/\/cdn\.sanity\.io\/images\//.test(url||'')?url:'';
  function personPortrait(person){const photo=safePortrait(person.avatarUrl),affiliation=person.affiliation||{type:'rudelbar',name:'Rudelbar-Team'},logo=safePortrait(affiliation.logoUrl)||asset(affiliation.type==='partner'?'rudelbar-partner.svg':'rudelbar-logo.png');return `<span class="re-person-avatar">${photo?`<img class="re-person-photo" src="${esc(photo)}" alt="Profilfoto ${esc(person.name)}" loading="lazy">`:esc(person.name.split(/\s+/).slice(0,2).map(part=>part[0]).join(''))}<span class="re-person-badge"><img src="${esc(logo)}" alt="${esc(affiliation.name)}"></span></span>`;}
  function help(){
   const people=experience.team||[],contacts=people.length?people.map(person=>`<div class="re-menu-row re-person-row">${personPortrait(person)}<div><strong>${esc(person.name)}</strong><p class="re-small">${esc([person.role,person.affiliation?.name].filter(Boolean).join(' · '))}</p></div></div>`).join(''):[...games().filter(g=>g.host).map(g=>({name:g.host,detail:[g.name,g.place].filter(Boolean).join(' · ')})),...modules().filter(m=>m.host).map(m=>({name:m.host,detail:[m.title,m.time].filter(Boolean).join(' · ')}))].map(p=>`<div class="re-menu-row"><div><strong>${esc(p.name)}</strong><p class="re-small">${esc(p.detail)}</p></div></div>`).join('');
   return (experience.stations?.some(s=>s.kind==='message')?`<div class="re-section">${tile('Dem Team schreiben','Deine Nachricht kommt direkt an.','messages-square','stations')}</div>`:'')+back()+heading('Das Rudel ist für dich da.','Eine Frage?\nEin Problem?','Du bist alleine hier oder weißt nicht, wo du anfangen sollst? Wir helfen dir beim Ankommen.')+locationBox('Komm zum Rudelbar-Team','Am Wagen, dort wo die Getränke ausgegeben werden.')+`<div class="re-invite re-section"><h3>Ein Hallo reicht.</h3><p>„Ich bin ${esc(state.name)} und würde gern dazukommen.“ Wir zeigen dir, was gerade los ist und wo du mitmachen kannst.</p></div><div class="re-section-head"><h2>Ansprechpersonen heute.</h2></div><div class="re-stack">${contacts}</div>`;
  }
  function stationContact(type,id,{includeMap=true}={}){
    const rows=(experience?.stations||[]).filter(s=>s.offerType===type&&s.offerId===id).flatMap(s=>{const interaction=stationInteraction(s,experience);return interaction&&(includeMap||interaction.action!=='map')?[{station:s,interaction}]:[];});
    return rows.length?'<div class="re-stack re-section re-station-contact">'+rows.map(({station:s,interaction:a})=>
      tile(a.label,a.action==='station'?'Antwort und Status findest du im Postfach.':a.description,a.icon,a.action,
       `${a.action==='station'?`data-id="${esc(s.id)}"`:''}${a.mode?` data-mode="${a.mode}"`:''}`)).join('')+'</div>':'';
  }
  function asset(file){return preview?`/abend-preview/assets/${file}`:`/assets/${file}`;}
  function render(){
    mapView?.destroy();mapView=null;root.dataset.view=view;live.setView(view,selected);
    const signedIn=!!experience&&!!state.name&&!['welcome','name','notice-intro'].includes(view);
    root.classList.toggle('has-navigation',signedIn);nav.hidden=!signedIn;
    root.classList.toggle('re-arrival',['welcome','name','home','overview'].includes(view));
    const pages={welcome,name:namePage,'notice-intro':noticeIntro,home,overview:home,map:mapHome,places,photos,contacts:contactsPage,drinks,activities,game,program,evening,help,stations:()=>live.renderPage('stations'),station:()=>live.renderPage('station',selected),messages:()=>live.renderPage('messages'),conversation:()=>live.renderPage('conversation',selected)};
    const keepPhotos=view==='photos'&&experience?.wall?.enabled&&photoMount;
    if(!keepPhotos){
      photoMount?.abort();photoMount=null;
      screen.innerHTML=(view.startsWith('rudel-')?groups.render():(pages[view]||home)())+((signedIn||!experience&&activeEventId)&&!preview?'<button type="button" class="re-text-link re-privacy-control" data-action="privacy">Datenschutz & Freigaben</button>':'');
      const host=screen.querySelector('[data-photos]');
      if(host){photoMount=new AbortController();memoryWall.open({host,signal:photoMount.signal});}
    }
    const tabs=[['home','house','Heute'],['evening','heart','Mein Abend'],['messages','messages-square','Postfach'],...(experience?.wall?.enabled?[['photos','images','Fotos']]:[])];
    const activeTab=['messages','conversation','rudel-chat','rudel-requests'].includes(view)?'messages':['evening','photos'].includes(view)?view:['rudel-detail','contacts'].includes(view)?'evening':'home';
    const unread=groups.unreadCount();
    nav.innerHTML=experience?tabs.map(([id,ic,label])=>`<button type="button" data-action="${id}" ${id===activeTab?'aria-current="page"':''}>${icon(ic)}<span>${label}</span>${id==='messages'&&unread?`<small class="re-inbox-count" aria-label="${unread} neu">${unread}</small>`:''}</button>`).join(''):'';
    root.classList.remove('is-editing');updateProfileEntry();icons();if(root.querySelector('[data-guest-map]')&&experience?.map)mapView=mountGuestMap({root:root.querySelector('[data-guest-map]'),map:experience.map,navigate:go,camera:mapCamera,ensureSession:options=>account.ensure(options),eventId:activeEventId,accessCode,preview,onVisit:id=>analytics.track({type:'stand.opened',refs:{standId:id}}),onAction:e=>analytics.track(e)});if(view==='map'&&selected)mapView?.focusBooth(selected);save();live.mountNotices();
  }
  function go(next,id='',push=true){
    if(!experience&&!['messages','conversation','rudel-chat','rudel-detail','rudel-requests'].includes(next))return;
    if(next==='overview'||next==='activities'&&!id)next='home';
    if(!state.name&&!['welcome','name','messages','conversation','rudel-invite'].includes(next))next='welcome';
    if(next==='station'){
      const action=stationInteraction(experience?.stations?.find(s=>s.id===id),experience);
      if(action?.action==='encounters'){encounters.open({initialMode:action.mode||''});return;}
      if(action?.action==='wall'){go('photos');return;}
      if(action?.action==='raffle'){raffle.open();return;}
    }
    if(next==='map'&&id)Object.assign(mapCamera,{zoom:1,panX:0,panY:0});
    document.activeElement?.blur?.();view=next;selected=id;
    if(push)history.pushState({view,selected},'',location.href);
    groups.onEnter(next,id);render();if(next==='contacts')loadContacts();window.scrollTo({top:0,behavior:'instant'});
    screen.querySelector('h1')?.setAttribute('tabindex','-1');screen.querySelector('h1')?.focus({preventScroll:true});if(next==='map'&&id)mapView?.focusBooth(id,{focus:true});live.onEnter(next);analytics.view(next,id);
  }
  root.addEventListener('click',async event=>{
    const target=event.target.closest('[data-action]');if(!target)return;
    const action=target.dataset.action;
    if(!experience&&!['reload','messages','conversation','privacy','profile','wall-mine','raffle-mine','rudel-chat','rudel-detail','rudel-requests'].includes(action))return;
    if(action==='menu-card-detail'){if(experience.menuCard){menuCard.open(experience.menuCard,target.dataset.id,target);icons();}return;}
    if(action==='bookmark'){const {kind,id}=target.dataset;state.saved=state.saved.some(s=>s.id===id&&s.kind===kind)?state.saved.filter(s=>s.id!==id||s.kind!==kind):[...state.saved,{kind,id}];save();render();
      screen.querySelector('[data-action="bookmark"]')?.focus({preventScroll:true});
      return;
    }
    if(action==='encounters'){await encounters.open({initialMode:target.dataset.mode||''});return;}
    if(action==='raffle'||action==='raffle-mine'){await raffle.open({mine:action==='raffle-mine'});return;}
    if(action==='wall-mine'){await memoryWall.open({mine:true});return;}
    if(action==='wall'||action==='photos'){analytics.track({type:'view.opened',view:'wall'});go('photos');return;}
    if(action==='contact-chat'){await encounters.chat(target.dataset.id);return;}
    if(action==='contacts-portal'){
      const returnUrl=new URL('/',location.origin);
      returnUrl.searchParams.set('abend',activeEventId);
      if(accessCode)returnUrl.searchParams.set('zugang',accessCode);
      returnUrl.searchParams.set('ansicht','mein-abend');
      try{sessionStorage.setItem('rudelbar:contacts:return',returnUrl.href);}catch{}
      location.assign('/kontakte.html?von=abend');return;
    }
    if(action==='onboard-notices'){go('home');await live.openNoticeSettings();return;}
    if(action==='profile'){account.open();return;}
    if(action==='privacy'){account.open({section:'privacy'});return;}
    if(action==='restart'){await restartGuest();return;}
    if(action==='reload'){location.reload();return;}
    go(action,target.dataset.id||'');
  });
  root.addEventListener('submit',event=>{
    if(event.target.id!=='invite-event-access')return;
    event.preventDefault();
    const input=event.target.elements.guestCode,entered=input.value.trim();let code=entered;
    try{
      const link=new URL(entered);
      code=link.searchParams.get('abend')===eventId?link.searchParams.get('zugang')||'':'';
    }catch{}
    if(!/^[a-zA-Z0-9_-]{16,100}$/.test(code)){input.setCustomValidity('Bitte den gültigen Gäste-Link oder Zugangscode für diesen Abend eingeben.');input.reportValidity();return;}
    const url=new URL(location.href);url.searchParams.set('zugang',code);location.assign(url);
  });
  root.addEventListener('submit',async event=>{if(event.target.id!=='name-form')return;event.preventDefault();const form=event.target,input=form.elements.firstname,name=input.value.trim(),submit=form.querySelector('[type=submit]');if(submit.disabled)return;if(!name){input.setCustomValidity('Verrätst du uns noch deinen Vornamen?');input.reportValidity();return;}submit.disabled=true;form.querySelector('[role=alert]')?.remove();try{await account.login(name.slice(0,32));if(!preview)go('notice-intro');}catch(error){const p=document.createElement('p');p.className='re-error';p.setAttribute('role','alert');p.textContent=error.message;submit.before(p);}finally{submit.disabled=false;}});
  root.addEventListener('input',event=>event.target.setCustomValidity?.(''));
  root.addEventListener('focusin',event=>root.classList.toggle('is-editing',event.target.matches('input,textarea,select')));
  root.addEventListener('focusout',()=>setTimeout(()=>root.classList.toggle('is-editing',document.activeElement?.matches('input,textarea,select')),0));
  window.addEventListener('popstate',event=>{const sheet=document.querySelector('.vm-stand-sheet[open]');if(sheet){sheet.close();history.pushState({view,selected},'',location.href);return;}go(event.state?.view||'home',event.state?.selected||'',false);});
  window.visualViewport?.addEventListener('resize',()=>{const focused=document.activeElement;if(!focused?.matches('input,textarea,select'))return;requestAnimationFrame(()=>{const bounds=focused.getBoundingClientRect(),vp=window.visualViewport;if(bounds.bottom>vp.offsetTop+vp.height-24)window.scrollBy({top:bounds.bottom-vp.offsetTop-vp.height+24,behavior:'instant'});});});
  function showClosed(event){photoMount?.abort();photoMount=null;mapView?.destroy();mapView=null;document.querySelectorAll('.vm-stand-sheet[open]').forEach(d=>d.close());
    activeEventId=event?.id||activeEventId;closedEvent=event;appReady=true;storageKey=`rudelbar:evening:${activeEventId}:v1`;try{const saved=JSON.parse(localStorage.getItem(storageKey));if(saved){state.name=String(saved.name||'').slice(0,32);state.saved=Array.isArray(saved.saved)?saved.saved:[];}}catch{}experience=null;updateProfileEntry();root.classList.remove('has-navigation','is-editing');root.dataset.view='closed';nav.hidden=true;
    root.querySelector('.re-header-place').textContent='Bis bald im Rudel.';
    screen.innerHTML=heading('Bis bald im Rudel.',event?.title||'Dieser Abend ist geschlossen.','Die App für diesen Abend ist gerade geschlossen. Wenn das Rudelbar-Team sie öffnet, kannst du hier mitmachen.')+button('Noch einmal nachsehen','reload')+'<div class="re-section">'+button('Meine Nachrichten','messages','',true)+(event?.raffleEnabled?button('Meine Gewinnaktionen','raffle-mine','',true):'')+(event?.wallEnabled?button('Meine Wall-Beiträge & Freigaben','wall-mine','',true):'')+(event?.contactsEnabled?'<a class="re-btn re-btn-secondary" href="/kontakte.html">Bestätigte Kontakte</a>':'')+button('Datenschutz & Freigaben','privacy','',true)+'</div>';icons();live.startNotices();if(!event?.raffleEnabled){const closedId=activeEventId;raffle.hasOwn().then(owned=>{if(owned&&activeEventId===closedId&&!experience&&!screen.querySelector('[data-action=raffle-mine]'))screen.querySelector('.re-section')?.insertAdjacentHTML('beforeend',button('Meine Gewinnaktionen','raffle-mine','',true));});}if(!event?.wallEnabled){const closedId=activeEventId;memoryWall.hasOwn().then(owned=>{if(owned&&activeEventId===closedId&&!experience&&!screen.querySelector('[data-action=wall-mine]'))screen.querySelector('.re-section')?.insertAdjacentHTML('beforeend',button('Meine Wall-Beiträge & Freigaben','wall-mine','',true));});}if(query.get('kontext')==='raffle')raffle.open();else if(query.get('wall')==='1')memoryWall.open({mine:true});else if(query.get('postfach')==='1'||query.get('anfrage')){if(query.get('anfrage'))live.openConversation(query.get('anfrage'));else go('messages');}
  }
  screen.innerHTML='<p class="re-lead">Dein Abend wird geladen …</p>';
  try{
    const endpoint=preview?`/api/abend/${templatePreview?'templates':'events'}/${encodeURIComponent(preview)}/preview`:`/api/experience${eventId?'?abend='+encodeURIComponent(eventId):''}${accessCode?'&zugang='+encodeURIComponent(accessCode):''}`;
    const response=await fetch(endpoint,{credentials:'same-origin',cache:'no-store'}),result=await response.json();
    if(response.status===404&&initialInvite&&eventId){
      screen.innerHTML=heading('','Einladung zum Rudel','Wenn der Abend privat ist, brauchst du zuerst seinen Gästezugang.')
        +'<form class="re-form" id="invite-event-access"><div class="re-field"><label for="invite-guest-code">Gäste-Link oder Zugangscode</label><input id="invite-guest-code" name="guestCode" maxlength="600" autocomplete="off" required></div><button class="re-btn" type="submit">Weiter zur Einladung</button></form>';
      icons();return;
    }
    if(!response.ok)throw new Error(result.error||'Dieser Abend kann gerade nicht geladen werden.');
    if(result.state==='closed'){showClosed(result.event);return;}
    experience=result.experience;appReady=true;activeEventId=experience?.eventId||activeEventId;
    if(!experience)throw new Error('Für diesen Abend gibt es noch kein Programm.');
    storageKey=`rudelbar:evening:${experience.eventId}:v1${preview?':preview':''}`;
    try{const saved=JSON.parse(localStorage.getItem(storageKey));if(saved){state.name=String(saved.name||'').slice(0,32);state.saved=Array.isArray(saved.saved)?saved.saved.filter(s=>s&&['game','program'].includes(s.kind)&&typeof s.id==='string').slice(0,100):[];}}catch{}
    state.saved=state.saved.filter(s=>s.kind==='game'?games().some(g=>g.id===s.id):modules().some(m=>m.key===s.id));
    document.title=`Rudelbar · ${experience.event.venue}`;
    root.setAttribute('aria-label','Rudelbar: '+experience.event.title);
    if(!preview){const manifest=document.createElement('link');manifest.rel='manifest';manifest.href='/api/manifest?abend='+encodeURIComponent(experience.eventId)+(accessCode?'&zugang='+encodeURIComponent(accessCode):'');document.head.append(manifest);}
    root.querySelector('.re-header-place').innerHTML=`Dein Abend in<strong>${esc(experience.event.venue)}</strong>`;
    root.querySelector('.re-brand').dataset.action='home';
    if(preview){const bar=document.createElement('a');bar.href='/abendplan.html';bar.className='re-preview-link';bar.textContent='← Zur Abendplanung · gespeicherter Entwurf';document.body.prepend(bar);}
    if(!preview&&experience.eventId){
      const refreshEndpoint=`/api/experience?abend=${encodeURIComponent(experience.eventId)}${accessCode?'&zugang='+encodeURIComponent(accessCode):''}`;
      let checking=false;
      const check=async()=>{if(checking||document.visibilityState==='hidden')return;checking=true;try{const r=await fetch(refreshEndpoint,{cache:'no-store'}),data=await r.json();if(data.state==='closed')showClosed(data.event);else if(r.ok&&data.experience){const changed=experience?.revision!==data.experience.revision;experience=data.experience;if(changed&&!['welcome','name'].includes(view))render();}}catch{}finally{checking=false;}};
      watchLiveUpdates(check,{topics:['configuration'],fallbackMs:60000,enabled:()=>!!state.name,fallbackEnabled:()=>account.state.status==='active'});
    }
    view=initialInvite&&experience.features?.rudelGroups?'rudel-invite':state.name?(query.get('ansicht')==='mein-abend'?'evening':'home'):'welcome';history.replaceState({view,selected:''},'',location.href);groups.onEnter(view);render();account.check();if(query.get('kontext')==='raffle')raffle.open();else if(query.get('wall')==='1')memoryWall.open({mine:true});else if(query.get('postfach')==='1'||query.get('anfrage')){if(query.get('anfrage'))live.openConversation(query.get('anfrage'));else go('messages');}
  }catch(error){nav.hidden=true;root.querySelector('.re-header-place').textContent='Gemeinsam. Überall.';screen.innerHTML=heading('Wir sind gleich wieder da.','Ein kurzer Moment.',error.message)+button('Erneut versuchen','reload');icons();}
})();
