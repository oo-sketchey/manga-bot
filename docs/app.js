// Chapter Alerts — Home Screen web app for the manga-bot.
// The bot (manga_notifier.py) signs pushes with the private half of this key.
const VAPID_PUBLIC_KEY = "BD1rU7SGOs2l4mZNJXwMD1Y8_U8awp71hzazkkYNfkQFdE_lUE1Xhq68vS3ltPx-d8HBig07D760tzo0bASOTag";

const SERIES = [
  { id: "ab8cbb82-d0ed-45a7-8ffe-4bfa6d43d79c", name: "The JOJOLands", feedName: "JoJo Part 9: The JOJOLands" },
  { id: "7f30dfc3-0b80-4dcc-a3b9-0cd746fac005", name: "Detective Conan" },
  { id: "801513ba-a712-498c-8f57-cae55b38cc92", name: "Berserk" },
];

const $ = (id) => document.getElementById(id);
const CARDS = ["card-install", "card-unsupported", "card-enable", "card-denied", "card-code"];

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};

const isStandalone = () =>
  window.navigator.standalone === true || window.matchMedia("(display-mode: standalone)").matches;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function showCard(id) {
  CARDS.forEach((c) => { $(c).hidden = c !== id; });
}

function setStatus(text, on = false) {
  $("status-text").textContent = text;
  $("status").classList.toggle("on", on);
}

function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("show"), 2200);
}

function urlBase64ToUint8Array(b64) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

let registration = null;

async function registerSW() {
  if (!("serviceWorker" in navigator)) return null;
  try {
    registration = await navigator.serviceWorker.register("sw.js");
    await navigator.serviceWorker.ready;
    return registration;
  } catch (e) {
    console.error("Service worker failed", e);
    return null;
  }
}

function showCode(sub, { again = false } = {}) {
  $("code").value = JSON.stringify(sub);
  $("code-step").textContent = again ? "Your device code" : "Step 3 of 3";
  $("code-title").textContent = again ? "Device code for this phone" : "Give the bot your device code";
  showCard("card-code");
}

async function refreshSetup() {
  if (!pushSupported()) {
    if (isIOS() && !isStandalone()) { showCard("card-install"); setStatus("Not installed yet"); }
    else { showCard("card-unsupported"); setStatus("Alerts unavailable"); }
    return;
  }
  if (isIOS() && !isStandalone()) { showCard("card-install"); setStatus("Not installed yet"); return; }

  if (Notification.permission === "denied") { showCard("card-denied"); setStatus("Notifications blocked"); return; }

  const reg = registration || (await registerSW());
  const sub = reg && (await reg.pushManager.getSubscription());
  if (Notification.permission !== "granted" || !sub) {
    showCard("card-enable");
    setStatus("Alerts off");
    return;
  }

  // Subscribed. If the code changed since it was last saved to GitHub, ask again.
  const code = JSON.stringify(sub);
  $("footer-actions").hidden = false;
  if (store.get("savedCode") !== code) {
    showCode(sub);
    setStatus("Almost there");
  } else {
    showCard(null);
    setStatus("Alerts on", true);
  }
}

async function enable() {
  const btn = $("btn-enable");
  btn.disabled = true;
  try {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") { await refreshSetup(); return; }
    const reg = registration || (await registerSW());
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
      });
    }
    await refreshSetup();
  } catch (e) {
    console.error(e);
    toast("Couldn’t turn on notifications. Try again.");
  } finally {
    btn.disabled = false;
  }
}

async function copyCode() {
  const text = $("code").value;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = $("code");
    ta.focus(); ta.select(); ta.setSelectionRange(0, text.length);
    document.execCommand("copy");
  }
  toast("Device code copied");
}

function markSaved() {
  store.set("savedCode", $("code").value);
  showCard(null);
  setStatus("Alerts on", true);
  toast("All set. You’ll get the next chapter.");
}

async function showCodeAgain() {
  const reg = registration || (await registerSW());
  const sub = reg && (await reg.pushManager.getSubscription());
  if (sub) { showCode(sub, { again: true }); window.scrollTo({ top: 0, behavior: "smooth" }); }
  else refreshSetup();
}

// ---------- feed ----------

function timeAgo(iso) {
  const t = Date.parse(iso);
  if (!t) return "";
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return "just now";
  const m = s / 60, h = m / 60, d = h / 24;
  if (m < 60) return `${Math.round(m)} min ago`;
  if (h < 24) return `${Math.round(h)} hr ago`;
  if (d < 7) return `${Math.round(d)} day${Math.round(d) === 1 ? "" : "s"} ago`;
  return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  Object.entries(props).forEach(([k, v]) => {
    if (k === "class") e.className = v; else if (k in e) e[k] = v; else e.setAttribute(k, v);
  });
  kids.flat().forEach((k) => k != null && e.append(k));
  return e;
}

function renderSeries(feed) {
  const list = $("series");
  list.replaceChildren(...SERIES.map((s) => {
    const latest = feed.find((f) => f.mangaId === s.id);
    return el("li", {},
      el("span", { class: "name" }, s.name),
      el("span", { class: "latest" }, latest ? `${latest.label} · ${timeAgo(latest.at)}` : "No new chapters yet"));
  }));
}

function renderFeed(feed) {
  const list = $("feed");
  if (!feed.length) {
    list.replaceChildren(el("li", { class: "empty" },
      "Nothing yet. New chapters show up here as the bot finds them."));
    return;
  }
  const lastSeen = Date.parse(store.get("lastSeenAt") || 0) || 0;
  list.replaceChildren(...feed.map((f) => {
    const s = SERIES.find((x) => x.id === f.mangaId);
    const img = f.cover ? el("img", { src: f.cover, alt: "", loading: "lazy", referrerPolicy: "no-referrer" }) : null;
    if (img) img.onerror = () => img.remove();
    const meta = [f.title, f.groups && f.groups.length ? `by ${f.groups.join(", ")}` : null, timeAgo(f.at)]
      .filter(Boolean).join(" · ");
    return el("li", {},
      el("a", { href: f.url, target: "_blank", rel: "noopener" },
        el("div", { class: "thumb" }, img),
        el("div", {},
          el("div", { class: "kicker" }, s ? s.name : f.series),
          el("div", { class: "ch" }, f.label, Date.parse(f.at) > lastSeen ? el("span", { class: "new-dot", title: "New" }) : null),
          el("div", { class: "meta" }, meta))));
  }));
  store.set("lastSeenAt", new Date().toISOString());
}

async function loadFeed() {
  try {
    const r = await fetch(`feed.json?t=${Date.now()}`, { cache: "no-store" });
    const feed = r.ok ? await r.json() : [];
    renderSeries(feed);
    renderFeed(Array.isArray(feed) ? feed : []);
  } catch {
    renderSeries([]);
    $("feed").replaceChildren(el("li", { class: "empty" }, "Couldn’t load recent chapters. Pull down to retry."));
  }
}

function clearBadge() {
  if (navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {});
  if (navigator.serviceWorker && navigator.serviceWorker.controller) {
    navigator.serviceWorker.controller.postMessage({ type: "clear-badge" });
  }
}

// ---------- start ----------

$("btn-enable").addEventListener("click", enable);
$("btn-copy").addEventListener("click", copyCode);
$("btn-done").addEventListener("click", markSaved);
$("btn-show-code").addEventListener("click", showCodeAgain);

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") { loadFeed(); clearBadge(); refreshSetup(); }
});

registerSW().then(refreshSetup);
loadFeed();
clearBadge();
