import {preparePhoto} from './photo-preview.js';
import {watchLiveUpdates} from './live-updates.js';
import {guestAccessError,guestError} from './guest-access.js';
import {drawQR} from './assets/qr.mjs';

const statusText={
 pending:'Anfrage gesendet',
 denied:'Anfrage abgelehnt',
 removed:'Mitgliedschaft beendet'
};
const stamp=new Intl.DateTimeFormat('de-DE',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Berlin'});
const active=group=>group.state==='active';
export const isRudelInvite=value=>typeof value==='string'&&/^[a-f0-9]{48}$/.test(value);

export function rudelInviteLink({origin,eventId,invite,guestCode}){
 const url=new URL('/',origin);
 url.searchParams.set('abend',eventId);
 if(guestCode)url.searchParams.set('zugang',guestCode);
 url.searchParams.set('einladung',invite);
 return url.href;
}

export function createGuestGroups({root,api,ensureSession,navigate,update,esc,icon,enabled,ready,eventId,accessCode,invite,preview}){
 let view='',groupId='',summary=null,detail=null,chat=null,invitation=null;
 let loading=false,busy=false,error=null,info='',requestId=0,summaryWork=null;
 let name='',message='',createKey=crypto.randomUUID(),sendKey=crypto.randomUUID(),attached=null,attachmentUrl='',preparing=false;
 const photoPath=(id,photoId)=>'/api/guest/rudel-media/'+encodeURIComponent(id)+'/'+encodeURIComponent(photoId)+'?'+new URLSearchParams({abend:eventId()});
 function clearAttachment(){
  if(attachmentUrl)URL.revokeObjectURL(attachmentUrl);
  attached=null;attachmentUrl='';
 }

 const button=(label,action,attrs='',secondary=false)=>'<button type="button" class="re-btn '+(secondary?'re-btn-secondary':'')+'" '+attrs+' data-rudel="'+action+'">'+label+'</button>';
 const tabButton=(label,action,value='',symbol='users-round')=>'<button type="button" class="re-tile re-rudel-tile" data-action="'+action+'" data-id="'+esc(value)+'"><span class="re-icon">'+icon(symbol)+'</span><span class="re-tile-copy"><strong class="re-tile-title">'+label+'</strong></span>'+icon('arrow-right')+'</button>';
 const back=(label,action)=>'<button type="button" class="re-back" data-action="'+action+'">'+icon('chevron-left')+label+'</button>';
 const feedback=()=>error?guestError(error):info?'<p role="status" class="re-rudel-status">'+esc(info)+'</p>':'';
 const goGroup=(target)=>'data-id="'+esc(target)+'"';
 const request=(operation,input={})=>api('/rudel','POST',{operation,...input});
 const read=(operation,args={})=>api('/rudel&'+new URLSearchParams({operation,...args}));
 const viewHasSummary=()=>['evening','messages','rudel-requests'].includes(view);
 const panel=()=>root.querySelector('[data-rudel-panel]');

 async function loadSummary(){
  if(!enabled()||preview||!ready())return;
  if(!summaryWork)summaryWork=read('list').then(value=>{summary=value;}).finally(()=>{summaryWork=null;});
  return summaryWork;
 }
 function unreadCount(){return (summary?.groups.filter(g=>g.unread).length||0)+(summary?.requests.length||0);}
 function entry(){
  if(!enabled())return '';
  const groups=summary?.groups||[],memberships=groups.filter(active);
  const cards=memberships.length?memberships.map(group=>'<article class="re-rudel-card">'
   +tabButton(esc(group.name),'rudel-detail',group.id)
   +(group.members?.length?'<p class="re-small">'+group.members.map(esc).join(' · ')+'</p>':'')
   +'<div class="re-rudel-actions">'+(group.admin&&summary?.open!==false?'<button type="button" class="re-btn re-btn-secondary" data-action="rudel-detail" data-id="'+esc(group.id)+'">Einladen</button>':'')
   +'<button type="button" class="re-btn re-btn-secondary" data-action="rudel-chat" data-id="'+esc(group.id)+'">Gespräch öffnen</button></div></article>').join('')
   :(summary?.open===false?'':tabButton('Ein Rudel gründen','rudel-create')+'<p class="re-small">Lade deine Leute per Link oder QR-Code ein.</p>');
  return '<section class="re-rudel-overview re-section"><h2>Mein Rudel</h2><div class="re-stack">'+cards
   +groups.filter(group=>!active(group)).map(group=>'<p class="re-small">'+esc(group.name)+' · '+esc(statusText[group.state]||'')+'</p>').join('')
   +'</div>'+((view==='evening')?feedback():'')+'</section>';
 }
 function inbox({matches=()=>true}={}){
  if(!enabled()||!summary)return '';
  const requestCount=summary.requests.length;
  return (requestCount&&matches(true)?tabButton(requestCount===1?'Eine Beitrittsanfrage':requestCount+' Beitrittsanfragen','rudel-requests'):'')
   +summary.groups.filter(group=>active(group)&&matches(group.unread)).map(group=>tabButton(esc(group.name)+(group.unread?'<small class="re-rudel-new">Neu</small>':''),'rudel-chat',group.id,'messages-square')).join('');
 }
 function title(text,body='',parent='evening',backLabel='Mein Abend'){
  return back(backLabel,parent)+'<section data-rudel-panel><h1>'+esc(text)+'</h1>'+feedback()+body+'</section>';
 }
 function invitePage(){
  if(!invitation)return title('Einladung zum Rudel',!error&&loading?'<p>Einladung wird geladen …</p>':'','home','Heute');
  const status=statusText[invitation.state]||'';
  let action=button('Beitritt anfragen','request');
  if(invitation.state==='active')action=tabButton('Zum Rudelgespräch','rudel-chat',invitation.id);
  else if(status)action='<p class="re-rudel-status" role="status">'+esc(status)+'</p>';
  return title(invitation.name,'<p class="re-lead">Du bist eingeladen, diesem privaten Rudel beizutreten.</p><div class="re-section">'+action+'</div>','home','Heute');
 }
 function detailPage(){
  if(!detail)return title('Mein Rudel',loading?'<p>Rudel wird geladen …</p>':'');
  const d=detail;
  const invitation=d.invite?'<div class="re-rudel-actions">'+button('Link teilen','share')+button('QR-Code zeigen','qr','',true)+button('Link erneuern','rotate','',true)+'</div>':'';
  const people=d.members.map(m=>'<li><span>'+esc(m.name)+(m.self?' · du':'')+(m.admin?' · Admin':'')+'</span>'
   +(d.admin&&!m.self&&d.open?'<div class="re-rudel-member-actions">'+button('Admin-Rolle übergeben','transfer',goGroup(m.id),true)+button('Entfernen','remove',goGroup(m.id),true)+'</div>':'')+'</li>').join('');
  return title(d.name,tabButton('Zum Rudelgespräch','rudel-chat',d.id)+invitation+'<section class="re-section"><h2>Mitglieder</h2><ul class="re-rudel-members">'+people+'</ul></section>'
   +(!d.admin?button('Rudel verlassen','leave','',true):'')
   +(d.open?'<button type="button" class="re-text-link re-game-bookmark" data-action="rudel-create">Weiteres Rudel gründen</button>':''));
 }
 function requestsPage(){
  const items=summary?.requests||[];
  return title('Beitrittsanfragen',items.length?'<ul class="re-rudel-members">'+items.map(r=>'<li><span><strong>'+esc(r.name)+'</strong> · '+esc(r.groupName)+'</span><div class="re-rudel-actions">'
   +button('Annehmen','approve','data-group="'+esc(r.groupId)+'" '+goGroup(r.participantId))
   +button('Ablehnen','deny','data-group="'+esc(r.groupId)+'" '+goGroup(r.participantId),true)+'</div></li>').join('')+'</ul>'
   :'<p class="re-lead">'+(loading?'Anfragen werden geladen …':'Gerade gibt es keine offenen Anfragen.')+'</p>','messages','Postfach');
 }
 function chatPage(){
  if(!chat)return title('Rudelgespräch',loading?'<p>Gespräch wird geladen …</p>':'','messages','Postfach');
  const items=chat.messages.map(m=>'<li class="re-rudel-message'+(m.mine?' is-mine':'')+'"><small>'+esc(m.mine?'Du':m.name)+' · '+stamp.format(m.createdAt)+'</small>'+(m.body?'<p>'+esc(m.body)+'</p>':'')
    +(m.photoId?'<a class="re-rudel-photo" href="'+esc(photoPath(chat.id,m.photoId))+'" target="_blank" rel="noopener"><img src="'+esc(photoPath(chat.id,m.photoId))+'" loading="lazy" alt="Foto aus dem Rudel"></a>':'')+'</li>').join('');
  return title(chat.name,
   '<p class="re-small re-rudel-audience">Für die Mitglieder dieses Rudels.</p>'
   +(chat.more?button('Ältere Nachrichten','older','',true):'')
   +(items?'<ol class="re-rudel-thread">'+items+'</ol>':'<p class="re-lead">Hier könnt ihr euch für den Abend abstimmen.</p>')
   +(chat.open?'<form class="re-form" data-rudel-form="send"><div class="re-field"><label for="rudel-message">Nachricht</label><textarea id="rudel-message" name="rudelMessage" rows="3" maxlength="2000">'+esc(message)+'</textarea></div>'
    +'<label class="re-rudel-photo-input">Foto hinzufügen<input name="rudelPhoto" type="file" accept="image/jpeg,image/png,image/webp"></label>'
    +(attachmentUrl?'<img class="re-rudel-photo-preview" src="'+esc(attachmentUrl)+'" alt="Dein ausgewähltes Foto">'+button('Foto entfernen','remove-photo','',true):'')
    +(preparing?'<p role="status">Foto wird vorbereitet …</p>':'')
    +'<button class="re-btn re-compact-action" type="submit" '+(preparing?'disabled':'')+'>Senden</button></form>':'<p class="re-small">Das Gespräch kann gelesen werden.</p>'),
   'messages','Postfach');
 }
 function render(){
  if(view==='rudel-create')return title('Ein Rudel gründen',preview?'<p>Rudel können in der geöffneten Gäste-App angelegt werden.</p>':'<form class="re-form" data-rudel-form="create"><div class="re-field"><label for="rudel-name">Name eures Rudels</label><input id="rudel-name" name="rudelName" value="'+esc(name)+'" maxlength="64" required></div><button type="submit" class="re-btn re-compact-action">Rudel gründen</button></form>','home','Heute');
  if(view==='rudel-invite')return invitePage();
  if(view==='rudel-detail')return detailPage();
  if(view==='rudel-requests')return requestsPage();
  if(view==='rudel-chat')return chatPage();
  return '';
 }
 function redraw(){
  const input=document.activeElement;
  const field=input?.name==='rudelMessage'||input?.name==='rudelName'?{name:input.name,start:input.selectionStart,end:input.selectionEnd}:null;
  const scroll=window.scrollY;
  update();
  if(field){
   const next=root.querySelector('[name="'+field.name+'"]');
   next?.focus({preventScroll:true});
   if(next&&field.start!==null)next.setSelectionRange(field.start,field.end);
  }
  window.scrollTo({top:scroll,behavior:'instant'});
 }
 async function markRead(value){
  const last=value.messages.at(-1)?.seq;
  if(!last||last<=value.readSeq||document.visibilityState==='hidden')return;
  try{
   await request('mark',{groupId:value.id,seq:last});
   if(chat?.id===value.id)chat.readSeq=Math.max(chat.readSeq,last);
   const cached=summary?.groups.find(group=>group.id===value.id);
   if(cached)cached.unread=false;
  }catch{}
 }
 async function refresh({first=false}={}){
  if(preview||busy||!enabled())return;
  if(!first&&!ready())return;
  const revision=++requestId,activeView=view,id=groupId;
  if(viewHasSummary()||activeView==='home'){
   try{await loadSummary();}catch(problem){if(activeView==='rudel-requests'&&revision===requestId)error=problem;}
   if(revision===requestId){loading=false;redraw();}
   return;
  }
  if(!['rudel-invite','rudel-detail','rudel-chat'].includes(activeView))return;
  const operation=activeView==='rudel-invite'?'invitation':activeView==='rudel-detail'?'detail':'chat';
  try{
   const args=operation==='invitation'?{invite,zugang:accessCode}:{groupId:id};
   const value=await read(operation,args);
   if(requestId!==revision)return;
   if(operation==='invitation')invitation=value;
   if(operation==='detail')detail=value;
   if(operation==='chat'){
    if(chat?.messages.length){
     // Keep explicitly loaded older pages during live updates.
     const firstSeq=value.messages[0]?.seq||0;
     const older=chat.messages.filter(m=>m.seq<firstSeq&&m.seq<chat.firstRecent);
     value.firstRecent=firstSeq;
     if(older.length){value.messages=[...older,...value.messages];value.more=chat.more;}
    }else value.firstRecent=value.messages[0]?.seq||0;
    chat=value;
   }
   error=null;
  }catch(problem){
   if(requestId!==revision)return;
   error=problem;
   if(problem.status===404||problem.status===403){chat=null;detail=null;invitation=null;}
  }finally{
   if(requestId===revision){loading=false;redraw();if(operation==='chat'&&chat)markRead(chat);}
  }
 }
 function onEnter(next,id=''){
  if(next===view&&id===groupId)return;
  const prior=view,priorId=groupId;
  ++requestId;view=next;groupId=id;error=null;info='';loading=false;
  if(next!=='rudel-detail'||priorId!==id)detail=null;
  if(next!=='rudel-chat'||priorId!==id){chat=null;message='';clearAttachment();preparing=false;sendKey=crypto.randomUUID();}
  if(next==='rudel-invite'&&prior!=='rudel-invite')invitation=null;
  if(!enabled()||preview)return;
  if(next==='rudel-invite'){loading=true;refresh({first:true});return;}
  if(['rudel-detail','rudel-chat','rudel-requests'].includes(next)&&!ready()){
   loading=true;
   ensureSession().then(()=>{if(view===next&&groupId===id)refresh({first:true});}).catch(problem=>{
    if(view===next&&groupId===id){error=problem;loading=false;redraw();}
   });
   return;
  }
  if(['evening','rudel-detail','rudel-chat','rudel-requests'].includes(next)){loading=true;refresh({first:true});}
 }

 function qrDialog(url){
  const opener=document.activeElement,dialog=document.createElement('dialog');
  dialog.className='vm-stand-sheet gr-dialog re-rudel-qr';
  dialog.setAttribute('aria-label','Rudel-Einladung');
  dialog.innerHTML='<header class="vm-sheet-head"><h2>QR-Code zur Einladung</h2><button type="button" data-close aria-label="QR-Code schließen">×</button></header><div class="vm-sheet-body"><p>Scannen, Beitritt anfragen und auf die Freigabe warten.</p><canvas aria-label="QR-Code zur Rudel-Einladung"></canvas><label for="rudel-invite-url">Einladungslink</label><input id="rudel-invite-url" readonly value="'+esc(url)+'"></div>';
  dialog.querySelector('[data-close]').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{dialog.remove();opener?.focus({preventScroll:true});});
  document.body.append(dialog);dialog.showModal();
  drawQR(dialog.querySelector('canvas'),url).catch(()=>dialog.querySelector('canvas')?.remove());
 }
 async function share(action){
  if(!detail?.invite)return;
  const url=rudelInviteLink({origin:location.origin,eventId:eventId(),invite:detail.invite,guestCode:detail.guestCode});
  if(action==='qr'){qrDialog(url);return;}
  try{
   if(navigator.share)await navigator.share({title:'Einladung zu '+detail.name,url});
   else{await navigator.clipboard.writeText(url);info='Einladungslink kopiert.';redraw();}
  }catch(problem){if(problem.name!=='AbortError')qrDialog(url);}
 }
 function confirmation(label,copy){
  const previous=document.activeElement,dialog=document.createElement('dialog');
  dialog.className='vm-stand-sheet gr-dialog';
  dialog.setAttribute('aria-label',label);
  dialog.innerHTML='<form method="dialog"><header class="vm-sheet-head"><h2>'+esc(label)+'</h2></header><div class="vm-sheet-body"><p>'+esc(copy)+'</p><div class="re-rudel-actions"><button class="re-btn re-btn-secondary" value="cancel">Abbrechen</button><button class="re-btn" value="yes">'+esc(label)+'</button></div></div></form>';
  document.body.append(dialog);dialog.showModal();dialog.querySelector('[value=cancel]').focus();
  return new Promise(resolve=>dialog.addEventListener('close',()=>{const yes=dialog.returnValue==='yes';dialog.remove();if(previous?.isConnected)previous.focus({preventScroll:true});resolve(yes);},{once:true}));
 }
 async function act(action,input={}){
  if(busy||preview)return;
  if(action==='remove-photo'){clearAttachment();sendKey=crypto.randomUUID();redraw();return;}
  if(['share','qr'].includes(action)){await share(action);return;}
  if(action==='older'&&chat?.more){
   busy=true;const original=chat;
   try{
    const older=await read('chat',{groupId:chat.id,before:chat.messages[0].seq});
    if(chat===original)chat={...chat,more:older.more,messages:[...older.messages,...chat.messages]};
   }catch(problem){error=problem;}
   finally{busy=false;redraw();}
   return;
  }
  const prompts={
   rotate:['Link erneuern','Der bisherige Link und QR-Code können danach nicht mehr für Beitrittsanfragen genutzt werden.'],
   transfer:['Admin-Rolle übergeben','Dieses Mitglied übernimmt Einladungen und Beitrittsanfragen.'],
   remove:['Mitglied entfernen','Die Person verliert den Zugriff auf das Rudelgespräch.'],
   leave:['Rudel verlassen','Du verlierst den Zugriff auf das Rudelgespräch.']
  };
  if(prompts[action]&&!await confirmation(...prompts[action]))return;
  if(busy)return;
  busy=true;error=null;info='';
  const startView=view,form=panel()?.querySelector('[data-rudel-form]');
  if(form)form.querySelector('[type=submit]').disabled=true;
  try{
   await ensureSession();
   if(view!==startView)return;
   if(action==='send'&&attached){
    const response=await fetch(photoPath(input.groupId,input.clientKey),{method:'PUT',credentials:'same-origin',headers:{'Content-Type':'image/jpeg'},body:attached});
    if(!response.ok)throw Object.assign(new Error((await response.json()).error||'Das Foto konnte nicht gesendet werden.'),{status:response.status});
    input={...input,photoId:input.clientKey};
   }
   const value=await request(action,input);
   if(view!==startView)return;
   if(action==='create'){
    name='';createKey=crypto.randomUUID();busy=false;navigate('rudel-detail',value.id);return;
   }
   if(action==='request'){invitation=value;await loadSummary();}
   if(action==='send'){
    chat={...value,firstRecent:value.messages[0]?.seq||0};message='';clearAttachment();sendKey=crypto.randomUUID();
    markRead(chat);
   }
   if(['rotate','transfer'].includes(action)){detail=value;info=action==='rotate'?'Der neue Einladungslink ist bereit.':'Die Admin-Rolle wurde übergeben.';await loadSummary();}
   if(action==='remove'){detail=await read('detail',{groupId});summary=value;}
   if(action==='approve'||action==='deny'){summary=value;info=action==='approve'?'Beitritt freigegeben.':'Anfrage abgelehnt.';}
   if(action==='leave'){busy=false;navigate('evening');return;}
  }catch(problem){if(view===startView){error=problem;if(guestAccessError(problem))info='';}}
  finally{
   busy=false;
   if(view===startView){redraw();if(error)panel()?.querySelector('[role=alert]')?.focus();}
  }
 }

 root.addEventListener('click',event=>{
  const node=event.target.closest('[data-rudel]');
  if(!node)return;
  const action=node.dataset.rudel;
  const input=action==='request'?{invite}:{groupId:node.dataset.group||groupId,participantId:node.dataset.id};
  act(action,input);
 });
 root.addEventListener('input',event=>{
  if(event.target.name==='rudelName'){name=event.target.value;createKey=crypto.randomUUID();}
  if(event.target.name==='rudelMessage'){message=event.target.value;sendKey=crypto.randomUUID();}
 });
 root.addEventListener('change',async event=>{
  if(event.target.name!=='rudelPhoto'||!event.target.files?.[0]||preparing||busy)return;
  const group=groupId,file=event.target.files[0];
  preparing=true;error=null;redraw();
  try{
   const preview=await preparePhoto(file,8);
   if(view!=='rudel-chat'||groupId!==group)return;
   clearAttachment();attached=preview;attachmentUrl=URL.createObjectURL(preview);sendKey=crypto.randomUUID();
  }catch(problem){if(view==='rudel-chat'&&groupId===group)error=problem;}
  finally{if(view==='rudel-chat'&&groupId===group){preparing=false;redraw();}}
 });
 root.addEventListener('submit',event=>{
  const form=event.target.closest('[data-rudel-form]');
  if(!form)return;
  event.preventDefault();
  if(busy||!form.reportValidity())return;
  const action=form.dataset.rudelForm;
  if(action==='send'&&(preparing||!message.trim()&&!attached)){
   if(!preparing){error=new Error('Schreib eine Nachricht oder häng ein Foto an.');redraw();}
   return;
  }
  act(action,action==='create'?{name,clientKey:createKey}:{groupId,body:message,clientKey:sendKey});
 });
 watchLiveUpdates(async()=>{
  if(view==='messages'){
   try{await loadSummary();redraw();}catch{}
  }else await refresh();
 },{topics:['rudel'],fallbackMs:60000,enabled:()=>!!(enabled()&&ready()&&!preview&&(view==='home'||viewHasSummary()||view.startsWith('rudel-'))),fallbackEnabled:()=>view!=='home'});
 function sessionReady(){
  if(!summary&&viewHasSummary()&&!busy)refresh({first:true});
 }
 return {render,onEnter,entry,inbox,loadSummary,unreadCount,sessionReady};
}
