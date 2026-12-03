// dev-reminders: the book (book.html, built by Asciidoctor from book/) browsed like a terminal.
// Chapters (== sections) are directories, notes (=== sections) are files; a note with many subsections
// is a directory of its own. Commands: help, ls, cd, pwd, tree, cat, grep, quiz, answer, history, clear, theme, book.
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const out = $("#out"), cmd = $("#cmd"), treeEl = $("#tree");
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const root = { name: "notes", dir: true, kids: [], parent: null, path: "~/notes" };
  const byId = new Map();     // note id -> node
  const owner = new Map();    // any element id inside a note -> node
  const files = [];           // every file node, in book order
  const hist = [];
  let pending = null, hIdx = 0, cwd = root, current = null, quizQ = null, questions = [], updated = "";

  // ---------- output helpers ----------
  function line(html, cls = "") {
    const d = document.createElement("div");
    d.className = "ln " + cls;
    d.innerHTML = html;
    out.appendChild(d);
    return d;
  }
  function echo(text) { line(`<span class="arrow">➜</span> <span class="cwd">${esc(cwd.path)}</span> ${esc(text)}`, "echo"); }
  function scrollEnd() { out.scrollTop = out.scrollHeight; }
  const fileLink = (n, label) => `<span class="link" data-open="${esc(n.id)}">${esc(label || n.name)}</span>`;
  const dirLink = (n, label) => `<span class="link c-yellow" data-cd="${esc(n.path)}">${esc(label || n.name + "/")}</span>`;

  // ---------- build the tree from book.html ----------
  const titleOf = (h) => (h ? h.textContent.trim() : "");
  const slugTitle = (t) => t.replace(/^[\dA-Z]+(\.\d+)*\.\s*/, "");
  function addFile(parent, el, id, title, name) {
    if (!name && parent.id && id.startsWith(parent.id + "-")) name = id.slice(parent.id.length + 1) + ".adoc";
    const n = { name: name || id + ".adoc", id, title, el, parent, dir: false, path: parent.path + "/" + (name || id + ".adoc") };
    parent.kids.push(n); byId.set(id, n); files.push(n);
    el.querySelectorAll("[id]").forEach((x) => owner.set(x.id, n));
    const c = el.cloneNode(true);
    c.querySelectorAll("p,li,tr,td,th,pre,h2,h3,h4,h5,div.title,br").forEach((x) => x.append("\n"));
    n.lines = c.textContent.split("\n").map((t) => t.trim()).filter(Boolean);
    owner.set(id, n);
    return n;
  }
  function addDir(parent, id, title) {
    const n = { name: id, id, title, dir: true, kids: [], parent, path: parent.path + "/" + id };
    parent.kids.push(n);
    return n;
  }
  // The real file of every note: follow include:: from book/book.adoc (the site serves the .adoc sources too)
  // and remember which file starts with which section anchor.
  const norm = (p) => p.split("/").reduce((a, s) => (s === "..") ? a.slice(0, -1) : (s === "." || !s) ? a : [...a, s], []).join("/");
  async function sourceMap() {
    const map = new Map(), seen = new Set(), attrs = {};
    async function walk(path) {
      if (seen.has(path) || seen.size > 500) return;
      seen.add(path);
      const r = await fetch("book/" + path);
      if (!r.ok) return;
      const txt = await r.text();
      for (const m of txt.matchAll(/(?:^|\[):([\w-]+):[ \t]*([^\]\n]*)/gm)) if (!(m[1] in attrs)) attrs[m[1]] = m[2].trim();
      const lines = txt.split("\n"), hi = lines.findIndex((l) => /^={1,6} /.test(l));
      for (let j = hi - 1; hi > 0 && j >= Math.max(0, hi - 3); j--) {
        const a = lines[j].match(/^\[(?:#|\[)([\w-]+)/);
        if (a) { map.set(a[1], path); break; }
      }
      const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
      const incs = [...txt.matchAll(/^include::([^\[]+\.adoc)\[/gm)].map((m) => m[1].replace(/\{([\w-]+)\}/g, (_, k) => attrs[k] ?? ""));
      await Promise.all(incs.map((inc) => walk(norm(dir ? dir + "/" + inc : inc))));
    }
    await walk("book.adoc");
    return map;
  }
  const headingOf = (s) => s.querySelector(":scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6");
  function buildFromSources(doc, map) {
    const isNote = (s) => { const h = headingOf(s); return h && map.has(h.id) && map.get(h.id).startsWith("source/"); };
    const sects = [...doc.querySelectorAll("#content .sect1, #content .sect2, #content .sect3, #content .sect4, #content .sect5")].filter(isNote);
    const base = (map.get(headingOf(sects[0]).id).match(/^source\/[^/]+\//) || [""])[0];
    root.title = base;
    for (const s of sects) {
      const h = headingOf(s), parts = map.get(h.id).slice(base.length).split("/"), name = parts.pop();
      let d = root;
      for (const seg of parts) d = d.kids.find((k) => k.dir && k.name === seg) || addDir(d, seg, seg);
      const el = s.cloneNode(true);
      el.querySelectorAll(".sect2, .sect3, .sect4, .sect5").forEach((x) => { if (isNote(x)) x.remove(); });
      addFile(d, el, h.id, slugTitle(titleOf(h)), name);
    }
  }
  function build(doc, map) {
    if (map && map.size > 2) buildFromSources(doc, map); else buildById(doc);
    finish(doc);
  }
  function buildById(doc) {
    doc.querySelectorAll("#content .sect1").forEach((s1) => {
      const h2 = s1.querySelector(":scope > h2");
      const id = h2.id, title = slugTitle(titleOf(h2));
      const s2s = s1.querySelectorAll(":scope > .sectionbody > .sect2");
      if (!s2s.length) { addFile(root, s1, id, title, id.toLowerCase() + ".adoc"); return; }
      const d = addDir(root, id, title);
      byId.set(id, d);
      s2s.forEach((s2) => {
        const h3 = s2.querySelector(":scope > h3");
        const s3s = s2.querySelectorAll(":scope > .sect3");
        if (s3s.length >= 3) {
          const sub = addDir(d, h3.id, slugTitle(titleOf(h3)));
          const intro = s2.cloneNode(true);
          intro.querySelectorAll(":scope > .sect3").forEach((x) => x.remove());
          addFile(sub, intro, h3.id, slugTitle(titleOf(h3)), "README.adoc");
          byId.set(h3.id, sub.kids[0]);
          s3s.forEach((s3) => { const h4 = s3.querySelector(":scope > h4"); addFile(sub, s3, h4.id, slugTitle(titleOf(h4))); });
        } else addFile(d, s2, h3.id, slugTitle(titleOf(h3)));
      });
    });
  }
  function finish(doc) {
    // questions with an answer link become the quiz
    const qNode = files.find((f) => /question/i.test(f.id));
    if (qNode) qNode.el.querySelectorAll("li").forEach((li) => {
      const a = li.querySelector('a[href^="#"]');
      if (a) questions.push({ q: li.textContent.replace(a.textContent, "").trim().replace(/\s+/g, " "), target: a.getAttribute("href").slice(1) });
    });
    const ft = doc.querySelector("#footer-text");
    const m = ft && ft.textContent.match(/(\d{4}-\d{2}-\d{2})/);
    updated = m ? m[1] : "";
    $("#stat").textContent = `${files.length} notes · ${questions.length} questions${updated ? " · " + updated : ""}`;
    renderTree();
  }

  // ---------- side tree ----------
  function renderTree() {
    const walk = (n, depth) => n.kids.map((k) => {
      const pad = 14 + depth * 14;
      if (k.dir) return `<button class="node dir" style="padding-left:${pad}px" data-toggle="${esc(k.path)}" title="${esc(k.title)}">${k.kids.length > 8 ? "▸" : "▾"} ${esc(k.name)}/</button><div class="kids${k.kids.length > 8 ? " closed" : ""}" data-kids="${esc(k.path)}">${walk(k, depth + 1)}</div>`;
      return `<button class="node" style="padding-left:${pad}px" data-open="${esc(k.id)}" title="${esc(k.title)}">${esc(k.name)}</button>`;
    }).join("");
    treeEl.innerHTML = `<div class="tree-list"><button class="node root" data-cd="~/notes">~/notes</button>${walk(root, 0)}</div>
      <div class="tree-foot">
        <a href="book.html" title="The whole book as one page, with pictures">book.html</a><a href="https://github.com/kovteba/developer-reminders">github</a>
        <button class="gear" id="gear" aria-label="Settings" aria-expanded="false" aria-controls="settings" title="Settings">⚙</button>
        <div class="settings" id="settings" hidden>
          <div class="h">SETTINGS</div>
          <label><input type="checkbox" id="set-images"> Картинки в нотатках</label>
          <label><input type="checkbox" id="set-light"> Світла тема</label>
        </div>
      </div>`;
    syncSettings();
  }
  // ---------- settings (bottom left): pictures are off by default; book.html always has them ----------
  function setImages(on) {
    document.documentElement.classList.toggle("no-images", !on);
    try { localStorage.setItem("dr-images", on ? "on" : "off"); } catch (e) {}
    syncSettings();
  }
  function setTheme(t) {
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem("dr-theme", t); } catch (e) {}
    syncSettings();
  }
  function syncSettings() {
    const im = $("#set-images"), lt = $("#set-light");
    if (im) im.checked = !document.documentElement.classList.contains("no-images");
    if (lt) lt.checked = document.documentElement.dataset.theme === "light";
  }
  treeEl.addEventListener("change", (e) => {
    if (e.target.id === "set-images") setImages(e.target.checked);
    if (e.target.id === "set-light") setTheme(e.target.checked ? "light" : "dark");
  });
  function toggleSettings(open) {
    const p = $("#settings"), g = $("#gear");
    if (!p) return;
    const o = open ?? p.hidden;
    p.hidden = !o; g.setAttribute("aria-expanded", String(o));
  }
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") toggleSettings(false); });

  function markTree() {
    treeEl.querySelectorAll(".node[data-open]").forEach((b) => b.classList.toggle("on", current && b.dataset.open === current.id));
    const on = treeEl.querySelector(".node.on");
    for (let k = on && on.parentElement; k && k !== treeEl; k = k.parentElement) if (k.classList.contains("kids") && k.classList.contains("closed")) {
      k.classList.remove("closed"); const t = k.previousElementSibling; if (t) t.textContent = "▾ " + t.textContent.slice(2);
    }
    if (on) on.scrollIntoView({ block: "nearest" });
  }

  // ---------- paths ----------
  function resolve(arg) {
    if (!arg || arg === "~" || arg === "~/notes" || arg === "/") return root;
    let n = arg.startsWith("~/notes") ? root : arg.startsWith("/") ? root : cwd;
    const parts = arg.replace(/^~\/notes\/?/, "").replace(/^\//, "").split("/").filter(Boolean);
    for (const p of parts) {
      if (p === ".") continue;
      if (p === "..") { n = n.parent || root; continue; }
      if (!n.dir) return null;
      const next = n.kids.find((k) => k.name === p || k.name === p + "/" || k.id === p || k.name === p + ".adoc");
      if (!next) return null;
      n = next;
    }
    return n;
  }
  function find(arg) {
    const r = resolve(arg);
    if (r) return r;
    const key = arg.replace(/\.adoc$/, "").split("/").pop().toLowerCase();
    return byId.get(key) || files.find((f) => f.id.toLowerCase() === key) || files.find((f) => f.title.toLowerCase() === key)
      || files.find((f) => f.id.toLowerCase().includes(key)) || null;
  }
  function setCwd(n) {
    cwd = n;
    $("#ps-cwd").textContent = n.path; $("#bar-cwd").textContent = n.path;
  }

  // ---------- commands ----------
  const C = {
    help() {
      line(`<span class="c-green">dev-reminders</span> — нотатки Java-розробника як термінал.

  <span class="c-yellow">ls</span> [dir]       що всередині (клікабельно)
  <span class="c-yellow">cd</span> &lt;dir&gt;       перейти в розділ · <span class="c-yellow">cd ..</span> назад
  <span class="c-yellow">cat</span> &lt;file&gt;     відкрити нотатку (працює й за назвою: <span class="link" data-run="cat cap-theory">cat cap-theory</span>)
  <span class="c-yellow">tree</span>           усі нотатки
  <span class="c-yellow">grep</span> &lt;слово&gt;   пошук по всіх нотатках (<span class="link" data-run="grep кворум">grep кворум</span>)
  <span class="c-yellow">quiz</span>           питання зі співбесіди · <span class="c-yellow">answer</span> — відповідь
  <span class="c-yellow">next</span> / <span class="c-yellow">prev</span>    наступна / попередня нотатка
  <span class="c-yellow">images</span> [on|off] картинки в нотатках (за замовчуванням вимкнені; ⚙ внизу зліва)
  <span class="c-yellow">history</span>  <span class="c-yellow">clear</span>  <span class="c-yellow">theme</span> [light|dark]  <span class="c-yellow">book</span>  <span class="c-yellow">whoami</span>

<span class="c-muted">Tab — доповнення, ↑ ↓ — історія. Кліки по файлах теж працюють.</span>`);
    },
    ls(args) {
      const n = args[0] ? find(args[0]) : cwd;
      if (!n) return line(`<span class="c-red">ls: ${esc(args[0])}: No such file or directory</span>`);
      if (!n.dir) return line(fileLink(n));
      line(`<div class="grid">${n.kids.map((k) => `<div>${k.dir ? dirLink(k) : fileLink(k)} <span class="c-muted">${esc(k.title)}</span></div>`).join("")}</div>`);
    },
    cd(args) {
      const n = args[0] ? (resolve(args[0]) || find(args[0])) : root;
      if (!n) return line(`<span class="c-red">cd: no such file or directory: ${esc(args[0])}</span>`);
      if (!n.dir) return line(`<span class="c-red">cd: not a directory: ${esc(args[0])}</span> <span class="c-muted">(try</span> <span class="link" data-run="cat ${esc(n.id)}">cat ${esc(n.name)}</span><span class="c-muted">)</span>`);
      setCwd(n); C.ls([]);
    },
    pwd() { line(esc(cwd.path)); },
    tree() {
      const rows = [];
      const walk = (n, pre) => n.kids.forEach((k, i) => {
        const last = i === n.kids.length - 1;
        rows.push(`<span class="c-muted">${pre}${last ? "└── " : "├── "}</span>${k.dir ? dirLink(k) : fileLink(k)}`);
        if (k.dir) walk(k, pre + (last ? "    " : "│   "));
      });
      rows.push(`<span class="c-yellow">~/notes</span>`); walk(root, "");
      const dirs = rows.filter((r) => r.includes("data-cd")).length - 1;
      line(rows.join("\n") + `\n\n<span class="c-muted">${dirs} directories, ${files.length} files</span>`);
    },
    cat(args) {
      if (!args[0]) return line(`<span class="c-red">cat: missing file</span> <span class="c-muted">(try</span> <span class="link" data-run="ls">ls</span><span class="c-muted">)</span>`);
      const n = find(args.join(" "));
      if (!n) return line(`<span class="c-red">cat: ${esc(args[0])}: No such file or directory</span>`);
      if (n.dir) { const readme = n.kids.find((k) => k.name === "README.adoc"); return readme ? show(readme) : C.ls([n.path]); }
      show(n);
    },
    grep(args) {
      const q = args.join(" ").trim();
      if (!q) return line(`<span class="c-red">usage: grep &lt;word&gt;</span>`);
      const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      const hits = [];
      for (const f of files) {
        f.lines.forEach((l, i) => { if (rx.test(l) && hits.length < 40) hits.push({ f, i: i + 1, l: l.trim() }); });
      }
      if (!hits.length) return line(`<span class="c-muted">grep: nothing for "${esc(q)}"</span>`);
      line(hits.map((h) => {
        const m = h.l.match(rx), at = m.index, from = Math.max(0, at - 50);
        const snip = (from ? "…" : "") + esc(h.l.slice(from, at)) + `<mark>${esc(m[0])}</mark>` + esc(h.l.slice(at + m[0].length, at + m[0].length + 70)) + (h.l.length > at + 70 ? "…" : "");
        return `${fileLink(h.f, h.f.path.replace("~/notes/", ""))}<span class="c-muted">:</span><span class="c-green">${h.i}</span><span class="c-muted">:</span> ${snip}`;
      }).join("\n") + (hits.length === 40 ? `\n<span class="c-muted">… first 40 matches</span>` : ""));
    },
    quiz() {
      if (!questions.length) return line(`<span class="c-muted">no questions yet</span>`);
      quizQ = questions[Math.floor(Math.random() * questions.length)];
      line(`<span class="c-yellow">?</span> ${esc(quizQ.q)}\n<span class="c-muted">подумайте, потім</span> <span class="link" data-run="answer">answer</span> <span class="c-muted">·</span> <span class="link" data-run="quiz">quiz</span> <span class="c-muted">— інше питання</span>`);
    },
    answer() {
      if (!quizQ) return line(`<span class="c-muted">спершу</span> <span class="link" data-run="quiz">quiz</span>`);
      goto(quizQ.target);
    },
    next() { step(1); }, prev() { step(-1); },
    history() { line(hist.map((h, i) => `<span class="c-muted">${String(i + 1).padStart(4)}</span>  <span class="link" data-run="${esc(h)}">${esc(h)}</span>`).join("\n") || '<span class="c-muted">empty</span>'); },
    clear() { out.innerHTML = ""; },
    theme(args) {
      const cur = document.documentElement.dataset.theme || "dark";
      const t = args[0] === "light" || args[0] === "dark" ? args[0] : cur === "dark" ? "light" : "dark";
      setTheme(t);
      line(`<span class="c-muted">theme: ${t}</span>`);
    },
    images(args) {
      const on = args[0] === "on" ? true : args[0] === "off" ? false : document.documentElement.classList.contains("no-images");
      setImages(on);
      line(`<span class="c-muted">images: ${on ? "on" : "off"}</span>${on ? "" : ' <span class="c-muted">(the plain</span> <a href="book.html">book.html</a> <span class="c-muted">always has them)</span>'}`);
    },
    book() { line(`<span class="c-muted">opening the plain book…</span> <a href="book.html">book.html</a>`); location.href = "book.html"; },
    whoami() { line(`Dima Kovteba — Java developer.\nЦі нотатки — те, що варто пам'ятати: архітектура, Java, DevOps, питання зі співбесід.\n<a href="https://github.com/kovteba/developer-reminders">github.com/kovteba/developer-reminders</a>`); },
    sudo() { line(`<span class="c-red">Nice try.</span> <span class="c-muted">This incident will be reported.</span>`); },
    exit() { line(`<span class="c-muted">There is no exit. Only</span> <span class="link" data-run="quiz">quiz</span><span class="c-muted">.</span>`); },
    vim() { line(`<span class="c-muted">You'd never get out.</span> <span class="c-muted">Try</span> <span class="link" data-run="cat cap-theory">cat</span><span class="c-muted">.</span>`); },
  };
  C.open = C.less = C.more = C.cat; C.dir = C.ls; C.ll = C.ls; C.man = C.help; C.cls = C.clear; C.emacs = C.vim;

  // ---------- show a note ----------
  function show(n, focusId) {
    current = n; markTree();
    if (n.parent !== cwd) setCwd(n.parent);
    const art = document.createElement("article");
    art.className = "note";
    const body = n.el.cloneNode(true);
    const h = body.querySelector("h2, h3, h4, h5");
    const num = h ? (titleOf(h).match(/^[\dA-Z]+(\.\d+)*\./) || [""])[0] : "";
    if (h) h.remove();
    body.querySelectorAll("[id]").forEach((x) => { x.dataset.id = x.id; x.removeAttribute("id"); });
    const words = body.textContent.split(/\s+/).length;
    const i = files.indexOf(n), prev = files[i - 1], next = files[i + 1];
    art.innerHTML = `<div class="meta">${esc(n.path.replace("~/notes/", ""))} · ${num ? esc(num) + " · " : ""}${Math.max(1, Math.round(words / 200))} min</div><h2 class="note-title">${esc(n.title)}</h2>`;
    art.appendChild(body);
    const see = document.createElement("div");
    see.className = "see";
    see.innerHTML = [prev && `← ${fileLink(prev, prev.name)}`, next && `${fileLink(next, next.name)} →`].filter(Boolean).join("   ·   ");
    art.appendChild(see);
    // A note replaces what is on screen, so the screen always shows the file selected in the tree.
    out.innerHTML = "";
    echo(pending || "cat " + n.path.replace("~/notes/", ""));
    pending = null;
    out.appendChild(art);
    history.replaceState(null, "", "#" + n.id);
    document.title = `${n.title} — dev-reminders`;
    const target = focusId && focusId !== n.id ? art.querySelector(`[data-id="${CSS.escape(focusId)}"]`) : null;
    if (target) { target.classList.add("flash"); target.scrollIntoView({ block: "center" }); }
    else art.scrollIntoView({ block: "start" });
    closeTree();
  }
  function step(d) {
    const i = current ? files.indexOf(current) : -1;
    const n = files[Math.min(files.length - 1, Math.max(0, i + d))];
    if (n) show(n);
  }
  function goto(id) {
    const n = owner.get(id) || byId.get(id);
    if (!n) return line(`<span class="c-red">not found: #${esc(id)}</span>`);
    if (n.dir) { setCwd(n); C.ls([]); return; }
    show(n, id);
  }

  // ---------- run ----------
  function run(raw) {
    const text = raw.trim();
    if (!text) { echo(""); scrollEnd(); return; }
    hist.push(text); hIdx = hist.length;
    const [c, ...args] = text.split(/\s+/);
    const fn = C[c.toLowerCase()];
    const opens = ["cat", "open", "less", "more", "answer", "next", "prev"].includes(c.toLowerCase());
    if (!opens || !fn) echo(text);
    if (!fn) { line(`<span class="c-red">zsh: command not found: ${esc(c)}</span> <span class="c-muted">(try</span> <span class="link" data-run="help">help</span><span class="c-muted">)</span>`); scrollEnd(); return; }
    const before = out.lastChild;
    if (opens) pending = text;
    fn(args);
    if (pending) {   // nothing was opened (an error, a directory listing): put the command above its output
      const d = document.createElement("div");
      d.className = "ln echo";
      d.innerHTML = `<span class="arrow">➜</span> <span class="cwd">${esc(cwd.path)}</span> ${esc(pending)}`;
      out.insertBefore(d, before ? before.nextSibling : out.firstChild);
      pending = null;
    }
    if (!out.lastElementChild || !out.lastElementChild.classList.contains("note")) scrollEnd();
  }

  function complete() {
    const v = cmd.value, parts = v.split(/\s+/);
    if (parts.length < 2) {
      const m = Object.keys(C).filter((k) => k.startsWith(parts[0]));
      if (m.length === 1) cmd.value = m[0] + " ";
      else if (m.length) line(m.join("  "), "c-muted");
      return;
    }
    const last = parts.pop(), slash = last.lastIndexOf("/");
    const base = slash >= 0 ? resolve(last.slice(0, slash) || "/") : cwd, pre = last.slice(slash + 1);
    if (!base || !base.dir) return;
    const m = base.kids.filter((k) => k.name.startsWith(pre));
    if (m.length === 1) cmd.value = [...parts, last.slice(0, slash + 1) + m[0].name + (m[0].dir ? "/" : "")].join(" ");
    else if (m.length) { line(m.map((k) => k.name + (k.dir ? "/" : "")).join("  "), "c-muted"); scrollEnd(); }
  }

  // ---------- events ----------
  $("#form").addEventListener("submit", (e) => { e.preventDefault(); const v = cmd.value; cmd.value = ""; run(v); });
  cmd.addEventListener("keydown", (e) => {
    if (e.key === "Tab") { e.preventDefault(); complete(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); if (hIdx > 0) cmd.value = hist[--hIdx]; }
    else if (e.key === "ArrowDown") { e.preventDefault(); hIdx = Math.min(hist.length, hIdx + 1); cmd.value = hist[hIdx] || ""; }
    else if (e.key === "l" && e.ctrlKey) { e.preventDefault(); C.clear(); }
  });
  document.addEventListener("click", (e) => {
    if (e.target.closest("#gear")) { toggleSettings(); return; }
    if (!e.target.closest("#settings")) toggleSettings(false);
    const t = e.target.closest("[data-open],[data-cd],[data-run],[data-toggle],[data-cmd],a[href^='#']");
    if (!t) return;
    if (t.dataset.toggle) { const k = treeEl.querySelector(`[data-kids="${CSS.escape(t.dataset.toggle)}"]`); k.classList.toggle("closed"); t.textContent = (k.classList.contains("closed") ? "▸ " : "▾ ") + t.textContent.slice(2); return; }
    e.preventDefault();
    if (t.dataset.open) { const n = byId.get(t.dataset.open); if (n) run("cat " + (n.dir ? n.kids[0] : n).path.replace("~/notes/", "/")); }
    else if (t.dataset.cd) run("cd " + t.dataset.cd);
    else if (t.dataset.run) run(t.dataset.run);
    else if (t.dataset.cmd) run(t.dataset.cmd);
    else goto(decodeURIComponent(t.getAttribute("href").slice(1)));
    if (!matchMedia("(max-width: 900px)").matches) cmd.focus({ preventScroll: true });
  });
  out.addEventListener("mouseup", () => { if (!getSelection().toString() && !matchMedia("(max-width: 900px)").matches) cmd.focus({ preventScroll: true }); });
  const filesBtn = $("#files-btn");
  function closeTree() { treeEl.classList.remove("open"); filesBtn.setAttribute("aria-expanded", "false"); }
  filesBtn.addEventListener("click", (e) => { e.stopPropagation(); const o = treeEl.classList.toggle("open"); filesBtn.setAttribute("aria-expanded", String(o)); });
  window.addEventListener("hashchange", () => { const id = decodeURIComponent(location.hash.slice(1)); if (id && (!current || current.id !== id)) goto(id); });

  // ---------- start ----------
  const BANNER = String.raw`
 ____  _______     __     ____  _____ __  __ ___ _   _ ____  _____ ____  ____
|  _ \| ____\ \   / /    |  _ \| ____|  \/  |_ _| \ | |  _ \| ____|  _ \/ ___|
| | | |  _|  \ \ / /_____| |_) |  _| | |\/| || ||  \| | | | |  _| | |_) \___ \
| |_| | |___  \ V /_____|  _ <| |___| |  | || || |\  | |_| | |___|  _ < ___) |
|____/|_____|  \_/      |_| \_\_____|_|  |_|___|_| \_|____/|_____|_| \_\____/`;
  const sources = sourceMap().catch(() => null);
  fetch("book.html").then((r) => { if (!r.ok) throw new Error(r.status); return r.text(); }).then(async (html) => {
    build(new DOMParser().parseFromString(html, "text/html"), await sources);
    const b = document.createElement("pre"); b.className = "banner"; b.textContent = BANNER.slice(1); out.appendChild(b);
    line(`<span class="c-muted">// Java developer notes: architecture, Java, DevOps — those worth remembering</span>
<span class="c-muted">// ${files.length} notes${updated ? ", last update " + updated : ""}. Type</span> <span class="link" data-run="help">help</span><span class="c-muted">, try</span> <span class="link" data-run="tree">tree</span><span class="c-muted">,</span> <span class="link" data-run="quiz">quiz</span> <span class="c-muted">or click a file.</span>`);
    const id = decodeURIComponent(location.hash.slice(1));
    if (id && (owner.has(id) || byId.has(id))) goto(id); else { echo("ls"); C.ls([]); }
    if (!matchMedia("(max-width: 900px)").matches) cmd.focus();
  }).catch((e) => {
    $("#stat").textContent = "offline";
    line(`<span class="c-red">failed to load book.html (${esc(e.message)})</span>\n<span class="c-muted">The plain book:</span> <a href="book.html">book.html</a>`);
  });
})();
