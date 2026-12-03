// 장별 HTML을 하나의 index.html로 모으고 왼쪽 목차를 만든다.
// 실행: node build_index.mjs   (장 파일을 고친 뒤 다시 실행하면 index.html과 images 폴더가 새로 만들어진다)
import { readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs"
import { join } from "node:path"

const root = import.meta.dirname
const chapters = []
for (const dir of readdirSync(root).filter((d) => d.startsWith("React_그림포함_")).sort())
  for (const f of readdirSync(join(root, dir)).filter((f) => /^\d\d장\..*\.html$/.test(f)).sort())
    chapters.push({ no: Number(f.slice(0, 2)), path: join(root, dir, f) })
chapters.sort((a, b) => a.no - b.no)

const imgDir = join(root, "images")
rmSync(imgDir, { recursive: true, force: true })
mkdirSync(imgDir)

const strip = (s) => s.replace(/<[^>]+>/g, "").trim()
const esc = (s) => s.replace(/&(?!\w+;|#\d+;)/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

// ---- 직접 입력하는 코드 상자: 복사 버튼, 추가/수정/삭제 표시, 주석 ----
const decode = (s) => s.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
const bigrams = (s) => { const m = new Map(); for (let i = 0; i < s.length - 1; i++) { const k = s.slice(i, i + 2); m.set(k, (m.get(k) || 0) + 1) } return m }
function similar(a, b) {
  a = a.trim(); b = b.trim()
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0
  const x = bigrams(a), y = bigrams(b); let hit = 0
  for (const [k, v] of x) hit += Math.min(v, y.get(k) || 0)
  return (2 * hit) / (a.length - 1 + b.length - 1)
}
// 이전 버전(old)과 새 버전(cur)을 줄 단위로 비교한다. 들여쓰기만 바뀐 줄은 같은 줄로 본다
function diffLines(old, cur) {
  const A = old.map((s) => s.trim()), B = cur.map((s) => s.trim())
  const n = A.length, m = B.length
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1])
  const ops = []; let i = 0, j = 0
  while (i < n || j < m) {
    if (i < n && j < m && A[i] === B[j]) { ops.push({ t: "same", j }); i++; j++ }
    else if (j < m && (i === n || L[i][j + 1] >= L[i + 1][j])) { ops.push({ t: "add", j }); j++ }
    else { ops.push({ t: "del", i }); i++ }
  }
  // 한 묶음 안에서 지운 줄과 넣은 줄이 비슷하면 "수정"으로 짝짓는다
  for (let s = 0; s < ops.length;) {
    if (ops[s].t === "same") { s++; continue }
    let e = s; while (e < ops.length && ops[e].t !== "same") e++
    const dels = ops.slice(s, e).filter((o) => o.t === "del"), adds = ops.slice(s, e).filter((o) => o.t === "add")
    for (const a of adds) {
      let best = null, score = 0.4
      for (const d of dels) if (!d.used) { const sc = similar(old[d.i], cur[a.j]); if (sc >= score) { best = d; score = sc } }
      if (best) { best.used = true; a.t = "mod" }
    }
    s = e
  }
  return ops.filter((o) => !o.used)
}

const dumpDir = process.env.DUMP_DIR
function enhanceCode(art, ch) {
  const notesPath = join(root, "comments", "ch" + String(ch.no).padStart(2, "0") + ".json")
  const notes = existsSync(notesPath) ? JSON.parse(readFileSync(notesPath, "utf8")) : {}
  const files = new Map()   // 이 장에서 파일별 마지막 내용
  let seq = 0, lastP = "", lastTitle = ""
  const dump = []
  const out = art.replace(/<p>([\s\S]*?)<\/p>|<div class="codebox[^"]*"><div class="code-label">([^<]*)<\/div><pre>([\s\S]*?)<\/pre><\/div>/g, (all, p, label, pre) => {
    if (p !== undefined) { lastP = decode(p).trim(); if (/^예제 \d+-\d+/.test(lastP)) lastTitle = lastP; return all }
    const fileMatch = lastP.match(/^파일명:\s*(.+)$/)
    const isCmd = label === "BASH"
    if (!fileMatch && !isCmd) return all
    const rows = pre.split('<span class="line">').slice(1).map((r) => {
      const m = r.match(/^<span class="ln">(\d+)<\/span><span class="lc">([\s\S]*)<\/span><\/span>$/)
      if (!m) throw new Error(ch.no + "장 코드 줄을 읽지 못했습니다: " + r.slice(0, 80))
      return { html: m[2], text: decode(m[2]) }
    })
    const copyBtn = '<button class="copy-btn" type="button">복사</button>'
    if (isCmd && !fileMatch) {
      return '<div class="codebox typed cmd"><div class="code-label"><span>' + label + '</span><span class="state">터미널에서 실행</span>' + copyBtn + "</div><pre>" + pre + "</pre></div>"
    }
    seq++
    const path = fileMatch[1].trim()
    const cur = rows.map((r) => r.text)
    const old = files.get(path)
    let state = "new", ops = cur.map((_, j) => ({ t: "same", j }))
    if (old) {
      const d = diffLines(old, cur)
      const kept = d.filter((o) => o.t === "same" && cur[o.j].trim()).length
      const base = Math.max(old.filter((s) => s.trim()).length, cur.filter((s) => s.trim()).length)
      if (!d.some((o) => o.t !== "same")) state = "same"
      else if (kept / base >= 0.4) { state = "edit"; ops = d }
      else state = "rewrite"
    }
    files.set(path, cur)
    const stateText = { new: "새 파일", edit: "이전 코드에서 수정", rewrite: "전체 다시 작성", same: "이전과 같음" }[state]
    const my = notes[String(seq)] || {}
    for (const k of Object.keys(my)) if (!(Number(k) >= 1 && Number(k) <= cur.length)) throw new Error(ch.no + "장 " + seq + "번 코드: 주석 줄 번호 " + k + "가 범위를 벗어났습니다")
    const html = ops.map((o) => {
      if (o.t === "del") {
        if (!old[o.i].trim()) return ""
        return '<span class="line del"><span class="ln"></span><span class="lc">' + esc(old[o.i]) + '</span><span class="mk">// 삭제</span></span>'
      }
      const r = rows[o.j], blank = !r.text.trim()
      const cls = blank || o.t === "same" ? "" : o.t === "add" ? " add" : " mod"
      const mk = cls ? '<span class="mk">// ' + (o.t === "add" ? "추가" : "수정") + "</span>" : ""
      const note = my[String(o.j + 1)]
      const noteRow = note ? '<span class="line note"><span class="ln"></span><span class="lc">' + r.text.match(/^\s*/)[0] + "// " + esc(note) + "</span></span>" : ""
      return noteRow + '<span class="line' + cls + '"><span class="ln">' + (o.j + 1) + '</span><span class="lc">' + r.html + "</span>" + mk + "</span>"
    }).join("")
    if (dumpDir) dump.push("### 코드 " + seq + " | " + (lastTitle || "") + " | 파일명: " + path + " | 상태: " + stateText + "\n" +
      ops.filter((o) => o.t !== "del").map((o) => String(o.j + 1).padStart(3) + " " + (o.t === "add" ? "+" : o.t === "mod" ? "~" : " ") + " " + cur[o.j]).join("\n"))
    return '<div class="codebox typed" data-state="' + state + '"><div class="code-label"><span>' + label + '</span><span class="state">' + stateText + "</span>" + copyBtn + "</div><pre>" + html + "</pre></div>"
  })
  if (dumpDir) writeFileSync(join(dumpDir, "ch" + String(ch.no).padStart(2, "0") + ".txt"), "# " + ch.no + "장\n\n" + dump.join("\n\n") + "\n")
  ch.typed = seq
  return out
}

