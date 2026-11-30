import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {sqliteD1} from './sqlite-d1.mjs';
import {createLiveService} from '../lib/live-service.mjs';
import {topicsForSignals} from '../lib/live-signals.mjs';
import {trimRudelMessages} from '../lib/rudel-groups.mjs';
import {rudelMediaFetch} from '../lib/rudel-media.mjs';
import {TEST_PREVIEW} from './wall-images.mjs';
import guestWorker from '../../event-app/worker.mjs';

function fixture(){
 const db=sqliteD1(),dir=new URL('../migrations/',import.meta.url);
 for(const file of readdirSync(dir).filter(n=>n.endsWith('.sql')).sort())db.connection.exec(readFileSync(new URL(file,dir),'utf8'));
 const event={eventId:'abend',visibility:'private',accessCode:'private-evening-code'};
 const config={features:{rudelGroups:true},communication:{retentionDays:7}};
 const ctx={event,release:{state:'open',config},people:[],stations:[]};
 for(const eventId of ['abend','anderer-abend']){
  const version='version-'+eventId;
  db.connection.prepare('INSERT INTO app_release_versions VALUES(?,?,?,?,?,?,?,?)').run(version,eventId,JSON.stringify(config),'{}','source','{}',Date.now(),'test');
  db.connection.prepare('INSERT INTO app_active_releases VALUES(?,?,?,?,?,?)').run(eventId,version,'open',1,Date.now(),'open');
 }
 const service=createLiveService({LIVE_DB:db,RUDELBAR_CONNECTED_IDENTITY:'1'},null,{getContext:async()=>ctx});
 async function guest(name,eventId='abend'){
  const loggedIn=await service.session({eventId,name,accessCode:event.accessCode});
  return {loggedIn,call:(operation,input={})=>service.rudelAction({...input,operation,eventId,sessionToken:loggedIn.sessionToken})};
 }
 return {db,event,ctx,service,guest};
}
const forbidden={status:404};

test('a private Rudel invitation requires the evening, approval and active membership before messages are shared',async()=>{
 const {db,event,ctx,service,guest}=fixture();
 const admin=await guest('Paddy'),member=await guest('Alex'),outsider=await guest('Sam'),wrongEvening=await guest('Mika','anderer-abend');
 const clientKey=crypto.randomUUID();
 const group=await admin.call('create',{name:'Paddys Rudel',clientKey}),groupId=group.id;
 assert.equal((await admin.call('create',{name:'Paddys Rudel',clientKey})).id,groupId);
 assert.deepEqual((await admin.call('list')).groups.map(g=>g.name),['Paddys Rudel']);
 assert.equal(group.guestCode,undefined);
 await assert.rejects(service.rudelAction({eventId:'abend',operation:'invitation',invite:group.invite}),forbidden);
 const invite=await service.rudelAction({eventId:'abend',operation:'invitation',invite:group.invite,accessCode:event.accessCode});
 assert.deepEqual(invite,{id:groupId,name:'Paddys Rudel',state:''});
 await assert.rejects(wrongEvening.call('request',{invite:group.invite}),forbidden);
 await assert.rejects(outsider.call('chat',{groupId}),forbidden);
 const opening=await admin.call('send',{groupId,body:'Wir sind schon da.',clientKey:crypto.randomUUID()});
 assert.equal(opening.messages.length,1);
 assert.equal((await member.call('request',{invite:group.invite})).state,'pending');
 assert.equal((await member.call('request',{invite:group.invite})).state,'pending');
 const pending=(await admin.call('list')).requests;
 assert.equal(pending.length,1);
 await assert.rejects(member.call('chat',{groupId}),forbidden);
 await assert.rejects(member.call('approve',{groupId,participantId:pending[0].participantId}),forbidden);
 await admin.call('approve',{groupId,participantId:pending[0].participantId});
 assert.equal((await member.call('list')).groups[0].state,'active');
 assert.equal((await member.call('detail',{groupId})).invite,undefined);
 assert.deepEqual((await member.call('chat',{groupId})).messages,[]);
 await assert.rejects(member.call('rotate',{groupId}),{status:403});
 const sendKey=crypto.randomUUID();
 const chat=await member.call('send',{groupId,body:'Ich komme zur Reithalle.',clientKey:sendKey});
 assert.equal((await member.call('send',{groupId,body:'Ich komme zur Reithalle.',clientKey:sendKey})).messages.length,1);
 assert.equal(chat.messages[0].mine,true);
 assert.equal((await admin.call('list')).groups[0].unread,true);
 await admin.call('mark',{groupId,seq:chat.messages[0].seq});
 assert.equal((await admin.call('list')).groups[0].unread,false);
 const signals=db.connection.prepare("SELECT * FROM app_live_signals WHERE topic='rudel'").all();
 const scope=id=>({cursor:0,audience:'guest',scopes:['g:'+id]});
 assert.deepEqual(topicsForSignals(scope(pending[0].participantId),signals),['rudel']);
 assert.deepEqual(topicsForSignals(scope(outsider.loggedIn.sessionToken.split('.')[0]),signals),[]);
 const rotated=await admin.call('rotate',{groupId});
 assert.notEqual(rotated.invite,group.invite);
 await assert.rejects(outsider.call('request',{invite:group.invite}),forbidden);
 assert.equal((await outsider.call('request',{invite:rotated.invite})).state,'pending');
 const rejected=(await admin.call('list')).requests[0];
 await admin.call('deny',{groupId,participantId:rejected.participantId});
 assert.equal((await outsider.call('invitation',{invite:rotated.invite})).state,'denied');
 await admin.call('transfer',{groupId,participantId:pending[0].participantId});
 assert.equal((await member.call('detail',{groupId})).admin,true);
 await assert.rejects(admin.call('rotate',{groupId}),{status:403});
 await member.call('remove',{groupId,participantId:admin.loggedIn.sessionToken.split('.')[0]});
 await assert.rejects(admin.call('chat',{groupId}),forbidden);
 await assert.rejects(admin.call('send',{groupId,body:'Unzulässig',clientKey:crypto.randomUUID()}),forbidden);
 ctx.release.state='closed';
 db.connection.prepare("UPDATE app_active_releases SET state='closed' WHERE event_id='abend'").run();
 assert.equal((await member.call('chat',{groupId})).open,false);
 await assert.rejects(member.call('send',{groupId,body:'Geschlossen',clientKey:crypto.randomUUID()}),{status:409});
 await trimRudelMessages(db,Date.now()+8*86400000);
 assert.deepEqual((await member.call('chat',{groupId})).messages,[]);
});

