import test from 'node:test';import assert from 'node:assert/strict';import {readFile,readdir} from 'node:fs/promises';
import {sqliteD1} from './sqlite-d1.mjs';import {createLiveService} from '../lib/live-service.mjs';import {createWallService} from '../lib/wall-service.mjs';import {wallIssues,wallScene,wallComposition,STAGE_DEFAULTS} from '../../shared/wall.mjs';import {hash} from '../lib/wall-policy.mjs';import {TEST_ORIGINAL,TEST_PREVIEW} from './wall-images.mjs';
const dir=new URL('../migrations/',import.meta.url),schema=(await Promise.all((await readdir(dir)).filter(n=>n.endsWith('.sql')).sort().map(n=>readFile(new URL(n,dir),'utf8')))).join('\n'),bad=status=>e=>e.status===status;
function storage(){const objects=new Map();return {objects,async put(key,body,options){const bytes=new Uint8Array(await new Response(body).arrayBuffer()),digest=await hash(bytes);if(digest!==Buffer.from(options.sha256).toString('hex'))throw new Error('Checksum mismatch');objects.set(key,{bytes,mime:options.httpMetadata.contentType});return {size:bytes.length};},async get(key){const obj=objects.get(key);return obj?{size:obj.bytes.length,body:new Blob([obj.bytes]).stream()}:null;},async delete(key){for(const k of Array.isArray(key)?key:[key])objects.delete(k);}};}
async function setup(){const db=sqliteD1();db.connection.exec(schema);const config={wall:{enabled:true,privacyUrl:'https://example.test/privacy',policyVersion:'wall-v1',notice:'Isolierte Freigabeprüfung',archiveDays:30,maxPhotoMB:10,title:'Momente',intro:'Zusammen vor Ort.'}},ctx={event:{eventId:'evening',teamIds:[],visibility:'public',accessCode:'private-code'},release:{state:'open',versionId:'version',config},people:[],stations:[]};db.connection.prepare('INSERT INTO app_release_versions VALUES(?,?,?,?,?,?,?,?)').run('version','evening',JSON.stringify(config),'{}','source','{}',Date.now(),'test');db.connection.prepare('INSERT INTO app_active_releases VALUES(?,?,?,?,?,?)').run('evening','version','open',1,Date.now(),'op');const bucket=storage(),signals=[],env={RUDELBAR_SESSION_SECRET:crypto.randomUUID()+crypto.randomUUID(),LIVE_DB:db,GUEST_MEDIA:bucket,RUDELBAR_CONNECTED_IDENTITY:'1',LOCAL_PREVIEW:true,WALL_FEED:{idFromName:v=>v,get:()=>({fetch:async()=>{signals.push('refresh');return new Response(null,{status:204});}})}},live=createLiveService(env,null,{getContext:async()=>ctx}),guests=[];for(const name of ['Alex','Alex']){const session=await live.session({eventId:'evening',name});guests.push(await live.internalVisitor('evening',session.sessionToken));}const wall=createWallService(env,{context:live.internalContext,visitor:live.internalVisitor}),admin={name:'Redaktion'},team={accountId:'team',roles:[{role:'station',eventId:'evening'}]},wallTeam={accountId:'wall',roles:[{role:'wall',eventId:'evening'}]};return {db,bucket,signals,env,ctx,live,guests,wall,admin,team,wallTeam,close:()=>db.connection.close()};}
const input=(extra={})=>({text:'Ein schöner Abend',displayConsent:true,externalConsent:false,policyVersion:'wall-v1',clientKey:crypto.randomUUID(),...extra});
async function photo(s){const id=crypto.randomUUID(),value={id,mime:'image/jpeg',originalBytes:TEST_ORIGINAL.length,previewBytes:TEST_PREVIEW.length,originalHash:await hash(TEST_ORIGINAL),previewHash:await hash(TEST_PREVIEW)};await s.wall.reserve(s.guests[0],value);for(const [variant,bytes]of [['original',TEST_ORIGINAL],['preview',TEST_PREVIEW]])await s.wall.upload(s.guests[0],id,variant,new Request('https://guest.test/upload',{method:'PUT',headers:{'Content-Length':String(bytes.length)},body:bytes}));return {id,value};}
test('Memory Wall activation requires deliberate policy and archive choices; scene never invents content or starts playback',()=>{assert.equal(wallIssues({}).length,0);assert.equal(wallIssues({enabled:true}).length,3);assert.deepEqual(wallScene([],{}).posts,[]);assert.equal(wallScene([{id:'one'}],STAGE_DEFAULTS).layout,'invite');const posts=Array.from({length:120},(_,i)=>({id:String(i)}));assert.equal(wallComposition(posts).length,100);assert.deepEqual(wallComposition(posts),wallComposition(posts));});
test('submission, per-purpose consent evidence and idempotency stay atomic; matching names retain separate ownership',async()=>{const s=await setup();try{await assert.rejects(()=>s.wall.submit(s.guests[0],input({displayConsent:false})),bad(400));const value=input(),sent=await s.wall.submit(s.guests[0],value),post=sent.post;assert.equal((await s.wall.publicState('evening')).posts.length,0);assert.equal((await s.wall.own(s.guests[1])).posts.length,0);assert.equal((await s.wall.submit(s.guests[0],value)).replayed,true);assert.equal(s.db.connection.prepare('SELECT COUNT(*) n FROM wall_consent_history').get().n,2);await assert.rejects(()=>s.wall.submit(s.guests[0],{...value,text:'Anders'}),bad(409));await assert.rejects(()=>s.wall.withdraw(s.guests[1],{id:post.id}),bad(404));const approved=await s.wall.moderate(s.admin,'evening',{id:post.id,status:'approved',revision:1});assert.equal(approved.posts[0].externalConsent,false);assert.equal((await s.wall.publicState('evening')).posts[0].name,'Alex');await s.wall.withdraw(s.guests[0],{id:post.id});assert.equal((await s.wall.publicState('evening')).posts.length,0);await assert.rejects(()=>s.wall.moderate(s.admin,'evening',{id:post.id,status:'approved',revision:2}),bad(409));assert.equal((await s.wall.submit(s.guests[0],value)).post.status,'withdrawn');assert.ok(s.signals.length>=3);}finally{s.close();}});
test('private originals and separate JPEG previews survive validation and checksum failures never become ready',async()=>{const s=await setup();try{const {id:mediaId,value}=await photo(s);assert.equal(s.bucket.objects.size,2);assert.equal((await s.wall.reserve(s.guests[0],value)).previewReady,true);await assert.rejects(()=>s.wall.reserve(s.guests[1],value),bad(409));const post=(await s.wall.submit(s.guests[0],input({mediaId}))).post;await assert.rejects(()=>s.wall.media('evening',post.id,'preview'),bad(404));assert.equal((await s.wall.media('evening',post.id,'preview',{person:s.guests[0]})).status,200);await s.wall.moderate(s.admin,'evening',{id:post.id,status:'approved',revision:1});assert.equal((await s.wall.media('evening',post.id,'preview')).status,200);await assert.rejects(()=>s.wall.media('evening',post.id,'original'),bad(403));await assert.rejects(()=>s.wall.media('evening',post.id,'original',{user:s.wallTeam}),bad(403));const response=await s.wall.media('evening',post.id,'original',{user:s.admin});assert.deepEqual(new Uint8Array(await response.arrayBuffer()),TEST_ORIGINAL);assert.ok(response.headers.get('cache-control').includes('no-store'));await s.wall.withdraw(s.guests[0],{id:post.id});await assert.rejects(()=>s.wall.media('evening',post.id,'preview'),bad(404));
 const wrong={...value,id:crypto.randomUUID(),originalHash:'0'.repeat(64)};await s.wall.reserve(s.guests[0],wrong);await assert.rejects(()=>s.wall.upload(s.guests[0],wrong.id,'original',new Request('https://test/upload',{method:'PUT',headers:{'Content-Length':String(TEST_ORIGINAL.length)},body:TEST_ORIGINAL})));assert.equal(s.db.connection.prepare('SELECT original_ready FROM wall_media WHERE id=?').get(wrong.id).original_ready,0);
 }finally{s.close();}});
