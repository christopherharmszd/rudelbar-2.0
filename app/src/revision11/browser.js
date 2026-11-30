import { imageUrl } from "../images.js";
import { bindQuestionSearch } from "./questions-page.js";
import { attachValidation, showResult } from "./form-ui.js";

export function bindPage(root, { event, post, questionData }) {
  const find = selector => root.querySelector(selector);
  const listeners = new AbortController();
  const listen = (element, type, listener) => element?.addEventListener(type, listener, { signal: listeners.signal });
  const menu = find(".menu-button");
  const navigation = find("#navigation");
  const closeMenu = () => {
    menu.setAttribute("aria-expanded", "false");
    menu.textContent = "Menü";
    navigation.classList.remove("is-open");
  };
  listen(menu, "click", () => {
    if (menu.getAttribute("aria-expanded") === "true") return closeMenu();
    menu.setAttribute("aria-expanded", "true");
    menu.textContent = "Schließen";
    navigation.classList.add("is-open");
    navigation.querySelector("a")?.focus();
  });
  listen(navigation, "click", event => { if (event.target.closest("a")) closeMenu(); });
  listen(document, "keydown", event => {
    if (event.key === "Escape" && menu?.getAttribute("aria-expanded") === "true") {
      closeMenu();
      menu.focus();
    }
  });
  listen(find("a.skip"), "click", event => {
    event.preventDefault();
    find("#main").focus();
    find("#main").scrollIntoView();
  });
  if (find("#faq-search-input")) bindQuestionSearch(questionData, root, listeners.signal);
  const form = find("#inquiry");
  if (form) bindInquiry(form, listen, listeners.signal);

  const status = find("#status");
  let notificationTimer;
  function notify(message) {
    status.textContent = message;
    clearTimeout(notificationTimer);
    notificationTimer = setTimeout(() => { status.textContent = ""; }, 5000);
  }
  if (event) {
    listen(find("#calendar"), "click", () => saveCalendar(event, notify));
    listen(find("#share"), "click", async () => {
      const url = new URL(location.pathname, location.origin).href;
      try {
        if (navigator.share) await navigator.share({ title: event.title, url });
        else {
          await navigator.clipboard.writeText(url);
          notify("Link zum Rudelabend kopiert.");
        }
      } catch (error) {
        if (error.name !== "AbortError") notify("Den Link findet ihr in der Browseradresse.");
      }
    });
  }
  const dialog = find("#gallery");
  if (post?.images?.length) bindGallery(root, dialog, post.images, listen);
  return () => {
    listeners.abort();
    clearTimeout(notificationTimer);
    if (dialog.open) dialog.close();
    document.body.classList.remove("gallery-open");
  };
}

function bindInquiry(form, listen, signal) {
  const group = form.dataset.audience === "group";
  const button = form.querySelector('button[type="submit"]');
  button.disabled = false;
  const topic = form.elements.topic;
  listen(topic, "change", () => { form.querySelector("#topic-notice").hidden = topic.value !== "ort"; });
  let sending = false;
  attachValidation(form, { group, signal, onValid: async () => {
    if (sending) return;
    sending = true;
    button.disabled = true;
    form.setAttribute("aria-busy", "true");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    const cancel = () => controller.abort();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const data = inquiryPayload(form, group);
      const response = await fetch("https://api.web3forms.com/submit", { method: "POST", body: data, headers: { Accept: "application/json" }, signal: controller.signal });
      const result = await response.json();
      if (!response.ok || result.success !== true) throw new Error("Submission failed");
      form.reset();
      if (topic) form.querySelector("#topic-notice").hidden = true;
      showResult(form, "success", group ? "Danke, eure Anfrage ist angekommen. Wir melden uns bei euch." : "Danke, deine Nachricht ist angekommen. Wir melden uns bald bei dir.");
    } catch {
      if (!signal.aborted) showResult(form, "error", group ? "Das hat leider nicht geklappt. Eure Eingaben bleiben erhalten. Versucht es bitte noch einmal oder schreibt uns an info@rudelbar.de." : "Das hat leider nicht geklappt. Deine Eingaben bleiben erhalten. Versuch es bitte noch einmal oder schreib uns an info@rudelbar.de.");
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", cancel);
      sending = false;
      button.disabled = false;
      form.setAttribute("aria-busy", "false");
    }
  } });
}

