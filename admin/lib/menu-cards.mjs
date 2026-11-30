import {cleanMenuLibrary} from '../../shared/menu-card.mjs';
import {editsContent,managesEvent,requirePermission} from './permissions.mjs';

const type = 'rudelAppMenuLibrary';
const id = 'rudel-app-menu-library-v1';

export async function menuLibraryFor(client) {
  const doc = await client.getDocument('drafts.' + id);
  if (!doc) return {products:[], cards:[], revision:''};
  return {products:doc.products, cards:doc.cards, revision:doc._rev};
}

export async function menuCardsApi(request, {client,user,json,data}) {
  if (request.method === 'GET') {
    const eventId = new URL(request.url).searchParams.get('abend');
    requirePermission(editsContent(user) || !!eventId && managesEvent(user,eventId));
    return json(200, {library:await menuLibraryFor(client)});
  }
  if (request.method === 'PUT') {
    requirePermission(editsContent(user));
    const input = await data(request);
    const current = await menuLibraryFor(client);
    if (input.revision !== current.revision) return json(409, {error:'Die Karten wurden inzwischen geändert. Bitte neu laden.'});
    const library = cleanMenuLibrary(input);
    await client.commitPrivate([{type,id,fields:library,revision:current.revision}]);
    return json(200, {library:await menuLibraryFor(client)});
  }
  return json(405, {error:'Diese Aktion ist nicht verfügbar.'});
}