test('moderation and projection controls require explicit roles and current revisions; a closed evening blanks the public wall',async()=>{const s=await setup();try{await assert.rejects(()=>s.wall.moderate(s.team,'evening'),bad(403));await assert.rejects(()=>s.wall.controls(s.team,'evening'),bad(403));const post=(await s.wall.submit(s.guests[0],input())).post;await s.wall.moderate(s.wallTeam,'evening',{id:post.id,status:'approved',revision:1});await assert.rejects(()=>s.wall.controls(s.admin,'evening',{revision:3,config:{...STAGE_DEFAULTS,mode:'wall'}}),bad(409));const controls=await s.wall.controls(s.wallTeam,'evening',{revision:0,config:{...STAGE_DEFAULTS,mode:'focus',focusId:post.id}});assert.equal(controls.revision,1);await assert.rejects(()=>s.wall.controls(s.admin,'evening',{revision:0,config:{...STAGE_DEFAULTS}}),bad(409));s.ctx.release.state='closed';assert.equal((await s.wall.publicState('evening')).state,'closed');assert.equal((await s.wall.publicState('evening')).posts.length,0);assert.equal((await s.wall.moderate(s.wallTeam,'evening')).posts.length,1);await assert.rejects(()=>s.wall.submit(s.guests[0],input()),bad(409));s.ctx.event.visibility='private';await assert.rejects(()=>s.wall.publicState('evening'),bad(404));}finally{s.close();}});

