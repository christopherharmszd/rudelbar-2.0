import { useEffect, useMemo, useRef, useState } from "react";
import { loadPublishedContent, publicConfig } from "./content.js";
import { BASE_PATH, legacyPath, routeFor } from "./site.js";
import { pageMetadata } from "./seo.js";
import { renderRevision11 } from "./revision11/render.js";
import { bindPage } from "./revision11/browser.js";

const emptyContent = { events: [], team: [], posts: [], faqs: [], press: [] };
const config = publicConfig(import.meta.env);

export function App({ initialContent, initialPath } = {}) {
  const page = useRef(null);
  const browser = typeof window !== "undefined";
  const [content, setContent] = useState(initialContent || (browser && window.__RUDELBAR_CONTENT__) || emptyContent);
  const pathname = initialPath || (browser ? window.location.pathname : BASE_PATH);
  const route = useMemo(() => routeFor(pathname), [pathname]);
  const view = useMemo(() => renderRevision11(route, content), [route, content]);
  const markup = useMemo(() => ({ __html: view.html }), [view.html]);

  useEffect(() => {
    const controller = new AbortController();
    loadPublishedContent(config, controller.signal).then(next => {
      // Keep active forms, search terms and the gallery when the build already
      // used these published revisions.
      setContent(previous => samePublishedContent(previous, next) ? previous : next);
    }).catch(error => {
      if (error.name !== "AbortError") console.warn("Rudelbar: veröffentlichte Inhalte konnten nicht aktualisiert werden.");
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const redirect = () => {
      const next = legacyPath(window.location.hash, content);
      if (next) window.location.replace(next);
    };
    redirect();
    window.addEventListener("hashchange", redirect);
    return () => window.removeEventListener("hashchange", redirect);
  }, [content]);

  useEffect(() => {
    const metadata = pageMetadata(route, content, pathname);
    document.title = metadata.title;
    document.querySelector('meta[name="description"]')?.setAttribute("content", metadata.description);
    document.querySelector('link[rel="canonical"]')?.setAttribute("href", metadata.canonical);
    return bindPage(page.current, view);
  }, [route, content, pathname, view]);

  return <div ref={page} className="public-site" dangerouslySetInnerHTML={markup} />;
}

function samePublishedContent(before, after) {
  return ["events", "team", "posts", "faqs", "press"].every(key => {
    const previous = before[key] || [];
    const next = after[key] || [];
    if (previous.length !== next.length) return false;
    const revisions = new Map(previous.map(item => [item._id, item._rev]));
    return next.every(item => Boolean(item._rev) && revisions.get(item._id) === item._rev);
  });
}
