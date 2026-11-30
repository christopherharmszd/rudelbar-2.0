import {id, text, fail} from './wall-policy.mjs';

const DAY = 86400000;
const privateError = 'Dieses Rudel gehört nicht zu deinem Gastzugang.';
const freshInvite = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), byte => byte.toString(16).padStart(2,'0')).join('');
const openRelease = `EXISTS(SELECT 1 FROM app_active_releases a JOIN app_release_versions v ON v.version_id=a.version_id AND v.event_id=a.event_id
  WHERE a.event_id=? AND a.state='open' AND json_extract(v.config_json,'$.features.rudelGroups')=1)`;
const isOpen = ctx => ctx.release.state==='open'&&ctx.release.config?.features?.rudelGroups===true;

export function createRudelGroups(db,{context, visitor, guestAccess, now=Date.now}){
 const statement = (sql,args=[]) => db.prepare(sql).bind(...args);
 const first = (sql,args) => statement(sql,args).first();
 const rows = async (sql,args) => (await statement(sql,args).all()).results;
 const run = (sql,args) => statement(sql,args).run();

 async function inviteFor(eventId,code,personId=''){
  if(typeof code!=='string'||!/^[a-f0-9]{48}$/.test(code))fail('Diese Einladung ist nicht verfügbar.',404);
  const group=await first(`SELECT g.id,g.name,g.admin_id,m.state FROM rudel_groups g
    LEFT JOIN rudel_group_members m ON m.group_id=g.id AND m.participant_id=?
    WHERE g.event_id=? AND g.invite=?`,[personId,eventId,code]);
  if(!group)fail('Diese Einladung ist nicht mehr gültig.',404);
  return group;
 }

 async function summary(person,ctx){
  const time=now();
  const memberships=await rows(`SELECT g.id,g.name,g.admin_id,m.state,m.read_seq,
   (SELECT json_group_array(name) FROM (
     SELECT p.display_name AS name FROM rudel_group_members other JOIN guest_participations p ON p.id=other.participant_id
     JOIN guest_profiles profile ON profile.id=p.profile_id
     WHERE other.group_id=g.id AND other.state='active' AND m.state='active'
       AND p.closed_at IS NULL AND profile.closed_at IS NULL ORDER BY other.changed_at,p.id LIMIT 4)) AS members_json,
   (SELECT MAX(msg.seq) FROM rudel_group_messages msg WHERE msg.group_id=g.id AND msg.seq>m.joined_seq AND msg.expires_at>?) AS last_seq
   FROM rudel_group_members m JOIN rudel_groups g ON g.id=m.group_id
   WHERE g.event_id=? AND m.participant_id=? AND m.state IN ('active','pending','denied','removed') ORDER BY m.changed_at DESC,g.id`,
   [time,person.event_id,person.id]);
  const requests=isOpen(ctx)?await rows(`SELECT g.id AS groupId,g.name AS groupName,p.id AS participantId,p.display_name AS name
   FROM rudel_groups g JOIN rudel_group_members m ON m.group_id=g.id JOIN guest_participations p ON p.id=m.participant_id
   JOIN guest_profiles profile ON profile.id=p.profile_id
   WHERE g.event_id=? AND g.admin_id=? AND m.state='pending' AND p.closed_at IS NULL AND profile.closed_at IS NULL ORDER BY m.changed_at,p.id`,
   [person.event_id,person.id]):[];
  return {open:isOpen(ctx),groups:memberships.map(row=>({id:row.id,name:row.name,admin:row.admin_id===person.id,state:row.state,members:JSON.parse(row.members_json||'[]'),unread:row.state==='active'&&row.last_seq>row.read_seq})),requests};
 }
 async function groupFor(person,groupId){
  const group=await first(`SELECT g.*,m.joined_seq,m.read_seq FROM rudel_groups g JOIN rudel_group_members m ON m.group_id=g.id
   WHERE g.id=? AND g.event_id=? AND m.participant_id=? AND m.state='active'`,[id(groupId),person.event_id,person.id]);
  if(!group)fail(privateError,404);
  return group;
 }
 async function detail(person,ctx,group){
  const members=await rows(`SELECT p.id,p.display_name AS name FROM rudel_group_members m
   JOIN guest_participations p ON p.id=m.participant_id JOIN guest_profiles profile ON profile.id=p.profile_id
   WHERE m.group_id=? AND m.state='active' AND p.closed_at IS NULL AND profile.closed_at IS NULL
   AND EXISTS(SELECT 1 FROM rudel_group_members viewer WHERE viewer.group_id=m.group_id AND viewer.participant_id=? AND viewer.state='active')
   ORDER BY m.changed_at,p.id`,[group.id,person.id]);
  if(!members.some(row=>row.id===person.id))fail(privateError,404);
  const admin=group.admin_id===person.id,open=isOpen(ctx);
  return {id:group.id,name:group.name,admin,open,members:members.map(row=>({...row,admin:row.id===group.admin_id,self:row.id===person.id})),...(admin&&open?{invite:group.invite,...(ctx.event.visibility==='private'&&ctx.release.config.features.rudelInviteAccess===true?{guestCode:ctx.event.accessCode}:{})}:{})};
 }
 async function messages(person,ctx,group,before=Number.MAX_SAFE_INTEGER){
  const page=await rows(`SELECT msg.seq,msg.name,msg.body,msg.photo_id AS photoId,msg.created_at AS createdAt,msg.sender_id=? AS mine
   FROM rudel_group_messages msg JOIN rudel_group_members viewer ON viewer.group_id=msg.group_id AND viewer.participant_id=? AND viewer.state='active'
   WHERE msg.group_id=? AND msg.expires_at>? AND msg.seq>? AND msg.seq<? ORDER BY msg.seq DESC LIMIT 51`,
   [person.id,person.id,group.id,now(),group.joined_seq,before]);
  return {id:group.id,name:group.name,open:isOpen(ctx),readSeq:group.read_seq,more:page.length>50,messages:page.slice(0,50).reverse().map(row=>({...row,mine:!!row.mine}))};
 }
 function key(value){
  if(typeof value!=='string'||!/^[a-f0-9-]{36}$/.test(value))fail('Bitte die Aktion erneut versuchen.',400);
  return value;
 }
 function ensureChanged(result){
  if(!result.meta.changes)fail('Die Auswahl wurde inzwischen geändert. Bitte aktualisieren.',409);
 }
 async function guest(input){
  const eventId=id(input.eventId);
  const operation=input.operation;
  if(operation==='invitation'){
   const ctx=await context(eventId);
   if(!isOpen(ctx))fail('Für diesen Abend ist diese Einladung nicht verfügbar.',404);
   let personId='';
   if(input.sessionToken){
    try{personId=(await visitor(eventId,input.sessionToken)).id;}catch(error){if(error.status!==401)throw error;}
   }
   if(!personId)guestAccess(ctx,input.accessCode);
   const group=await inviteFor(eventId,input.invite,personId);
   return {id:group.id,name:group.name,state:group.state||''};
  }
  const person=await visitor(eventId,input.sessionToken),ctx=await context(eventId);
  if(operation==='list')return summary(person,ctx);
  const time=now();
  if(operation==='create'){
   if(!isOpen(ctx))fail('Rudel können hier gerade nicht gegründet werden.',409);
   const clientKey=key(input.clientKey),name=text(input.name,64,true),groupId=crypto.randomUUID();
   const commands=[
    statement(`INSERT INTO rudel_groups(id,event_id,name,admin_id,created_by,client_key,invite,created_at)
      SELECT ?,?,?,?,?,?,?,? WHERE ${openRelease} ON CONFLICT(event_id,created_by,client_key) DO NOTHING`,[groupId,eventId,name,person.id,person.id,clientKey,freshInvite(),time,eventId]),
    statement(`INSERT INTO rudel_group_members(group_id,participant_id,state,changed_at)
      SELECT id,?,'active',? FROM rudel_groups WHERE id=? ON CONFLICT(group_id,participant_id) DO NOTHING`,[person.id,time,groupId])
   ];
   await db.batch(commands);
   const existing=await first('SELECT id,name FROM rudel_groups WHERE event_id=? AND created_by=? AND client_key=?',[eventId,person.id,clientKey]);
   if(!existing||existing.name!==name)fail('Das Rudel konnte mit dieser Anfrage nicht angelegt werden.',409);
   return detail(person,ctx,await groupFor(person,existing.id));
  }
  if(operation==='request'){
   if(!isOpen(ctx))fail('Ein Beitritt ist für diesen Abend gerade nicht möglich.',409);
   const group=await inviteFor(eventId,input.invite,person.id);
   await run(`INSERT INTO rudel_group_members(group_id,participant_id,state,changed_at)
    SELECT id,?,'pending',? FROM rudel_groups WHERE id=? AND invite=? AND ${openRelease}
    ON CONFLICT(group_id,participant_id) DO UPDATE SET state='pending',changed_at=excluded.changed_at
    WHERE rudel_group_members.state='left'`,[person.id,time,group.id,input.invite,eventId]);
   const after=await inviteFor(eventId,input.invite,person.id);
   if(!after.state)fail('Ein Beitritt ist für diesen Abend gerade nicht möglich.',409);
   return {id:after.id,name:after.name,state:after.state};
  }
  const group=await groupFor(person,input.groupId),groupId=group.id;
  if(operation==='detail')return detail(person,ctx,group);
  if(operation==='chat'){
   return messages(person,ctx,group,Number.isSafeInteger(input.before)&&input.before>0?input.before:undefined);
  }
  if(operation==='mark'){
   const seq=Number(input.seq);
   if(!Number.isSafeInteger(seq)||seq<1)fail('Ungültige Nachricht.',400);
   await run(`UPDATE rudel_group_members SET read_seq=MAX(read_seq,?) WHERE group_id=? AND participant_id=? AND state='active'
    AND EXISTS(SELECT 1 FROM rudel_group_messages WHERE seq=? AND group_id=?)`,[seq,groupId,person.id,seq,groupId]);
   return {ok:true};
  }
  if(operation==='leave'){
   ensureChanged(await run(`UPDATE rudel_group_members SET state='left',changed_at=? WHERE group_id=? AND participant_id=? AND state='active'
    AND EXISTS(SELECT 1 FROM rudel_groups WHERE id=? AND admin_id<>?)`,[time,groupId,person.id,groupId,person.id]));
   return {ok:true};
  }
  if(!isOpen(ctx))fail('Dieses Rudel kann gerade nur gelesen werden.',409);
  if(operation==='send'){
   const photoId=input.photoId?key(input.photoId):'',clientKey=key(input.clientKey);
   const body=text(input.body??'',2000,!photoId);
   if(photoId&&photoId!==clientKey)fail('Bitte füge das Foto erneut hinzu.',400);
   const keep=Math.max(1,Math.min(90,ctx.release.config.communication?.retentionDays||30)),expires=time+keep*DAY;
   const insert=statement(`INSERT INTO rudel_group_messages(group_id,sender_id,client_key,name,body,created_at,expires_at,photo_id)
    SELECT ?,?,?,?,?,?,?,? WHERE ${openRelease} AND EXISTS(SELECT 1 FROM rudel_group_members WHERE group_id=? AND participant_id=? AND state='active')${photoId?
    " AND EXISTS(SELECT 1 FROM rudel_photos WHERE id=? AND group_id=? AND sender_id=? AND ready=1 AND expires_at>?)":''}
    ON CONFLICT(group_id,sender_id,client_key) DO NOTHING`,[groupId,person.id,clientKey,person.name,body,time,expires,photoId,eventId,groupId,person.id,
     ...(photoId?[photoId,groupId,person.id,time]:[])]);
   if(photoId)await db.batch([insert,statement(`UPDATE rudel_photos SET expires_at=(
    SELECT expires_at FROM rudel_group_messages WHERE photo_id=rudel_photos.id AND sender_id=? AND group_id=?
   ) WHERE id=? AND EXISTS(SELECT 1 FROM rudel_group_messages WHERE photo_id=rudel_photos.id AND sender_id=? AND group_id=?)`,
   [person.id,groupId,photoId,person.id,groupId])]);
   else await insert.run();
   const saved=await first('SELECT body,photo_id FROM rudel_group_messages WHERE group_id=? AND sender_id=? AND client_key=?',[groupId,person.id,clientKey]);
   if(saved?.body!==body||saved.photo_id!==photoId)fail('Die Nachricht konnte mit dieser Anfrage nicht gesendet werden.',409);
   return messages(person,ctx,await groupFor(person,groupId));
  }
  if(group.admin_id!==person.id)fail('Nur der Gruppenadmin kann das Rudel verwalten.',403);
  if(operation==='rotate'){
   ensureChanged(await run(`UPDATE rudel_groups SET invite=? WHERE id=? AND admin_id=? AND invite=? AND ${openRelease}`,[freshInvite(),groupId,person.id,group.invite,eventId]));
   return detail(person,ctx,await groupFor(person,groupId));
  }
  const target=id(input.participantId);
  if(target===person.id)fail('Übergib zuerst die Admin-Rolle an ein anderes Mitglied.',409);
  const activeTarget=`EXISTS(SELECT 1 FROM guest_participations p JOIN guest_profiles profile ON profile.id=p.profile_id
   WHERE p.event_id=? AND p.id=? AND p.closed_at IS NULL AND profile.closed_at IS NULL)`;
  if(operation==='transfer'){
   ensureChanged(await run(`UPDATE rudel_groups SET admin_id=?,invite=? WHERE id=? AND admin_id=? AND ${openRelease} AND ${activeTarget}
    AND EXISTS(SELECT 1 FROM rudel_group_members WHERE group_id=? AND participant_id=? AND state='active')`,
   [target,freshInvite(),groupId,person.id,eventId,eventId,target,groupId,target]));
   return detail(person,ctx,await groupFor(person,groupId));
  }
  const changes={approve:['pending','active'],deny:['pending','denied'],remove:['active','removed']};
  if(!Object.hasOwn(changes,operation))fail('Diese Aktion ist nicht verfügbar.',404);
  const [from,to]=changes[operation],position="COALESCE((SELECT MAX(seq) FROM rudel_group_messages WHERE group_id=?),0)";
  const update=await run(`UPDATE rudel_group_members SET state=?,changed_at=?,joined_seq=${position},read_seq=${position}
   WHERE group_id=? AND participant_id=? AND state=? AND ${openRelease}
    AND EXISTS(SELECT 1 FROM rudel_groups WHERE id=? AND admin_id=?) AND ${activeTarget}`,
  [to,time,groupId,groupId,groupId,target,from,eventId,groupId,person.id,eventId,target]);
  if(!update.meta.changes){
   const current=await first('SELECT m.state FROM rudel_group_members m JOIN rudel_groups g ON g.id=m.group_id WHERE m.group_id=? AND m.participant_id=? AND g.admin_id=?',[groupId,target,person.id]);
   if(current?.state!==to)ensureChanged(update);
  }
  return summary(person,ctx);
 }
 return {guest};
}

export function trimRudelMessages(db,now=Date.now()){
 return db.prepare('DELETE FROM rudel_group_messages WHERE seq IN(SELECT seq FROM rudel_group_messages WHERE expires_at<=? ORDER BY expires_at LIMIT 500)').bind(now).run();
}