test('Wall archive exports only Wall data, verifies hashes, restores privately and cannot renew retention',async()=>{
 const s=await setup();try{const {createWallArchive,validateWallArchive}=await import('../lib/wall-archive.mjs'),archive=createWallArchive(s.env,{context:s.live.internalContext,mayArchive:s.wall.mayArchive}),{id:mediaId}=await photo(s),post=(await s.wall.submit(s.guests[0],input({mediaId}))).post;await s.wall.moderate(s.admin,'evening',{id:post.id,status:'approved',revision:1});
 await assert.rejects(()=>archive.create(s.team,'evening'),bad(403));const exported=await archive.create(s.admin,'evening');assert.equal(exported.manifest.posts.length,1);assert.equal(exported.manifest.files.length,2);assert.equal(exported.manifest.posts[0].externalConsent,false);const json=JSON.stringify(exported.manifest);assert.ok(!json.includes(s.guests[0].secret_hash));assert.ok(!json.includes(s.guests[0].profile_id));assert.ok(!json.includes('live_requests'));const source=new Map();for(const file of exported.manifest.files){const response=await archive.download(s.admin,'evening',exported.id,file.path);const bytes=new Uint8Array(await response.arrayBuffer());assert.equal(await hash(bytes),file.sha256);source.set(file.path,bytes);}
 const forged=structuredClone(exported);forged.manifest.expiresAt+=86400000;forged.sha256=await hash(JSON.stringify(forged.manifest));await assert.rejects(()=>archive.initialize(s.admin,'evening',{...forged,operationKey:crypto.randomUUID()}),bad(400));
 const altered=structuredClone(exported);altered.manifest.posts[0].text='Changed but rehashed';altered.sha256=await hash(JSON.stringify(altered.manifest));await assert.rejects(()=>archive.initialize(s.admin,'evening',{...altered,operationKey:crypto.randomUUID()}),bad(400));
 const restoreId=crypto.randomUUID(),envelope={manifest:exported.manifest,sha256:exported.sha256,signature:exported.signature,operationKey:restoreId};assert.equal((await archive.initialize(s.admin,'evening',envelope)).ready,false);await assert.rejects(()=>archive.finalize(s.admin,'evening',restoreId),bad(409));for(const f of exported.manifest.files){await archive.upload(s.admin,'evening',restoreId,f.path,new Request('https://restore.test/upload',{method:'PUT',headers:{'Content-Length':String(f.bytes)},body:source.get(f.path)}));}assert.equal((await archive.finalize(s.admin,'evening',restoreId)).ready,true);const restored=await archive.view(s.admin,'evening',restoreId);assert.equal(restored.sha256,exported.sha256);assert.equal(restored.manifest.expiresAt,exported.manifest.expiresAt);for(const f of restored.manifest.files){const r=await archive.view(s.admin,'evening',restoreId,f.path);assert.equal(await hash(await r.arrayBuffer()),f.sha256);assert.equal(r.headers.get('content-disposition').startsWith('inline'),f.path.endsWith('/preview'));}assert.equal(s.db.connection.prepare('SELECT COUNT(*) AS n FROM wall_posts').get().n,1,'Restore must not publish imported posts or create guest profiles');const corrupt=structuredClone(envelope);corrupt.manifest.posts[0].text='Changed';await assert.rejects(()=>validateWallArchive(corrupt),bad(400));const traversal=structuredClone(envelope);traversal.manifest.files[0].path='../private';traversal.sha256=await hash(JSON.stringify(traversal.manifest));await assert.rejects(()=>validateWallArchive(traversal),bad(400));await assert.rejects(()=>archive.view(s.wallTeam,'evening',restoreId),bad(403));
 }finally{s.close();}
});

