import {CATALOG_ID,EXPERIENCE_TYPE,programFor} from '../../shared/experience.mjs';
import {catalogFor,eventList,RELEASE_TYPE} from './abend-service.mjs';
import {RESOURCE_STATE_ID,RESOURCE_VERSION} from '../../shared/resources.mjs';
import {editsContent,requirePermission} from './permissions.mjs';
const fail=(message,status)=>{throw Object.assign(new Error(message),{status});};
const templateType='rudelAppTemplate';
const relationType='rudelRelationship';
const resourceType='rudelResource';
const stateType='rudelResourceState';
const draftId=doc=>doc._id.replace(/^drafts\./,'');
const isDraft=doc=>doc.draft||doc._id.startsWith('drafts.');
const same=(first,second)=>JSON.stringify(first)===JSON.stringify(second);

async function purgeCatalogItem(client,catalog,kind,item){
 const key=kind==='drinks'?'menu':kind,ref=key+'/'+item.id;
 const types=[relationType,resourceType,EXPERIENCE_TYPE,templateType];
 await client.prefetch?.({types,ids:['drafts.'+RESOURCE_STATE_ID]});
 const [relations,nodes,experiences,templates,state]=await Promise.all([
  ...types.map(type=>client.list(type)),client.getDocument('drafts.'+RESOURCE_STATE_ID)
 ]);
 if(nodes.some(node=>node.equipmentRef===ref))fail('Diese Ausstattung ist noch mit einem Bestand verknüpft. Entferne die Verknüpfung im Bestand.',409);
 const direct=relations.filter(row=>[row.from,row.to,row.scope].includes(ref));
 if(direct.some(row=>!row.archived))fail('Dieser Eintrag hat noch aktive Zuordnungen. Löse sie zuerst unter „Zusammenspiel“.',409);
 const occurrences=new Set(direct.filter(row=>row.kind==='offers').map(row=>row.id));
 const attached=new Set([...occurrences].map(id=>'occurrence/'+id));
 const remove=relations.filter(row=>direct.includes(row)||attached.has(row.from)||attached.has(row.scope));
 if(remove.some(row=>row.published||!isDraft(row)))fail('Eine Altzuordnung liegt außerhalb der bearbeitbaren Entwürfe.',409);

 const changes=[];
 for(const document of [...experiences,...templates]){
  const template=document._type===templateType,config=template?document.config:document;
  if(!config)continue;
  const selected=key==='program'?programFor(config):config[key]||[];
  const selection=config.resourceSelection;
  if(selected.some(row=>row.id===item.id)||selection?.equipment?.some(row=>row.resourceKey===ref)){
   fail('Dieser Eintrag ist noch in der Vorbereitung „'+(document.name||document.eventId)+'“ ausgewählt. Entferne ihn dort zuerst.',409);
  }
  if(!selection||!occurrences.size)continue;
  const next={...selection};
  if(next.occurrenceIds)next.occurrenceIds=next.occurrenceIds.filter(id=>!occurrences.has(id));
  if(next.overrides)next.overrides=next.overrides.filter(row=>!occurrences.has(row.occurrenceId));
  if(same(next,selection))continue;
  if(!isDraft(document))fail('Für eine Vorlage mit dieser Altzuordnung fehlt ein bearbeitbarer Entwurf.',409);
  changes.push({type:document._type,id:draftId(document),revision:document._rev,
   fields:template?{config:{...config,resourceSelection:next}}:{resourceSelection:next}});
 }
 // The shared state revision also serializes this operation with resource edits.
 changes.push({type:stateType,id:RESOURCE_STATE_ID,revision:state?._rev,fields:{schemaVersion:RESOURCE_VERSION,changedAt:new Date().toISOString()}});
 changes.push({type:'rudelAppCatalog',id:CATALOG_ID,revision:catalog.revision,fields:{[kind]:catalog[kind].filter(row=>row.id!==item.id)}});
 changes.push(...remove.map(row=>({type:relationType,id:draftId(row),revision:row._rev,remove:true})));
 await client.commitPrivate(changes);
 return {ok:true,catalog:await catalogFor(client)};
}

export async function changeCatalogLifecycle(client,user,kind,id,input,action){
 requirePermission(editsContent(user));
 if(!['equipment','games','program','drinks'].includes(kind))fail('Angebotsart nicht gefunden.',404);
 const catalog=await catalogFor(client),item=catalog[kind].find(r=>r.id===id);
 if(!item)fail('Angebot nicht gefunden.',404);
 if(!input.revision||input.revision!==catalog.revision)fail('Die Angebote wurden inzwischen geändert. Bitte aktualisieren.',409);
 if(action==='purge'){
  if(!item.deletedAt)fail('Verschiebe den Eintrag zuerst in den Papierkorb.',409);
  return purgeCatalogItem(client,catalog,kind,item);
 }
 const deleting=action==='delete';
 if(deleting&&item.deletedAt)fail('Das Angebot liegt bereits im Papierkorb.',409);
 if(!deleting&&!item.deletedAt)fail('Das Angebot liegt nicht im Papierkorb.',409);
 if(deleting){
  const [events,configs,releases,templates]=await Promise.all([eventList(client),client.list(EXPERIENCE_TYPE),client.list(RELEASE_TYPE),client.list('rudelAppTemplate')]),key=kind==='drinks'?'menu':kind;
  const includes=config=>(key==='program'?programFor(config):config[key]||[]).some(r=>r.id===id);
  const used=events.filter(event=>configs.some(c=>c.eventId===event.eventId&&includes(c))||releases.some(r=>r.eventId===event.eventId&&r.config&&includes(r.config)));
  const templateUse=templates.filter(t=>t.config&&includes(t.config));if(templateUse.length)fail('Dieser Inhalt gehört noch zu Vorlagen: '+templateUse.map(t=>t.name).join(', ')+'. Entferne ihn dort zuerst.',409);
  if(used.length)fail('Das Angebot ist noch zugeordnet: '+used.map(e=>e.title).join(', ')+'. Entferne es dort zuerst und übernimm die Änderung für Gäste.',409);
 }
 const rows=catalog[kind].map(row=>row.id===id?{...row,archived:true,deletedAt:deleting?new Date().toISOString():null}:row);
 await client.savePrivate('rudelAppCatalog',CATALOG_ID,{[kind]:rows},catalog.revision);
 return {ok:true,catalog:await catalogFor(client)};
}
