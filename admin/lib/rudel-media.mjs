import {createLiveService} from './live-service.mjs';
import {fail,hash,id,json} from './wall-policy.mjs';
import {validatedImageStream} from './wall-image-stream.mjs';

const MAX_PHOTO_BYTES=750000;
const objectKey=(eventId,photoId)=>'rudel/'+eventId+'/'+photoId;
const inactive='Dieses Rudelfoto ist nicht verfügbar.';
const authorizedMembership=`SELECT 1 FROM rudel_groups g JOIN rudel_group_members m ON m.group_id=g.id
 WHERE g.id=? AND g.event_id=? AND m.participant_id=? AND m.state='active'`;

async function receiveJpeg(request){
 if(request.headers.get('content-type')!=='image/jpeg'||!request.body)fail('Bitte ein JPG-Foto auswählen.',415);
 const reader=request.body.getReader(),buffer=new Uint8Array(MAX_PHOTO_BYTES);
 let offset=0;
 for(;;){
  const {done,value}=await reader.read();
  if(done)break;
  if(offset+value.length>buffer.length){await reader.cancel();fail('Das Foto ist zu groß.',413);}
  buffer.set(value,offset);offset+=value.length;
 }
 const bytes=buffer.subarray(0,offset),stream=await validatedImageStream(new Response(bytes).body,'image/jpeg',{preview:true});
 await stream.cancel();
 return bytes;
}

export async function rudelMediaFetch(request,env,client,options){
 try{
  const url=new URL(request.url),eventId=id(url.searchParams.get('abend'));
  const route=url.pathname.match(/^\/api\/guest\/rudel-media\/([a-z0-9-]+)\/([a-z0-9-]+)$/i);
  if(!route||!['GET','PUT'].includes(request.method))fail(inactive,404);
  const groupId=id(route[1]),photoId=id(route[2]),bucket=env.GUEST_MEDIA,db=env.LIVE_DB;
  const live=createLiveService(env,client,options);
  const person=await live.internalVisitor(eventId,request.headers.get('x-rudelbar-guest-token')||'');
  const first=(sql,args)=>db.prepare(sql).bind(...args).first();
  const run=(sql,args)=>db.prepare(sql).bind(...args).run();
  const now=Date.now();
  if(!bucket)fail('Die Fotoablage ist gerade nicht verfügbar.',503);
  if(request.method==='GET'){
   const stored=await first(`SELECT p.id FROM rudel_photos p JOIN rudel_group_messages msg ON msg.photo_id=p.id AND msg.group_id=p.group_id
    JOIN rudel_group_members m ON m.group_id=p.group_id WHERE p.id=? AND p.group_id=? AND p.event_id=? AND m.participant_id=?
    AND m.state='active' AND msg.seq>m.joined_seq AND msg.expires_at>? AND p.expires_at>? AND p.ready=1`,
    [photoId,groupId,eventId,person.id,now,now]);
   if(!stored)fail(inactive,404);
   const object=await bucket.get(objectKey(eventId,photoId));
   if(!object)fail(inactive,404);
   return new Response(object.body,{headers:{'Content-Type':'image/jpeg','Content-Length':String(object.size),'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
  }
  if(request.headers.get('origin')!==url.origin)fail('Ungültige Herkunft.',403);
  const ctx=await live.internalContext(eventId);
  if(ctx.release.state!=='open'||ctx.release.config?.features?.rudelGroups!==true)fail('Dieses Rudel kann gerade nur gelesen werden.',409);
  const membership=[groupId,eventId,person.id];
  if(!await first(authorizedMembership,membership))fail(inactive,404);
  const bytes=await receiveJpeg(request),digest=await hash(bytes),details=[photoId,groupId,eventId,person.id];
  await run(`INSERT OR IGNORE INTO rudel_photos(id,group_id,event_id,sender_id,size,digest,created_at,expires_at)
   SELECT ?,?,?,?,?,?,?,? WHERE EXISTS(${authorizedMembership})
   AND EXISTS(SELECT 1 FROM app_active_releases WHERE event_id=? AND version_id=? AND state='open')
   AND (SELECT COUNT(*) FROM rudel_photos WHERE sender_id=? AND created_at>?)<12
   AND (SELECT COUNT(*) FROM rudel_photos WHERE group_id=?)<200
   AND (SELECT COALESCE(SUM(size),0) FROM rudel_photos)+?<=?`,
   [...details,bytes.length,digest,now,now+3600000,...membership,eventId,ctx.release.versionId,person.id,now-3600000,groupId,bytes.length,512*1024**2]);
  const stored=await first('SELECT digest,ready FROM rudel_photos WHERE id=? AND group_id=? AND event_id=? AND sender_id=? AND expires_at>?',[...details,now]);
  if(!stored||stored.digest!==digest)fail('Bitte versuche es mit einem neuen Foto.',409);
  if(!stored.ready){
   await bucket.put(objectKey(eventId,photoId),bytes,{httpMetadata:{contentType:'image/jpeg'}});
   await run('UPDATE rudel_photos SET ready=1 WHERE id=? AND sender_id=? AND expires_at>?',[photoId,person.id,now]);
  }
  return json({id:photoId});
 }catch(error){return json({error:error.status?error.message:'Das Rudelfoto ist gerade nicht verfügbar.'},error.status||503);}
}

export async function trimRudelPhotos(db,bucket,now=Date.now()){
 const {results}=await db.prepare('SELECT id,event_id FROM rudel_photos WHERE expires_at<=? ORDER BY expires_at LIMIT 100').bind(now).all();
 if(!results.length)return;
 await bucket.delete(results.map(row=>objectKey(row.event_id,row.id)));
 await db.batch(results.map(row=>db.prepare('DELETE FROM rudel_photos WHERE id=? AND expires_at<=?').bind(row.id,now)));
}