test('external permission can be withdrawn after closure or notice changes without a fresh consent or stale revision; retries remain bounded',async()=>{
 const s=await setup();try{
  const post=(await s.wall.submit(s.guests[0],input({externalConsent:true}))).post;
  await s.wall.moderate(s.admin,'evening',{id:post.id,status:'approved',revision:1});
  s.ctx.release.state='closed';s.ctx.release.config.wall.policyVersion='wall-v2';
  await assert.rejects(()=>s.wall.externalConsent(s.guests[1],{id:post.id,enabled:false}),bad(404));
  const withdrawn=await s.wall.externalConsent(s.guests[0],{id:post.id,enabled:false,revision:1,version:'old',clientKey:crypto.randomUUID()});
  assert.equal(withdrawn.posts[0].externalConsent,false);assert.equal(withdrawn.posts[0].displayConsent,true);
  for(let i=0;i<12;i++)await s.wall.externalConsent(s.guests[0],{id:post.id,enabled:false,clientKey:crypto.randomUUID()});
  const history=s.db.connection.prepare('SELECT * FROM wall_consent_history WHERE post_id=? ORDER BY id').all(post.id);
  assert.equal(history.length,3);assert.equal(history[2].version,'wall-v1');assert.equal(history[2].enabled,0);
  await assert.rejects(()=>s.wall.externalConsent(s.guests[0],{id:post.id,enabled:true}),bad(400));
  await s.wall.withdraw(s.guests[0],{id:post.id});assert.equal((await s.wall.externalConsent(s.guests[0],{id:post.id,enabled:false})).posts[0].status,'withdrawn');
 }finally{s.close();}
});