let styles = ""
const tocParts = []
const bodyParts = []
for (const ch of chapters) {
  const html = readFileSync(ch.path, "utf8")
  // 스타일은 1장 것을 쓴다(모든 장이 같은 스타일을 쓴다)
  if (!styles) styles = html.slice(html.indexOf("<style"), html.indexOf("<body")).replace(/<\/head>/g, "")
  let art = html.slice(html.indexOf("<article"), html.lastIndexOf("</article>") + 10)

  // 그림을 파일로 빼낸다. 한 파일에 다 넣으면 70MB가 넘어 열기가 느리다
  let k = 0
  art = art.replace(/<img src="data:image\/png;base64,([^"]+)"/g, (_, b64) => {
    const buf = Buffer.from(b64, "base64")
    const name = "ch" + String(ch.no).padStart(2, "0") + "-" + ++k + ".png"
    writeFileSync(join(imgDir, name), buf)
    const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20)
    return '<img loading="lazy" decoding="async" width="' + w + '" height="' + h + '" src="images/' + name + '"'
  })

  // 제목에 id를 달고 목차를 만든다
  const id = "ch" + ch.no
  let s = 0, t = 0, title = ""
  const items = []
  art = art.replace(/<article id="[^"]*"/, '<article id="' + id + '"')
  art = art.replace(/<(h[234])>([\s\S]*?)<\/\1>/g, (m, tag, inner) => {
    if (tag === "h2") { title = strip(inner); return m }
    let hid
    if (tag === "h3") { s++; t = 0; hid = id + "-" + s; items.push('<a class="sec" href="#' + hid + '">' + esc(strip(inner)) + "</a>") }
    else { t++; hid = id + "-" + s + "-" + t; items.push('<a class="step" href="#' + hid + '">' + esc(strip(inner)) + "</a>") }
    return "<" + tag + ' id="' + hid + '">' + inner + "</" + tag + ">"
  })
  ch.id = id
  art = enhanceCode(art, ch)
  ch.title = title
  tocParts.push('<details><summary><a href="#' + id + '">' + esc(title) + "</a></summary>" + items.join("") + "</details>")
  bodyParts.push(art)
}

