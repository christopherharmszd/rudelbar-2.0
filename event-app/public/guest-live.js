import {watchLiveUpdates} from './live-updates.js';
import {stationInteraction} from './station-actions.js';
import {createGuestSession} from './guest-session.js';
import {normalizeGuestError,guestError} from './guest-access.js';
import {createNotificationCenter} from './notifications.js?v=192-feedback';
export function createGuestLive({root,screen,getExperience,getEventId,getName,accessCode,preview,navigate,update,onAction,onOpenChat,onOpenWall,onOpenRaffle,onOpenPair,getExtraInbox,loadExtraInbox,onAuthRequired=()=>{}}){
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const icon=n=>`<i data-lucide="${n}" aria-hidden="true"></i>`;
 const state={page:'',selected:'',filter:'all',requests:[],detail:null,loading:false,sending:false,error:'',drafts:{},replyDraft:'',pendingKeys:{}};
 const activeStatuses=['new','queued','in_progress'];
 let viewVersion=0,conversationLoad=0,refreshing=false;
 const notices=createNotificationCenter({api,initialize:async()=>{if(getExperience())await ensureSession();},openRequest:id=>loadConversation(id),onChange:()=>{if(state.page==='messages')update();},role:'guest',updatesUrl:()=>'/api/guest/updates?abend='+encodeURIComponent(getEventId()),storageKey:()=> 'rudelbar:notifications:guest:'+getEventId(),disabled:!!preview});
 const btn=(label,action,extra='',secondary=false)=>`<button type="button" class="re-btn ${secondary?'re-btn-secondary':''}" data-live-action="${action}" ${extra}>${label}</button>`;
 const back=()=>`<button type="button" class="re-back" data-live-action="home">${icon('chevron-left')}Dein Abend</button>`;
 const time=t=>new Intl.DateTimeFormat('de-DE',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Berlin'}).format(new Date(t));
 const status=r=>({new:'Beim Team angekommen',queued:r.kind==='karaoke'?'Auf der Karaoke-Liste':'Eingeplant',in_progress:r.kind==='karaoke'?'Du bist dran':'In Bearbeitung',done:r.kind==='music'?'Gespielt':r.kind==='karaoke'?'Gesungen':'Erledigt',declined:'Heute nicht möglich',cancelled:'Zurückgezogen'}[r.status]||r.status);
 const stations=()=>getExperience()?.stations||[];
 async function api(path,method='GET',body){
  if(preview)throw new Error('Die Vorschau zeigt die Formulare. Senden ist in der geöffneten Gäste-App möglich.');
  const [route,...rest]=path.split('&'),url='/api/guest'+route+(method==='GET'?'?abend='+encodeURIComponent(getEventId())+(rest.length?'&'+rest.join('&'):''):'');
  const response=await fetch(url,{method,credentials:'same-origin',cache:'no-store',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify({...body,eventId:getEventId(),accessCode}):undefined}),data=await response.json();
  if(!response.ok){if(response.status===401){guestSession.invalidate();notices.stop();onAuthRequired();}const error=new Error(data.error||'Gerade nicht erreichbar.');error.status=response.status;throw normalizeGuestError(error);}return data;
 }
 const guestSession=createGuestSession({getName,connect:name=>api('/session','POST',{name}),verify:()=>api('/profile')});
 const ensureSession=guestSession.ensure;
 function heading(kicker,title,lead=''){return `${kicker?`<div class="re-kicker">${esc(kicker)}</div>`:''}<h1>${esc(title)}</h1>${lead?`<p class="re-lead">${esc(lead)}</p>`:''}`;}
 function field(name,label,value='',extra=''){return `<div class="re-field"><label for="live-${name}">${label}</label><input id="live-${name}" name="${name}" value="${esc(value)}" ${extra}></div>`;}
 function stationPage(id){
  const station=stations().find(s=>s.id===id);if(!station)return stationList();
  const interaction=stationInteraction(station,getExperience());
  if(interaction&&interaction.action!=='station')return back()+heading('Komm dazu.',station.name,station.description||interaction.description)+`<div class="re-section"><button type="button" class="re-btn" data-action="${interaction.action}" ${interaction.mode?`data-mode="${interaction.mode}"`:''}>${esc(interaction.label)}</button></div>`;
  const draft=state.drafts[id]||{},kind=station.kind;
  const fields=kind==='message'?field('subject','Worum geht es?',draft.subject||'','maxlength="120" placeholder="z. B. Eine Frage zum Spielen"')+`<div class="re-field"><label for="live-text">Deine Nachricht</label><textarea id="live-text" name="text" maxlength="2000" rows="4" required>${esc(draft.text||'')}</textarea></div>`:field('song',kind==='karaoke'?'Was möchtest du singen?':'Welchen Song wünschst du dir?',draft.song||'','maxlength="160" required placeholder="Songtitel"')+field('artist','Interpret:in · optional',draft.artist||'','maxlength="160"')+(kind==='karaoke'?`<div class="re-field"><label for="live-format">Wie möchtest du singen?</label><select id="live-format" name="format">${[['solo','Allein'],['duet','Als Duett / ich suche jemanden'],['group','Mit einer Gruppe']].map(([key,label])=>`<option value="${key}" ${draft.format===key?'selected':''}>${label}</option>`).join('')}</select></div>`:'')+`<div class="re-field"><label for="live-note">Noch ein Hinweis? · optional</label><textarea id="live-note" name="note" maxlength="1200" rows="3">${esc(draft.note||'')}</textarea></div>`;
  const returnTo=station.offerType==='program'&&station.offerId?
   `<button type="button" class="re-back" data-action="program" data-id="${esc(station.offerId)}">${icon('chevron-left')}Zum Angebot</button>`:
   station.kind==='message'&&!station.offerId?`<button type="button" class="re-back" data-action="stations">${icon('chevron-left')}Kontakt zum Team</button>`:back();
  return returnTo+(station.imageUrl?`<img class="re-detail-photo" src="${esc(station.imageUrl)}" alt="${esc(station.imageAlt||station.name)}">`:'')+heading('',kind==='music'?'Song wünschen':kind==='karaoke'?'Zum Singen anmelden':station.name,station.description)+(station.place?`<p class="re-small">${icon('map-pin')}${esc(station.place)}</p>`:'')+(station.contactEnabled===false?'<p class="re-small re-section">Sprich das Team direkt vor Ort an.</p>':station.accepting===false?`<div class="re-invite re-section"><h3>Der Eingang macht kurz Pause.</h3><p>Neue Anfragen sind gerade pausiert. Auf bestehende Nachrichten bekommst du weiterhin Antworten.</p>${btn('Meine Nachrichten','messages','',true)}</div>`:`<form id="live-request" class="re-form" data-station="${station.id}">${fields}${field('location','Wo bist du? · optional',draft.location||'','maxlength="160" placeholder="z. B. Tisch A oder am Kicker"')}<div data-live-error hidden></div><button type="submit" class="re-btn re-compact-action">${kind==='music'?'Song wünschen':kind==='karaoke'?'Zum Singen anmelden':'Nachricht senden'} ${icon('send')}</button><p class="re-small">${esc(getName())}, Status und Antworten findest du anschließend in deinem Postfach.</p></form>`);
 }
 function stationList(){
  const contacts=stations().filter(station=>station.kind==='message'&&!station.offerId&&stationInteraction(station,getExperience())?.action==='station');
  const links=contacts.map(station=>`<button type="button" class="re-tile" data-action="station" data-id="${esc(station.id)}">
   <span class="re-icon">${icon('messages-square')}</span><span class="re-tile-copy"><span class="re-tile-title">${esc(station.name)}</span>
   <span class="re-tile-sub">${esc(station.accepting===false?'Neue Anfragen gerade pausiert':station.description||'Schreib dem Rudelbar-Team.')}</span></span>${icon('arrow-right')}</button>`).join('');
  return back()+heading('','Kontakt zum Team','Hier erreichst du das Rudelbar-Team mit Fragen oder wenn du Hilfe brauchst.')
   +`<div class="re-stack re-section">${links||'<p class="re-lead">Sprich das Rudelbar-Team vor Ort an.</p>'}</div>`;
 }


 function requestList(){
  const unreadIds=new Set(notices.items.map(item=>item.id)),filter=state.filter;
  const matches=unread=>filter==='all'||(filter==='unread')===Boolean(unread);
  const marker=unread=>unread?'<small class="re-rudel-new">Neu</small>':'';
  const chats=getExtraInbox?.({matches,unreadIds})||'';
  const changes=notices.history.filter(item=>matches(item.unread)).map(item=>`<button type="button" class="re-tile" data-live-action="conversation" data-id="${esc(item.id)}" data-seq="${item.seq}">
   <span class="re-tile-copy"><span class="re-tile-title">${esc(item.subject)} ${marker(item.unread)}</span><span class="re-tile-sub">${esc(item.stationName)}</span></span>${icon('chevron-right')}</button>`).join('');
  const requests=state.requests.filter(request=>matches(unreadIds.has(request.id))).map(r=>`<button class="re-tile re-request-tile" type="button" data-live-action="conversation" data-id="${esc(r.id)}">
   <span class="re-tile-copy"><span class="re-pill re-status-${r.status}">${esc(status(r))}</span><span class="re-tile-title">${esc(r.subject)} ${marker(unreadIds.has(r.id))}</span>
   <span class="re-tile-sub">${esc(r.stationName)} · ${time(r.updatedAt)}</span>${r.preview?`<span class="re-tile-sub">${esc(r.preview)}</span>`:''}</span>${icon('chevron-right')}</button>`).join('');
  const section=(title,rows)=>rows?`<section class="re-inbox-group"><h2>${title}</h2><div class="re-stack">${rows}</div></section>`:'';
  const filterBar=['all','unread','read'].map((value,index)=>`<button type="button" class="re-btn re-btn-secondary" data-live-action="filter" data-id="${value}" aria-pressed="${filter===value}">${['Alle','Ungelesen','Gelesen'][index]}</button>`).join('');
  const empty={all:'Hier findest du deine Gespräche und Rückmeldungen.',unread:'Du hast keine ungelesenen Nachrichten.',read:'Du hast keine gelesenen Nachrichten.'}[filter];
  return heading('','Postfach')+`<div class="re-inbox-filters" role="group" aria-label="Nachrichten filtern">${filterBar}</div>`
   +(state.loading?'<p class="re-small">Nachrichten werden geladen …</p>':'')+(state.error?guestError(state.error):'')
   +section('Gespräche und Einladungen',chats)+section('Anfragen ans Team',requests)+section('Rückmeldungen',changes)
   +(!state.loading&&!state.error&&!chats&&!requests&&!changes?`<p class="re-lead">${empty}</p>`:'');
 }
 function conversation(){
  const detail=state.detail;if(!detail)return requestList();const r=detail.request;
  const initial=r.kind==='message'?r.payload.text:[r.payload.artist?'Von '+r.payload.artist:'',r.kind==='karaoke'?({solo:'Du singst allein.',duet:'Du möchtest als Duett singen.',group:'Du singst mit einer Gruppe.'}[r.payload.format]):'',r.payload.note].filter(Boolean).join('\n');
  return `<button type="button" class="re-back" data-live-action="messages">${icon('chevron-left')}Dein Postfach</button>`+heading(r.stationName,r.subject)+(state.error?guestError(state.error):'')+`<span class="re-pill re-status-${r.status}">${esc(status(r))}</span>${initial?`<div class="re-message re-message-visitor re-section"><div class="re-message-meta"><strong>Du</strong></div><p class="re-message-copy">${esc(initial)}</p>${r.location?`<p class="re-small">${icon('map-pin')}${esc(r.location)}</p>`:''}</div>`:''}<div class="re-conversation" aria-label="Nachrichtenverlauf">${detail.messages.map(m=>`<article class="re-message re-message-${m.direction}">${m.direction!=='system'?`<div class="re-message-meta"><strong>${m.direction==='visitor'?'Du':esc(m.author||'Rudelbar-Team')}</strong><span>${time(m.createdAt)}</span></div>`:''}<p>${esc(m.body)}</p></article>`).join('')||'<p class="re-small">Deine Anfrage ist angekommen. Das Team meldet sich hier bei dir.</p>'}</div>${getExperience()&&r.status!=='cancelled'?`<form id="live-reply" class="re-form"><div class="re-field"><label for="guest-reply">Deine Antwort ans Team</label><textarea id="guest-reply" name="reply" maxlength="2000" rows="3" required>${esc(state.replyDraft)}</textarea></div><div data-live-error hidden></div><button type="submit" class="re-btn re-compact-action">Antwort senden ${icon('send')}</button></form>`:!getExperience()?'<p class="re-small re-section">Der Abend ist geschlossen. Deine bisherigen Nachrichten bleiben hier lesbar.</p>':''}${activeStatuses.includes(r.status)&&getExperience()?`<button type="button" class="re-text-link" data-live-action="cancel">Anfrage zurückziehen</button>`:''}`;
 }
 function renderPage(page,id){state.page=page;state.selected=id||'';if(page==='stations')return stationList();if(page==='station')return stationPage(id);if(page==='messages')return requestList();if(page==='conversation')return conversation();return '';}
 async function loadList(){state.loading=true;state.error='';update();try{if(getExperience())await ensureSession();const [result]=await Promise.all([api('/requests'),loadExtraInbox?.(),notices.poll()]);state.requests=result.requests;}catch(error){state.error=error.message;}finally{state.loading=false;update();}}
 async function loadConversation(id,seq){if(['dating-','dance-','play-','contact-'].some(prefix=>id.startsWith(prefix))){onOpenPair?.(id.slice(id.indexOf('-')+1));return;}if(id.startsWith('raffle-')){onOpenRaffle?.(id);return;}if(id.startsWith('wall-')){onOpenWall?.(id,seq??notices.history.find(item=>item.id===id)?.seq??0);return;}if(id.startsWith('chat-')){onOpenChat?.(id);return;}const load=++conversationLoad,version=viewVersion;state.error='';try{const detail=await api('/requests/'+id);if(load!==conversationLoad||version!==viewVersion)return;state.detail=detail;state.selected=id;state.replyDraft='';navigate('conversation',id);notices.mark(id,detail.activitySeq);}catch(error){if(load!==conversationLoad||version!==viewVersion)return;state.error=error.message;navigate('messages');}}
 function showError(form,error){const node=form.querySelector('[data-live-error]');node.innerHTML=guestError(error);node.hidden=false;node.querySelector('[role=alert]')?.focus();node.scrollIntoView({block:'nearest'});}
 root.addEventListener('rudelbar-access-restored',()=>{state.error='';if(state.page==='messages')loadList();else root.querySelectorAll('[data-live-error]').forEach(node=>{node.hidden=true;node.replaceChildren();});});
 root.addEventListener('click',event=>{
  const node=event.target.closest('[data-live-action]');if(!node)return;const action=node.dataset.liveAction;if(action==='social-pair'){onOpenPair?.(node.dataset.id);return;}
  if(action==='home'){if(getExperience())navigate('home');else location.reload();}
  if(action==='stations')navigate('stations');
  if(action==='messages')navigate('messages');
  if(action==='conversation')loadConversation(node.dataset.id,node.dataset.seq?Number(node.dataset.seq):undefined);
  if(action==='filter'){state.filter=node.dataset.id;update();screen.querySelector('[data-live-action="filter"][aria-pressed="true"]')?.focus();}
  if(action==='cancel'){
    const r=state.detail?.request;if(!r)return;node.disabled=true;
    api('/requests/'+r.id,'POST',{input:{cancel:true,revision:r.revision}}).then(result=>{state.detail=result;update();}).catch(error=>{state.error=error.message;update();});
  }
 });
 root.addEventListener('input',event=>{
  const form=event.target.closest('#live-request');if(form){state.drafts[form.dataset.station]=Object.fromEntries(new FormData(form));}
  if(event.target.closest('#live-reply'))state.replyDraft=event.target.value;
 });
 root.addEventListener('change',event=>{const form=event.target.closest('#live-request');if(form)state.drafts[form.dataset.station]=Object.fromEntries(new FormData(form));});
 root.addEventListener('submit',async event=>{
  const form=event.target;if(!['live-request','live-reply'].includes(form.id))return;
  event.preventDefault();if(state.sending||!form.reportValidity())return;state.sending=true;const submit=form.querySelector('[type=submit]'),version=viewVersion,request=state.detail?.request,reply=state.replyDraft;submit.disabled=true;
  try{
   await ensureSession();
   if(form.id==='live-request'){
    const id=form.dataset.station,clientKey=state.pendingKeys[id]||crypto.randomUUID();state.pendingKeys[id]=clientKey;
    onAction?.({type:'action.started',action:stations().find(s=>s.id===id)?.kind||'message',key:clientKey+'-started'});
    const result=await api('/requests','POST',{stationId:id,clientKey,input:Object.fromEntries(new FormData(form))});delete state.pendingKeys[id];delete state.drafts[id];if(version===viewVersion)await loadConversation(result.request.id);
   }else{
    const result=await api('/requests/'+request.id,'POST',{input:{reply,revision:request.revision}});if(version===viewVersion&&state.selected===request.id){state.detail=result;state.replyDraft='';update();}
   }
  }catch(error){if(form.id==='live-request')onAction?.({type:'action.failed',action:stations().find(s=>s.id===form.dataset.station)?.kind||'message',errorCode:({400:'validation',401:'unauthorized',403:'unauthorized',409:'conflict',429:'rate-limit'})[error.status]||(error.status?'server':'network')});if(form.isConnected)showError(form,error);}finally{state.sending=false;submit.disabled=false;}
 });
 async function refresh(){
  if(preview||!['messages','conversation'].includes(state.page)||state.loading||state.sending||refreshing||document.visibilityState==='hidden')return;
  refreshing=true;const version=viewVersion,id=state.selected;
  try{const [listing]=await Promise.all([api('/requests'),state.page==='messages'?loadExtraInbox?.():null]);let detail=null;if(state.page==='conversation'&&id)detail=await api('/requests/'+id);
   if(version!==viewVersion||state.sending)return;
   state.requests=listing.requests;if(detail&&(!state.detail||detail.request.revision>=state.detail.request.revision))state.detail=detail;
   if(detail)notices.mark(id,detail.activitySeq);
   const focused=document.activeElement,typing=focused?.name==='reply',caret=typing?focused.selectionStart:null,scroll=window.scrollY;update();if(typing){const input=screen.querySelector('[name=reply]');input?.focus({preventScroll:true});if(input&&caret!==null)input.setSelectionRange(caret,caret);}window.scrollTo({top:scroll,behavior:'instant'});
  }catch{}finally{refreshing=false;}
 }
 watchLiveUpdates(refresh,{topics:['inbox','configuration'],enabled:()=>guestSession.ready});
 return {api,checkSession:guestSession.check,signIn:guestSession.signIn,openNoticeSettings:()=>notices.open({setup:true}),mark:(id,seq)=>notices.mark(id,seq),ensureSession,renderPage,startNotices(){notices.resume();return notices.start();},mountNotices:()=>notices.mount(),openConversation:loadConversation,setView(page,id){if(page!==state.page||(id||'')!==state.selected)viewVersion++;state.page=page;state.selected=id||'';},onEnter(page){if(page==='messages')loadList();},requestCount:()=>state.requests.length,async logout(){await api('/logout','POST',{});notices.stop();guestSession.invalidate();state.requests=[];state.detail=null;state.replyDraft='';}};
}