test('acknowledging Wall feedback retains the authenticated guest session expiry',async()=>{
 const s=await setup();try{
  const session=await s.live.session({eventId:'evening',name:'Lokaler Prüfgast'}),person=await s.live.internalVisitor('evening',session.sessionToken),post=(await s.wall.submit(person,input())).post;
  await s.wall.moderate(s.admin,'evening',{id:post.id,status:'approved',revision:1});
  const connected=createLiveService({...s.env,RUDELBAR_CONNECTED_SOCIAL:'1'},null,{getContext:async()=>s.ctx}),inbox=await connected.wallNotices.list(person);
  const read=await connected.guestNotice({eventId:'evening',sessionToken:session.sessionToken,action:'mark',input:{id:inbox.items[0].id,seq:inbox.items[0].seq}});
  assert.equal(read.expiresAt,person.expires_at);assert.equal((await connected.wallNotices.list(person)).count,0);
  assert.equal((await s.live.internalVisitor('evening',session.sessionToken)).id,person.id);
 }finally{s.close();}
});

test('Wall feedback uses the shared guest clock, limits ownership and read markers, and delivers generic push only while the current device and evening remain active',async()=>{
 const s=await setup();try{
  const {createWallNotices}=await import('../lib/wall-notices.mjs'),payloads=[],env={...s.env,RUDELBAR_CONNECTED_SOCIAL:'1',VAPID_PUBLIC_KEY:crypto.randomUUID(),VAPID_PRIVATE_KEY:crypto.randomUUID(),VAPID_SUBJECT:'https://example.test'};
  const notices=createWallNotices(env,{context:s.live.internalContext,deliver:async(_e,_s,p)=>{payloads.push(p);return new Response(null,{status:201});}});
  const post=(await s.wall.submit(s.guests[0],input({text:'Private Foto-Beschreibung'}))).post;
  const now=Date.now();s.db.connection.prepare("INSERT INTO live_push_subscriptions(id,event_id,recipient,audience,person_id,grant_id,auth_version,endpoint_hash,subscription_json,return_path,expires_at,active,cursor,created_at,updated_at) VALUES(?,?,?,'guest','','','','device','{}','/?abend=evening&postfach=1',?,1,0,?,?)").run('wall-device','evening','v:'+s.guests[0].id,now+86400000,now,now);
  s.db.connection.prepare('INSERT INTO guest_wall_push_cursors(subscription_id) VALUES(?)').run('wall-device');
  assert.equal((await notices.list(s.guests[0])).count,0);
  await s.wall.moderate(s.admin,'evening',{id:post.id,status:'approved',revision:1});
  const inbox=await notices.list(s.guests[0]);assert.equal(inbox.count,1);assert.ok(inbox.items[0].alertSeq>0);assert.equal((await notices.list(s.guests[1])).count,0);
  await Promise.all([notices.flush(),notices.flush()]);assert.equal(payloads.length,1);assert.ok(!JSON.stringify(payloads).includes('Alex'));assert.ok(!JSON.stringify(payloads).includes('Private'));assert.equal(new URL(payloads[0].url,'https://guest.test').searchParams.get('anfrage'),'wall-'+post.id);assert.equal((await notices.flush()).sent,0);
  await notices.mark(s.guests[1],{id:inbox.items[0].id,seq:999999});assert.equal((await notices.list(s.guests[0])).count,1);
  await notices.mark(s.guests[0],{id:inbox.items[0].id,seq:999999});assert.equal((await notices.list(s.guests[0])).count,0);
  await s.wall.moderate(s.admin,'evening',{id:post.id,status:'hidden',revision:2});assert.equal((await notices.list(s.guests[0])).count,1);
  s.ctx.release.state='closed';await notices.flush();assert.equal(payloads.length,1);
  s.ctx.release.state='open';await s.wall.moderate(s.admin,'evening',{id:post.id,status:'approved',revision:3});s.db.connection.prepare('UPDATE guest_sessions SET revoked_at=? WHERE participation_id=?').run(Date.now(),s.guests[0].id);await notices.flush();assert.equal(payloads.length,1);assert.equal(s.db.connection.prepare('SELECT active FROM live_push_subscriptions WHERE id=?').get('wall-device').active,0);
 }finally{s.close();}
});

