const API_VERSION = "v2025-02-19";

export function createSanity({ projectId, dataset, token, memoizeReads=false, beforeRequest }) {
  if (!/^[a-z0-9-]+$/i.test(projectId) || !/^[a-z0-9_-]+$/i.test(dataset)) {
    throw new Error("Ungültige Sanity-Konfiguration.");
  }
  const base = `https://${projectId}.api.sanity.io/${API_VERSION}`;
  const reads = new Map();
  const encode = value => encodeURIComponent(JSON.stringify(value));
  const queries = '/data/query/'+dataset+'?perspective=raw&query=';
  const listPath = type => queries+encodeURIComponent('*[_type == $type]')+'&%24type='+encode(type);
  const documentPath = id => queries+encodeURIComponent('*[_id == $id][0]')+'&%24id='+encode(id);

  function remember(path, work) {
    reads.set(path,work);
    work.catch(() => { if(reads.get(path)===work)reads.delete(path); });
  }

  async function request(path, options = {}) {
    const read=!options.method||options.method==='GET';
    if(read&&memoizeReads&&reads.has(path))return structuredClone(await reads.get(path));
    if(!read)reads.clear();
    const work=(async()=>{
    await beforeRequest?.();
    const response = await fetch(`${base}${path}`, {
      ...options,
      headers: { Authorization: `Bearer ${token}`, ...options.headers },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(response.status === 409 ? "Der Eintrag wurde inzwischen geändert. Bitte neu laden." : data.error?.description || data.message || `Sanity: HTTP ${response.status}`), {status: response.status === 409 ? 409 : 502});
    return data;
    })();
    if(read&&memoizeReads)remember(path,work);
    return structuredClone(await work);
  }

  // Prime the normal per-request reads with one provider query. In-flight
  // reads are shared, and mutations still invalidate the whole request cache.
  async function prefetch({types=[],ids=[]}={}){
    if(!memoizeReads)return;
    const missingTypes=[...new Set(types)].filter(type=>!reads.has(listPath(type)));
    const missingIds=[...new Set(ids)].filter(id=>!reads.has(documentPath(id)));
    if(missingTypes.length+missingIds.length<2)return;
    const query=encodeURIComponent('*[_type in $types || _id in $ids]');
    const batch=request(queries+query+'&%24types='+encode(missingTypes)+'&%24ids='+encode(missingIds))
      .then(data=>{
        if(!Array.isArray(data.result))throw new Error('Die Redaktionsdaten konnten nicht vollständig gelesen werden.');
        return data.result;
      });
    for(const type of missingTypes)remember(listPath(type),batch.then(rows=>({result:rows.filter(row=>row._type===type)})));
    for(const id of missingIds)remember(documentPath(id),batch.then(rows=>({result:rows.find(row=>row._id===id)||null})));
    await batch;
  }

  async function documents(types){
    if(!Array.isArray(types)||!types.length||types.length>20||types.some(type=>!/^[a-z][a-z0-9]+$/i.test(type)))throw new Error('Ungültige Inhaltstypen.');
    const query=encodeURIComponent('*[_type in $types]'),parameter=encodeURIComponent(JSON.stringify(types));
    const data=await request(`/data/query/${dataset}?perspective=raw&query=${query}&%24types=${parameter}&tag=rudelbar.runtime.bootstrap`);
    if(!Array.isArray(data.result))throw new Error('Die Betriebsdaten konnten nicht vollständig gelesen werden.');
    return data.result;
  }

  async function list(type) {
    const data = await request(listPath(type));
    const entries = new Map();
    for (const doc of data.result || []) {
      const draft = doc._id.startsWith("drafts.");
      const id = draft ? doc._id.slice(7) : doc._id;
      const entry = entries.get(id) || { id, published: false, draft: false };
      if (draft) { entry.draft = true; entry.content = doc; }
      else { entry.published = true; if (!entry.draft) entry.content = doc; }
      entries.set(id, entry);
    }
    return [...entries.values()].map(({ content, ...meta }) => ({ ...meta, ...content, _id: meta.id, archived: content?.archived === true })).sort((a, b) =>
      type === "rudelPost" ? String(b.date || "").localeCompare(String(a.date || "")) || String(a.title || "").localeCompare(String(b.title || "")) :
        (a.order ?? 0) - (b.order ?? 0) || (type === "rudelEvent" ? String(a.date || "").localeCompare(String(b.date || "")) : String(a.name || "").localeCompare(String(b.name || ""))));
  }

  async function getDocument(id) {
    const data = await request(documentPath(id));
    return data.result;
  }

  async function mutate(mutations) {
    return request(`/data/mutate/${dataset}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mutations, returnDocuments: false }),
    });
  }

  async function saveDraft(type, id, fields, requireExisting = false) {
    const existing = await getDocument(`drafts.${id}`);
    const published = requireExisting && !existing ? await getDocument(id) : null;
    if (requireExisting && !existing && !published) throw Object.assign(new Error("Eintrag nicht gefunden. Bitte die Liste neu laden."), { status: 404 });
    if ((existing || published) && (existing || published)._type !== type) throw Object.assign(new Error("Eintrag nicht gefunden."), { status: 404 });
    if (existing?.archived) throw Object.assign(new Error("Bitte den Eintrag zuerst aus dem Archiv wiederherstellen."), { status: 409 });
    const stableSlug = (existing || published)?.slug;
    await mutate([{ createOrReplace: { _id: `drafts.${id}`, _type: type, ...fields, ...(stableSlug ? { slug: stableSlug } : {}) } }]);
  }

  async function publish(id) {
    const draft = await getDocument(`drafts.${id}`);
    if (!draft) throw new Error("Kein Entwurf zum Veröffentlichen vorhanden.");
    if (draft.archived) throw Object.assign(new Error("Bitte den Eintrag zuerst aus dem Archiv wiederherstellen."), { status: 409 });
    const { _id, _rev, _createdAt, _updatedAt, ...content } = draft;
    if (["rudelPost", "rudelEvent"].includes(content._type) && !content.slug) {
      const previous = await getDocument(id);
      const title = String(content.title || "rudelabend").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 90);
      content.slug = previous?.slug || `${title || "rudelabend"}-${id}`;
    }
    await mutate([{ createOrReplace: { _id: id, ...content } }, { delete: { id: `drafts.${id}` } }]);
  }

  async function unpublish(id) {
    const published = await getDocument(id);
    if (!published) throw new Error("Der Eintrag ist nicht veröffentlicht.");
    const draft = await getDocument(`drafts.${id}`);
    const { _id, _rev, _createdAt, _updatedAt, ...content } = draft || published;
    await mutate([{ createOrReplace: { _id: `drafts.${id}`, ...content } }, { delete: { id } }]);
  }

  async function archive(id, type) {
    const draft = await getDocument(`drafts.${id}`);
    const published = await getDocument(id);
    const source = draft || published;
    if (!source || source._type !== type) throw Object.assign(new Error("Eintrag nicht gefunden."), { status: 404 });
    if (draft?.archived) throw Object.assign(new Error("Der Eintrag ist bereits archiviert."), { status: 409 });
    const { _id, _rev, _createdAt, _updatedAt, ...content } = source;
    await mutate([
      { createOrReplace: { _id: `drafts.${id}`, ...content, archived: true, archivedAt: new Date().toISOString() } },
      { delete: { id } },
    ]);
  }

  async function restore(id, type) {
    const draft = await getDocument(`drafts.${id}`);
    if (!draft || draft._type !== type || !draft.archived) throw Object.assign(new Error("Archivierter Eintrag nicht gefunden."), { status: 404 });
    const { _id, _rev, _createdAt, _updatedAt, archived, archivedAt, ...content } = draft;
    await mutate([{ createOrReplace: { _id: `drafts.${id}`, ...content } }]);
  }

  async function deleteForever(id, type) {
    const draft = await getDocument(`drafts.${id}`);
    if (!draft || draft._type !== type || !draft.archived) throw Object.assign(new Error("Nur archivierte Einträge können endgültig gelöscht werden."), { status: 409 });
    await mutate([{ delete: { id } }, { delete: { id: `drafts.${id}` } }]);
  }

  async function savePrivate(type, id, fields, expectedRevision) {
    const docId = `drafts.${id}`;
    const existing = await getDocument(docId);
    if (existing && existing._type !== type) throw Object.assign(new Error("Eintrag nicht gefunden."), {status:404});
    if (existing && expectedRevision !== undefined && existing._rev !== expectedRevision) throw Object.assign(new Error("Der Eintrag wurde inzwischen geändert. Bitte neu laden."), {status:409});
    if (existing) await mutate([{patch:{id:docId, ifRevisionID:existing._rev, set:fields}}]);
    else await mutate([{createIfNotExists:{_id:docId,_type:type,...fields}}]);
    return getDocument(docId);
  }

  async function uploadImage(buffer, mime, filename) {
    const path = `/assets/images/${dataset}?filename=${encodeURIComponent(filename)}`;
    const data = await request(path, { method: "POST", headers: { "Content-Type": mime }, body: buffer });
    return { assetId: data.document?._id, url: data.document?.url };
  }

  async function commitPrivate(changes){
    const mutations=changes.flatMap(({type,id,fields,revision,remove})=>{
      const docId='drafts.'+id;
      if(remove){
        if(!revision)throw new Error('Zum endgültigen Löschen fehlt der aktuelle Stand.');
        return [{patch:{id:docId,ifRevisionID:revision,set:{archived:true}}},{delete:{id:docId}}];
      }
      return [revision?{patch:{id:docId,ifRevisionID:revision,set:fields}}:{create:{_id:docId,_type:type,...fields}}];
    });
    await mutate(mutations);
  }

  async function listImages(){
    const query=encodeURIComponent('*[_type == "sanity.imageAsset"] | order(_createdAt desc)[0...500]{_id,url,originalFilename,title,description,metadata{dimensions},_createdAt}');
    return (await request(`/data/query/${dataset}?perspective=raw&query=${query}`)).result||[];
  }

  async function imageUsage(assetId,url){
    const query=encodeURIComponent('*[_type != "sanity.imageAsset" && (references($id) || avatarUrl==$url || logoUrl==$url || photoUrl==$url || count(equipment[imageUrl==$url])>0 || count(games[imageUrl==$url])>0 || count(program[imageUrl==$url])>0 || count(drinks[imageUrl==$url])>0 || count(products[imageUrl==$url])>0 || count(config.menuCard.sections[].entries[imageUrl==$url])>0 || count(stations[imageUrl==$url])>0 || count(config.equipment[imageUrl==$url])>0 || count(config.games[imageUrl==$url])>0 || count(config.program[imageUrl==$url])>0 || count(config.menu[imageUrl==$url])>0 || count(config.stations[imageUrl==$url])>0)]{_id,_type,title,name,eventId}');
    return (await request(`/data/query/${dataset}?perspective=raw&query=${query}&%24id=${encodeURIComponent(JSON.stringify(assetId))}&%24url=${encodeURIComponent(JSON.stringify(url))}`)).result||[];
  }

  return { list, getDocument, documents, prefetch, savePrivate, saveDraft, publish, unpublish, archive, restore, deleteForever, uploadImage,commitPrivate,listImages,imageUsage };
}
