(() => {
  "use strict";
  const CFG = window.SHELF_CONFIG || {};
  const TAB = CFG.BOOK_TAB || "Book list";
  const SHELF_TAB = CFG.SHELF_TAB || "Shelves";
  const CACHE_KEY = "shelf.rows.v2";
  const SCOPE = "https://www.googleapis.com/auth/spreadsheets";
  // Nothing private lives in the code: the sheet and the Google client are entered once on the device.
  const SETUP_KEY = "shelf.setup.v1";
  const SETUP = (() => { try { return JSON.parse(localStorage.getItem(SETUP_KEY)) || {}; } catch { return {}; } })();
  const clientId = () => SETUP.clientId || CFG.CLIENT_ID || "";
  const sheetId = () => SETUP.sheetId || CFG.SHEET_ID || "";
  const apiBase = () => "https://sheets.googleapis.com/v4/spreadsheets/" + encodeURIComponent(sheetId());
  const DEMO = Array.isArray(window.DEMO_ROWS);
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const REDUCED = () => window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

  const PALETTE = [
    ["#7b2d26", "#f3e6d8"], ["#2f4a3a", "#e9e2cf"], ["#1f3a5f", "#e6e0d2"],
    ["#c9a227", "#2a2115"], ["#d8c7a8", "#3a2c1e"], ["#5b3a5e", "#efe3ea"],
    ["#a0522d", "#fbeee0"], ["#3e6b6b", "#eaf2ef"], ["#e8dcc6", "#4a3b2a"],
    ["#8a8f6a", "#f7f4e6"], ["#b5655c", "#fff2ee"], ["#2b2b2b", "#e9dcc3"],
    ["#6d4c41", "#f5e9dd"], ["#4f6d8f", "#eef2f7"],
  ];
  const LEVEL_ORDER = ["บนสุด", "บน", "กลาง", "ล่าง"];
  const SPECIAL = { borrowed: "ยืมมาอ่าน", ebook: "E-books", lent: "ให้ยืมอยู่", none: "ยังไม่มีที่" };
  const SPECIAL_EN = { borrowed: "borrowed", ebook: "digital", lent: "lent out", none: "no shelf yet", sold: "sold", donated: "donated" };
  // Sheet columns by header name (Review is added at the end if she writes one).
  const FIELDS = [
    ["no", (h) => h.startsWith("no")], ["name", (h) => h === "name"], ["nameTh", (h) => h.startsWith("name th")],
    ["author", (h) => h === "author"], ["authorTh", (h) => h.startsWith("author th")], ["translator", (h) => h.startsWith("translator")],
    ["publisher", (h) => h.startsWith("pub")], ["cover", (h) => h.startsWith("cover")], ["buy", (h) => h.startsWith("buy")],
    ["own", (h) => h.startsWith("own")], ["sell", (h) => h.startsWith("sell")], ["read", (h) => h.startsWith("read")],
    ["score", (h) => h.startsWith("score")], ["series", (h) => h.startsWith("series")], ["location", (h) => h.startsWith("location")],
    ["review", (h) => h.startsWith("review")],
  ];

  let ROWS = [], HEAD = [], C = {}, BOOKS = [], EXTRA_SHELVES = [];
  let token = null, tokenExp = 0, tokenClient = null, pendingToken = [];

  // ---------- helpers ----------
  const clean = (v) => { const s = (v == null ? "" : String(v)).trim(); return s === "-" ? "" : s; };
  const raw = (v) => (v == null ? "" : String(v));
  const hash = (s) => { let h = 2166136261; for (const c of s) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
  const SMALL = new Set(["a", "an", "and", "the", "of", "in", "on", "to", "for", "at", "by", "or", "with", "is"]);
  const nice = (s) => !s || /[\u0E00-\u0E7F]/.test(s) ? s : s.split(" ").map((w, i) => !w ? w : (i > 0 && SMALL.has(w.toLowerCase())) ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1)).join(" ");
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (s) => /^\d+(\.\d+)?$/.test(s) ? "฿" + Number(s).toLocaleString("en-US", { maximumFractionDigits: 2 }) : s;
  const colLetter = (i) => { let s = ""; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
  const q = (t) => "'" + t.replace(/'/g, "''") + "'";
  function toast(msg) { const t = $("#toast"); t.textContent = msg; t.hidden = false; t.classList.remove("in"); void t.offsetWidth; t.classList.add("in"); clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 2600); }

  // ---------- location ----------
  function parseLocation(rawLoc, borrowed) {
    let loc = clean(rawLoc).replace(/ตูู้/g, "ตู้").replace(/\s+/g, " ");
    const notes = []; let lentTo = "";
    loc = loc.replace(/\(([^)]*)\)/g, (_, inner) => { notes.push(inner.trim()); return " "; }).trim();
    const keep = [];
    for (const w of loc.split(" ").filter(Boolean)) { if (!borrowed && /ยืม/.test(w)) notes.push(w); else keep.push(w); }
    for (const n of notes) if (!borrowed && /ยืม/.test(n)) lentTo = n.replace(/ยืม.*/, "").trim() || n;
    if (borrowed) {
      const place = /^tk$/i.test(keep[0] || "") ? keep.slice(0, 2).join(" ") : /^ตู้/.test(keep[0] || "") ? keep.join(" ") : (keep[0] || "");
      return { key: "special:borrowed", cabinet: SPECIAL.borrowed, shelf: place, from: keep.join(" "), lentTo: "" };
    }
    if (!keep.length) return lentTo ? { key: "special:lent", cabinet: SPECIAL.lent, shelf: "", lentTo } : { key: "special:none", cabinet: SPECIAL.none, shelf: "", lentTo: "" };
    if (/^(meb|ebook|e-book)$/i.test(keep[0])) return { key: "special:ebook", cabinet: SPECIAL.ebook, shelf: keep.join(" "), lentTo, home: keep.join(" ") };
    const isLevel = (w) => /^(ชั้น)?(บนสุด|บน|กลาง|ล่าง)$/.test(w) || /^แถว/.test(w);
    let i = keep.findIndex(isLevel); if (i === -1) i = keep.length;
    let cabinet = (keep.slice(0, i).join(" ") || keep.join(" ")).replace(/^ตู้ไม้ ikea$/i, "ตู้ ikea");
    const rest = keep.slice(i).map((w) => w.replace(/^ชั้น(?=บน|กลาง|ล่าง)/, ""));
    const level = rest.find((w) => !/^แถว/.test(w)) || "";
    const row = rest.find((w) => /^แถว/.test(w)) || "";
    const extra = rest.filter((w) => w !== level && w !== row).join(" ");
    return { key: "cab:" + cabinet, cabinet, shelf: [level, row, extra].filter(Boolean).join(" "), level, row, lentTo };
  }
  const composeLocation = (cabinet, shelf, lentTo) => [cabinet, shelf].filter(Boolean).join(" ") + (lentTo ? (cabinet ? " " : "") + lentTo + "ยืม" : "");

  // ---------- rows -> books ----------
  function indexHeader() {
    HEAD = (ROWS[0] || []).map((h) => clean(h).toLowerCase());
    C = {};
    for (const [k, test] of FIELDS) C[k] = HEAD.findIndex(test);
  }
  function toBooks() {
    indexHeader();
    const g = (r, k) => (C[k] >= 0 ? clean(r[C[k]]) : "");
    const out = [];
    ROWS.slice(1).forEach((r, idx) => {
      const name = g(r, "name"), nameTh = g(r, "nameTh");
      if (!name && !nameTh) return;
      const borrowed = /^borrow/i.test(g(r, "own"));
      const rawLoc = g(r, "location");
      const score = parseInt(g(r, "score"), 10);
      const b = {
        id: idx, row: idx + 2, r, no: g(r, "no"), name: nice(name), nameTh,
        author: nice(g(r, "author")), authorTh: g(r, "authorTh"), translator: g(r, "translator"), publisher: g(r, "publisher"),
        cover: g(r, "cover"), buy: g(r, "buy"), borrowed, sell: g(r, "sell").toLowerCase(), read: /^y/i.test(g(r, "read")),
        score: score >= 1 && score <= 5 ? score : 0, series: g(r, "series"), review: g(r, "review"), rawLoc, loc: parseLocation(rawLoc, borrowed),
      };
      // Sell (Y/N) on a book she owns: Y = sold, donate = donated, N = still with her.
      // Sold and donated books leave her bookcases for their own shelves.
      b.sold = !borrowed && b.sell === "y";
      b.donated = !borrowed && b.sell === "donate";
      b.gone = b.sold || b.donated;
      if (b.sold) b.loc = { key: "special:sold", cabinet: "ขายแล้ว", shelf: "", lentTo: "" };
      if (b.donated) b.loc = { key: "special:donated", cabinet: "บริจาคแล้ว", shelf: "", lentTo: "" };
      b.spineText = b.name || b.nameTh;
      b.authorKey = (b.author || b.authorTh).toLowerCase();
      b.authorLabel = b.author || b.authorTh;
      b.color = PALETTE[hash(b.series || b.authorKey || b.spineText) % PALETTE.length];
      b.h = 104 + (hash((b.series || b.spineText) + "h") % 24);
      b.w = b.series === "โคนัน" ? 22 : 24 + (hash(b.spineText + "w") % 12);
      b.hay = [b.name, b.nameTh, b.author, b.authorTh, b.translator, b.publisher, b.series, rawLoc, b.review].join(" ").toLowerCase();
      out.push(b);
    });
    BOOKS = out;
  }

  // ---------- bookcases ----------
  function cabinets() {
    const map = new Map();
    const add = (key, name, shelf) => {
      if (!map.has(key)) map.set(key, { key, name, shelves: new Map(), books: [] });
      const c = map.get(key);
      if (shelf != null && !c.shelves.has(shelf)) { const p = parseLocation(name + " " + shelf, false); c.shelves.set(shelf, { label: shelf, level: p.level || "", row: p.row || "", books: [] }); }
      return c;
    };
    for (const b of BOOKS) { const c = add(b.loc.key, b.loc.cabinet, b.loc.shelf || ""); c.books.push(b); c.shelves.get(b.loc.shelf || "").books.push(b); }
    for (const [cab, shelf] of EXTRA_SHELVES) if (cab) add("cab:" + cab.replace(/ตูู้/g, "ตู้"), cab, shelf || "");
    for (const c of map.values()) if (c.shelves.has("") && !c.shelves.get("").books.length && c.shelves.size > 1) c.shelves.delete("");
    return [...map.values()].sort((a, b) => {
      const sa = a.key.startsWith("special:"), sb = b.key.startsWith("special:");
      const ga = /^special:(sold|donated)$/.test(a.key), gb = /^special:(sold|donated)$/.test(b.key);
      return sa !== sb ? (sa ? 1 : -1) : ga !== gb ? (ga ? 1 : -1) : ga ? (a.key === "special:sold" ? -1 : 1) : b.books.length - a.books.length;
    });
  }
  function shelfSort(a, b) {
    const li = (s) => { const i = LEVEL_ORDER.indexOf(s.level); return i === -1 ? 9 : i; };
    const ri = (s) => (/นอก/.test(s.row) ? 0 : /ใน/.test(s.row) ? 1 : 2);
    return li(a) - li(b) || ri(a) - ri(b) || a.label.localeCompare(b.label, "th");
  }

  // ---------- rendering ----------
  const spineHTML = (b, extra = "", tag = "button") =>
    `<${tag} class="spine${extra}" ${tag === "button" ? `data-id="${b.id}" type="button"` : 'aria-hidden="true"'} style="height:${b.h}px;width:${b.w}px;background:${b.color[0]};color:${b.color[1]}" ${tag === "button" ? `aria-label="${esc(b.spineText)}${b.authorLabel ? ", " + esc(b.authorLabel) : ""}"` : ""}>` +
    `<span>${esc(b.spineText)}</span>${b.loc.lentTo ? '<i class="lent" aria-hidden="true"></i>' : ""}</${tag}>`;
  const starsTxt = (n) => n ? `<span class="st" aria-label="${n} out of 5">${"★".repeat(n)}</span>` : "";
  const rowHTML = (b, i = 0) => `<button class="row" style="--i:${Math.min(i, 15)}" data-id="${b.id}" type="button"><i class="sw" style="background:${b.color[0]}"></i><span class="rt"><span class="r1">${esc(b.name || b.nameTh)}</span>` +
    `${b.name && b.nameTh ? `<span class="r2">${esc(b.nameTh)}</span>` : ""}<span class="r3">${esc(b.authorLabel || "")}${b.authorLabel ? " · " : ""}${esc([b.loc.cabinet, b.loc.shelf].filter(Boolean).join(" · "))}</span></span>` +
    `<span class="rr">${starsTxt(b.score)}${b.gone ? `<span class="tag soft">${b.sold ? "sold" : "donated"}</span>` : b.loc.lentTo ? `<span class="tag">lent</span>` : !b.read ? `<span class="tag soft">unread</span>` : ""}</span></button>`;

  let caseFilter = "all", homeFilter = "all";
  // how a bookcase is shown: spines on shelves, or a plain list
  const VIEW_KEY = "shelf.view";
  let caseView = (() => { try { return localStorage.getItem(VIEW_KEY) === "list" ? "list" : "shelf"; } catch { return "shelf"; } })();
  const HOME_FILTERS = [["all", "All"], ["unread", "Unread"], ["read", "Read"], ["loved", "Loved"], ["lent", "Lent out"], ["borrowed", "Borrowed"], ["sold", "Sold"], ["donated", "Donated"]];
  const homeKeep = (b) => homeFilter === "sold" ? b.sold : homeFilter === "donated" ? b.donated : !b.gone && ({ unread: !b.read, read: b.read, loved: b.score === 5, lent: !!b.loc.lentTo, borrowed: b.borrowed }[homeFilter] ?? true);
  function drawHomeFilters() {
    const onHome = !route().startsWith("case/") && route() !== "lent";
    const hf = $("#hf"); hf.hidden = !onHome || !ROWS.length;
    hf.innerHTML = HOME_FILTERS.map(([f, l]) => `<button type="button" class="chip${homeFilter === f ? " on" : ""}" data-hf="${f}" aria-pressed="${homeFilter === f}">${l}</button>`).join("");
  }
  function route() { return decodeURIComponent(location.hash.slice(1)); }
  let lastViewKey = null;
  function render() {
    const view = $("#view");
    const vk = route() + "|" + ($("#q").value.trim() ? "q" : "") + "|" + caseFilter + "|" + caseView + "|" + homeFilter;
    drawHomeFilters();
    if (vk !== lastViewKey) { lastViewKey = vk; view.classList.remove("enter"); void view.offsetWidth; view.classList.add("enter"); }
    const kept = BOOKS.filter((b) => !b.gone), read = kept.filter((b) => b.read).length;
    $("#stats").textContent = kept.length ? `${kept.length} books · ${read} read` : "";
    $$(".tabbar [data-tab]").forEach((a) => a.classList.toggle("on", (a.dataset.tab === "lent") === (route() === "lent")));
    if (!ROWS.length) { view.innerHTML = ""; return; }
    const term = $("#q").value.trim().toLowerCase();
    const onHome = !route().startsWith("case/") && route() !== "lent";
    if (term || (onHome && homeFilter !== "all")) {
      const hits = BOOKS.filter((b) => (!term || term.split(/\s+/).every((t) => b.hay.includes(t))) && (!onHome || homeKeep(b)));
      if (!hits.length) { view.innerHTML = `<p class="h2">0 books found</p><p class="empty">Nothing matches that yet.</p>`; return; }
      if (onHome && homeFilter !== "all") {
        // show the filtered books on their own bookcases, one sideways shelf each
        const byCase = new Map();
        for (const b of hits) { if (!byCase.has(b.loc.key)) byCase.set(b.loc.key, { name: b.loc.cabinet, key: b.loc.key, books: [] }); byCase.get(b.loc.key).books.push(b); }
        const order = [...byCase.values()].sort((a, c) => (a.key.startsWith("special:") - c.key.startsWith("special:")) || c.books.length - a.books.length);
        let si = 0;
        view.innerHTML = `<p class="h2">${hits.length} ${hits.length === 1 ? "book" : "books"}</p>` + order.map((c) =>
          `<section class="fcase"><div class="case-head"><a class="fc-name" href="#case/${encodeURIComponent(c.key)}">${esc(c.name)}</a><span class="cc-n">${c.books.length}${c.books.length > 6 ? " · swipe →" : ""}</span></div>` +
          `<div class="frame"><div class="books">${c.books.map((b) => `<div class="slot" style="--i:${Math.min(si++, 40)}">${spineHTML(b)}</div>`).join("")}</div></div></section>`).join("");
        return;
      }
      view.innerHTML = `<p class="h2">${hits.length} ${hits.length === 1 ? "book" : "books"} found</p><div class="list">${hits.map(rowHTML).join("")}</div>`;
      return;
    }
    const r = route();
    if (r === "lent") return renderLent(view);
    if (r.startsWith("case/")) return renderCase(view, r.slice(5));
    renderHome(view);
  }
  function renderHome(view) {
    const cs = cabinets();
    view.innerHTML = `<p class="h2">Bookcases</p><div class="cases">` + cs.map((c, ci) => {
      const special = c.key.startsWith("special:") ? SPECIAL_EN[c.key.slice(8)] + " · " : "";
      const peek = c.books.slice(0, 120).map((b) => `<i style="height:${Math.round(b.h / 3.6)}px;background:${b.color[0]}"></i>`).join("");
      return `<a class="case-card" style="--i:${Math.min(ci, 12)}" href="#case/${encodeURIComponent(c.key)}"><span class="cc-top"><span class="cc-name">${esc(c.name)}</span><span class="cc-n">${special}${c.books.length} ${c.books.length === 1 ? "book" : "books"}</span></span><span class="peek">${peek || '<em>empty for now</em>'}</span></a>`;
    }).join("") + `<button class="case-card add" style="--i:${Math.min(cs.length, 12)}" id="add-case" type="button">+ Add a bookcase</button></div>`;
    fitPeeks();
  }
  // keep only the spines that fit on each bookcase card's shelf
  function fitPeeks() {
    document.querySelectorAll(".peek").forEach((p) => {
      const room = p.clientWidth - 20;
      [...p.querySelectorAll("i")].forEach((i) => { if (i.offsetLeft + i.offsetWidth > room) i.remove(); });
    });
  }
  let fitTimer;
  addEventListener("resize", () => { clearTimeout(fitTimer); fitTimer = setTimeout(() => { if (!location.hash) render(); }, 200); });
  function renderCase(view, key) {
    const c = cabinets().find((x) => x.key === key);
    if (!c) { location.hash = ""; return; }
    const keep = (b) => caseFilter === "unread" ? !b.read : caseFilter === "read" ? b.read : caseFilter === "loved" ? b.score === 5 : true;
    const shelves = [...c.shelves.values()].sort(shelfSort);
    const canAdd = !c.key.startsWith("special:");
    let slotI = 0;
    view.innerHTML = `<div class="case-top"><a class="back" href="#">← Library</a>${viewSwitch()}</div><div class="case-head"><h2 class="case-title">${esc(c.name)}</h2><span class="cc-n">${c.books.length} books</span></div>` +
      `<div class="chips" role="group" aria-label="Filter this bookcase">${[["all", "All"], ["unread", "Unread"], ["read", "Read"], ["loved", "Loved"]].map(([f, l]) => `<button type="button" class="chip${caseFilter === f ? " on" : ""}" data-cf="${f}" aria-pressed="${caseFilter === f}">${l}</button>`).join("")}</div>` +
      `<div class="${caseView === "shelf" ? "frame" : "flat"}">` + shelves.flatMap((s) => {
        const bs = s.books.filter(keep);
        // a bookcase with no shelf names is split into rows of 35, so it still reads like a bookcase
        const rows = [];
        if (!s.label && bs.length > 35) for (let i = 0; i < bs.length; i += 35) rows.push({ label: `${i + 1}–${Math.min(i + 35, bs.length)}`, books: bs.slice(i, i + 35) });
        else rows.push({ label: s.label, books: bs });
        const head = (r, swipe) => `<div class="shelf-label"><span>${esc(r.label || "")}${r.label ? " · " : ""}${r.books.length} ${r.books.length === 1 ? "book" : "books"}</span>${swipe && r.books.length > 6 ? `<span class="swipe">swipe →</span>` : ""}</div>`;
        const none = `<p class="nobooks">${s.books.length ? "none here" : "empty shelf"}</p>`;
        if (caseView === "list") return rows.map((r) => head(r) + (r.books.length ? `<div class="list">${r.books.map((b) => rowHTML(b, slotI++)).join("")}</div>` : none));
        return rows.map((r) => head(r, true) +
          `<div class="books">${r.books.length ? r.books.map((b) => `<div class="slot" style="--i:${Math.min(slotI++, 40)}">${spineHTML(b)}</div>`).join("") : `<div class="slot"><span class="nobooks">${s.books.length ? "none here" : "empty shelf"}</span></div>`}</div>`);
      }).join("") + `</div>` + (canAdd ? `<button class="add-shelf" id="add-shelf" data-cab="${esc(c.name)}" type="button">+ Add a shelf</button>` : "");
  }
  // Shelf / List switch, top right of a bookcase page
  const viewSwitch = () => `<div class="vsw${caseView === "list" ? " is-list" : ""}" role="group" aria-label="Show as"><i class="vsw-pill" aria-hidden="true"></i>` +
    `<button type="button" class="vsw-b${caseView === "shelf" ? " on" : ""}" data-cv="shelf" aria-pressed="${caseView === "shelf"}" aria-label="Shelf" title="Shelf"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5v13M10 5v13M14 6l3.5 12M4 20h16"/></svg></button>` +
    `<button type="button" class="vsw-b${caseView === "list" ? " on" : ""}" data-cv="list" aria-pressed="${caseView === "list"}" aria-label="List" title="List"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/></svg></button></div>`;
  function renderLent(view) {
    const lent = BOOKS.filter((b) => b.loc.lentTo);
    const out = BOOKS.filter((b) => b.borrowed && b.sell !== "return");
    view.innerHTML = `<p class="h2">Lent to friends</p>` + (lent.length ? `<div class="list">${lent.map(rowHTML).join("")}</div>` : `<p class="empty">Every book is home.</p>`) +
      `<p class="h2">Borrowed, not returned yet</p>` + (out.length ? `<div class="list">${out.map(rowHTML).join("")}</div>` : `<p class="empty">Nothing to give back.</p>`);
  }

  // ---------- panel ----------
  let lastFocus = null, panelMode = null;
  function openPanel(html, mode) {
    if ($("#sheet").hidden) { lastFocus = document.activeElement; history.pushState({ panel: 1 }, ""); }
    panelMode = mode;
    $("#panel-body").innerHTML = html;
    $("#sheet").hidden = false;
    const p = $(".panel"); p.scrollTop = 0; p.focus();
    document.body.style.overflow = "hidden";
  }
  function closePanel(fromPop = false) {
    if ($("#sheet").hidden) return;
    $("#sheet").hidden = true; panelMode = null;
    document.body.style.overflow = "";
    if (!fromPop && history.state && history.state.panel) history.back();
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  function showBook(id) {
    const b = BOOKS.find((x) => x.id === id); if (!b) return;
    const field = (k, v) => v ? `<div><p class="k">${k}</p><p class="v">${esc(v)}</p></div>` : "";
    const stars = b.score ? `<p class="stars" aria-label="${b.score} out of 5">${"★".repeat(b.score)}<span class="off">${"★".repeat(5 - b.score)}</span></p>` : "";
    const by = [b.authorTh, b.author].filter(Boolean).join(" · ");
    let whereK = "Find it on", whereV = [b.loc.cabinet, b.loc.shelf].filter(Boolean).join(" · ");
    if (b.borrowed) { whereK = b.sell === "return" ? "Borrowed from · returned" : "Borrowed from"; whereV = b.rawLoc || "—"; }
    else if (b.gone) { whereK = "Status"; whereV = b.sold ? "ขายแล้ว · sold" : "บริจาคแล้ว · donated"; }
    else if (b.loc.key === "special:none") whereV = "No shelf noted yet";
    const note = b.loc.lentTo ? `<p class="note">ให้ ${esc(b.loc.lentTo)} ยืมอยู่ · lent to ${esc(b.loc.lentTo)}</p>` : "";
    const plan = "";
    const paid = b.buy && b.buy !== b.cover ? money(b.buy) : "";
    let seriesHTML = "";
    if (b.series) {
      const mates = BOOKS.filter((x) => x.series === b.series);
      if (mates.length > 1) seriesHTML = `<div class="series"><p class="k">In the series ${esc(b.series)} · ${mates.length} books</p><div class="mini">${mates.map((m) => spineHTML(m, m.id === b.id ? " here" : "")).join("")}</div></div>`;
    }
    const here = b.borrowed ? (b.sell === "return" ? "Borrowed, given back" : "Borrowed from " + (b.rawLoc || "—")) : whereV;
    openPanel(
      `<div class="grab" data-close aria-hidden="true"></div>` +
      `<div class="c-head">${spineHTML(b, "", "div")}<div class="c-main"><h2 class="c-title">${esc(b.name || b.nameTh)}</h2>` +
      `${b.name && b.nameTh ? `<p class="c-th">${esc(b.nameTh)}</p>` : ""}${b.authorLabel ? `<p class="c-by">by ${esc(b.authorLabel)}</p>` : ""}` +
      `<p class="c-where">${esc(here)}${b.read ? " · Read" : " · Unread"}</p>${stars}${b.loc.lentTo ? `<p class="note">lent to ${esc(b.loc.lentTo)}</p>` : ""}</div>` +
      `<button class="link" id="edit-book" data-id="${b.id}" type="button">Edit</button></div>` +
      `<div class="more-d">` +
      (b.review ? `<blockquote class="review">${esc(b.review)}</blockquote>` : "") +
      `<div class="where"><p class="k">${whereK}</p><p class="v">${esc(whereV)}</p>${note}</div>` +
      `<div class="grid">${field("Author (Thai)", b.authorTh)}${field("Translated by", b.translator)}${field("Publisher", b.publisher)}${field("Series", b.series)}${field("Cover price", money(b.cover))}${field("Paid", paid)}` +
      `${field("Plan", plan)}${field("Book no.", b.no)}</div>` + seriesHTML + `</div>`, "book");
    $("#panel-body").dataset.book = String(b.id); showCover(b);
    // scroll only the series shelf (not the page) so the open book sits in the middle of it
    const centerMini = () => {
      const mini = $("#panel-body .mini"), here_ = mini && mini.querySelector(".here");
      if (here_) mini.scrollLeft = Math.max(0, here_.offsetLeft - (mini.clientWidth - here_.offsetWidth) / 2);
    };
    centerMini(); requestAnimationFrame(() => { centerMini(); setTimeout(centerMini, 250); });
  }

  // ---------- edit form ----------
  function bookForm(b) {
    const v = (k) => b ? raw(b.r[C[k]]).trim() : "";
    const isNew = !b;
    const cs = cabinets().filter((c) => !c.key.startsWith("special:"));
    const curCab = b && !b.borrowed && b.loc.key.startsWith("cab:") ? b.loc.cabinet : (b && b.loc.key === "special:ebook" ? "" : "");
    const curShelf = b && !b.borrowed && b.loc.key.startsWith("cab:") ? b.loc.shelf : "";
    const lentTo = b ? b.loc.lentTo : "";
    const borrowed = b ? b.borrowed : false;
    const from = b && b.borrowed ? b.rawLoc : "";
    const other = b && !b.borrowed && !b.loc.key.startsWith("cab:") && b.loc.key !== "special:lent" && b.loc.key !== "special:none" ? b.rawLoc : "";
    const seriesList = [...new Set(BOOKS.map((x) => x.series).filter(Boolean))];
    const sell = b ? b.sell : "n";
    const score = b ? b.score : 0;
    const read = b ? b.read : false;
    const txt = (id, label, val, cls = "") => `<label class="fld ${cls}"><span class="k">${label}</span><input id="${id}" value="${esc(val)}" autocomplete="off"></label>`;
    const cabOpts = `<option value="">No bookcase yet</option>` + cs.map((c) => `<option${c.name === curCab ? " selected" : ""}>${esc(c.name)}</option>`).join("") + `<option value="__new">+ New bookcase…</option>`;
    openPanel(
      `<form id="book-form" novalidate data-id="${b ? b.id : ""}" data-orig-loc="${esc(b ? b.rawLoc : "")}">` +
      `<div class="bar"><button class="back" data-close type="button">Cancel</button><button class="save" type="submit">Save</button></div>` +
      `<h2 class="f-title">${isNew ? "Add a book" : "Edit book"}</h2>` +
      txt("f-name", "Title (English)", v("name")) + txt("f-nameTh", "Title (Thai)", v("nameTh"), "th") +
      `<p class="err" id="f-err" aria-live="polite"></p>` +
      `<div class="two">${txt("f-author", "Author", v("author"))}${txt("f-authorTh", "Author (Thai)", v("authorTh"), "th")}</div>` +
      `<div class="seg" role="group" aria-label="Own or borrowed"><button type="button" data-own="own" class="${!borrowed ? "on" : ""}" aria-pressed="${!borrowed}">Hers</button><button type="button" data-own="borrow" class="${borrowed ? "on" : ""}" aria-pressed="${borrowed}">Borrowed</button></div>` +
      `<div id="home-fields"${borrowed ? " hidden" : ""}>` +
      `<label class="fld"><span class="k">Bookcase</span><select id="f-cab">${cabOpts}</select></label>` +
      `<label class="fld" id="new-cab-wrap" hidden><span class="k">New bookcase name</span><input id="f-newcab" class="th" autocomplete="off" placeholder="เช่น ตู้ห้องนอน"></label>` +
      `<label class="fld"><span class="k">Shelf</span><input id="f-shelf" class="th" list="shelf-list" value="${esc(curShelf)}" autocomplete="off" placeholder="เช่น บนสุด แถวนอก"></label><datalist id="shelf-list"></datalist>` +
      (other ? `<label class="fld"><span class="k">Other place</span><input id="f-other" value="${esc(other)}" autocomplete="off"></label>` : "") +
      txt("f-lent", "Lent to (leave empty if it's home)", lentTo, "th") + `</div>` +
      `<div id="borrow-fields"${borrowed ? "" : " hidden"}>${txt("f-from", "Borrowed from", from)}<label class="chk"><input type="checkbox" id="f-returned"${sell === "return" ? " checked" : ""}> Given back</label></div>` +
      `<div class="seg" role="group" aria-label="Read status"><button type="button" data-read="y" class="${read ? "on" : ""}" aria-pressed="${read}">Read</button><button type="button" data-read="n" class="${!read ? "on" : ""}" aria-pressed="${!read}">Unread</button></div>` +
      `<div class="fld"><span class="k">Her score</span><div class="rate" id="f-score" data-v="${score}" role="radiogroup" aria-label="Score">${[1, 2, 3, 4, 5].map((n) => `<button type="button" role="radio" aria-checked="${n === score}" data-n="${n}" aria-label="${n} stars" class="${n <= score ? "on" : ""}">★</button>`).join("")}<button type="button" class="clear" data-n="0">clear</button></div></div>` +
      `<label class="fld"><span class="k">Review</span><textarea id="f-review" rows="4" placeholder="What she thought of it…">${esc(v("review"))}</textarea></label>` +
      `<details class="more"${isNew ? "" : ""}><summary>More details</summary>` +
      txt("f-translator", "Translated by", v("translator"), "th") + txt("f-publisher", "Publisher", v("publisher")) +
      `<label class="fld"><span class="k">Series</span><input id="f-series" list="series-list" value="${esc(v("series"))}" autocomplete="off"></label><datalist id="series-list">${seriesList.map((s) => `<option value="${esc(s)}">`).join("")}</datalist>` +
      `<div class="two">${txt("f-cover", "Cover price", clean(v("cover")))}${txt("f-buy", "Paid", clean(v("buy")))}</div>` +
      `<label class="fld" id="plan-wrap"${borrowed ? " hidden" : ""}><span class="k">Status</span><select id="f-sell"><option value="N"${sell === "n" || !sell ? " selected" : ""}>Still with her</option><option value="Y"${sell === "y" ? " selected" : ""}>Sold</option><option value="donate"${sell === "donate" ? " selected" : ""}>Donated</option></select></label>` +
      `</details></form>`, "form");
    const f = $("#book-form");
    const fillShelves = () => {
      const cab = $("#f-cab").value;
      const c = cs.find((x) => x.name === cab);
      $("#shelf-list").innerHTML = c ? [...c.shelves.keys()].filter(Boolean).map((s) => `<option value="${esc(s)}">`).join("") : "";
      $("#new-cab-wrap").hidden = cab !== "__new";
    };
    fillShelves();
    $("#f-cab").addEventListener("change", fillShelves);
    f.addEventListener("click", (e) => {
      const own = e.target.closest("[data-own]"), rd = e.target.closest("[data-read]"), st = e.target.closest("#f-score [data-n]");
      if (own) { $$("[data-own]", f).forEach((x) => { x.classList.toggle("on", x === own); x.setAttribute("aria-pressed", x === own); }); const bor = own.dataset.own === "borrow"; $("#home-fields").hidden = bor; $("#borrow-fields").hidden = !bor; $("#plan-wrap").hidden = bor; }
      if (rd) $$("[data-read]", f).forEach((x) => { x.classList.toggle("on", x === rd); x.setAttribute("aria-pressed", x === rd); });
      if (st) { const n = +st.dataset.n; $("#f-score").dataset.v = n; $$("#f-score [data-n]").forEach((x) => { const m = +x.dataset.n; if (m) { x.classList.toggle("on", m <= n); x.setAttribute("aria-checked", m === n); x.classList.remove("pop"); if (m && m <= n) { void x.offsetWidth; x.style.setProperty("--i", m); x.classList.add("pop"); } } }); }
    });
    ["f-name", "f-nameTh"].forEach((id) => $("#" + id).addEventListener("input", () => ($("#f-err").textContent = "")));
    $("#f-name").setAttribute("aria-describedby", "f-err");
    f.addEventListener("submit", (e) => { e.preventDefault(); saveBook(b); });
  }

  function formValues(b) {
    const g = (id) => { const el = $("#" + id); return el ? el.value.trim() : ""; };
    const borrowed = $('[data-own="borrow"]').classList.contains("on");
    let location;
    if (borrowed) location = g("f-from");
    else {
      let cab = $("#f-cab").value; if (cab === "__new") cab = g("f-newcab");
      const shelf = g("f-shelf"), lent = g("f-lent"), other = g("f-other");
      location = cab ? composeLocation(cab, shelf, lent) : composeLocation(other, "", lent);
      // keep her original wording when nothing about the place changed
      if (b && !b.borrowed && b.loc.cabinet === (cab || b.loc.cabinet) && (b.loc.shelf || "") === shelf && (b.loc.lentTo || "") === lent && (!other || other === b.rawLoc)) location = b.rawLoc;
    }
    const score = +$("#f-score").dataset.v;
    const sell = borrowed ? ($("#f-returned").checked ? "return" : "N") : g("f-sell") || "N";
    return {
      name: g("f-name"), nameTh: g("f-nameTh"), author: g("f-author"), authorTh: g("f-authorTh"), translator: g("f-translator"),
      publisher: g("f-publisher"), series: g("f-series"), cover: g("f-cover"), buy: g("f-buy") || "-",
      own: borrowed ? "Borrow" : "Own", sell, read: $('[data-read="y"]').classList.contains("on") ? "Y" : "N",
      score: score ? String(score) : "", location, review: g("f-review"),
    };
  }

  async function saveBook(b) {
    const vals = formValues(b);
    if (!vals.name && !vals.nameTh) { $("#f-err").textContent = "Give the book a title in English or Thai first."; $("#f-name").focus(); return; }
    if (!b && $("#f-cab").value === "__new" && !$("#f-newcab").value.trim()) { $("#f-err").textContent = "Name the new bookcase, or pick one."; return; }
    const btn = $("#book-form .save"); btn.disabled = true; btn.textContent = "Saving…";
    try {
      const tk = DEMO ? null : await getToken();
      if (b) await updateRow(tk, b, vals); else await appendRow(tk, vals);
      closePanel();
      toast(DEMO ? "Saved in this preview only" : b ? "Saved to her sheet" : "Added to her sheet");
    } catch (e) {
      btn.disabled = false; btn.textContent = "Save";
      $("#f-err").textContent = e.message || "Couldn't save. Try again.";
    }
  }

  // ---------- sheet writes ----------
  async function api(tk, path, opts = {}) {
    const res = await fetch(apiBase() + path, { ...opts, headers: { Authorization: "Bearer " + tk, "Content-Type": "application/json" } });
    if (res.status === 401) { token = null; throw new Error("Your sign-in ran out. Tap Save again."); }
    if (!res.ok) throw new Error(res.status === 403 ? "This Google account can't edit the book list." : "Google said no (" + res.status + "). Try again.");
    return res.json();
  }
  function ensureReviewCol() {
    if (C.review >= 0) return null;
    const i = Math.max(HEAD.length, (C.location >= 0 ? C.location : 14) + 1);
    C.review = i; HEAD[i] = "review"; ROWS[0][i] = "Review";
    return { range: `${q(TAB)}!${colLetter(i)}1`, values: [["Review"]] };
  }
  async function updateRow(tk, b, vals) {
    const data = [];
    const keys = Object.keys(vals);
    if (vals.review && vals.review !== clean(b.r[C.review])) { const h = ensureReviewCol(); if (h) data.push(h); }
    for (const k of keys) {
      if (C[k] == null || C[k] < 0) continue;
      const before = raw(b.r[C[k]]).trim(), after = vals[k];
      const same = before === after || clean(before) === clean(after) || (["sell", "read", "own"].includes(k) && clean(before).toLowerCase() === after.toLowerCase()) || (k === "sell" && !clean(before) && after === "N");
      if (!same) data.push({ range: `${q(TAB)}!${colLetter(C[k])}${b.row}`, values: [[after]] });
    }
    if (!data.length) return;
    if (!DEMO) {
      // make sure the row still holds the same book before writing
      const chk = await api(tk, `/values/${encodeURIComponent(`${q(TAB)}!A${b.row}:${colLetter(Math.max(C.name, C.nameTh, C.no))}${b.row}`)}`);
      const r = (chk.values || [[]])[0];
      if (clean(r[C.name]) !== clean(b.r[C.name]) || clean(r[C.nameTh]) !== clean(b.r[C.nameTh])) { await reload(tk); throw new Error("The sheet changed since it was loaded. I've reloaded it, so try the edit again."); }
      await api(tk, "/values:batchUpdate", { method: "POST", body: JSON.stringify({ valueInputOption: "USER_ENTERED", data }) });
      await reload(tk);
    } else {
      for (const d of data) { const m = d.range.match(/!([A-Z]+)(\d+)$/); const col = [...m[1]].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1; const row = +m[2] - 1; ROWS[row] = ROWS[row] || []; ROWS[row][col] = d.values[0][0]; }
      refreshFromRows();
    }
  }
  async function appendRow(tk, vals) {
    const head = vals.review && C.review < 0 ? ensureReviewCol() : null;
    const width = Math.max(...Object.values(C).filter((i) => i >= 0)) + 1;
    const nums = BOOKS.map((b) => parseInt(b.no, 10)).filter((n) => !isNaN(n));
    const row = new Array(width).fill("");
    const set = (k, v) => { if (C[k] >= 0) row[C[k]] = v; };
    set("no", String((nums.length ? Math.max(...nums) : 0) + 1));
    for (const k of Object.keys(vals)) set(k, vals[k]);
    if (DEMO) { ROWS.push(row); refreshFromRows(); return; }
    if (head) await api(tk, "/values:batchUpdate", { method: "POST", body: JSON.stringify({ valueInputOption: "USER_ENTERED", data: [head] }) });
    await api(tk, `/values/${encodeURIComponent(q(TAB) + "!A1")}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`, { method: "POST", body: JSON.stringify({ values: [row] }) });
    await reload(tk);
  }
  async function addShelf(cab, shelf) {
    if (DEMO) { EXTRA_SHELVES.push([cab, shelf]); render(); toast("Saved in this preview only"); return; }
    const tk = await getToken();
    const meta = await api(tk, "?fields=sheets.properties.title");
    if (!meta.sheets.some((s) => s.properties.title === SHELF_TAB)) {
      await api(tk, ":batchUpdate", { method: "POST", body: JSON.stringify({ requests: [{ addSheet: { properties: { title: SHELF_TAB } } }] }) });
      await api(tk, `/values/${encodeURIComponent(q(SHELF_TAB) + "!A1:B1")}?valueInputOption=RAW`, { method: "PUT", body: JSON.stringify({ values: [["Bookcase", "Shelf"]] }) });
    }
    await api(tk, `/values/${encodeURIComponent(q(SHELF_TAB) + "!A1")}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`, { method: "POST", body: JSON.stringify({ values: [[cab, shelf]] }) });
    await reload(tk);
    toast("Added to her sheet");
  }
  function shelfPrompt(cab) {
    openPanel(`<form id="shelf-form" novalidate><div class="bar"><button class="back" data-close type="button">Cancel</button><button class="save" type="submit">Save</button></div>` +
      `<h2 class="f-title">${cab ? "Add a shelf" : "Add a bookcase"}</h2>` +
      (cab ? `<p class="k th">${esc(cab)}</p>` : `<label class="fld"><span class="k">Bookcase name</span><input id="s-cab" class="th" autocomplete="off" placeholder="เช่น ตู้ห้องนอน" aria-describedby="s-err"></label>`) +
      `<label class="fld"><span class="k">${cab ? "Shelf name" : "First shelf (optional)"}</span><input id="s-shelf" class="th" autocomplete="off" placeholder="เช่น บนสุด แถวนอก" aria-describedby="s-err"></label><p class="err" id="s-err" aria-live="polite"></p></form>`, "shelf");
    $("#shelf-form").addEventListener("input", () => ($("#s-err").textContent = ""));
    $("#shelf-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = cab || $("#s-cab").value.trim(), shelf = $("#s-shelf").value.trim();
      if (!name) { $("#s-err").textContent = "Give the bookcase a name first."; return; }
      if (cab && !shelf) { $("#s-err").textContent = "Give the shelf a name first."; return; }
      try { await addShelf(name, shelf); closePanel(); const h = "case/" + encodeURIComponent("cab:" + name.replace(/ตูู้/g, "ตู้")); setTimeout(() => (location.hash = h), 120); }
      catch (err) { $("#s-err").textContent = err.message; }
    });
  }

  // ---------- data ----------
  function refreshFromRows(when) {
    toBooks(); render();
    $("#gate").hidden = true;
    $("#refresh").hidden = DEMO || !clientId(); $("#forget").hidden = DEMO;
    if (when) { const d = new Date(when); $("#updated").textContent = "Updated " + d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) + " " + d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) + " ·"; }
  }
  function loadCache() { try { const c = JSON.parse(localStorage.getItem(CACHE_KEY)); return c && c.rows ? c : null; } catch { return null; } }
  async function reload(tk) {
    const data = await api(tk, `/values/${encodeURIComponent(q(TAB) + "!A1:Z5000")}?valueRenderOption=FORMATTED_VALUE`);
    ROWS = data.values || [];
    try { const s = await api(tk, `/values/${encodeURIComponent(q(SHELF_TAB) + "!A2:B500")}`); EXTRA_SHELVES = s.values || []; } catch { EXTRA_SHELVES = []; }
    const when = Date.now();
    try { localStorage.setItem(CACHE_KEY, JSON.stringify({ rows: ROWS, extra: EXTRA_SHELVES, when })); } catch {}
    refreshFromRows(when);
  }

  function initAuth() {
    if (tokenClient || !clientId() || !window.google || !google.accounts || !google.accounts.oauth2) return;
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: clientId(), scope: SCOPE,
      callback: (resp) => {
        const waiting = pendingToken; pendingToken = [];
        if (resp.error) { waiting.forEach((w) => w.reject(new Error("Sign-in didn't finish. Try again."))); return; }
        token = resp.access_token; tokenExp = Date.now() + (resp.expires_in - 60) * 1000;
        waiting.forEach((w) => w.resolve(token));
      },
      error_callback: () => { const w = pendingToken; pendingToken = []; w.forEach((x) => x.reject(new Error("Sign-in was closed. Try again."))); },
    });
  }
  // Call straight from a tap, so Google's window is allowed to open.
  function getToken() {
    if (token && Date.now() < tokenExp) return Promise.resolve(token);
    if (!clientId() || !sheetId()) return Promise.reject(new Error("The app isn't set up yet."));
    initAuth();
    if (!tokenClient) return Promise.reject(new Error("Google sign-in is still loading. Try again in a moment."));
    return new Promise((resolve, reject) => { pendingToken.push({ resolve, reject }); tokenClient.requestAccessToken({ prompt: loadCache() ? "" : "consent" }); });
  }
  async function signInAndLoad() {
    try { const tk = getToken(); $("#updated").textContent = "Reading her shelves…"; await reload(await tk); }
    catch (e) { if (!$("#gate").hidden) $("#gate-err").textContent = e.message; else $("#updated").textContent = e.message + " ·"; }
  }

  // ---------- one-time setup on the device ----------
  function showSetup() {
    $("#gate").hidden = false;
    $("#gate-text").textContent = "One-time setup on this phone. Paste the link to the book list sheet and the Google sign-in Client ID.";
    const card = $(".gate-card");
    if (!$("#setup-form")) {
      card.insertAdjacentHTML("beforeend",
        `<form id="setup-form" novalidate class="setup"><label class="fld"><span class="k">Book list sheet link</span><input id="su-sheet" autocomplete="off" inputmode="url" aria-describedby="su-err"></label>` +
        `<label class="fld"><span class="k">Google Client ID</span><input id="su-client" autocomplete="off" aria-describedby="su-err"></label>` +
        `<p class="gate-err" id="su-err" aria-live="polite"></p><button class="btn" type="submit">Save</button></form>`);
      $("#su-sheet").value = sheetId(); $("#su-client").value = clientId();
      $("#setup-form").addEventListener("input", () => ($("#su-err").textContent = ""));
      $("#setup-form").addEventListener("submit", (e) => {
        e.preventDefault();
        const sv = $("#su-sheet").value.trim(), cv = $("#su-client").value.trim();
        const m = sv.match(/\/d\/([A-Za-z0-9_-]{20,})/) || sv.match(/^([A-Za-z0-9_-]{20,})$/);
        if (!m) { $("#su-err").textContent = "Paste the sheet's link from the Share button."; return; }
        if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(cv)) { $("#su-err").textContent = "The Client ID ends in .apps.googleusercontent.com."; return; }
        SETUP.sheetId = m[1]; SETUP.clientId = cv;
        try { localStorage.setItem(SETUP_KEY, JSON.stringify(SETUP)); } catch {}
        tokenClient = null; initAuth();
        $("#setup-form").remove(); $("#signin").hidden = false;
        $("#gate-text").textContent = "All set. Sign in once with your Google account to open your book list.";
      });
    }
    $("#signin").hidden = true;
  }
  function forgetDevice() {
    try { localStorage.removeItem(SETUP_KEY); localStorage.removeItem(CACHE_KEY); } catch {}
    if (token && window.google && google.accounts && google.accounts.oauth2) google.accounts.oauth2.revoke(token, () => {});
    location.reload();
  }

  // ---------- covers, found on Google Books ----------
  const COVER_KEY = "shelf.covers.v2";
  let COVERS = (() => { try { return JSON.parse(localStorage.getItem(COVER_KEY)) || {}; } catch { return {}; } })();
  const coverKey = (b) => [b.name, b.nameTh, b.authorLabel].join("|");
  const cleanT = (t) => (t || "").replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  async function googleCover(q) {
    const url = "https://www.googleapis.com/books/v1/volumes?maxResults=5&printType=books&fields=items(volumeInfo(title,imageLinks))&q=" + encodeURIComponent(q);
    const res = await fetch(url);
    if (!res.ok) throw new Error("books " + res.status);
    const d = await res.json();
    const hit = (d.items || []).find((i) => i.volumeInfo && i.volumeInfo.imageLinks && (i.volumeInfo.imageLinks.thumbnail || i.volumeInfo.imageLinks.smallThumbnail));
    if (!hit) return "";
    const l = hit.volumeInfo.imageLinks;
    return (l.thumbnail || l.smallThumbnail).replace(/^http:/, "https:").replace("&edge=curl", "");
  }
  async function openLibraryCover(title, author) {
    const url = "https://openlibrary.org/search.json?limit=5&fields=cover_i&title=" + encodeURIComponent(title) + (author ? "&author=" + encodeURIComponent(author) : "");
    const res = await fetch(url);
    if (!res.ok) throw new Error("openlibrary " + res.status);
    const d = await res.json();
    const hit = (d.docs || []).find((x) => x.cover_i);
    return hit ? `https://covers.openlibrary.org/b/id/${hit.cover_i}-M.jpg` : "";
  }
  async function findCover(b) {
    const k = coverKey(b);
    if (k in COVERS) return COVERS[k];
    // Google Books first (best for Thai editions), then Open Library; a failed lookup is tried again next time
    const tries = [];
    if (b.nameTh) tries.push(() => googleCover(`intitle:${cleanT(b.nameTh)}${b.authorTh ? " inauthor:" + b.authorTh : ""}`));
    if (b.name) tries.push(() => googleCover(`intitle:${cleanT(b.name)}${b.author ? " inauthor:" + b.author : ""}`));
    if (b.name) tries.push(() => openLibraryCover(cleanT(b.name), b.author));
    if (b.nameTh) tries.push(() => openLibraryCover(cleanT(b.nameTh), ""));
    let url = "", failed = false;
    for (const t of tries) {
      try { url = await t(); } catch { failed = true; continue; }
      if (url) break;
    }
    if (url || !failed) { COVERS[k] = url; try { localStorage.setItem(COVER_KEY, JSON.stringify(COVERS)); } catch {} }
    return url;
  }
  async function showCover(b) {
    if (DEMO) return;
    const url = await findCover(b);
    const spot = $("#panel-body .c-head > .spine");
    if (!url || !spot || panelMode !== "book" || $("#panel-body").dataset.book !== String(b.id)) return;
    const img = new Image();
    img.className = "c-cover"; img.alt = ""; img.referrerPolicy = "no-referrer";
    img.onload = () => { if (spot.isConnected) spot.replaceWith(img); };
    img.src = url;
  }

  // ---------- light / dark ----------
  const SUN = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  const MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';
  const isDark = () => { const t = document.documentElement.dataset.theme; return t ? t === "dark" : !!(window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches); };
  function drawTheme() {
    const d = isDark(), b = $("#theme");
    b.innerHTML = d ? SUN : MOON;
    b.setAttribute("aria-label", d ? "Switch to light mode" : "Switch to dark mode");
    $$('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", d ? "#1c1815" : "#f6f1e7"));
  }
  function toggleTheme() {
    const next = isDark() ? "light" : "dark";
    const go = () => { document.documentElement.dataset.theme = next; try { localStorage.setItem("shelf.theme", next); } catch {} drawTheme(); };
    if (document.startViewTransition && !REDUCED()) document.startViewTransition(go); else go();
  }

  // ---------- wiring ----------
  function wire() {
    if (CFG.TITLE_EN) $("#title-en").textContent = CFG.TITLE_EN;
    if (CFG.TITLE_TH) $("#title-th").textContent = CFG.TITLE_TH;
    $("#q").addEventListener("input", render);
    window.addEventListener("hashchange", () => {
      caseFilter = "all"; if (!$("#sheet").hidden) closePanel(true); $("#q").value = "";
      const go = () => { render(); scrollTo(0, 0); };
      if (document.startViewTransition && !REDUCED()) document.startViewTransition(go); else go();
    });
    window.addEventListener("popstate", () => closePanel(true));
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") closePanel(); });
    document.addEventListener("click", (e) => {
      const t = e.target;
      const sp = t.closest("button.spine, button.row");
      if (sp) {
        const id = Number(sp.dataset.id);
        if (sp.classList.contains("spine") && !sp.closest(".panel") && !REDUCED()) { sp.classList.add("pull"); setTimeout(() => { sp.classList.remove("pull"); showBook(id); }, 220); }
        else showBook(id);
        return;
      }
      if (t.closest("#edit-book")) { bookForm(BOOKS.find((x) => x.id === Number(t.closest("#edit-book").dataset.id))); return; }
      if (t.closest("[data-close]")) { closePanel(); return; }
      const cf = t.closest("[data-cf]"); if (cf) { caseFilter = cf.dataset.cf; render(); return; }
      const cv = t.closest("[data-cv]"); if (cv) {
        if (cv.dataset.cv === caseView) return;
        caseView = cv.dataset.cv; try { localStorage.setItem(VIEW_KEY, caseView); } catch {}
        // slide the pill first, then swap the books in
        const sw = cv.closest(".vsw");
        sw.classList.toggle("is-list", caseView === "list");
        $$(".vsw-b", sw).forEach((b) => { const on = b.dataset.cv === caseView; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
        setTimeout(render, REDUCED() ? 0 : 230); return;
      }
      const hf = t.closest("[data-hf]"); if (hf) { homeFilter = hf.dataset.hf; render(); return; }
      if (t.closest("#theme")) { toggleTheme(); return; }
      if (t.closest("#add-case")) { shelfPrompt(""); return; }
      const as = t.closest("#add-shelf"); if (as) { shelfPrompt(as.dataset.cab); return; }
      if (t.closest("#add-book")) { if (ROWS.length) bookForm(null); return; }
      const tab = t.closest('.tabbar a[data-tab="home"]'); if (tab && !location.hash) { $("#q").value = ""; render(); }
    });
    $("#signin").addEventListener("click", signInAndLoad);
    $("#refresh").addEventListener("click", signInAndLoad);
    $("#forget").addEventListener("click", () => { if ($("#forget").dataset.sure) forgetDevice(); else { $("#forget").dataset.sure = "1"; $("#forget").textContent = "Tap again to sign out"; setTimeout(() => { delete $("#forget").dataset.sure; $("#forget").textContent = "Sign out"; }, 4000); } });
  }

  function start() {
    wire(); drawTheme();
    if (DEMO) { ROWS = window.DEMO_ROWS.map((r) => r.slice()); refreshFromRows(); $("#updated").textContent = "Preview with some of her books · changes here aren't saved"; return; }
    const cache = loadCache();
    if (cache) { ROWS = cache.rows; EXTRA_SHELVES = cache.extra || []; refreshFromRows(cache.when); }
    else {
      $("#gate").hidden = false;
      if (!clientId() || !sheetId()) showSetup();
    }
    window.__gsiReady = initAuth; initAuth();
    if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch(() => {});
  }
  start();
})();
