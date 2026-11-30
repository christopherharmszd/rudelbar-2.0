import {watchLiveUpdates} from './live-updates.js';
import {guestError,normalizeGuestError} from './guest-access.js';
import {stripJpegMetadata} from './compact-jpeg.js';
import {esc,connectWall} from './wall-view.js';

const sha=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),byte=>byte.toString(16).padStart(2,'0')).join('');
const newDraft=()=>({text:'',file:null,preview:null,key:crypto.randomUUID()});
const states={pending:'Beim Team',approved:'Veröffentlicht',hidden:'Nicht sichtbar',withdrawn:'Zurückgezogen'};
const button=(label,action,secondary=false)=>'<button type="button" class="re-btn'+(secondary?' re-btn-secondary':'')+'" data-wall-action="'+action+'">'+label+'</button>';
const back=(label,action)=>'<button type="button" class="re-back" data-wall-action="'+action+'">‹ '+label+'</button>';

async function preparePhoto(file,maxPhotoMB){
 if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>maxPhotoMB*1024**2)throw new Error('Bitte ein JPG-, PNG- oder WebP-Foto bis '+maxPhotoMB+' MB auswählen.');
 const image=await createImageBitmap(file);
 try{
  const scale=Math.min(1,1400/image.width,1400/image.height),canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));
  const ctx=canvas.getContext('2d');ctx.fillStyle='#f3eee3';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
  const jpeg=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.82));
  if(!jpeg)throw new Error('Das Foto konnte nicht vorbereitet werden.');
  const preview=new Blob([stripJpegMetadata(new Uint8Array(await jpeg.arrayBuffer()))],{type:'image/jpeg'});
  if(preview.size>750000)throw new Error('Bitte ein kleineres Foto auswählen.');
  return preview;
 }finally{image.close();}
}