// 장 끝에 이전 장, 다음 장 링크를 단다
const body = bodyParts.map((art, i) => {
  const p = chapters[i - 1], n = chapters[i + 1]
  const nav = '<div class="chapter-nav">' +
    (p ? '<a href="#' + p.id + '">← ' + esc(p.title) + "</a>" : "<span></span>") +
    (n ? '<a href="#' + n.id + '">' + esc(n.title) + " →</a>" : "<span></span>") + "</div>"
  return art.replace(/<\/article>$/, nav + "</article>")
}).join("\n")

const layout = `<style id="lecture-layout">
html{scroll-behavior:auto}
h2,h3,h4,article{scroll-margin-top:24px}
article+article{margin-top:140px}
.chapter-nav{display:flex;justify-content:space-between;gap:16px;margin-top:72px;padding-top:24px;border-top:1px solid #d1d9e0;font-size:16px;font-weight:600}
.chapter-nav a{color:#0969da;text-decoration:none}.chapter-nav a:hover{text-decoration:underline}
.toc{position:fixed;top:0;left:0;bottom:0;z-index:2;width:310px;overflow-y:auto;padding:64px 12px 48px;border-right:1px solid #eef0f3;background:#f9fafb;font-size:15px;line-height:1.45;font-weight:500;transition:transform .2s}
.toc .toc-title{display:block;padding:0 10px 14px;font-size:17px;font-weight:800;color:#191f28}
.toc a{display:block;color:#191f28;text-decoration:none;padding:6px 10px;border-radius:8px;word-break:keep-all}
.toc a:hover{background:#eef0f3}
.toc summary{list-style:none;cursor:pointer;display:flex;align-items:center;border-radius:8px;font-weight:700}
.toc summary::-webkit-details-marker{display:none}
.toc summary::before{content:"▸";width:16px;flex:none;text-align:center;color:#59636e;font-size:11px}
.toc details[open]>summary::before{content:"▾"}
.toc summary a{flex:1}
.toc details{border-bottom:1px solid #eef0f3;padding:4px 0}
.toc details:last-child{border-bottom:none}
.toc a.sec{padding-left:26px;font-size:14.5px}
.toc a.step{padding-left:40px;color:#59636e;font-size:14px}
.toc a.active{background:#e8f1ff;color:#0969da}
.toc-btn{position:fixed;top:12px;left:12px;z-index:3;padding:6px 14px;border:1px solid #d1d9e0;border-radius:999px;background:#fff;color:#191f28;font:600 14px/1.5 inherit;font-family:inherit;cursor:pointer;box-shadow:0 1px 3px rgba(0,0,0,.06)}
.toc-btn:hover,.toc-btn:focus-visible{background:#eef0f3}
body.toc-off .toc{transform:translateX(-100%)}
@media screen and (min-width:1100px){body{padding-left:310px;transition:padding-left .2s}body.toc-off{padding-left:0}}
@media screen and (max-width:1099px){.toc{box-shadow:0 0 16px rgba(0,0,0,.15)}main{padding-top:64px}}
.codebox.typed .code-label{display:flex;align-items:center;gap:10px}
.codebox.typed .code-label .state{font-weight:600;letter-spacing:0;color:#59636e;background:#fff;border:1px solid #d1d9e0;border-radius:999px;padding:1px 10px;font-size:12.5px}
.codebox.typed[data-state="edit"] .code-label .state{color:#0969da;border-color:#b6d4fb}
.codebox.typed[data-state="new"] .code-label .state{color:#116329;border-color:#aceebb}
.codebox .copy-btn{margin-left:auto;padding:3px 14px;border:1px solid #d1d9e0;border-radius:6px;background:#fff;color:#191f28;font:600 13px/1.6 inherit;font-family:inherit;letter-spacing:0;cursor:pointer}
.codebox .copy-btn:hover,.codebox .copy-btn:focus-visible{background:#eef0f3}
.codebox .copy-btn.done{color:#116329;border-color:#aceebb}
.codebox .line.add{background:#dafbe1}
.codebox .line.mod{background:#fff8c5}
.codebox .line.del{background:#ffebe9}
.codebox .line.del .lc{color:#a40e26;text-decoration:line-through}
.codebox .line .mk{flex:none;padding:0 14px 0 8px;font-size:13px;font-weight:700;user-select:none;white-space:nowrap}
.codebox .line.add .mk{color:#116329}.codebox .line.mod .mk{color:#7d4e00}.codebox .line.del .mk{color:#a40e26}
.codebox .line.note .lc{color:#59636e}
body.notes-off .codebox .line.note{display:none}
.note-btn{left:86px}
@media print{.toc,.toc-btn,.chapter-nav,.copy-btn,.line.del{display:none}}
</style>`

