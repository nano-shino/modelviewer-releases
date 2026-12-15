// Feedback dashboard: lists the issues of the releases repository, ranked by their 👍 reactions.
// Everything from the API is user text, so it only ever goes into the page through textContent.
(() => {
  "use strict";

  const REPO = "nano-shino/modelviewer-releases";
  const API = `https://api.github.com/repos/${REPO}/issues`;
  const WEB = `https://github.com/${REPO}`;
  const CACHE_KEY = "feedback-issues-v1";
  const CACHE_MS = 60 * 1000;
  const RETURN_MS = 15 * 1000;
  const MAX_PAGES = 5;

  const STATUSES = [
    { id: "active", name: "Open", match: (s) => s !== "shipped" && s !== "declined" },
    { id: "planned", name: "Planned", match: (s) => s === "planned" },
    { id: "progress", name: "In progress", match: (s) => s === "progress" },
    { id: "shipped", name: "Shipped", match: (s) => s === "shipped" },
    { id: "declined", name: "Declined", match: (s) => s === "declined" },
  ];
  const STATUS_TEXT = { open: "Under review", planned: "Planned", progress: "In progress", shipped: "Shipped", declined: "Declined" };
  const TYPES = [
    { id: "all", name: "All" },
    { id: "feature", name: "Features" },
    { id: "bug", name: "Bugs" },
  ];
  const SORTS = {
    votes: (a, b) => b.votes - a.votes || b.created - a.created,
    new: (a, b) => b.created - a.created,
    updated: (a, b) => b.updated - a.updated,
    comments: (a, b) => b.comments - a.comments || b.votes - a.votes,
  };

  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  const state = { at: 0, loaded: false, items: [], status: "active", type: "all", sort: "votes", q: "" };

  function normalize(raw) {
    const names = raw.labels.map((l) => (typeof l === "string" ? l : l.name));
    const has = (n) => names.includes(n);
    let status = "open";
    if (raw.state === "closed") status = raw.state_reason === "not_planned" ? "declined" : "shipped";
    else if (has("in progress")) status = "progress";
    else if (has("planned")) status = "planned";
    return {
      number: raw.number,
      title: raw.title,
      url: raw.html_url,
      author: raw.user ? raw.user.login : "ghost",
      votes: (raw.reactions && raw.reactions["+1"]) || 0,
      comments: raw.comments || 0,
      created: Date.parse(raw.created_at),
      updated: Date.parse(raw.updated_at),
      type: has("bug") ? "bug" : has("enhancement") ? "feature" : "other",
      status,
      labels: raw.labels
        .filter((l) => typeof l !== "string" && !["bug", "enhancement", "planned", "in progress"].includes(l.name))
        .map((l) => l.name),
    };
  }

  async function fetchAll() {
    const out = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const res = await fetch(`${API}?state=all&per_page=100&page=${page}`, {
        headers: { Accept: "application/vnd.github+json" },
      });
      if (!res.ok) {
        const limited = res.status === 429 || (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0");
        throw new Error(limited ? "rate-limit" : `http-${res.status}`);
      }
      const batch = await res.json();
      out.push(...batch.filter((i) => !i.pull_request));
      if (batch.length < 100) break;
    }
    return out;
  }

  function readCache() {
    try {
      return JSON.parse(localStorage.getItem(CACHE_KEY));
    } catch {
      return null;
    }
  }

  async function load(maxAge = CACHE_MS) {
    const cached = readCache();
    if (cached && Date.now() - cached.at < maxAge) return { raw: cached.raw, at: cached.at };
    try {
      const raw = await fetchAll();
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), raw }));
      } catch {}
      return { raw, at: Date.now() };
    } catch (err) {
      if (cached) return { raw: cached.raw, at: cached.at, stale: true };
      throw err;
    }
  }

  const rtf = new Intl.RelativeTimeFormat("en-US", { numeric: "auto" });
  function ago(ms) {
    const s = Math.round((ms - Date.now()) / 1000);
    for (const [unit, size] of [["year", 31536000], ["month", 2592000], ["day", 86400], ["hour", 3600], ["minute", 60]]) {
      if (Math.abs(s) >= size) return rtf.format(Math.round(s / size), unit);
    }
    return "just now";
  }

  function visible(item) {
    const status = STATUSES.find((s) => s.id === state.status);
    if (!status.match(item.status)) return false;
    if (state.type !== "all" && item.type !== state.type) return false;
    const q = state.q.trim().toLowerCase();
    return !q || item.title.toLowerCase().includes(q) || `#${item.number}` === q;
  }

  function renderTabs() {
    const box = $("status-tabs");
    box.replaceChildren();
    for (const s of STATUSES) {
      const count = state.items.filter((i) => s.match(i.status)).length;
      const b = el("button", "tab", s.name);
      b.type = "button";
      b.setAttribute("aria-pressed", String(state.status === s.id));
      b.append(el("span", "n", String(count)));
      b.addEventListener("click", () => {
        state.status = s.id;
        render();
      });
      box.append(b);
    }
  }

  function renderTypes() {
    const box = $("type-seg");
    box.replaceChildren();
    for (const t of TYPES) {
      const b = el("button", "", t.name);
      b.type = "button";
      b.setAttribute("aria-pressed", String(state.type === t.id));
      b.addEventListener("click", () => {
        state.type = t.id;
        render();
      });
      box.append(b);
    }
  }

  const ARROW = "http://www.w3.org/2000/svg";
  function arrow() {
    const svg = document.createElementNS(ARROW, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("aria-hidden", "true");
    const p = document.createElementNS(ARROW, "path");
    p.setAttribute("d", "M3 10l5-5 5 5");
    svg.append(p);
    return svg;
  }

  function row(item) {
    const li = el("li", item.status === "shipped" || item.status === "declined" ? "item closed" : "item");

    const vote = el("a", "vote");
    vote.href = item.url;
    vote.target = "_blank";
    vote.rel = "noopener";
    vote.title = "Open on GitHub and add a 👍 to vote";
    vote.setAttribute("aria-label", `${item.votes} ${item.votes === 1 ? "vote" : "votes"}. Open #${item.number} on GitHub to vote`);
    vote.append(arrow(), el("b", "", String(item.votes)));

    const main = el("div", "main");
    const name = el("a", "name", item.title);
    name.href = item.url;
    name.target = "_blank";
    name.rel = "noopener";

    const meta = el("div", "meta");
    if (item.type !== "other") meta.append(el("span", `type ${item.type}`, item.type === "bug" ? "Bug" : "Feature"));
    meta.append(el("span", `status ${item.status}`, STATUS_TEXT[item.status]));
    meta.append(el("span", "", `#${item.number} by ${item.author}, ${ago(item.created)}`));
    if (item.comments) meta.append(el("span", "", `${item.comments} ${item.comments === 1 ? "comment" : "comments"}`));
    for (const l of item.labels) meta.append(el("span", "label", l));

    main.append(name, meta);
    li.append(vote, main);
    return li;
  }

  function syncUrl() {
    const p = new URLSearchParams();
    if (state.status !== "active") p.set("status", state.status);
    if (state.type !== "all") p.set("type", state.type);
    if (state.sort !== "votes") p.set("sort", state.sort);
    if (state.q) p.set("q", state.q);
    const qs = p.toString();
    history.replaceState(null, "", qs ? `?${qs}` : location.pathname);
  }

  function render() {
    renderTabs();
    renderTypes();
    const items = state.items.filter(visible).sort(SORTS[state.sort]);
    $("list").replaceChildren(...items.map(row));

    const empty = $("empty");
    empty.hidden = !state.loaded || items.length > 0;
    if (state.loaded && !items.length) {
      empty.replaceChildren();
      if (!state.items.length) {
        empty.append("Nothing has been posted yet. ");
        const a = el("a", "", "Request the first feature");
        a.href = newUrl("feature");
        a.target = "_blank";
        a.rel = "noopener";
        empty.append(a, ".");
      } else {
        empty.append("No requests match these filters.");
      }
    }
    syncUrl();
  }

  function newUrl(template) {
    return `${WEB}/issues/new?template=${template}.yml`;
  }

  function showNotice(text) {
    const n = $("notice");
    n.hidden = !text;
    n.textContent = text || "";
  }

  function readUrl() {
    const p = new URLSearchParams(location.search);
    if (STATUSES.some((s) => s.id === p.get("status"))) state.status = p.get("status");
    if (TYPES.some((t) => t.id === p.get("type"))) state.type = p.get("type");
    if (p.get("sort") in SORTS) state.sort = p.get("sort");
    state.q = p.get("q") || "";
  }

  async function main() {
    $("new-bug").href = newUrl("bug");
    $("new-feature").href = newUrl("feature");
    $("all-issues").href = `${WEB}/issues`;

    readUrl();
    $("q").value = state.q;
    $("sort").value = state.sort;
    $("q").addEventListener("input", (e) => {
      state.q = e.target.value;
      render();
    });
    $("sort").addEventListener("change", (e) => {
      state.sort = e.target.value;
      render();
    });
    render();
    showNotice("Loading…");

    await refresh();
    // A vote is cast on the issue's own page, so refetch when the visitor comes back to this tab.
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && Date.now() - state.at > RETURN_MS) refresh(RETURN_MS);
    });
  }

  async function refresh(maxAge) {
    try {
      const { raw, at, stale } = await load(maxAge);
      state.items = raw.map(normalize);
      state.at = at;
      state.loaded = true;
      showNotice(stale ? "GitHub could not be reached, so these votes may be out of date." : "");
    } catch (err) {
      state.loaded = true;
      const limited = err.message === "rate-limit";
      showNotice(
        limited
          ? "GitHub is limiting requests from your network right now. Try again in a few minutes."
          : "Could not load requests from GitHub. Try again in a few minutes."
      );
    }
    render();
  }

  main();
})();