export function createGuestWall({getEventId,accessCode,ensureSession,isOpen=()=>true,preview=false,mark=async()=>{}}){
 let retainedEvent='',draft=newDraft();
 const query=extra=>new URLSearchParams({abend:getEventId(),...(accessCode?{zugang:accessCode}:{}),...extra});
 const path=(action,extra={})=>'/api/guest/wall/'+action+'?'+query(extra);
 const media=id=>path('media/'+id+'/preview');
 async function api(action,method='GET',value){
  const response=await fetch(path(action),{method,credentials:'same-origin',cache:'no-store',headers:value?{'Content-Type':'application/json'}:{},body:value?JSON.stringify(value):undefined});
  const data=await response.json();
  if(!response.ok)throw normalizeGuestError(Object.assign(new Error(data.error||'Fotos und Grüße sind gerade nicht erreichbar.'),{status:response.status}));
  return data;
 }
 async function uploadDraft(post){
  if(!post.file)return '';
  const value={id:post.key,mime:post.file.type,originalBytes:post.file.size,previewBytes:post.preview.size,
   originalHash:await sha(await post.file.arrayBuffer()),previewHash:await sha(await post.preview.arrayBuffer())};
  const ready=await api('reserve','POST',value);
  for(const [variant,blob,exists] of [['original',post.file,ready.originalReady],['preview',post.preview,ready.previewReady]]){
   if(exists)continue;
   const response=await fetch(path('upload/'+value.id+'/'+variant),{method:'PUT',credentials:'same-origin',headers:{'Content-Type':blob.type},body:blob});
   if(!response.ok)throw Object.assign(new Error((await response.json()).error||'Das Foto konnte nicht übertragen werden.'),{status:response.status});
  }
  return value.id;
 }
 async function open({mine=false,postId='',noticeSeq=0,permissions=false,host=null,signal}={}){
  const eventId=getEventId();
  if(eventId!==retainedEvent){retainedEvent=eventId;draft=newDraft();}
  const previous=document.activeElement,node=document.createElement(host?'section':'dialog'),body=document.createElement('div');
  node.className=host?'rw-live-dialog rw-inline':'vm-stand-sheet gr-dialog rw-live-dialog';
  node.setAttribute('aria-label','Fotos vom Abend');
  if(!host)node.innerHTML='<header class="vm-sheet-head"><h2>Fotos vom Abend</h2><button type="button" aria-label="Fotos schließen" data-wall-action="close">×</button></header>';
  body.className='vm-sheet-body';node.append(body);
  let page=permissions?'permissions':postId?'own-detail':mine?'mine':'gallery',selected=postId;
  let markedSeq=0,own=null,data=null,error=null,info='',closed=false,busy=false,feed=null,stopOwn=null,focusPopup=null,previewUrl='',previewFile=null;
  let galleryPage=1,requestedPage=1,focusPage=false,swipeStart=null,lastSwipe=0;

  function draftPreview(){
   if(previewFile!==draft.preview){
    if(previewUrl)URL.revokeObjectURL(previewUrl);
    previewFile=draft.preview;previewUrl=previewFile?URL.createObjectURL(previewFile):'';
   }
   return previewUrl;
  }
  function showFeedback(){
   return error?guestError(error):info?'<p role="status" tabindex="-1" class="rw-submit-feedback">'+esc(info)+'</p>':'';
  }
  function galleryNavigation(){
   const total=data?.totalPages||1,current=data?.page||1;
   if(total<2)return '';
   const pageButton=(target,label,content,disabled=false,numbered=false)=>'<button type="button" class="re-btn re-btn-secondary" data-wall-page="'+target+'" aria-label="'+label+'"'+(disabled?' disabled':'')+(numbered&&target===current?' aria-current="page"':'')+'>'+content+'</button>';
   const start=Math.min(Math.max(1,current-1),Math.max(1,total-2));
   const numbers=[...new Set([1,...Array.from({length:Math.min(3,total)},(_,i)=>start+i),total])];
   return '<nav class="rw-gallery-pages" aria-label="Fotoseiten">'+pageButton(current-1,'Vorherige Fotoseite','‹',current===1)
    +numbers.map((n,i)=>(i>0&&n>numbers[i-1]+1?'<span aria-hidden="true">…</span>':'')+pageButton(n,'Seite '+n,String(n),false,true)).join('')
    +pageButton(current+1,'Nächste Fotoseite','›',current===total)+'</nav><p class="re-small rw-page-position" role="status">Seite '+current+' von '+total+'</p>';
  }
  function gallery(){
   const posts=(data?.posts||[]).filter(post=>post.expiresAt>Date.now());
   return '<div class="rw-gallery-actions">'+button(draft.file||draft.text?'Entwurf fortsetzen':'Beitrag teilen','compose')+button('Meine Beiträge','mine',true)+'</div>'
    +(data?.intro?'<p>'+esc(data.intro)+'</p>':'')
    +(!data?'<p class="re-small">Fotos und Grüße werden geladen …</p>':data.state!=='open'?'<p class="re-lead">Fotos und Grüße sind für diesen Abend geschlossen.</p>':
     posts.length?'<div class="rw-explorer rw-guest-gallery" aria-label="Fotobeiträge" aria-busy="'+(galleryPage!==data.page)+'">'+posts.map(p=>'<button type="button" data-wall-focus="'+esc(p.id)+'" aria-label="Beitrag von '+esc(p.name)+' öffnen">'
      +(p.hasPhoto?'<img src="'+esc(media(p.id))+'" alt="" decoding="async" loading="lazy">':'')+'<span class="rw-guest-caption">'
      +(p.text?'<span class="rw-guest-copy">'+esc(p.text)+'</span>':'')+'<span class="rw-guest-credit">'+esc(p.name)+'</span></span></button>').join('')+'</div>':'<p class="re-lead">Hier erscheinen Fotos und Grüße aus eurem Abend.</p>')
    +galleryNavigation();
  }
  function showGalleryPage(next,focus=false){
   if(page!=='gallery'||next===galleryPage||next<1||next>(data?.totalPages||1))return;
   galleryPage=next;focusPage=focus;body.querySelector('.rw-explorer')?.setAttribute('aria-busy','true');feed?.refresh();
  }
  function ownList(){
   return back('Fotos','gallery')+'<h2>Meine Beiträge</h2>'+(!own?'<p>Deine Beiträge werden geladen …</p>':
    own.posts.length?'<div class="re-stack">'+own.posts.map(p=>'<button type="button" class="re-tile rw-own-tile" data-wall-own="'+esc(p.id)+'">'
     +(p.hasPhoto&&p.status!=='withdrawn'?'<img src="'+esc(media(p.id))+'" alt="" loading="lazy">':'')
     +'<span class="re-tile-copy"><strong class="re-tile-title">'+esc(p.text||'Foto')+'</strong><span class="re-tile-sub">'+esc(states[p.status]||'')+'</span></span></button>').join('')+'</div>':'<p>Du hast noch keine Beiträge geteilt.</p>');
  }
  function ownDetail(){
   const post=own?.posts.find(p=>p.id===selected);
   return back('Meine Beiträge','mine')+'<h2>Dein Beitrag</h2>'+(!own?'<p>Dein Beitrag wird geladen …</p>':!post?'<p>Dieser Beitrag ist nicht mehr verfügbar.</p>':
    '<p class="re-rudel-status">'+esc(states[post.status]||'')+'</p>'
    +(post.hasPhoto&&post.status!=='withdrawn'?'<img class="rw-composer-preview" src="'+esc(media(post.id))+'" alt="Dein Foto">':'')
    +(post.text?'<p class="re-message-copy">'+esc(post.text)+'</p>':'')
    +'<div class="rw-gallery-actions">'+button('Beitrag löschen','confirm-delete',true)+'</div>');
  }
  function externalChoice(manage){
   const description='<p>Du kannst Rudelbar zusätzlich erlauben, deine ab jetzt geteilten Beiträge außerhalb dieses Abends zu verwenden, etwa auf der Rudelbar-Webseite oder in sozialen Medien. Deine Entscheidung gilt für diesen Abend. Du kannst sie jederzeit unter Datenschutz & Freigaben ändern.</p>';
   const choices=manage?'<p class="re-rudel-status">'+(own.externalAllowed?'Du hast die externe Verwendung erlaubt.':own.externalEnabled?'Für frühere Beiträge besteht eine externe Freigabe.':'Die externe Verwendung ist nicht freigegeben.')+'</p>'
    +(own.externalEnabled?button('Externe Freigabe zurückziehen','revoke-external',true):'')
    +(own.open&&!own.externalAllowed?button('Externe Verwendung erlauben','allow-external',true):'')
    :button('Externe Verwendung erlauben','allow-external')+button('Nur für diesen Abend','decline-external',true);
   return '<section class="re-section"><h2>Externe Verwendung</h2>'+description+'<div class="rw-consent-actions">'+choices+'</div></section>';
  }
  function consent(){
   const manage=page==='permissions';
   if(!own)return '<p>Deine Freigaben werden geladen …</p>';
   return (manage?'':back('Fotos','gallery'))+'<h2>Freigabe für Fotos und Grüße</h2><p>'+esc(own.settings.notice)+'</p>'
    +'<p>'+ (own.settings.moderation?'Das Team prüft deine Beiträge vor der Veröffentlichung.':'Deine Beiträge erscheinen nach dem Teilen direkt.')+' Gäste dieses Abends können sie in der App und auf der Leinwand sehen. Deine Freigabe kannst du später unter Datenschutz & Freigaben zurückziehen.</p>'
    +'<p>Im geschützten Archiv bleibt dein Beitrag bis zu '+own.settings.archiveDays+' Tage erhalten.</p>'
    +(own.settings.privacyUrl?'<p><a href="'+esc(own.settings.privacyUrl)+'" target="_blank" rel="noopener">Datenschutzinformationen öffnen</a></p>':'')
    +(manage&&own.displayEnabled?'<p class="re-rudel-status">Deine Beiträge dürfen angezeigt werden.</p>'+button('Freigabe zurückziehen','confirm-consent',true):own.open?button('Zustimmen und '+(manage?'speichern':'weiter'),'allow'):'<p>Der Abend ist geschlossen.</p>')
    +(manage?externalChoice(true):'');
  }
  function composer(){
   if(!own)return back('Fotos','gallery')+'<p>Dein Beitrag wird vorbereitet …</p>';
   if(!own.displayAllowed)return consent();
   if(!own.externalDecided)return back('Fotos','gallery')+externalChoice(false);
   const picture=draftPreview();
   return back('Fotos','gallery')+'<h2>Beitrag teilen</h2><form id="wall-composer" class="re-form"><div class="re-field"><label for="wall-text">Dein Gruß</label><textarea id="wall-text" name="text" rows="4" maxlength="1500">'+esc(draft.text)+'</textarea></div>'
    +'<div class="rw-photo-choices">'+button('Foto aufnehmen','camera',true)+button('Foto auswählen','library',true)+'</div>'
    +'<input type="file" data-wall-photo="camera" accept="image/jpeg,image/png,image/webp" capture="environment" hidden><input type="file" data-wall-photo="library" accept="image/jpeg,image/png,image/webp" hidden>'
    +'<p class="rw-photo-status re-small" data-wall-photo-status role="status"></p>'
    +(picture?'<img class="rw-composer-preview" src="'+esc(picture)+'" alt="Dein ausgewähltes Foto">'+button('Foto entfernen','remove-photo',true):'')
    +'<button type="submit" class="re-btn re-compact-action">Beitrag teilen</button>'
    +(draft.file||draft.text?button('Entwurf verwerfen','confirm-discard',true):'')+'</form>';
  }
  function draw(){
   if(closed)return;
   const scroll=body.scrollTop;
   const view={gallery,compose:composer,mine:ownList,'own-detail':ownDetail,permissions:consent};
   body.innerHTML=showFeedback()+view[page]();body.scrollTop=scroll;
   if(busy)body.querySelectorAll('button,input,textarea').forEach(element=>element.disabled=true);
  }
  async function loadOwn(){
   if(isOpen())await ensureSession();
   if(closed)return;
   own=await api('mine');
   const seen=page==='own-detail'&&own.posts.find(post=>post.id===selected);
   const seq=seen&&(noticeSeq||seen.noticeSeq);
   if(seq&&seq>markedSeq){markedSeq=seq;await mark('wall-'+seen.id,seq);}
  }
  async function setPage(next){
   page=next;error=null;info='';draw();body.scrollTop=0;
   if(next==='gallery'){feed?.refresh();return;}
   try{await loadOwn();}catch(problem){error=problem;}
   draw();
  }
  function showPhoto(id){
   const post=data?.posts.find(p=>p.id===id);if(!post)return;
   const opener=document.activeElement,dialog=document.createElement('dialog');focusPopup=dialog;
   dialog.className='vm-stand-sheet gr-dialog rw-explorer-dialog';
   dialog.dataset.postId=id;dialog.setAttribute('aria-label','Beitrag von '+post.name);
   dialog.innerHTML='<header class="vm-sheet-head"><h2>'+esc(post.name)+'</h2><button type="button" data-close aria-label="Beitrag schließen">×</button></header><div class="vm-sheet-body">'+(post.hasPhoto?'<img class="rw-composer-preview" src="'+esc(media(id))+'" alt="Foto von '+esc(post.name)+'">':'')+'<p class="re-message-copy">'+esc(post.text)+'</p></div>';
   dialog.querySelector('[data-close]').onclick=()=>dialog.close();
   dialog.addEventListener('close',()=>{dialog.remove();if(focusPopup===dialog)focusPopup=null;if(opener?.isConnected)opener.focus({preventScroll:true});});
   document.body.append(dialog);dialog.showModal();
  }
  function confirm(label,description){
   const popup=document.createElement('dialog');popup.className='vm-stand-sheet gr-dialog';popup.setAttribute('aria-label',label);
   popup.innerHTML='<form method="dialog"><header class="vm-sheet-head"><h2>'+esc(label)+'</h2></header><div class="vm-sheet-body"><p>'+esc(description)+'</p><div class="rw-gallery-actions"><button class="re-btn re-btn-secondary" value="cancel">Abbrechen</button><button class="re-btn" value="confirm">'+esc(label)+'</button></div></div></form>';
   document.body.append(popup);popup.showModal();
   return new Promise(resolve=>popup.addEventListener('close',()=>{const agreed=popup.returnValue==='confirm';popup.remove();resolve(agreed);},{once:true}));
  }
  async function modify(action){
   const operation={
    allow:['display-consent',{enabled:true,policyVersion:own?.settings.policyVersion,clientKey:crypto.randomUUID()}],
    'confirm-consent':['display-consent',{enabled:false,clientKey:crypto.randomUUID()}],
    'confirm-delete':['delete',{id:selected}],
    'allow-external':['event-external-consent',{enabled:true,policyVersion:own?.settings.policyVersion,clientKey:crypto.randomUUID()}],
    'decline-external':['event-external-consent',{enabled:false,clientKey:crypto.randomUUID()}],
    'revoke-external':['event-external-consent',{enabled:false,clientKey:crypto.randomUUID()}]
   }[action];
   if(!operation||busy)return;
   busy=true;error=null;info='';draw();
   try{
    if(isOpen())await ensureSession();
    const [route,input]=operation;
    const updated=await api(route,'POST',input);
    if(route==='delete'){page='mine';info='Dein Beitrag wurde gelöscht.';await loadOwn();}
    else own=updated;
    if(action==='confirm-consent')info='Deine Freigabe wurde zurückgezogen.';
    if(action==='revoke-external')info='Die externe Freigabe wurde zurückgezogen.';
    if(action==='allow-external'&&page==='permissions')info='Die externe Freigabe ist gespeichert.';
   }catch(problem){error=problem;}
   finally{busy=false;draw();body.querySelector('[role=alert],[role=status]')?.focus();}
  }

  node.addEventListener('input',event=>{
   if(event.target.name==='text')draft.text=event.target.value;
   else return;
   draft.key=crypto.randomUUID();
  });
  node.addEventListener('change',async event=>{
   if(!event.target.matches('[data-wall-photo]'))return;
   const file=event.target.files?.[0];if(!file)return;
   const savedDraft=draft,status=body.querySelector('[data-wall-photo-status]');
   busy=true;error=null;if(status)status.textContent='Foto wird vorbereitet …';
   try{
    const preview=await preparePhoto(file,own.settings.maxPhotoMB);
    Object.assign(savedDraft,{file,preview,key:crypto.randomUUID()});
   }catch(problem){error=problem;}
   finally{busy=false;draw();}
  });
  node.addEventListener('click',async event=>{
   const target=event.target.closest('button');
   if(!target||busy)return;
   if(target.dataset.wallFocus){if(Date.now()-lastSwipe>450)showPhoto(target.dataset.wallFocus);return;}
   if(target.dataset.wallPage){showGalleryPage(Number(target.dataset.wallPage),true);return;}
   if(target.dataset.wallOwn){selected=target.dataset.wallOwn;markedSeq=0;noticeSeq=own?.posts.find(p=>p.id===selected)?.noticeSeq||0;await setPage('own-detail');return;}
   const action=target.dataset.wallAction;if(!action)return;
   if(action==='close'){node.close();return;}
   if(['gallery','mine','compose'].includes(action)){await setPage(action);return;}
   if(action==='camera'||action==='library'){node.querySelector('[data-wall-photo="'+action+'"]')?.click();return;}
   if(action==='remove-photo'){Object.assign(draft,{file:null,preview:null,key:crypto.randomUUID()});draw();return;}
   if(action==='confirm-discard'){
    if(await confirm('Entwurf verwerfen','Dein Text und das ausgewählte Foto werden verworfen.')){draft=newDraft();await setPage('gallery');}
    return;
   }
   if(action==='confirm-delete'&&!await confirm('Beitrag löschen','Der Beitrag verschwindet aus der App und von der Leinwand.'))return;
   if(action==='confirm-consent'&&!await confirm('Freigabe zurückziehen','Deine bisherigen Beiträge werden für Gäste und auf der Leinwand ausgeblendet.'))return;
   if(action==='revoke-external'&&!await confirm('Externe Freigabe zurückziehen','Die Freigabe für externe Verwendung endet für deine bisherigen und künftigen Beiträge dieses Abends. Bereits anderswo veröffentlichte Beiträge verschwinden dadurch nicht automatisch.'))return;
   await modify(action);
  });
  node.addEventListener('keydown',event=>{
   if(!event.target.closest('.rw-gallery-pages')||!['ArrowLeft','ArrowRight'].includes(event.key))return;
   event.preventDefault();showGalleryPage(galleryPage+(event.key==='ArrowRight'?1:-1),true);
  });
  node.addEventListener('touchstart',event=>{
   const touch=event.touches[0];
   swipeStart=event.touches.length===1&&event.target.closest('.rw-explorer')?{x:touch.clientX,y:touch.clientY}:null;
  },{passive:true});
  node.addEventListener('touchcancel',()=>{swipeStart=null;},{passive:true});
  node.addEventListener('touchend',event=>{
   if(!swipeStart)return;
   const touch=event.changedTouches[0],x=touch.clientX-swipeStart.x,y=touch.clientY-swipeStart.y;
   swipeStart=null;
   if(Math.abs(x)<48||Math.abs(x)<Math.abs(y)*1.3)return;
   lastSwipe=Date.now();showGalleryPage(galleryPage+(x<0?1:-1));
  },{passive:true});
  node.addEventListener('submit',async event=>{
   if(event.target.id!=='wall-composer')return;
   event.preventDefault();
   if(busy||!event.target.reportValidity())return;
   if(!own?.displayAllowed){draw();return;}
   if(!draft.text.trim()&&!draft.file){error=new Error('Bitte ein Foto oder einen Gruß ergänzen.');draw();return;}
   busy=true;error=null;info='';draw();
   const submitted=draft;
   try{
    await ensureSession();
    const mediaId=await uploadDraft(submitted);
    const result=await api('submit','POST',{text:submitted.text,mediaId,policyVersion:own.settings.policyVersion,clientKey:submitted.key});
    if(draft===submitted)draft=newDraft();
    page='gallery';galleryPage=1;
    info=result.post.status==='pending'?'Dein Beitrag ist beim Team.':'Dein Beitrag ist veröffentlicht.';
    feed?.refresh();
   }catch(problem){error=problem;}
   finally{busy=false;draw();body.querySelector('[role=alert],.rw-submit-feedback')?.focus();}
  });
  node.addEventListener('rudelbar-access-restored',async()=>{if(page!=='gallery')await setPage(page);});
  function dispose(){
   if(closed)return;
   closed=true;feed?.stop();stopOwn?.();focusPopup?.close();
   if(previewUrl)URL.revokeObjectURL(previewUrl);
   node.remove();if(!host&&previous?.isConnected)previous.focus({preventScroll:true});
  }
  if(host){host.append(node);signal?.addEventListener('abort',dispose,{once:true});}
  else{node.addEventListener('close',dispose);document.body.append(node);node.showModal();}
  draw();
  if(preview){body.innerHTML='<p>Fotos und Grüße sind in der geöffneten Gäste-App verfügbar.</p>';return;}
  if(page!=='gallery')await setPage(page);
  if(closed)return;
  feed=connectWall({stateUrl:()=>{requestedPage=galleryPage;return path('state',{page:requestedPage});},
   socketUrl:()=>path('socket').replace(/^\//,(location.protocol==='https:'?'wss:':'ws:')+'//'+location.host+'/'),
   onState:next=>{
    if(closed||requestedPage!==galleryPage)return;
    data=next;
    galleryPage=next.page||1;
    if(focusPopup&&!next.posts.some(post=>post.id===focusPopup.dataset.postId))focusPopup.close();
    if(page==='gallery'){
     draw();
     if(focusPage)body.querySelector('[aria-current="page"]')?.focus({preventScroll:true});
     focusPage=false;
    }
   },
   onUnavailable:()=>{if(!closed&&page==='gallery'){data={state:'closed',posts:[]};focusPopup?.close();draw();}}
  });
  stopOwn=watchLiveUpdates(async()=>{
   if(busy||closed||!['mine','own-detail'].includes(page))return;
   try{await loadOwn();draw();}catch{}
  },{topics:['inbox','wall'],enabled:()=>!closed&&['mine','own-detail'].includes(page)});
 }
 return {open,hasOwn:async()=>{try{return (await api('mine')).posts.length>0;}catch{return false;}}};
}