test('Wall reporting distinguishes full and failed uploads, status and external consent without content; retention removes expired media and linked personal audit data',async()=>{
 const s=await setup();try{
  const {createReporting}=await import('../lib/reporting.mjs'),{createWallArchive}=await import('../lib/wall-archive.mjs');s.db.connection.prepare('UPDATE reporting_settings SET enabled=1 WHERE id=1').run();
  const {id:mediaId,value}=await photo(s),post=(await s.wall.submit(s.guests[0],input({text:'Unveröffentlichter privater Text',mediaId,externalConsent:true}))).post;
  await s.wall.moderate(s.admin,'evening',{id:post.id,status:'approved',revision:1});await s.wall.externalConsent(s.guests[0],{id:post.id,enabled:false});
  const wrong={...value,id:crypto.randomUUID(),originalHash:'0'.repeat(64)};await s.wall.reserve(s.guests[0],wrong);for(let i=0;i<2;i++)await assert.rejects(()=>s.wall.upload(s.guests[0],wrong.id,'original',new Request('https://test/upload',{method:'PUT',headers:{'Content-Length':String(TEST_ORIGINAL.length)},body:TEST_ORIGINAL})));
  const archive=createWallArchive(s.env,{context:s.live.internalContext,mayArchive:s.wall.mayArchive});await archive.create(s.admin,'evening');
  const report=await createReporting(s.db).report({eventId:'evening',title:'Isolierte Prüfung',date:'2026-11-03',app:{state:'open'}},{from:'2026-11-03',to:'2026-11-03',start:Date.now()-60000,end:Date.now()+60000});
  const counts=Object.fromEntries(report.metrics.wall.events.map(r=>[r.type,r.count]));assert.equal(counts['wall.uploaded'],1);assert.equal(counts['wall.upload_failed'],1);assert.equal(counts['wall.archived'],1);assert.equal(counts['wall.external_withdrawn'],1);assert.equal(report.metrics.wall.uploads.complete,1);assert.equal(report.metrics.wall.uploads.incomplete,1);assert.equal(report.metrics.wall.stock[0].externalConsent,0);assert.ok(!JSON.stringify(report).includes('Unveröffentlichter'));assert.ok(!JSON.stringify(report).includes('Alex'));
  await archive.retention(Date.now()+31*86400000);for(const table of ['wall_media','wall_posts','wall_consent_history','wall_upload_failures','wall_notice_reads','wall_audit','wall_archive_exports'])assert.equal(s.db.connection.prepare('SELECT COUNT(*) AS n FROM '+table).get().n,0,table);assert.equal(s.db.connection.prepare("SELECT COUNT(*) AS n FROM guest_notice_clock WHERE source='wall'").get().n,0);assert.equal(s.bucket.objects.size,0);
 }finally{s.close();}
});

test('gallery composition allocates every real contribution one bounded nonoverlapping region and gives long messages enough area',()=>{
 for(const count of [0,1,2,5,12,20,100]){
  const posts=Array.from({length:count},(_,i)=>({id:'post-'+i,text:i%3===0?'Ein längerer Gruß. '.repeat(20):'Ein Hallo',hasPhoto:i%2===0})),layout=wallComposition(posts);
  assert.equal(layout.length,count);assert.equal(new Set(layout.map(r=>r.post.id)).size,count);assert.deepEqual(layout,wallComposition(posts));
  if(count)assert.ok(Math.abs(layout.reduce((sum,r)=>sum+r.width*r.height,0)-10000)<.00001);
  for(let i=0;i<layout.length;i++){const a=layout[i];assert.ok(a.width>0&&a.height>0&&a.x>=0&&a.y>=0&&a.x+a.width<=100.00001&&a.y+a.height<=100.00001);for(const b of layout.slice(i+1))assert.ok(Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x)<.00001||Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y)<.00001);}
 }
 const [short,long]=wallComposition([{id:'short',text:'Hallo'},{id:'long',text:'Viele Grüße. '.repeat(30)}]);assert.ok(long.width*long.height>short.width*short.height);
});
test('projector gallery pages through the complete approved collection without stacking all contributions or losing the selected page',async()=>{
 const s=await setup();try{
  for(let i=0;i<13;i++){const post=(await s.wall.submit(s.guests[i%2],input({text:'Galerie-Beitrag '+i}))).post;await s.wall.moderate(s.admin,'evening',{id:post.id,status:'approved',revision:1});}
  let revision=0;const ids=[];
  for(let page=0;page<3;page++){
   const next=await s.wall.controls(s.admin,'evening',{revision,config:{...STAGE_DEFAULTS,mode:'wall',layout:'growing',density:6,page}});revision=next.revision;
   const state=await s.wall.publicState('evening','',null,{stage:true});assert.equal(state.controls.page,page);assert.equal(state.totalPages,3);assert.equal(state.totalCount,13);assert.equal(state.posts.length,page===2?1:6);ids.push(...state.posts.map(p=>p.id));
  }
  assert.equal(new Set(ids).size,13);
 }finally{s.close();}
});

