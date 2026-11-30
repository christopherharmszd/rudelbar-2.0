export const websiteTypes = Object.freeze({
  events: "rudelEvent",
  team: "rudelTeamMember",
  posts: "rudelPost",
  faqs: "rudelWebsiteFaq",
  press: "rudelWebsitePress",
});

const invalid = message => Object.assign(new Error(message), { status: 400 });

export function additionalWebsiteFields(group, data, clean, order) {
  const hidden = data.hidden === "on" || data.hidden === true;
  if (group === "faqs") {
    const section = clean(data.section, 20, true);
    if (!["abend", "orte"].includes(section)) throw invalid("Bitte einen Fragenbereich auswählen.");
    return { question: clean(data.question, 240, true), answer: clean(data.answer, 4000, true), section, order, hidden };
  }
  if (group === "press") {
    const url = clean(data.url, 1000, true);
    const date = clean(data.date, 10, true);
    if (!/^https:\/\//i.test(url)) throw invalid("Der Presse-Link muss mit https:// beginnen.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T12:00:00Z`))) throw invalid("Bitte ein gültiges Datum eingeben.");
    return { title: clean(data.title, 220, true), publisher: clean(data.publisher, 120, true), text: clean(data.text, 1200, true), link: clean(data.link, 120, true), url, date, order, hidden };
  }
  return null;
}

export function websitePhoto(data, clean) {
  const id = clean(data.photoAssetId, 200);
  const url = clean(data.photoUrl, 1000);
  if (!id && !url) return {};
  if (!/^image-[a-zA-Z0-9-]+$/.test(id) || !/^https:\/\/cdn\.sanity\.io\/images\//.test(url)) {
    throw invalid("Ungültiges Bild.");
  }
  return { photo: { _type: "image", asset: { _type: "reference", _ref: id } }, photoUrl: url };
}