function inquiryPayload(form, group) {
  const data = new FormData(form);
  data.set("access_key", "81cac36f-b95e-490a-b1c0-6b339f6a4302");
  data.set("subject", group ? "Rudelbar: Event-Anfrage" : "Rudelbar: Kontaktanfrage");
  data.set("from_name", "Rudelbar Website");
  for (const [field, label] of [["vorhaben", "Vorhaben"], ["ort", "Ort"], ["kontakte", "Vor Ort"], ["datum", "Wunschtermin"], ["topic", "Thema"]]) {
    const control = form.elements[field];
    const value = String(data.get(field) || "").trim();
    if (value) data.set(label, control?.selectedOptions?.[0]?.textContent || value);
    data.delete(field);
  }
  return data;
}

function bindGallery(root, dialog, images, listen) {
  const el = (tag, text, id) => {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (id) element.id = id;
    if (tag === "button") element.type = "button";
    return element;
  };
  const top = el("div"), stage = el("div"), controls = el("div"), shell = el("div");
  top.className = "gallery-top";
  stage.className = "gallery-stage";
  controls.className = "gallery-controls";
  shell.className = "gallery-shell";
  const count = el("span"), photo = el("img"), caption = el("p");
  caption.className = "gallery-caption";
  const close = el("button", "Galerie schließen", "gallery-close");
  const previous = el("button", "Vorheriges Bild", "gallery-prev");
  const next = el("button", "Nächstes Bild", "gallery-next");
  top.append(count, close);
  stage.append(photo);
  controls.append(previous, next);
  shell.append(top, stage, controls, caption);
  dialog.replaceChildren(shell);
  let current = 0, trigger;
  const show = index => {
    current = (index + images.length) % images.length;
    const item = images[current];
    photo.src = imageUrl(item.url, 1600);
    photo.alt = item.alt || "";
    caption.textContent = item.caption || item.alt || "";
    count.textContent = `Bild ${current + 1} von ${images.length}`;
  };
  for (const button of root.querySelectorAll("[data-gallery]")) listen(button, "click", () => {
    show(Number(button.dataset.gallery));
    trigger = button;
    dialog.showModal();
    document.body.classList.add("gallery-open");
    close.focus();
  });
  listen(close, "click", () => dialog.close());
  listen(previous, "click", () => show(current - 1));
  listen(next, "click", () => show(current + 1));
  listen(dialog, "close", () => { document.body.classList.remove("gallery-open"); trigger?.focus(); });
  listen(dialog, "keydown", event => {
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      show(current + (event.key === "ArrowRight" ? 1 : -1));
    }
  });
}

function saveCalendar(event, notify) {
  const time = String(event.time || "").match(/(?:^|\D)(\d{1,2})(?::([0-5]\d)|\s*Uhr)/i);
  const date = event.date.replaceAll("-", "");
  const value = input => String(input || "").replaceAll("\\", "\\\\").replace(/\r?\n/g, "\\n").replaceAll(",", "\\,").replaceAll(";", "\\;");
  const start = time && Number(time[1]) < 24
    ? `DTSTART;TZID=Europe/Berlin:${date}T${time[1].padStart(2, "0")}${time[2] || "00"}00`
    : `DTSTART;VALUE=DATE:${date}`;
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Rudelbar//Rudelabend//DE",
    "BEGIN:VTIMEZONE", "TZID:Europe/Berlin",
    "BEGIN:DAYLIGHT", "DTSTART:19700329T020000", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT",
    "BEGIN:STANDARD", "DTSTART:19701025T030000", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD", "END:VTIMEZONE",
    "BEGIN:VEVENT", `UID:${value(event._id)}@rudelbar.de`, `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d{3}/g, "")}`, start,
    `SUMMARY:${value(event.title)}`, `LOCATION:${value([event.venue, event.address].filter(Boolean).join(", "))}`,
    `DESCRIPTION:${value(event.teaser || event.description)}`, `URL:${location.origin}${location.pathname}`, "END:VEVENT", "END:VCALENDAR", "",
  ];
  const url = URL.createObjectURL(new Blob([lines.join("\r\n")], { type: "text/calendar;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "Rudelabend.ics";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  notify("Kalenderdatei heruntergeladen.");
}