test('small projector collections use a full focus or a balanced gallery instead of leaving most mosaic cells empty',()=>{const post={id:'one',hasPhoto:true};assert.equal(wallScene([post],{...STAGE_DEFAULTS,mode:'wall'}).layout,'focus');assert.equal(wallScene(Array.from({length:5},(_,i)=>({id:String(i)})),{...STAGE_DEFAULTS,mode:'wall'}).layout,'growing');assert.equal(wallScene([post],{...STAGE_DEFAULTS,mode:'invite'}).layout,'invite');});

test('one evening consent supports repeated posts; the guest gallery pages newest first, independently of the stage',async()=>{
 const s=await setup();
 try{
  Object.assign(s.ctx.release.config.wall,{moderation:false,guestPageSize:4});
  const guest=s.guests[0];
  const next=extra=>{const value=input(extra);delete value.displayConsent;return value;};
  await assert.rejects(()=>s.wall.submit(guest,next()),bad(400));
  const consent={enabled:true,policyVersion:'wall-v1',clientKey:crypto.randomUUID()};
  assert.equal((await s.wall.setDisplayConsent(guest,consent)).displayAllowed,true);
  const ids=[];
  for(let n=0;n<6;n++){
   const {post}=await s.wall.submit(guest,next({text:'Beitrag '+n}));
   assert.equal(post.status,'approved');ids.unshift(post.id);
  }
  const first=await s.wall.publicState('evening');
  assert.deepEqual(first.posts.map(p=>p.id),ids.slice(0,4));assert.equal(first.more,true);assert.equal(first.page,1);assert.equal(first.totalPages,2);
  const older=await s.wall.publicState('evening','',null,{before:first.nextBefore});
  assert.deepEqual(older.posts.map(p=>p.id),ids.slice(4));assert.equal(older.more,false);
  const second=await s.wall.publicState('evening','',null,{page:2});
  assert.equal(second.page,2);assert.deepEqual(second.posts.map(p=>p.id),ids.slice(4));
  assert.equal((await s.wall.publicState('evening','',null,{page:9})).page,2);
  const stage=await s.wall.publicState('evening','',null,{stage:true});
  assert.equal(stage.controls.density,12);assert.equal(stage.totalCount,6);
  assert.equal((await s.wall.setDisplayConsent(guest,{enabled:false,clientKey:crypto.randomUUID()})).displayAllowed,false);
  await assert.rejects(()=>s.wall.submit(guest,next()),bad(400));
  assert.deepEqual((await s.wall.publicState('evening')).posts,[]);
 }finally{s.close();}
});

