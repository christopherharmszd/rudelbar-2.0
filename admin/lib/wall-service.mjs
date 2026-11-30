import {cleanWall,WALL_DEFAULTS,STAGE_DEFAULTS} from '../../shared/wall.mjs';
import {hasRole,editsContent,managesEvent,requirePermission} from './permissions.mjs';
import {validatedImageStream,storeImage} from './wall-image-stream.mjs';
import {fail,text,id,hash,json,readJson} from './wall-policy.mjs';
const DAY=86400000,MAX_TOTAL=8*1024**3,MAX_EVENT=1024**3;
const visiblePosts="event_id=? AND status='approved' AND display_consent=1 AND expires_at>?";
export function createWallService(env,{context,visitor,notifyOwner=async()=>{}}){
 const db=env.LIVE_DB,bucket=env.GUEST_MEDIA,first=(sql,args=[])=>db.prepare(sql).bind(...args).first(),all=async(sql,args=[])=>((await db.prepare(sql).bind(...args).all()).results||[]),run=(sql,args=[])=>db.prepare(sql).bind(...args).run();
 const mayModerate=(user,eventId)=>managesEvent(user,eventId)||hasRole(user,'wall',eventId),mayArchive=(user,eventId)=>editsContent(user)||hasRole(user,'manager',eventId);
 async function state(eventId,accessCode='',person=null,{team=false}={}){id(eventId);const ctx=await context(eventId),config=cleanWall(ctx.release.config?.wall?{moderation:true,...ctx.release.config.wall}:WALL_DEFAULTS);if(!team&&ctx.event.visibility==='private'&&!person&&(!accessCode||accessCode!==ctx.event.accessCode))fail('Bitte den Gäste-Link dieses Abends verwenden.',404);const open=ctx.release.state==='open'&&config.enabled===true;return {ctx,config,open};}
 async function notify(eventId,{hard=false}={}){if(!env.WALL_FEED)return;const ns=env.LOCAL_PREVIEW?env.WALL_FEED:env.WALL_FEED.jurisdiction('eu'),room=ns.get(ns.idFromName(eventId));await room.fetch(new Request('https://wall.internal/refresh',{method:'POST',body:hard?'invalidate':'refresh'}));}
 function dto(row){return {id:row.id,seq:row.seq,name:row.alias_snapshot,text:row.body,hasPhoto:!!row.media_id,status:row.status,createdAt:row.created_at,revision:row.revision,expiresAt:row.expires_at};}
 async function publicState(eventId,accessCode='',person=null,{before=0,page=1,stage=false}={}){
  if(!Number.isSafeInteger(before)||before<0||!Number.isSafeInteger(page)||page<1)fail('Bitte die Wall erneut öffnen.');const s=await state(eventId,accessCode,person);if(!s.open)return {state:'closed',posts:[],controls:STAGE_DEFAULTS};
  if(!stage){
   const limit=s.config.guestPageSize,now=Date.now();
   const {n}=await first('SELECT COUNT(*) AS n FROM wall_posts WHERE '+visiblePosts,[eventId,now]);
   const totalPages=Math.max(1,Math.ceil(n/limit));
   page=Math.min(page,totalPages);
   const rows=await all('SELECT * FROM wall_posts WHERE '+visiblePosts+' AND (?=0 OR seq<?) ORDER BY seq DESC LIMIT ? OFFSET ?',
    [eventId,now,before,before,limit+1,before?0:(page-1)*limit]);
   const posts=rows.slice(0,limit).map(dto);
   return {state:'open',title:s.config.title,intro:s.config.intro,posts,page,totalPages,more:rows.length>limit,nextBefore:rows.length>limit?posts.at(-1).seq:null};
  }
  const saved=await first('SELECT * FROM wall_controls WHERE event_id=?',[eventId]),controls={...STAGE_DEFAULTS,...JSON.parse(saved?.config_json||'{}')},size=controls.layout==='editorial'?3:controls.density;
  const count=await first("SELECT COUNT(*) AS n FROM wall_posts WHERE event_id=? AND status='approved' AND display_consent=1 AND expires_at>?",[eventId,Date.now()]),pages=Math.max(1,Math.ceil(count.n/size));controls.page=Math.min(controls.page,pages-1);
  let rows;
  if(stage&&controls.mode==='focus'&&controls.focusId)rows=await all("SELECT * FROM wall_posts WHERE event_id=? AND id=? AND status='approved' AND display_consent=1 AND expires_at>?",[eventId,controls.focusId,Date.now()]);
  if(!rows?.length){const paged=stage&&controls.mode!=='invite';rows=await all("SELECT * FROM wall_posts WHERE event_id=? AND status='approved' AND display_consent=1 AND expires_at>? AND (?=0 OR seq<?) ORDER BY seq DESC LIMIT ? OFFSET ?",[eventId,Date.now(),before,before,paged?size:101,paged?controls.page*size:0]);}
  const more=rows.length>100;rows=rows.slice(0,100);return {state:'open',title:s.config.title,intro:s.config.intro,posts:rows.reverse().map(dto),controls,totalCount:count.n,totalPages:pages,more,nextBefore:more?Math.min(...rows.map(r=>r.seq)):null,revision:Number((await first('SELECT MAX(seq) AS seq FROM wall_audit WHERE event_id=?',[eventId]))?.seq||0)};
 }
 const participationConsent=(person,purpose)=>first('SELECT enabled,version FROM guest_consents WHERE participation_id=? AND purpose=?',[person.id,purpose]);
 const accessGuard=`EXISTS(SELECT 1 FROM guest_sessions s JOIN guest_participations p ON p.id=s.participation_id
  JOIN guest_profiles g ON g.id=p.profile_id WHERE s.id=? AND p.id=? AND s.revoked_at IS NULL AND s.expires_at>? AND p.closed_at IS NULL AND g.closed_at IS NULL)`;
 const releaseGuard=`EXISTS(SELECT 1 FROM app_active_releases a JOIN app_release_versions v ON a.version_id=v.version_id
  WHERE a.event_id=? AND a.version_id=? AND a.state='open' AND json_extract(v.config_json,'$.wall.enabled')=1)`;
 async function own(person){
  const s=await state(person.event_id,'',person),now=Date.now();
  const [rows,consents,previousExternal]=await Promise.all([
   all("SELECT p.*,(SELECT MAX(seq) FROM wall_audit a WHERE a.post_id=p.id AND a.action IN('approved','hidden') AND a.actor_id<>p.participation_id) AS notice_seq FROM wall_posts p WHERE participation_id=? AND event_id=? AND expires_at>? ORDER BY seq DESC LIMIT 100",[person.id,person.event_id,now]),
   all("SELECT purpose,enabled,version FROM guest_consents WHERE participation_id=? AND purpose IN('wall-display','wall-external')",[person.id]),
   first('SELECT 1 AS yes FROM wall_posts WHERE participation_id=? AND event_id=? AND external_consent=1 AND expires_at>? LIMIT 1',[person.id,person.event_id,now])
  ]);
  const consent=consents.find(row=>row.purpose==='wall-display'),external=consents.find(row=>row.purpose==='wall-external');
  return {open:s.open,settings:s.config,displayAllowed:consent?.enabled===1&&consent.version===s.config.policyVersion,displayEnabled:consent?.enabled===1||rows.some(row=>row.display_consent===1),mediaAvailable:!!bucket,
   externalDecided:external?.version===s.config.policyVersion,externalAllowed:external?.enabled===1&&external.version===s.config.policyVersion,
   externalEnabled:external?.enabled===1||!!previousExternal,
   posts:rows.map(r=>({...dto(r),displayConsent:!!r.display_consent,externalConsent:!!r.external_consent,noticeSeq:r.notice_seq||0}))};
 }
 async function setParticipationConsent(person,input,choices){
  const s=await state(person.event_id,'',person),now=Date.now();
  if(choices.some(([,enabled])=>typeof enabled!=='boolean'))fail('Bitte die Fotofreigabe eindeutig wählen.');
  const grant=choices.some(([,enabled])=>enabled);
  if(grant&&(!s.open||input.policyVersion!==s.config.policyVersion))fail('Die Fotofreigabe hat sich geändert. Bitte öffne sie erneut.',409);
  const version=s.config.policyVersion,op=id(input.clientKey);
  const records=choices.map(([purpose,enabled])=>({id:crypto.randomUUID(),purpose,enabled}));
  const marks=records.map(()=>'?').join(',');
  const statements=[
   db.prepare(`WITH changes(id,purpose,enabled) AS (VALUES ${records.map(()=>'(?,?,?)').join(',')})
    INSERT INTO guest_consent_history(id,participation_id,purpose,version,enabled,changed_at,operation_key)
    SELECT id,?,purpose,?,enabled,?,? FROM changes WHERE ${accessGuard}${grant?' AND '+releaseGuard:''}
    AND NOT EXISTS(SELECT 1 FROM guest_consent_history WHERE participation_id=? AND operation_key=? AND purpose IN (${marks}))`)
    .bind(...records.flatMap(row=>[row.id,row.purpose,Number(row.enabled)]),person.id,version,now,op,
     person.session_id||person.id,person.id,now,...(grant?[person.event_id,s.ctx.release.versionId]:[]),person.id,op,...records.map(row=>row.purpose)),
   db.prepare(`INSERT INTO guest_consents(participation_id,purpose,version,enabled,changed_at)
    SELECT participation_id,purpose,version,enabled,changed_at FROM guest_consent_history WHERE id IN (${marks})
    ON CONFLICT(participation_id,purpose) DO UPDATE SET version=excluded.version,enabled=excluded.enabled,changed_at=excluded.changed_at`)
    .bind(...records.map(row=>row.id))
  ];
  let hiddenIndex=-1;
  for(const record of records.filter(row=>!row.enabled)){
   const display=record.purpose==='wall-display';
   if(!display)statements.push(db.prepare(`INSERT OR IGNORE INTO wall_consent_history(post_id,purpose,enabled,version,recorded_at,operation_key)
    SELECT id,'external',0,consent_version,?,? FROM wall_posts WHERE event_id=? AND participation_id=? AND external_consent=1
    AND EXISTS(SELECT 1 FROM guest_consent_history WHERE id=?)`).bind(now,'evening-'+record.id,person.event_id,person.id,record.id));
   if(display)hiddenIndex=statements.length;
   statements.push(db.prepare(`UPDATE wall_posts SET ${display?"display_consent=0,status='hidden'":'external_consent=0'},revision=revision+1,last_actor=?,updated_at=?
    WHERE event_id=? AND participation_id=? AND ${display?'display_consent':'external_consent'}=1
    AND EXISTS(SELECT 1 FROM guest_consent_history WHERE id=?)`).bind(person.id,now,person.event_id,person.id,record.id));
  }
  const result=await db.batch(statements);
  if(!result[0].meta.changes){
   const prior=await all(`SELECT purpose,enabled,version FROM guest_consent_history WHERE participation_id=? AND operation_key=? AND purpose IN (${marks})`,[person.id,op,...records.map(row=>row.purpose)]);
   if(!records.every(row=>prior.some(old=>old.purpose===row.purpose&&old.version===version&&old.enabled===Number(row.enabled))))fail('Die Freigabe wurde inzwischen geändert. Bitte erneut öffnen.',409);
  }
  if(result[hiddenIndex]?.meta.changes)await notify(person.event_id,{hard:true});
  return own(person);
 }
 const setDisplayConsent=(person,input)=>setParticipationConsent(person,input,[['wall-display',input.enabled]]);
 const setEventExternalConsent=(person,input)=>setParticipationConsent(person,input,[['wall-external',input.enabled]]);
 function setPhotoConsent(person,input){
  if(input.display!==true)fail('Bitte wähle, ob du den Beitrag mit Gästen dieses Abends teilen möchtest.');
  return setParticipationConsent(person,input,[['wall-display',input.display],['wall-external',input.external]]);
 }
 async function reserve(person,input){const s=await state(person.event_id,'',person);if(!s.open)fail('Die Memory Wall ist gerade geschlossen.',409);if(!bucket)fail('Die private Fotoablage ist noch nicht verbunden.',503);const value={id:id(input.id),mime:input.mime,originalBytes:input.originalBytes,previewBytes:input.previewBytes,originalHash:input.originalHash,previewHash:input.previewHash};
 if(!['image/jpeg','image/png','image/webp'].includes(value.mime)||!Number.isSafeInteger(value.originalBytes)||value.originalBytes<1||value.originalBytes>s.config.maxPhotoMB*1024**2||!Number.isSafeInteger(value.previewBytes)||value.previewBytes<1||value.previewBytes>750000||![value.originalHash,value.previewHash].every(v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)))fail('Bitte ein gültiges Foto mit kompakter JPEG-Vorschau vorbereiten.',413);
 const previous=await first('SELECT * FROM wall_media WHERE id=?',[value.id]);if(previous){if(previous.event_id!==person.event_id||previous.participation_id!==person.id||previous.original_hash!==value.originalHash||previous.preview_hash!==value.previewHash||previous.original_bytes!==value.originalBytes||previous.preview_bytes!==value.previewBytes||previous.mime!==value.mime)fail('Diese Fotokennung gehört zu einem anderen Versand.',409);return {id:previous.id,originalReady:!!previous.original_ready,previewReady:!!previous.preview_ready};}
 const now=Date.now(),bytes=value.originalBytes+value.previewBytes,result=await run('INSERT OR IGNORE INTO wall_media(id,event_id,participation_id,mime,original_bytes,preview_bytes,original_hash,preview_hash,created_at,expires_at) SELECT ?,?,?,?,?,?,?,?,?,? WHERE (SELECT COALESCE(SUM(original_bytes+preview_bytes),0) FROM wall_media)+(SELECT COALESCE(SUM(bytes),0) FROM encounter_media)+(SELECT COALESCE(SUM(total_bytes),0) FROM wall_restored_archives)+?<=? AND (SELECT COALESCE(SUM(original_bytes+preview_bytes),0) FROM wall_media WHERE event_id=?)+?<=? AND (SELECT count(*) FROM wall_media WHERE event_id=? AND participation_id=? AND created_at>? AND NOT EXISTS(SELECT 1 FROM wall_posts WHERE media_id=wall_media.id))<3 AND (SELECT count(*) FROM wall_media WHERE event_id=?)<5000',[value.id,person.event_id,person.id,value.mime,value.originalBytes,value.previewBytes,value.originalHash,value.previewHash,now,now+s.config.archiveDays*DAY,bytes,MAX_TOTAL,person.event_id,bytes,MAX_EVENT,person.event_id,person.id,now-1800000,person.event_id]);if(!result.meta.changes){const replay=await first('SELECT * FROM wall_media WHERE id=?',[value.id]);if(replay?.participation_id===person.id&&replay.event_id===person.event_id&&replay.original_hash===value.originalHash&&replay.preview_hash===value.previewHash&&replay.original_bytes===value.originalBytes&&replay.preview_bytes===value.previewBytes&&replay.mime===value.mime)return {id:replay.id,originalReady:!!replay.original_ready,previewReady:!!replay.preview_ready};}if(!result.meta.changes)fail('Die Fotoablage ist ausgelastet oder es sind noch mehrere deiner Fotos im Versand. Dein Entwurf bleibt bei dir.',507);return {id:value.id,originalReady:false,previewReady:false};}
 async function upload(person,mediaId,variant,request){const s=await state(person.event_id,'',person);if(!s.open)fail('Die Wall ist geschlossen.',409);if(!bucket)fail('Die private Fotoablage ist nicht erreichbar.',503);const r=await first('SELECT * FROM wall_media WHERE id=? AND event_id=? AND participation_id=?',[id(mediaId),person.event_id,person.id]);if(!r||r.expires_at<=Date.now())fail('Bitte das Foto zuerst vorbereiten.',404);if(!['original','preview'].includes(variant))fail('Unbekannte Fotofassung.');const original=variant==='original',ready=original?'original_ready':'preview_ready',leaseKey=original?'original_lease':'preview_lease',size=original?r.original_bytes:r.preview_bytes,checksum=original?r.original_hash:r.preview_hash,mime=original?r.mime:'image/jpeg';if(Number(request.headers.get('content-length'))!==size||!request.body)fail('Die Datei ist unvollständig.',413);if(r[ready])return {ok:true,replayed:true};const now=Date.now(),lease=await run('UPDATE wall_media SET '+leaseKey+'=?,attempted=1 WHERE id=? AND '+ready+'=0 AND '+leaseKey+'<=?',[now+120000,r.id,now]);if(!lease.meta.changes)fail('Dieses Foto wird bereits gespeichert. Bitte kurz warten.',409);
 try{const stream=await validatedImageStream(request.body,mime,{preview:!original}),digest=Uint8Array.from(checksum.match(/../g),s=>parseInt(s,16)),stored=await storeImage(bucket,'wall/'+person.event_id+'/'+r.id+'/'+variant,stream,size,{sha256:digest.buffer,httpMetadata:{contentType:mime}});if(stored.size!==size)fail('Das Foto wurde nicht vollständig gespeichert.',503);await run('UPDATE wall_media SET '+ready+'=1,'+leaseKey+'=0 WHERE id=? AND '+leaseKey+'=?',[r.id,now+120000]);return {ok:true};}catch(error){await db.batch([db.prepare('UPDATE wall_media SET '+leaseKey+'=0 WHERE id=? AND '+leaseKey+'=?').bind(r.id,now+120000),db.prepare('INSERT OR IGNORE INTO wall_upload_failures(media_id,variant,recorded_at) VALUES(?,?,?)').bind(r.id,variant,Date.now())]);throw error;}}
 async function submit(person,input){
  const s=await state(person.event_id,'',person);
  if(!s.open)fail('Die Wall ist geschlossen.',409);
  const perPost=input.displayConsent===true,legacyExternal=input.externalConsent??null;
  if(input.displayConsent===false||input.policyVersion!==s.config.policyVersion||
   (legacyExternal!==null&&typeof legacyExternal!=='boolean'))fail('Bitte die Freigabe für Fotos und Grüße prüfen.');
  if(!perPost){
   const consent=await participationConsent(person,'wall-display');
   if(consent?.enabled!==1||consent.version!==s.config.policyVersion)fail('Bitte zuerst die Freigabe für Fotos und Grüße erteilen.');
  }
  const body=text(input.text||'',1500),mediaId=input.mediaId?id(input.mediaId):null,clientKey=id(input.clientKey);
  if(!body&&!mediaId)fail('Bitte einen Gruß oder ein Foto ergänzen.');
  let media;
  if(mediaId){
   media=await first('SELECT * FROM wall_media WHERE id=? AND event_id=? AND participation_id=?',[mediaId,person.event_id,person.id]);
   if(!media||!media.original_ready||!media.preview_ready||media.expires_at<=Date.now())fail('Bitte zuerst Original und Vorschau vollständig übertragen.',409);
  }
  const requestHash=await hash(JSON.stringify({body,mediaId,displayConsent:true,externalConsent:legacyExternal,policyVersion:input.policyVersion}));
  const old=await first('SELECT * FROM wall_posts WHERE participation_id=? AND client_key=?',[person.id,clientKey]);
  if(old){
   if(old.request_hash!==requestHash)fail('Diese Kennung gehört zu einem anderen Beitrag.',409);
   return {post:dto(old),replayed:true};
  }
  const postId=crypto.randomUUID(),now=Date.now(),version=s.config.policyVersion,expires=Math.min(now+s.config.archiveDays*DAY,media?.expires_at||Infinity);
  const statements=[
   db.prepare(`INSERT OR IGNORE INTO wall_posts(id,event_id,participation_id,alias_snapshot,body,media_id,status,display_consent,external_consent,consent_version,client_key,request_hash,created_at,updated_at,expires_at)
    SELECT ?,?,?,?,?,?,?,1,COALESCE((SELECT CASE WHEN version=? THEN enabled ELSE 0 END FROM guest_consents
    WHERE participation_id=? AND purpose='wall-external'),?),?,?,?,?,?,?
    WHERE ${accessGuard} AND ${releaseGuard}
    AND (?=1 OR EXISTS(SELECT 1 FROM guest_consents WHERE participation_id=? AND purpose='wall-display' AND enabled=1 AND version=?))
    AND (SELECT COUNT(*) FROM wall_posts WHERE participation_id=? AND created_at>?)<10
    AND (? IS NULL OR NOT EXISTS(SELECT 1 FROM wall_posts WHERE media_id=?))`)
    .bind(postId,person.event_id,person.id,person.name,body,mediaId,s.config.moderation?'pending':'approved',
     version,person.id,Number(legacyExternal===true),version,clientKey,requestHash,now,now,expires,
     person.session_id||person.id,person.id,now,person.event_id,s.ctx.release.versionId,
     Number(perPost),person.id,version,person.id,now-3600000,mediaId,mediaId),
   ...['display','external'].map(purpose=>db.prepare(`INSERT OR IGNORE INTO wall_consent_history(post_id,purpose,enabled,version,recorded_at,operation_key)
    SELECT id,?,${purpose==='display'?'display_consent':'external_consent'},consent_version,?,? FROM wall_posts WHERE id=?`).bind(purpose,now,clientKey,postId))
  ];
  const [result]=await db.batch(statements);
  if(!result.meta.changes){
   const retry=await first('SELECT * FROM wall_posts WHERE participation_id=? AND client_key=?',[person.id,clientKey]);
   if(retry?.request_hash===requestHash)return {post:dto(retry),replayed:true};
   fail('Die Freigabe wurde geändert oder du hast schon mehrere Beiträge geschickt. Bitte aktualisieren.',409);
  }
 await notify(person.event_id);return {post:dto(await first('SELECT * FROM wall_posts WHERE id=?',[postId]))};}
 async function withdraw(person,input){const postId=id(input.id),old=await first('SELECT * FROM wall_posts WHERE id=? AND participation_id=? AND event_id=?',[postId,person.id,person.event_id]);if(!old)fail('Dieser Beitrag gehört nicht zu deinem Gastzugang.',404);const now=Date.now();await db.batch([db.prepare("UPDATE wall_posts SET status='withdrawn',display_consent=0,external_consent=0,revision=revision+1,last_actor=?,updated_at=? WHERE id=? AND status!='withdrawn'").bind(person.id,now,postId),...['display','external'].map(purpose=>db.prepare('INSERT OR IGNORE INTO wall_consent_history(post_id,purpose,enabled,version,recorded_at,operation_key) VALUES(?,?,0,?,?,?)').bind(postId,purpose,old.consent_version,now,'withdraw'))]);await notify(person.event_id,{hard:true});return own(person);}
 async function deletePost(person,input){
  const postId=id(input.id),now=Date.now(),old=await first('SELECT * FROM wall_posts WHERE id=? AND participation_id=? AND event_id=?',[postId,person.id,person.event_id]);
  if(!old)fail('Dieser Beitrag gehört nicht zu deinem Gastzugang.',404);
  const guard=[postId,person.id,person.event_id],updates=[
   db.prepare("UPDATE wall_posts SET status='withdrawn',display_consent=0,external_consent=0,body='',expires_at=?,updated_at=?,last_actor=? WHERE id=? AND participation_id=? AND event_id=?").bind(now,now,person.id,...guard)
  ];
  if(old.media_id)updates.push(db.prepare('UPDATE wall_media SET expires_at=? WHERE id=? AND event_id=? AND participation_id=?').bind(now,old.media_id,person.event_id,person.id));
  await db.batch(updates);
  await notify(person.event_id,{hard:true});
  if(old.media_id&&bucket){
   try{await bucket.delete(['wall/'+person.event_id+'/'+old.media_id+'/original','wall/'+person.event_id+'/'+old.media_id+'/preview']);}
   catch{return {ok:true};} // The retention job retries expired media.
  }else if(old.media_id)return {ok:true};
  await db.batch([
   ...['wall_notice_reads','wall_consent_history','wall_favorites'].map(table=>db.prepare('DELETE FROM '+table+' WHERE post_id=?').bind(postId)),
   db.prepare('DELETE FROM wall_posts WHERE id=? AND participation_id=? AND event_id=?').bind(...guard),
   ...(old.media_id?[db.prepare('DELETE FROM wall_media WHERE id=? AND event_id=? AND participation_id=?').bind(old.media_id,person.event_id,person.id)]:[])
  ]);
  return {ok:true};
 }
 // Withdrawal never depends on the current notice version or a stale moderation revision.
 // An old post cannot be opted back in; a new contribution needs fresh consent.
 async function externalConsent(person,input){
  const postId=id(input.id);if(input.enabled!==false)fail('Eine zusätzliche Freigabe wird nur mit einem neuen Beitrag erteilt.');
  const old=await first('SELECT * FROM wall_posts WHERE id=? AND participation_id=? AND event_id=? AND expires_at>?',[postId,person.id,person.event_id,Date.now()]);
  if(!old)fail('Dieser Beitrag gehört nicht zu deinem Gastzugang.',404);
  if(!old.external_consent)return own(person);
  const now=Date.now();await db.batch([
   db.prepare('UPDATE wall_posts SET external_consent=0,last_actor=?,revision=revision+1,updated_at=? WHERE id=? AND participation_id=? AND event_id=? AND external_consent=1').bind(person.id,now,postId,person.id,person.event_id),
   db.prepare("INSERT OR IGNORE INTO wall_consent_history(post_id,purpose,enabled,version,recorded_at,operation_key) SELECT id,'external',0,consent_version,?,'external-withdrawal' FROM wall_posts WHERE id=? AND participation_id=? AND event_id=? AND external_consent=0").bind(now,postId,person.id,person.event_id)
  ]);return own(person);
 }
 async function media(eventId,postId,variant,{person=null,user=null,accessCode=''}={}){const s=await state(eventId,accessCode,person,{team:!!user}),row=await first('SELECT p.*,m.mime,m.original_bytes,m.preview_bytes,m.original_hash,m.preview_hash FROM wall_posts p JOIN wall_media m ON m.id=p.media_id WHERE p.id=? AND p.event_id=? AND p.expires_at>?',[id(postId),eventId,Date.now()]);if(!row||!bucket)fail('Foto nicht verfügbar.',404);if(user){requirePermission(variant==='original'?mayArchive(user,eventId):mayModerate(user,eventId));}else{if(variant!=='preview')fail('Originale sind nicht öffentlich.',403);const owned=person?.id===row.participation_id;if(row.status==='withdrawn'||!owned&&(!s.open||row.status!=='approved'||!row.display_consent))fail('Foto nicht verfügbar.',404);}const object=await bucket.get('wall/'+eventId+'/'+row.media_id+'/'+variant);if(!object)fail('Foto nicht verfügbar.',404);return new Response(object.body,{headers:{'Content-Type':variant==='original'?row.mime:'image/jpeg','Content-Length':String(object.size),'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Disposition':variant==='original'?'attachment; filename="rudelbar-'+row.id+'.'+(row.mime==='image/png'?'png':row.mime==='image/webp'?'webp':'jpg')+'"':'inline'}});}
 async function moderate(user,eventId,input={}){requirePermission(mayModerate(user,eventId));if(input.id){if(!['approved','hidden'].includes(input.status)||!Number.isSafeInteger(input.revision))fail('Bitte den Beitrag erneut öffnen.');const now=Date.now(),r=await run("UPDATE wall_posts SET status=?,revision=revision+1,last_actor=?,updated_at=? WHERE id=? AND event_id=? AND revision=? AND status!='withdrawn' AND display_consent=1 AND expires_at>?",[input.status,user.accountId||'legacy-redaktion',now,id(input.id),eventId,input.revision,now]);if(!r.meta.changes)fail('Der Beitrag wurde geändert oder zurückgezogen.',409);await notify(eventId,{hard:input.status==='hidden'});await notifyOwner(eventId);}const before=Number(input.before||0),filter=input.filter||'all';if(!Number.isSafeInteger(before)||before<0||!['all','pending','approved','hidden','withdrawn'].includes(filter))fail('Bitte die Beitragsauswahl prüfen.');const rows=await all('SELECT p.*,(SELECT COUNT(*) FROM wall_favorites f WHERE f.post_id=p.id AND f.actor_id=?) AS favorite FROM wall_posts p WHERE event_id=? AND expires_at>? AND (?=0 OR seq<?) AND (?=\'all\' OR status=?) ORDER BY seq DESC LIMIT 101',[user.accountId||'legacy-redaktion',eventId,Date.now(),before,before,filter,filter]);return {posts:rows.slice(0,100).map(r=>({...dto(r),externalConsent:!!r.external_consent,favorite:!!r.favorite})),more:rows.length>100,nextBefore:rows.length>100?rows[99].seq:null,counts:await all('SELECT status,COUNT(*) AS count FROM wall_posts WHERE event_id=? AND expires_at>? GROUP BY status',[eventId,Date.now()]),approved:(await all("SELECT id,alias_snapshot AS name,body AS text FROM wall_posts WHERE event_id=? AND status='approved' AND display_consent=1 AND expires_at>? ORDER BY seq DESC LIMIT 100",[eventId,Date.now()])),canArchive:mayArchive(user,eventId),controls:await controls(user,eventId)};}

 async function controls(user,eventId,input){requirePermission(mayModerate(user,eventId));if(input){const c=input.config;if(!c||!['invite','wall','focus'].includes(c.mode)||!['growing','mosaic','editorial'].includes(c.layout)||!['gallery','cinema'].includes(c.frame)||![6,12,20].includes(c.density)||!Number.isSafeInteger(c.page)||c.page<0||c.page>1000||typeof c.header!=='boolean'||typeof c.qr!=='boolean'||typeof c.focusId!=='string'||c.focusId.length>90||!Number.isSafeInteger(input.revision))fail('Bitte die Leinwand-Einstellungen prüfen.');if(c.focusId&&!await first("SELECT 1 AS yes FROM wall_posts WHERE id=? AND event_id=? AND status='approved' AND display_consent=1 AND expires_at>?",[c.focusId,eventId,Date.now()]))fail('Bitte einen freigegebenen Moment wählen.');const encoded=JSON.stringify(Object.fromEntries(Object.keys(STAGE_DEFAULTS).map(k=>[k,c[k]]))),r=input.revision===0?await run('INSERT OR IGNORE INTO wall_controls(event_id,config_json,updated_at) VALUES(?,?,?)',[eventId,encoded,Date.now()]):await run('UPDATE wall_controls SET config_json=?,updated_at=?,revision=revision+1 WHERE event_id=? AND revision=?',[encoded,Date.now(),eventId,input.revision]);if(!r.meta.changes)fail('Die Leinwand wurde inzwischen verändert.',409);await notify(eventId);}const row=await first('SELECT * FROM wall_controls WHERE event_id=?',[eventId]);return {config:{...STAGE_DEFAULTS,...JSON.parse(row?.config_json||'{}')},revision:row?.revision||0};}
 async function favorite(user,eventId,input){requirePermission(mayModerate(user,eventId));if(typeof input.enabled!=='boolean')fail('Bitte Favorit eindeutig setzen.');const post=await first('SELECT id FROM wall_posts WHERE id=? AND event_id=?',[id(input.id),eventId]);if(!post)fail('Beitrag nicht gefunden.',404);const actor=user.accountId||'legacy-redaktion';if(input.enabled)await run('INSERT OR IGNORE INTO wall_favorites VALUES(?,?,?,?)',[eventId,post.id,actor,Date.now()]);else await run('DELETE FROM wall_favorites WHERE post_id=? AND actor_id=?',[post.id,actor]);return {ok:true,note:'Ein Favorit ist keine Freigabe zur externen Verwendung.'};}
 return {state,publicState,own,setDisplayConsent,setEventExternalConsent,setPhotoConsent,reserve,upload,submit,withdraw,deletePost,externalConsent,media,moderate,controls,favorite,notify,mayModerate,mayArchive};
}
