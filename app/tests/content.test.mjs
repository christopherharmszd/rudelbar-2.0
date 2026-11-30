import assert from "node:assert/strict";
import test from "node:test";
import { eventSummary, loadPublishedContent, newestPosts, nextEvent, orderedContent, upcomingEvents } from "../src/content.js";

test("homepage chooses the next date, independent of editorial list order", () => {
  const events = [
    { _id: "later", date: "2026-10-20", order: 0 },
    { _id: "past", date: "2026-09-01", order: 1 },
    { _id: "next", date: "2026-10-02", order: 9 },
  ];
  assert.equal(nextEvent(events, "2026-09-28")._id, "next");
  assert.deepEqual(orderedContent(upcomingEvents(events, "2026-09-28")).map(event => event._id), ["later", "next"]);
  assert.equal(nextEvent(events, "2026-10-21"), null);
});

test("posts stay absent before publication and published posts sort newest first", async () => {
  const preview = await loadPublishedContent(null);
  assert.deepEqual(preview.posts, []);
  assert.deepEqual(newestPosts([{ _id: "old", date: "2026-09-01" }, { _id: "new", date: "2026-09-29" }]).map(post => post._id), ["new", "old"]);
});

test("one public content request loads published posts, events and team using the expected endpoint", async () => {
  const originalFetch = globalThis.fetch;
  const hosts = [];
  globalThis.fetch = async url => {
    const parsed = new URL(url);
    hosts.push(parsed.hostname);
    assert.equal(parsed.searchParams.get("perspective"), "published");
    assert.equal(parsed.pathname, "/v2025-02-19/data/query/staging");
    const query = parsed.searchParams.get("query");
    for (const type of ["rudelEvent", "rudelTeamMember", "rudelPost"]) {
      assert.ok(query.includes(`_type == "${type}" && archived != true`));
    }
    return Response.json({ result: { events: [], team: [], posts: [{ _id: "one", title: "Rudelabend", date: "2026-09-29" }] } });
  };
  try {
    const config = { projectId: "project123", dataset: "staging" };
    const content = await loadPublishedContent(config);
    assert.deepEqual(hosts, ["project123.apicdn.sanity.io"]);
    assert.equal(content.posts[0].title, "Rudelabend");
    assert.deepEqual(await loadPublishedContent(config, undefined, { cdn: false }), content);
    assert.deepEqual(hosts, ["project123.apicdn.sanity.io", "project123.api.sanity.io"]);
  } finally { globalThis.fetch = originalFetch; }
});

test("existing events get a compact preview without changing their full description", () => {
  const description = "Ein Abend für alle.\r\nKommt vorbei!\r\n\r\nHier stehen die ausführlichen Informationen.";
  const event = { description };
  assert.equal(eventSummary(event), "Ein Abend für alle. Kommt vorbei!");
  assert.equal(event.description, description);
  assert.equal(eventSummary({ ...event, teaser: "  Ein eigener Kurztext.  " }), "Ein eigener Kurztext.");
  assert.equal(eventSummary({ ...event, teaser: "  " }), eventSummary(event));
  assert.equal(eventSummary({}), "");
});

test("an unbroken long description cannot flood the event preview", () => {
  const event = { description: "Ein gemeinsamer Abend mit Gesprächen und Spielen. ".repeat(20) };
  const summary = eventSummary(event);
  assert.ok(summary.length <= 241);
  assert.ok(summary.endsWith("…"));
  assert.ok(event.description.startsWith(summary.slice(0, -1)));
});