test('one external choice applies to later posts and withdrawal removes eligibility from existing posts too',async()=>{
 const s=await setup();
 try{
  const guest=s.guests[0],other=s.guests[1];
  const choice=(enabled)=>({enabled,policyVersion:'wall-v1',clientKey:crypto.randomUUID()});
  const send=async(person,text)=>{
   const value=input({text});delete value.displayConsent;delete value.externalConsent;
   return (await s.wall.submit(person,value)).post.id;
  };
  await s.wall.setDisplayConsent(guest,choice(true));
  await s.wall.setDisplayConsent(other,choice(true));
  const prior=await send(guest,'Vor der Freigabe');
  assert.equal((await s.wall.own(guest)).externalDecided,false);
  const permit=choice(true);
  const allowed=await s.wall.setEventExternalConsent(guest,permit);
  assert.equal(allowed.externalAllowed,true);
  assert.equal(allowed.posts.find(post=>post.id===prior).externalConsent,false);
  const shared=[await send(guest,'Erster Beitrag'),await send(guest,'Zweiter Beitrag')];
  assert.ok((await s.wall.own(guest)).posts.filter(post=>shared.includes(post.id)).every(post=>post.externalConsent));
  const otherPost=await send(other,'Keine externe Freigabe');
  assert.equal((await s.wall.own(other)).posts.find(post=>post.id===otherPost).externalConsent,false);
  const withdrawn=await s.wall.setEventExternalConsent(guest,choice(false));
  assert.equal(withdrawn.externalDecided,true);
  assert.equal(withdrawn.externalEnabled,false);
  assert.ok(withdrawn.posts.every(post=>post.displayConsent&&!post.externalConsent));
  assert.equal((await s.wall.setEventExternalConsent(guest,permit)).externalAllowed,false);
  const late=await s.wall.submit(guest,input({externalConsent:true}));
  assert.equal((await s.wall.own(guest)).posts.find(post=>post.id===late.post.id).externalConsent,false);
 }finally{s.close();}
});

test('read feedback stays in the owner history; guest deletion removes both media variants',async()=>{
 const s=await setup();
 try{
  const {id:mediaId}=await photo(s),guest=s.guests[0];
  const {post}=await s.wall.submit(guest,input({mediaId}));
  await s.wall.moderate(s.admin,'evening',{id:post.id,status:'approved',revision:1});
  const {createWallNotices}=await import('../lib/wall-notices.mjs');
  const notices=createWallNotices(s.env);
  const n=(await notices.list(guest,{includeRead:true})).history[0];
  await notices.mark(guest,{id:n.id,seq:n.seq});
  const history=await notices.list(guest,{includeRead:true});
  assert.equal(history.count,0);assert.equal(history.history[0].unread,false);
  assert.deepEqual((await notices.list(s.guests[1],{includeRead:true})).history,[]);
  await assert.rejects(()=>s.wall.deletePost(s.guests[1],{id:post.id}),bad(404));
  await s.wall.deletePost(guest,{id:post.id});
  assert.equal(s.bucket.objects.size,0);
  assert.deepEqual((await s.wall.own(guest)).posts,[]);
  await assert.rejects(()=>s.wall.media('evening',post.id,'preview',{person:guest}),bad(404));
 }finally{s.close();}
});

test('one photo consent request records both choices and prevents changing an already applied operation',async()=>{
 const s=await setup();
 try{
  const guest=s.guests[0],value={display:true,external:false,policyVersion:'wall-v1',clientKey:crypto.randomUUID()};
  await assert.rejects(()=>s.wall.setPhotoConsent(guest,{...value,external:'yes'}),bad(400));
  const consent=await s.wall.setPhotoConsent(guest,value);
  assert.equal(consent.displayAllowed,true);assert.equal(consent.externalDecided,true);assert.equal(consent.externalAllowed,false);
  assert.equal((await s.wall.setPhotoConsent(guest,value)).displayAllowed,true);
  await assert.rejects(()=>s.wall.setPhotoConsent(guest,{...value,external:true}),bad(409));
  assert.equal(s.db.connection.prepare('SELECT COUNT(*) AS n FROM guest_consent_history').get().n,2);
 }finally{s.close();}
});
