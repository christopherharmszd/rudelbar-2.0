import test from 'node:test';
import assert from 'node:assert/strict';
import {cleanMenuLibrary,compileMenuCard} from '../../shared/menu-card.mjs';
import {cleanExperience,DEFAULT_CATALOG,defaultExperience} from '../../shared/experience.mjs';
import {resolveResources} from '../../shared/resources.mjs';
import {createResources} from '../lib/resources.mjs';
import {visitorPayload} from '../lib/abend-service.mjs';
import {menuCardsApi} from '../lib/menu-cards.mjs';
import {createMenuCardsUI,importMenuRows} from '../public/menu-cards.js';
import {createGuestMenuCard} from '../../event-app/public/guest-menu-card.js';

const input = [
  'Bier\tPils\tFlasche\t0,3 l\t3,00',
  'Bier\tPils\tvom Fass\t0,3 l\t3,50',
  'Vom Grill\tBratwurst\t\t\t3,00\thausgemacht\t\t\t\tEnthält Senf'
].join('\n');
function fixture() {
  const {draft,sections} = importMenuRows(input,{products:[],cards:[]});
  sections[1].defaultStandId='grill';
  const bratwurst=draft.products.find(product=>product.name==='Bratwurst');
  bratwurst.story='Geschichte aus dem Team';
  return cleanMenuLibrary({...draft,cards:[{id:'winter',name:'Winterkarte',sections,depositCents:200}]});
}

test('grouped price lines are ordered and draft overrides remain local to one evening',()=>{
  const library=fixture();
  const event={eventId:'evening',teamIds:[]};
  const id=library.cards[0].sections[0].entries[0].id;
  const [bottle,tap]=library.cards[0].sections[0].entries[0].variants;
  const config=cleanExperience({...defaultExperience(event.eventId),menuCardSelection:{cardId:'winter',entries:[{
    id,standId:'wagen',variants:[{id:bottle.id,available:false},{id:tap.id,priceCents:400}]
  }]}},DEFAULT_CATALOG,event.eventId);
  const {card,issues}=compileMenuCard(library,config.menuCardSelection,[{id:'wagen',name:'Getränkewagen'},{id:'grill',name:'Grillstand'}]);
  assert.deepEqual(issues,[]);
  assert.deepEqual(card.sections.map(section=>section.name),['Bier','Vom Grill']);
  assert.deepEqual(card.sections[0].entries[0].variants,[{id:tap.id,unit:'0,3 l',label:'vom Fass',priceCents:400}]);
  assert.equal(card.sections[0].entries[0].stand,'Getränkewagen');
  assert.equal(card.sections[1].entries[0].story,'');
  assert.equal(card.sections[1].entries[0].allergens,'Enthält Senf');
  const other=compileMenuCard(library,{cardId:'winter',entries:[{id:card.sections[1].entries[0].id,showStory:true,variants:[]}]},[{id:'grill',name:'Grillstand'}]).card;
  assert.deepEqual(other.sections[0].entries[0].variants.map(variant=>variant.priceCents),[300,350]);
  assert.equal(other.sections[1].entries[0].stand,'Grillstand');
  assert.equal(other.sections[1].entries[0].story,'Geschichte aus dem Team');
  assert.equal(compileMenuCard(library,config.menuCardSelection,[]).issues[0].code,'missing-menu-stand');
});

test('the guest payload uses the resolved card snapshot and preserves older releases',async()=>{
  const library=fixture(),event={eventId:'evening',teamIds:[]},reads=[];
  const service=createResources({getDocument:async id=>{reads.push(id);return {...library,_rev:'menu-v1'};}});
  const old=cleanExperience({...defaultExperience(event.eventId),menu:[{id:'wasser'}]},DEFAULT_CATALOG,event.eventId);
  const result=await service.compile({...old,menuCardSelection:{cardId:'winter',entries:[]}},event);
  assert.deepEqual(reads,['drafts.rudel-app-menu-library-v1']);
  assert.equal(result.config._menuCardRevision,'menu-v1');
  library.products[0].name='Nur für den nächsten Entwurf';
  library.cards[0].sections[0].entries[0].variants[0].priceCents=850;
  const payload=visitorPayload(JSON.parse(JSON.stringify(result.config)),event,[]);
  assert.equal(payload.menuCard.sections[0].entries[0].name,'Pils');
  assert.equal(payload.menuCard.sections[0].entries[0].variants[0].priceCents,300);
  assert.equal(payload.menuCard.depositCents,200);
  assert.equal('menuCardSelection' in payload,false);
  assert.equal('_menuCardRevision' in payload,false);
  const legacy=visitorPayload((await service.compile(old,event)).config,event,[]);
  assert.equal(legacy.menu[0].name,'Wasser');
  assert.equal('menuCard' in legacy,false);
  assert.equal(reads.length,1);
  const markup=createGuestMenuCard({esc:s=>String(s),icon:()=>''}).render(payload.menuCard);
  assert.match(markup,/Flasche · 0,3 l/);
  assert.match(markup,/vom Fass · 0,3 l/);
  assert.equal(markup.match(/Becherpfand/g)?.length,1);
});

test('library saves are revision guarded and event managers cannot edit central cards',async()=>{
  let saved=null;
  const client={getDocument:async()=>saved,commitPrivate:async changes=>{
    const [change]=changes;
    assert.equal(change.revision,saved?._rev??'');
    saved={...change.fields,_rev:'new-rev'};
  }};
  const json=(status,value)=>Response.json(value,{status});
  const req=()=>new Request('https://example.test/api/abend/menu-cards',{method:'PUT'});
  const context={client,json,data:async()=>({...fixture(),revision:''}),user:{accountId:'edit',roles:[{role:'editor'}]}};
  assert.equal((await menuCardsApi(req(),context)).status,200);
  assert.equal((await menuCardsApi(req(),context)).status,409);
  await assert.rejects(menuCardsApi(req(),{...context,user:{accountId:'manager',roles:[{role:'manager',eventId:'evening'}]}}),{status:403});
});

test('two individual Kickers can be packed, and the same device cannot be reserved twice',()=>{
  const model={nodes:[
    {kind:'stand',id:'one',name:'Spielstand'},
    {kind:'stand',id:'two',name:'Zweiter Stand'},
    {kind:'asset',id:'kicker-one',name:'Kicker 1',quantity:1},
    {kind:'asset',id:'kicker-two',name:'Kicker 2',quantity:1}
  ],relations:[]};
  const selection={standIds:['one','two'],equipment:[
    {resourceKey:'asset/kicker-one',standId:'one',quantity:1},
    {resourceKey:'asset/kicker-two',standId:'one',quantity:1}
  ]};
  assert.deepEqual(resolveResources(model,[],selection).equipment.map(row=>row.name),['Kicker 1','Kicker 2']);
  assert.deepEqual(resolveResources(model,[],{...selection,equipment:selection.equipment.slice(0,1)}).equipment.map(row=>row.name),['Kicker 1']);
  assert.equal(resolveResources(model,[],{...selection,equipment:[...selection.equipment,{...selection.equipment[0],standId:'two'}]}).ok,false);
});

test('an evening with no assigned card can open the card selector',()=>{
  const library=fixture(),seen=[];
  const ui=createMenuCardsUI({
    state:{menuLibrary:library,current:{experience:defaultExperience('evening')}},
    esc:value=>String(value),dialog:(...args)=>seen.push(args)
  });
  ui.handle('menu-event');
  assert.equal(seen[0][0],'Karte für den Abend');
  assert.match(seen[0][1],/Winterkarte/);
});