const script = `<script>
// 목차 버튼: 넓은 화면에서는 목차를 숨기거나 보이고, 좁은 화면에서는 덮어서 연다
const toc = document.querySelector(".toc")
const narrow = () => window.innerWidth < 1100
if (narrow()) document.body.classList.add("toc-off")
document.querySelector(".toc-btn").addEventListener("click", () => document.body.classList.toggle("toc-off"))
const noteBtn = document.querySelector(".note-btn")
noteBtn.addEventListener("click", () => {
  const off = document.body.classList.toggle("notes-off")
  noteBtn.textContent = off ? "코드 주석 켜기" : "코드 주석 끄기"
  noteBtn.setAttribute("aria-pressed", String(!off))
})
toc.addEventListener("click", (e) => { if (e.target.closest("a") && narrow()) document.body.classList.add("toc-off") })

// 지금 보고 있는 장과 절을 목차에서 강조하고, 그 장을 펼친다
const links = new Map([...toc.querySelectorAll("a[href^='#']")].map((a) => [a.hash.slice(1), a]))
const heads = [...document.querySelectorAll("main article[id], main h3[id], main h4[id]")]
let active = null
function spy() {
  let cur = heads[0]
  for (const h of heads) if (h.getBoundingClientRect().top < 120) cur = h; else break
  const a = cur && links.get(cur.id)
  if (!a || a === active) return
  if (active) active.classList.remove("active")
  a.classList.add("active")
  const d = a.closest("details")
  if (d && !d.open) {
    toc.querySelectorAll("details[open]").forEach((x) => { if (x !== d) x.open = false })
    d.open = true
  }
  const r = a.getBoundingClientRect(), t = toc.getBoundingClientRect()
  if (r.top < t.top + 60 || r.bottom > t.bottom) toc.scrollTop += r.top - t.top - t.height / 3
  active = a
}
let queued = false
document.addEventListener("scroll", () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; spy() }) } }, { passive: true })
window.addEventListener("load", spy)

// 코드 복사: 삭제 줄과 주석 줄, 추가/수정 표시는 복사하지 않는다
document.addEventListener("click", async (e) => {
  const btn = e.target.closest(".copy-btn")
  if (!btn) return
  const text = [...btn.closest(".codebox").querySelectorAll(".line:not(.del):not(.note) > .lc")].map((x) => x.textContent).join("\\n") + "\\n"
  try { await navigator.clipboard.writeText(text) }
  catch {
    const t = document.createElement("textarea"); t.value = text; document.body.appendChild(t); t.select(); document.execCommand("copy"); t.remove()
  }
  btn.textContent = "복사됨"; btn.classList.add("done")
  setTimeout(() => { btn.textContent = "복사"; btn.classList.remove("done") }, 1200)
})
spy()
</script>`

const out = '<!doctype html><html lang="ko"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>React 강의 노트</title>' +
  styles + layout + '</head><body><button class="toc-btn" aria-label="목차 열기와 닫기">목차</button><button class="toc-btn note-btn" aria-pressed="true">코드 주석 끄기</button>' +
  '<div class="toc" role="navigation" aria-label="목차"><span class="toc-title">React 강의 노트</span>' + tocParts.join("") + "</div>" +
  "<main>" + body + "</main>" + script + "</body></html>"
writeFileSync(join(root, "index.html"), out)
console.log("장 " + chapters.length + "개, index.html " + (out.length / 1048576).toFixed(1) + "MB")