test('guest worker routes invitation lookup and accepts only same-origin group mutations',async()=>{
 const calls=[];
 const env={CONTENT:{async guestAction(action,args){calls.push([action,args]);return {status:200};}}};
 const origin='https://guest.example',url=origin+'/api/guest/rudel';
 const lookup=await guestWorker.fetch(new Request(url+'?abend=abend&operation=invitation&invite=code&zugang=private'),env);
 assert.equal(lookup.status,200);
 assert.equal(calls[0][0],'rudelAction');assert.equal(calls[0][1].accessCode,'private');
 assert.equal((await guestWorker.fetch(new Request(url+'?abend=abend&operation=approve'),env)).status,405);
 const post=headers=>new Request(url,{method:'POST',headers,body:JSON.stringify({eventId:'abend',operation:'request',invite:'code'})});
 assert.equal((await guestWorker.fetch(post({origin:'https://elsewhere.example'}),env)).status,403);
 assert.equal((await guestWorker.fetch(post({origin,cookie:'rbv_abend=session'}),env)).status,200);
 assert.equal(calls[1][1].sessionToken,'session');
});

test('a Rudel photo stays behind membership and join position and survives an idempotent retry',async()=>{
 const {db,ctx,guest}=fixture();
 ctx.release.versionId='version-abend';
 try{
  const owner=await guest('Alex'),member=await guest('Sam'),outsider=await guest('Mika');
  const group=await owner.call('create',{name:'Rudel',clientKey:crypto.randomUUID()}),groupId=group.id;
  await member.call('request',{invite:group.invite});
  const [request]=(await owner.call('list')).requests;
  await owner.call('approve',{groupId,participantId:request.participantId});
  const photoId=crypto.randomUUID(),objects=new Map(),env={LIVE_DB:db,RUDELBAR_CONNECTED_IDENTITY:'1',GUEST_MEDIA:{
   async put(key,data){objects.set(key,data);},async get(key){const body=objects.get(key);return body?{body,size:body.byteLength}:null;}
  }};
  const serve=(guest,method)=>rudelMediaFetch(new Request('https://guest.test/api/guest/rudel-media/'+groupId+'/'+photoId+'?abend=abend',
   {method,headers:{'origin':'https://guest.test','x-rudelbar-guest-token':guest.loggedIn.sessionToken,'content-type':'image/jpeg'},
    ...(method==='PUT'?{body:TEST_PREVIEW}:{})}),env,null,{getContext:async()=>ctx});
  assert.equal((await serve(outsider,'PUT')).status,404);
  assert.equal((await serve(owner,'PUT')).status,200);
  assert.equal((await serve(member,'GET')).status,404);
  const input={groupId,photoId,clientKey:photoId,body:''};
  await owner.call('send',input);await owner.call('send',input);
  assert.equal((await member.call('chat',{groupId})).messages[0].photoId,photoId);
  assert.equal((await serve(member,'GET')).status,200);
  assert.equal((await serve(outsider,'GET')).status,404);
  await owner.call('remove',{groupId,participantId:request.participantId});
  assert.equal((await serve(member,'GET')).status,404);
 }finally{db.connection.close();}
});
