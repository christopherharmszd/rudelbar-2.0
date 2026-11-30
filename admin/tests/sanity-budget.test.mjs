import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
import {sqliteD1} from './sqlite-d1.mjs';import {createSanityBudget,sanityBudgetStatus} from '../lib/sanity-budget.mjs';import {createSanity} from '../lib/sanity.mjs';
const schema=await readFile(new URL('../migrations/0018_sanity_budget.sql',import.meta.url),'utf8');
test('the shared budget caps concurrent attempts atomically, resets days without resetting the monthly cap',async()=>{
 const db=sqliteD1();db.connection.exec(schema);let now=Date.parse('2026-11-11T12:00Z');const env={LIVE_DB:db,RUDELBAR_SANITY_BUDGET:'1',SANITY_DAILY_REQUEST_LIMIT:3,SANITY_MONTHLY_REQUEST_LIMIT:5},budget=createSanityBudget(env,{now:()=>now});
 try{let results=await Promise.allSettled(Array.from({length:50},()=>budget()));assert.equal(results.filter(r=>r.status==='fulfilled').length,3);assert.equal((await sanityBudgetStatus(env)).counts.month_attempts,3);
 now+=86400000;results=await Promise.allSettled(Array.from({length:50},()=>budget()));assert.equal(results.filter(r=>r.status==='fulfilled').length,2);now+=86400000;await assert.rejects(budget,e=>e.status===429);assert.equal((await sanityBudgetStatus(env)).counts.month_attempts,5);
 now=Date.parse('2026-12-01T00:00Z');await budget();assert.equal((await sanityBudgetStatus(env)).counts.month_attempts,1);
 }finally{db.connection.close();}
});
test('exhaustion prevents network access, while coalesced requests spend one attempt',async()=>{
 const db=sqliteD1();db.connection.exec(schema);const env={LIVE_DB:db,RUDELBAR_SANITY_BUDGET:'1',SANITY_DAILY_REQUEST_LIMIT:1};let calls=0;const original=globalThis.fetch;globalThis.fetch=async()=>{calls++;return Response.json({result:[]});};
 try{const beforeRequest=createSanityBudget(env),client=createSanity({projectId:'fixture',dataset:'staging',token:'local-only',memoizeReads:true,beforeRequest});await Promise.all(Array.from({length:50},()=>client.list('rudelAppPerson')));assert.equal(calls,1);await assert.rejects(()=>client.list('rudelAppPartner'),e=>e.status===429);assert.equal(calls,1);}
 finally{globalThis.fetch=original;db.connection.close();}
});

test('resource editing batches its five reads, then reloads in one query after the write',async()=>{
 const {createResources}=await import('../lib/resources.mjs');
 const original=globalThis.fetch;
 const docs=new Map([['drafts.rudel-resource-state-v1',{_id:'drafts.rudel-resource-state-v1',_type:'rudelResourceState',_rev:'old'}]]);
 const queries=[];
 globalThis.fetch=async(url,options={})=>{
  const parsed=new URL(url),params=parsed.searchParams;
  if(options.method==='POST'){
   queries.push('write');
   for(const {patch,create} of JSON.parse(options.body).mutations){
    if(patch)docs.set(patch.id,{...docs.get(patch.id),...patch.set,_rev:'updated'});
    if(create)docs.set(create._id,{...create,_rev:'created'});
   }
   return Response.json({results:[]});
  }
  queries.push('read');
  const types=JSON.parse(params.get('$types')||'[]'),ids=JSON.parse(params.get('$ids')||'[]');
  assert.ok(types.length&&ids.length);
  return Response.json({result:[...docs.values()].filter(doc=>types.includes(doc._type)||ids.includes(doc._id))});
 };
 try{
  const client=createSanity({projectId:'fixture',dataset:'staging',token:'local-only',memoizeReads:true});
  const service=createResources(client),existing=await service.load();
  assert.deepEqual(queries,['read']);
  const model=await service.save({accountId:'editor',roles:[{role:'editor'}]},{
    ...existing,nodes:[{id:'hall',kind:'stand',name:'Reithalle'}]
  });
  assert.deepEqual(queries,['read','write','read']);
  assert.equal(model.revision,'updated');
  assert.equal(model.nodes[0].name,'Reithalle');
 }finally{globalThis.fetch=original;}
});

test('a one-day budget increase expires automatically at midnight UTC',async()=>{
 const db=sqliteD1();
 db.connection.exec(schema);
 let now=Date.parse('2026-11-30T23:59:59Z');
 const env={
  LIVE_DB:db,RUDELBAR_SANITY_BUDGET:'1',SANITY_DAILY_REQUEST_LIMIT:2,SANITY_MONTHLY_REQUEST_LIMIT:50,
  SANITY_OVERRIDE_UTC_DAY:'2026-11-30',SANITY_OVERRIDE_DAILY_LIMIT:3
 };
 const budget=createSanityBudget(env,{now:()=>now});
 try{
  await budget();await budget();await budget();
  await assert.rejects(budget,{status:429});
  now+=1000;
  await budget();await budget();
  await assert.rejects(budget,{status:429});
  assert.equal((await sanityBudgetStatus(env)).counts.day_attempts,2);
 }finally{db.connection.close();}
});
