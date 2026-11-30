const withheldCollage = "a0bbe8f90631c0de432250bbe0ee722f2c323a04";

export const previewEvents = [{
  _id: "preview-scharnebeck", title: "Premiere in Scharnebeck", date: "2026-10-02", time: "ab 18 Uhr",
  venue: "Rathaus Gemeinde Scharnebeck", address: "Bardowicker Straße 2, 21379 Scharnebeck",
  description: "Rudel Bar startet am Rathaus der Gemeinde Scharnebeck. Komm vorbei, triff Menschen aus dem Ort und bleib so lange, wie es für dich passt.",
  mapUrl: "https://www.google.com/maps/place/Bardowicker+Str.+2,+21379+Scharnebeck/@53.2935625,10.5041127,17z/data=!3m1!4b1!4m6!3m5!1s0x47b1e060266d87bf:0xcf8e2bf556fe16b3!8m2!3d53.2935625!4d10.5066876!16s%2Fg%2F11c156vvlz?hl=en&entry=ttu&g_ep=EgoyMDI2MDkxNi4wIKXMDSoASAFQAw%3D%3D",
  order: 0,
}];

export const previewTeam = [
  ["Martin", "Inhaber · Kopf hinter der Rudelbar", "Der Kopf hinter der Rudelbar.", "team-martin.png"],
  ["Jan", "Teammitglied · Stellvertreter", "Der Zahlenkopf im Rudel: mit verdammt gutem Blick fürs Geld und trotzdem für jeden Spaß zu haben.", "team-jan.png"],
  ["Jannik", "Teammitglied · Medienbeauftragter", "Unser Mann für Hardware und Social Media. Er bringt die Technik zum Laufen, das Rudel ins Netz und packt an, bevor andere überhaupt merken, dass Arbeit da ist.", "team-jannik.png"],
  ["Paddy", "Teammitglied · Event-Beauftragter", "Der Gourmet im Spielbetrieb. Er kümmert sich um Genuss und liefert Ideen für Spiele und Aktionen, bei denen Fremde miteinander lachen – und am Ende vielleicht als Freunde nach Hause gehen.", "team-paddy.png"],
  ["Patryk", "Teammitglied · Einsatzbeauftragter", "Unser Mann für den Einsatz. Er packt an, wo Hilfe gebraucht wird, behält auch dann die Ruhe, wenn es hektisch wird, und macht aus Ideen echte Rudelbar-Momente.", "team-patryk-portrait-v1.png"],
].map(([name, role, bio, photo], order) => ({ _id: `preview-${name.toLowerCase()}`, name, role, bio, photoUrl: `./assets/${photo}`, order }));

export const todayLocal = (now = new Date()) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
export const upcomingEvents = (events, today = todayLocal()) => events.filter(event => /^\d{4}-\d{2}-\d{2}$/.test(event.date || "") && event.date >= today);
export const nextEvent = (events, today = todayLocal()) => [...upcomingEvents(events, today)].sort((a, b) => a.date.localeCompare(b.date) || (a.order ?? 0) - (b.order ?? 0))[0] || null;
export const orderedContent = items => [...items].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.date || a.name || "").localeCompare(String(b.date || b.name || "")));
export const newestPosts = posts => [...posts].sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")) || String(a.title || "").localeCompare(String(b.title || "")));
export const formattedDate = date => /^\d{4}-\d{2}-\d{2}$/.test(date || "") ? new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(`${date}T12:00:00`)) : date;

// Older events have only a description. Keep their previews useful until an
// optional editorial teaser is available, without repeating the full detail.
export function eventSummary(event) {
  const teaser = String(event.teaser || "").trim();
  if (teaser) return teaser;
  const firstParagraph = String(event.description || "").trim().split(/\r?\n\s*\r?\n/)[0].replace(/\s+/g, " ");
  if (firstParagraph.length <= 240) return firstParagraph;
  const excerpt = firstParagraph.slice(0, 240).replace(/\s+\S*$/, "").trimEnd();
  return `${excerpt || firstParagraph.slice(0, 240)}…`;
}

export function publicConfig(env) {
  const projectId = env.VITE_SANITY_PROJECT_ID;
  const dataset = env.VITE_SANITY_DATASET;
  return /^[a-z0-9-]+$/i.test(projectId || "") && /^[a-z0-9_-]+$/i.test(dataset || "") ? { projectId, dataset } : null;
}

export async function loadPublishedContent(config, signal, { cdn = true } = {}) {
  if (!config) return { events: previewEvents, team: previewTeam, posts: [], preview: true };
  const host = cdn ? "apicdn.sanity.io" : "api.sanity.io";
  const url = new URL(`https://${config.projectId}.${host}/v2025-02-19/data/query/${config.dataset}`);
  url.searchParams.set("perspective", "published");
  url.searchParams.set("query", `{
    "events": *[_type == "rudelEvent" && archived != true],
    "team": *[_type == "rudelTeamMember" && archived != true],
    "posts": *[_type == "rudelPost" && archived != true],
    "faqs": *[_type == "rudelWebsiteFaq" && archived != true] | order(order asc),
    "press": *[_type == "rudelWebsitePress" && archived != true] | order(order asc, date desc)
  }`);
  if (cdn) url.searchParams.set("cacheMode", "noStale");
  const response = await fetch(url, { signal });
  if (!response.ok) throw Object.assign(new Error(`Sanity HTTP ${response.status}`), { status: response.status });
  const { result } = await response.json();
  const { events, team, posts, faqs = [], press = [] } = result || {};
  if (![events, team, posts, faqs, press].every(Array.isArray)) throw new Error("Sanity returned incomplete public content.");
  // Revision 11 omits this specific collage while the image release is open.
  // Filter both the HTML and the public hydration data using the asset identifier.
  const publicPosts = posts.map(post => ({
    ...post,
    images: (post.images || []).filter(image =>
      ![image.asset?._ref, image.url].some(value => typeof value === "string" && value.includes(withheldCollage))),
  }));
  return { events, team, posts: publicPosts, faqs, press, preview: false };
}
