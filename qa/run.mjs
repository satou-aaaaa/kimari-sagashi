// きまり探しの検査。問題の作り方（19種類×2000問を別の数え方で解き直す・答えが1つ）・今日の5問と上級の組み方（3年分）・
// 通しで遊ぶ・まちがい・ヒント・続きから・上級・練習・とことん・きまり帳・実績・カレンダー・あとから・文字の大きさ・
// 言い方の決まり（予防を言い切らない）・スマホ幅・PWA・引き継ぎコード・見やすさを確かめる。
// 使い方: node qa/run.mjs   失敗があれば終了コード 1。結果は qa-report/report.md。
import { chromium } from "playwright";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { checkTransfer } from "./transfer-check.mjs";
import { checkSwStall } from "./sw-check.mjs";
import { checkDepth } from "./depth-check.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const results = [];
const check = (name, ok, detail = "") => results.push({ name, ok: !!ok, detail: String(detail).slice(0, 400) });
const firstClose = async (q) => { if (await q.locator("#howto[open]").count()) await q.click("#howto-ok"); if (await q.evaluate(() => !!(window.Core && Core.coach && Core.coach.active()))) { await q.evaluate(() => { Core.coach.leave(); scrollTo(0, 0); }); await q.waitForTimeout(100); } }; // はじめての練習の吹き出しをやめてホームへ（sync-template の migrateFirstQa が足した）
const G = createRequire(import.meta.url)(path.join(root, "gen.js"));

// ---- 1. 問題の作り方（ブラウザを使わない）----
// 並びを数にして、ゲームとは別に書いた単純な決まりの候補で解き直す。合う決まりが全部同じ答えを出し、まちがいの選び肢を出す決まりが無いこと
const KANA = G.KANA, WEEKN = 7;
const numOf = (tok) => { const [t, a, b] = tok.split(":"); return t === "n" ? +a : t === "k" ? KANA.indexOf(a) : t === "w" || t === "a" ? +a : t === "c" ? +a % 12 : NaN; };
const MODS = { n: 0, k: 0, w: 7, a: 360, c: 12 };
function predictions(xs, m) {
  const md = (v) => (m ? ((v % m) + m) % m : v), out = [], n = xs.length, d = (i) => (m ? md(xs[i + 1] - xs[i]) : xs[i + 1] - xs[i]);
  // 同じだけ進む
  if (xs.every((_, i) => i === 0 || d(i - 1) === d(0))) out.push(["等差", md(xs[n - 1] + d(0))]);
  if (!m) {
    // 同じ倍ずつ（整数倍）
    if (xs.every((v) => v > 0) && xs.every((v, i) => i === 0 || v === xs[i - 1] * (xs[1] / xs[0])) && Number.isInteger(xs[1] / xs[0])) out.push(["等比", xs[n - 1] * (xs[1] / xs[0])]);
    // ふえ方が同じだけふえる
    const df = xs.slice(1).map((v, i) => v - xs[i]);
    if (df.length >= 3 && df.every((v, i) => i === 0 || v - df[i - 1] === df[1] - df[0])) out.push(["階差", xs[n - 1] + df[df.length - 1] + (df[1] - df[0])]);
    // 1つおきの2つの並び（それぞれ3つ以上あるときだけ）
    const ev = xs.filter((_, i) => i % 2 === 0), od = xs.filter((_, i) => i % 2 === 1), nx = n % 2 === 0 ? ev : od;
    if (ev.length >= 3 && od.length >= 3 && [ev, od].every((s) => s.every((v, i) => i === 0 || v - s[i - 1] === s[1] - s[0]))) out.push(["交互", nx[nx.length - 1] + (nx[1] - nx[0])]);
  }
  return out;
}
// 形のくり返し：いちばん短いくり返し（2回以上見えているもの）で次を決める。数がふえるもの（mix）は形と数を分けて見る
function shapePred(items) {
  const sh = items.map((t) => t.split(":")[1]), ct = items.map((t) => +t.split(":")[2]), n = items.length;
  const per = (a) => { for (let p = 1; p <= Math.floor(a.length / 2); p++) if (a.every((v, i) => i < p || v === a[i - p])) return p; return 0; };
  const ps = per(sh); if (!ps) return null;
  const nextS = sh[n - ps];
  const cs = new Set(ct.slice(1).map((v, i) => v - ct[i]));
  if (cs.size !== 1) return null;
  return `s:${nextS}:${ct[n - 1] + [...cs][0]}`;
}
{
  const bad = {}, seen = {}, N = 2000;
  for (const k of G.KINDS) {
    for (let s = 0; s < N; s++) {
      const P = G.make(`${k.id}|qa${s}`), why = [];
      const t = P.ans.split(":")[0];
      if (P.opts.length !== 4 || new Set(P.opts).size !== 4 || !P.opts.includes(P.ans)) why.push("選び肢が4つちがう・答えを含む");
      if ([...P.items, ...P.opts].some((x) => /undefined|NaN|null/.test(x))) why.push("中身が空");
      if ([...P.items, ...P.opts].some((x) => x.split(":")[0] !== t)) why.push("種類がまざる");
      if (t === "n" && [...P.items, ...P.opts].some((x) => !(numOf(x) > 0) || numOf(x) > 999)) why.push("数が1〜999の外");
      if (t === "k" && [...P.items, ...P.opts].some((x) => numOf(x) < 0)) why.push("ひらがなが表の外");
      if (t === "s" && [...P.items, ...P.opts].some((x) => { const c = +x.split(":")[2]; return !(c >= 1 && c <= 7); })) why.push("形の数が1〜7の外");
      if (t === "s") {
        const pr = shapePred(P.items);
        if (pr !== P.ans) why.push(`形のくり返しで解き直すと ${pr}`);
      } else {
        const xs = P.items.map(numOf), pr = predictions(xs, MODS[t]), want = numOf(P.ans);
        if (!pr.length) why.push("どの決まりにも合わない");
        if (pr.some(([, v]) => v !== want)) why.push("決まりによって答えが変わる：" + pr.map((p) => p.join("=")).join(","));
        if (P.opts.some((o) => o !== P.ans && pr.some(([, v]) => v === numOf(o)))) why.push("まちがいの選び肢が、別の決まりの答えになる");
      }
      if (JSON.stringify(G.make(`${k.id}|qa${s}`)) !== JSON.stringify(P)) why.push("同じ種で同じ問題にならない");
      seen[k.id] = seen[k.id] || new Set(); seen[k.id].add(P.items.join(" ") + ">" + P.ans);
      if (why.length && !(bad[k.id] || []).length) bad[k.id] = [why.join("・") + "：" + P.items.join(" ") + " → " + P.ans + " / " + P.opts.join(" ")];
    }
  }
  check(`問題：${G.KINDS.length}種類×${N}問で、選び肢4つ・答えは別の数え方で解き直しても1つ・まちがいの選び肢は別の決まりの答えにならない`, Object.keys(bad).length === 0, JSON.stringify(bad));
  const few = G.KINDS.filter((k) => seen[k.id].size < 3).map((k) => `${k.id}:${seen[k.id].size}`);
  check("問題：どの種類も3通り以上（曜日は7通りまで）の並びが出る（同じ問題ばかりにならない）", few.length === 0, few.join(","));
  check("問題：種類は19（やさしい5・ふつう7・むずかしい7）", G.KINDS.length === 19 && [0, 1, 2].map((l) => G.kindsOf(l).length).join() === "5,7,7");
  const longWhy = [], longLook = [];
  for (const k of G.KINDS) { const P = G.make(`${k.id}|len`); if ([...P.why].length > 70) longWhy.push(k.id); if ([...k.look].length > 45) longLook.push(k.id); }
  check("きまりの説明は70字以内・ヒントは45字以内（やさしい日本語。一文を短く）", !longWhy.length && !longLook.length, longWhy.concat(longLook).join(","));
}
{
  // 今日の5問・上級の組み方（3年分）
  const bad = [], cover = new Set(); let sameAsPrev = 0, prev = "", prevHk = [];
  const d0 = Date.parse("2026-11-05");
  for (let i = 0; i < 365 * 3; i++) {
    const d = new Date(d0 + i * 864e5).toISOString().slice(0, 10), dl = G.dailyTags(d), hl = G.hardTags(d);
    const dk = dl.map((t) => t.split("|")[0]), hk = hl.map((t) => t.split("|")[0]);
    if (dl.length !== 5 || new Set(dk).size !== 5 || dk.map((k) => G.BY[k].lv).join() !== "0,0,1,1,2") bad.push(d + " 今日");
    if (hl.length !== 3 || new Set(hk).size !== 3 || (d >= "2026-12-26" ? hk.filter((k) => G.BY[k].lv === 2).length < 2 || hk.some((k) => G.BY[k].lv < 1) : hk.some((k) => G.BY[k].lv !== 2)) || hk.includes(dk[4]) || (d > "2026-12-26" && prevHk.some((k) => hk.includes(k)))) bad.push(d + " 上級");
    prevHk = hk;
    if (JSON.stringify(dl) !== JSON.stringify(G.dailyTags(d))) bad.push(d + " 同じにならない");
    if (dk.join() === prev) sameAsPrev++; prev = dk.join();
    if (i < 60) [...dk, ...hk].forEach((k) => cover.add(k));
  }
  { // 2026-12-26 から上級を回して選ぶ。それより前の日（2026-11-05〜12-25）の5問・上級は直す前のまま
    const { createHash } = await import("node:crypto"), out = [];
    for (let i = 0; i < 400; i++) { const d = new Date(Date.parse("2026-11-05") + i * 864e5).toISOString().slice(0, 10); if (d >= "2026-12-26") break; out.push(G.dailyTags(d).join(), G.hardTags(d).join()); }
    const h = createHash("sha1").update(out.join("\n")).digest("hex");
    check("2026-12-25 までの日の今日の5問・上級は直す前と同じ（過去の日の問題を変えない）", out.length === 102 && h === "03cca415d7545dac7518e04ddc9c35c28d641e1f", out.length + " " + h);
  }
  check("今日の5問（やさしい2・ふつう2・むずかしい1、種類は重ねない）と上級（むずかしい3・今日のむずかしいと別）を3年分作れる", bad.length === 0, bad.slice(0, 5).join(","));
  check("2か月のうちに19種類が全部出る・前の日と同じ組の日が少ない", cover.size === 19 && sameAsPrev < 20, `${cover.size}種類・前の日と同じ ${sameAsPrev}日`);
  // 数の選び肢：答えが大きさの真ん中ばかりにならない（2026-12-24 から。2026-12-22 game-fun の △：4択 88%）。それより前の日は変えない
  {
    const cnt = [0, 0, 0, 0], d1 = Date.parse("2026-12-24"); let n = 0;
    for (let i = 0; i < 400; i++) {
      const d = new Date(d1 + i * 864e5).toISOString().slice(0, 10);
      for (const t of [...G.dailyTags(d), ...G.hardTags(d)]) {
        const P = G.make(t);
        if (P.opts.length === 4 && P.opts.every((o) => o.startsWith("n:"))) { const v = P.opts.map((o) => +o.slice(2)).sort((a, b) => a - b); cnt[v.indexOf(+P.ans.slice(2))]++; n++; }
      }
    }
    const mid = (cnt[1] + cnt[2]) / n;
    check("数の4択：答えが大きさの真ん中なのは半分ほど（でたらめ並み。小さい方から1〜4番目が全部ある）", n > 500 && cnt.every((c) => c / n > 0.15) && Math.abs(mid - 0.5) < 0.12, `真ん中 ${(mid * 100).toFixed(0)}%・${cnt.join("/")}`);
    const pin = { "add|2026-12-23:d0": "n:21,n:23,n:25,n:24", "mul2|2026-11-05:0": "n:128,n:130,n:126,n:96", "sub|2026-12-23:d3": "n:2,n:15,n:1,n:8" }; // 決まりの前の日の選び肢（並びも同じ）
    check("2026-12-23 以前の問題の選び肢は変えない（決まりの前の日）", Object.entries(pin).every(([t, o]) => G.make(t).opts.join() === o));
  }
}

// ---- 2. ファイルの中身 ----
const html = readFileSync(path.join(root, "index.html"), "utf8"), gen = readFileSync(path.join(root, "gen.js"), "utf8");
// ひな形の写し（<!-- 名前:begin〜end -->）はゲームの言葉ではないので外し、Core.kofi・Core.KOFI は写す前の形にもどして見る（shared-workflows の sync-template が足した）
const gameOwn = (t) => t.replace(/<!-- ([a-z0-9-]+):begin[\s\S]*?<!-- \1:end -->/g, "").split("${Core.KOFI}").join("https://ko-fi.com/satouaaaaa").replace(/Core\.kofi\(("(?:[^"\\]|\\.)*"), ("(?:[^"\\]|\\.)*")\)/g, (m, a, b) => "`<p class=\"note kofi\">" + JSON.parse(a) + "、<a href=\"https://ko-fi.com/satouaaaaa\" target=\"_blank\" rel=\"noopener\">Ko-fi でコーヒー1杯の応援</a>をもらえると、" + JSON.parse(b) + "の励みになります（任意・遊ぶのはずっと無料）。</p>`");
const ext = [...html.matchAll(/(?:src|href)="(https?:[^"]+)"/g)].map((m) => m[1]).filter((u) => !/^https:\/\/fonts\.googleapis\.com(\/|$)|^https:\/\/ko-fi\.com\/satouaaaaa$|^https:\/\/(doi\.org|www\.who\.int)\//.test(u));
check("外から読むのは文字（Google Fonts）だけ。スクリプト・広告・解析を入れない（出典のリンクは押したときに開くだけ）", ext.length === 0 && ![...html.matchAll(/<script[^>]+src="([^"]+)"/g)].some((m) => /^https?:/.test(m[1])), ext.join(","));
check("CSP で通信先を自分だけにしている", /connect-src 'self'/.test(html) && !/connect-src[^;"]*https/.test(html));
check("Math.random は練習・とことんの種だけ（今日の5問・上級は日付の乱数。gen.js には無い）", (html.match(/Math\.random/g) || []).length === 2 && !/Math\.random/.test(gen));
check("乱数は sort の比較の中で引かない（ブラウザで引く回数が変わる）", !/\.sort\(\s*\([^)]*\)\s*=>[^\n;]*\b(R|rng|rand|Math\.random)\s*\(/.test(html + gen));
check("一行の式の途中にコメント // を足さない（行の残りが消える。rosen-hitofude 2026-11-04）", !/;\s*\/\/[^\n]*;\s*\w/.test(gen.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n")));
check("言い方：「予防できる」「脳が若返る」などを言い切らない", !/予防でき|予防します|予防になる|防げます|若返|脳年齢|ボケ防止|治りま/.test(gameOwn(html) + readFileSync(path.join(root, "README.md"), "utf8")));
check("言い方：「このゲームについて」に医療機器ではないこと・WHO の弱い勧め・相談先がある", /医療機器ではなく/.test(gameOwn(html)) && /勧めてもよい/.test(gameOwn(html)) && /かかりつけの医師/.test(gameOwn(html)) && /doi\.org\/10\.1001\/jama\.296\.23\.2805/.test(gameOwn(html)) && /doi\.org\/10\.1111\/jgs\.12607/.test(gameOwn(html)));
check("画面にお笑いの言葉を入れない（本物っぽく）", !/お笑い|ギャグ|ツッコミ|なんでやねん|（うそ）/.test(html));
check("引き継ぎ：transfer.js をゲームの script より前に、このゲームの記録のキー（記録・文字・復習）だけで読む・depth.js も前に読む", /<script src="transfer\.js" data-game="kimari-sagashi" data-keys="kimari-v1,kimari-fs,kimari-depth"><\/script>\s*<script src="depth\.js" data-game="kimari-sagashi" data-key="kimari-depth"><\/script>\s*<\/head>/.test(html) && html.indexOf('src="transfer.js"') < html.indexOf('src="gen.js"') && html.indexOf('src="depth.js"') < html.indexOf('src="gen.js"') && /data-hk/.test(html) && existsSync(path.join(root, "transfer.js")));
{ const og = (k) => (html.match(new RegExp(`<meta (?:property|name)="${k}" content="([^"]+)"`)) || [])[1] || "";
  const png = readFileSync(path.join(root, "og.png"));
  check("SNS で貼ると絵と題が出る（OGP・1200×630・絶対URL）", og("og:title") && og("og:description") && og("og:image") === "https://satou-aaaaa.github.io/kimari-sagashi/og.png" && og("twitter:card") === "summary_large_image" && png.readUInt32BE(16) === 1200 && png.readUInt32BE(20) === 630); }
{ const fy = readFileSync(path.join(root, ".github/ISSUE_TEMPLATE/feedback.yml"), "utf8");
  check("感想フォームの name が3字以上（2字だとフォームが出ない。shared-workflows incidents/2026-11-05-feedback-form-not-shown.md）", [...((fy.match(/^name:\s*(.+)$/m) || [])[1] || "").trim()].length >= 3);
  check("感想フォームは名前・メールを聞かない", /id: fun/.test(fy) && !/id: (name|email|mail)/.test(fy) && /labels: \["感想"\]/.test(fy)); }
check("README の URL のすぐ後ろに全角の字を続けない（Link check が URL の一部と読む）", !/https?:\/\/[\x21-\x7e]*[^\x00-\x7f]/.test(readFileSync(path.join(root, "README.md"), "utf8").replace(/\]\(https?:\/\/[^)\s]+\)/g, "").replace(/<https?:\/\/[^>\s]+>/g, "")));
{ const sw = readFileSync(path.join(root, "sw.js"), "utf8"), mf = JSON.parse(readFileSync(path.join(root, "manifest.webmanifest"), "utf8"));
  { const st = await checkSwStall(sw); check("PWA：本文の途中で通信が止まっても4秒で保存したものを返す・ふつうはネットの返事", st.ok, JSON.stringify(st)); }
  const shell = JSON.parse(sw.match(/SHELL = (\[[^\]]+\])/)[1]);
  check("PWA：sw.js は画面のファイルを全部保存し（引き継ぎの transfer.js・深さの depth.js も）、外へ何も送らない", ["./index.html", "./gen.js", "./transfer.js", "./depth.js", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png"].every((f) => shell.includes(f)) && !/https?:\/\//.test(sw.replace(/^\/\/.*$/gm, "")));
  check("PWA：manifest にアイコン2つと名前がある", mf.name === "きまり探し" && mf.icons.length >= 2 && mf.start_url === "./"); }

// ---- 3. ブラウザで遊ぶ ----
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const server = createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, "http://x").pathname), f = path.join(root, p === "/" ? "index.html" : p);
  if (!f.startsWith(root) || !existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" }); res.end(readFileSync(f));
}).listen(0);
const url = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const errors = [];
const TODAY = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
// 0時をまたぐ実行でも、検査の「今日」とページの「今日」がずれないよう、どの context も始めに決めた今日の昼で時計を止める（shared-workflows incidents/2026-12-01-qa-midnight-crossing.md）
const unpinnedBrowser = Object.create(browser);
{ const nc = browser.newContext.bind(browser); unpinnedBrowser.newContext = nc; browser.newContext = async (o) => { const c = await nc(o); await c.clock.setFixedTime(new Date(TODAY + "T03:00:00Z")); return c; }; }
const dayBefore = (n) => new Date(Date.parse(TODAY) - n * 864e5).toISOString().slice(0, 10);
async function newPage(w = 390, ctx) {
  const c = ctx || await browser.newContext({ viewport: { width: w, height: 800 } });
  await c.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const p = await c.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => { if (m.type() === "error" && !/ERR_FAILED|net::/.test(m.text())) errors.push(m.text()); });
  await p.goto(url); await p.waitForTimeout(200);
  return p;
}
const closeHow = async (p) => { await firstClose(p); };
const ansIdx = (p) => p.evaluate(() => { const c = __km.cur(); return c.P.opts.indexOf(c.P.ans); });
const wrongIdx = (p) => p.evaluate(() => { const c = __km.cur(); return c.P.opts.findIndex((o) => o !== c.P.ans && !c.wrong.includes(o)); });
const mem = (p) => p.evaluate(() => JSON.parse(localStorage.getItem("kimari-v1") || "{}"));
async function solve(p, { wrong = 0 } = {}) {
  for (let i = 0; i < wrong; i++) await p.click(`.ch[data-j="${await wrongIdx(p)}"]`);
  await p.click(`.ch[data-j="${await ansIdx(p)}"]`);
  await p.waitForSelector(".verdict");
}

try {
  // はじめて：遊び方が出る・文字の大きさ
  const p = await newPage();
  check("はじめて開くと遊び方が出る", await p.locator("#core-coach").waitFor({ timeout: 3000 }).then(() => true, () => false));
  await p.keyboard.press("Escape"); await p.waitForTimeout(100); check("遊び方を Esc で閉じられる", await p.locator("#howto[open]").count() === 0);
  await p.reload(); await p.waitForTimeout(200); check("遊び方を Esc で閉じても、開き直したとき出ない", await p.locator("#howto[open]").count() === 0);
  await p.evaluate(() => localStorage.clear()); await p.reload(); await p.waitForTimeout(200); await firstClose(p); await p.reload(); await p.waitForTimeout(200); check("遊び方を「わかった」で閉じてすぐ読み直しても出ない", await p.locator("#howto[open]").count() === 0);
  { let again = 0; for (let i = 0; i < 10; i++) { await p.evaluate(() => localStorage.clear()); await p.reload(); await p.waitForTimeout(200); await p.keyboard.press("Escape"); await p.reload(); await p.waitForTimeout(200); again += await p.locator("#howto[open]").count(); } check("遊び方を Esc で閉じてすぐ読み直しても出ない（10回）", again === 0); }
  { const c = await browser.newContext(); const r = await c.newPage(); const big = []; // 題が h1{flex:1} で縦に伸び（伸びない形と比べて4pxより高ければ失敗）、iPad の縦で大きなすき間が出た（shared-workflows incidents/2026-11-07-title-stretched.md）
    for (const [w, h] of [[820, 1180], [390, 844], [1280, 800]]) { await r.setViewportSize({ width: w, height: h }); await r.goto(url); await r.waitForTimeout(200); await r.keyboard.press("Escape"); await r.waitForTimeout(100);
      const v = await r.evaluate(() => { const e = [...document.querySelectorAll(".title")].find((x) => x.offsetParent); if (!e) return null; const h = e.getBoundingClientRect().height; const f = e.style.flex; e.style.flex = "none"; const n = e.getBoundingClientRect().height; e.style.flex = f; return h - n; });
      if (v === null || v > 4) big.push(`${w}x${h}:${v === null ? "題なし" : "+" + Math.round(v) + "px"}`); }
    check("ホームの題は縦長の画面でも縦に伸びない（820×1180・390×844・1280×800）", big.length === 0, big.join(" ")); await c.close(); }
  await p.evaluate(() => localStorage.clear()); await p.reload(); await p.waitForTimeout(200); check("はじめての練習が始まったその場で「見た」が残る", await p.evaluate(() => { return Object.keys(localStorage).some((k) => { try { return JSON.parse(localStorage.getItem(k)).tut === true; } catch { return false; } }); })); await firstClose(p);
  check("文字の大きさ：はじめは「大きい」（21px）", await p.evaluate(() => getComputedStyle(document.documentElement).fontSize) === "21px");
  await p.evaluate(() => fsSet(3));
  await p.reload(); await p.waitForTimeout(150);
  check("文字の大きさ：「とても大きい」にすると開き直しても残る", await p.evaluate(() => getComputedStyle(document.documentElement).fontSize) === "25px");
  await p.evaluate(() => fsSet(2));
  check("ホームに今日の見つけ方（コツ）が出る", (await p.textContent("#tip")).includes("今日の見つけ方"));

  // 今日の5問：1問目はまちがえる、2問目はヒント2回、ほかはそのまま
  await p.click("#go-d");
  const tags = await p.evaluate(() => __km.load().runs.d.list);
  check("今日の5問は日付から決まる（gen.js の dailyTags と同じ）", JSON.stringify(tags) === JSON.stringify(G.dailyTags(TODAY)));
  check("問題の画面：並びと「？」と大きな選び肢4つ（高さ72px以上）", await p.locator(".seq .tile").count() >= 5 && await p.locator(".tile.ask").count() === 1 && (await p.$$eval(".ch", (b) => b.map((x) => x.getBoundingClientRect().height))).every((h) => h >= 72) && await p.locator(".ch").count() === 4);
  check("問題の並びには読み上げ用の名前がある", (await p.$$eval(".seq .tile", (t) => t.filter((x) => !x.getAttribute("aria-label")).length)) === 0);
  await p.click(`.ch[data-j="${await wrongIdx(p)}"]`);
  check("まちがえると ✕ の印と「ちがう」の文字（色だけで分けない）・知らせは role=status", await p.locator(".ch.ng").count() === 1 && (await p.evaluate(() => getComputedStyle(document.querySelector(".ch.ng"), "::after").content)).includes("ちがう") && (await p.textContent("#msg")).includes("ちがいます") && await p.getAttribute("#msg", "role") === "status");
  // 開き直しても、まちがえた選び肢は残る
  await p.reload(); await p.waitForTimeout(150); await p.click("#go-d");
  check("途中で閉じても続きから（同じ問題・まちがえた印のまま）", await p.locator(".ch.ng").count() === 1 && await p.evaluate(() => __km.cur().i) === 0);
  await solve(p);
  check("正解すると ✓ の印・きまりの説明・★2（まちがい1回）", await p.locator(".ch.ok").count() === 1 && (await p.textContent(".verdict .why")).length > 6 && (await p.getAttribute(".verdict .stars", "aria-label")) === "星2つ");
  await p.click("#next");
  await p.click("#hint");
  check("ヒント1は見るところを言う（答えは言わない）", (await p.textContent("#hintbox")).includes("💡") && await p.locator(".ch.ng").count() === 0);
  await p.click("#hint");
  check("ヒント2はまちがいの選び肢を消し、2つにしぼる・ヒントは2回まで", await p.locator(".ch.ng").count() === 2 && await p.locator("#hint:disabled").count() === 1);
  await p.evaluate(() => { const c = __km.cur(); [...document.querySelectorAll(".ch:not(.ng)")].find((b) => c.P.opts[+b.dataset.j] !== c.P.ans).click(); });
  await p.waitForTimeout(50);
  check("ヒント2のあとに残ったまちがいを選ぶと、正解だけが残る（消した選び肢が戻らない。shared-workflows incidents/2026-11-07-hint-cut-comes-back.md）", await p.locator(".ch.ng").count() === 3 && await p.locator(".ch:not(.ng)").count() === 1);
  await solve(p);
  check("ヒント2回は★1", (await p.getAttribute(".verdict .stars", "aria-label")) === "星1つ");
  await p.click("#next");
  check("次の問題へ進むと、フォーカスが問題（#seq）に移る", await p.evaluate(() => document.activeElement && document.activeElement.id) === "seq");
  for (let i = 2; i < 5; i++) { await solve(p); await p.click("#next"); }
  await p.waitForTimeout(150);
  const s1 = await mem(p);
  check("5問で結果：今日の記録に1問ごとのまちがい（1・3・0・0・0）", JSON.stringify(s1.days[TODAY]?.m) === "[1,3,0,0,0]");
  const share = await p.textContent(".share");
  check("シェアの文に答え・問題を出さない（印だけ）", /第\d+回/.test(share) && /🟢/.test(share) && !/\d+ずつ|曜|時|[あ-ん]{2}の段/.test(share.replace(/第\d+回|\d+\/\d+|まちがいなし|きまり探し/g, "")), share);
  check("まちがいのある日は Ko-fi の一言を出さない", await p.locator(".kofi").count() === 0);
  check("結果に「あと少しの実績」と、続けて遊ぶ・上級のボタン", await p.locator("#achnext").count() === 1 && await p.locator("#go-e").count() === 1 && await p.locator("#go-h").count() === 1);
  check("きまり帳に解いた種類が載る", Object.keys(s1.dex).length === 5);
  await p.click("#back");
  check("今日を終えたら、ホームは「今日の結果を見る」と上級", (await p.textContent("#go-d")).includes("結果") && await p.locator("#go-h").count() === 1);
  // 上級：ヒントなし・3問
  await p.click("#go-h");
  check("上級はヒントのボタンが無い・3問", await p.locator("#hint").count() === 0 && (await p.evaluate(() => __km.load().runs.h.list.length)) === 3);
  for (let i = 0; i < 3; i++) { await solve(p); await p.click("#next"); }
  await p.waitForTimeout(150);
  check("上級の記録は hdays に入る", (await mem(p)).hdays[TODAY]?.m.length === 3);
  // 練習：記録を増やさない
  await p.click("#back"); await p.click("#go-p"); await p.click('.lv button[data-t="2"]');
  const before = await mem(p);
  for (let i = 0; i < 5; i++) { await solve(p); await p.click("#next"); }
  await p.waitForTimeout(150);
  const after = await mem(p);
  check("練習は今日の記録を増やさない（きまり帳の数はふえる）", JSON.stringify(after.days) === JSON.stringify(before.days) && Object.values(after.dex).reduce((a, b) => a + b) === Object.values(before.dex).reduce((a, b) => a + b) + 5);
  // きまり帳からそのきまりだけで練習
  await p.click("#back"); await p.click("#go-dex");
  const firstKind = await p.getAttribute(".book button", "data-k");
  await p.click(".book button");
  check("きまり帳の種類を押すと、そのきまりだけで練習", (await p.evaluate(() => __km.load().runs.p.list)).every((t) => t.startsWith(firstKind + "|")));
  // とことん：🌸3つ、4回目のまちがいで終わる
  await p.click("#back"); await p.click("#go-e");
  check("とことんは🌸3つから", await p.evaluate(() => __km.load().runs.e.life) === 3 && (await p.evaluate(() => __km.load().runs.e.list.length)) === 100);
  await solve(p); await p.click("#next"); await solve(p); await p.click("#next");
  await solve(p, { wrong: 2 }); await p.click("#next");
  await p.click(`.ch[data-j="${await wrongIdx(p)}"]`);
  check("まちがいのたびに🌸がへる", await p.evaluate(() => __km.load().runs.e.life) === 0);
  check("🌸が無いとヒントは押せない", await p.locator("#hint:disabled").count() === 1);
  await p.click(`.ch[data-j="${await wrongIdx(p)}"]`);
  await p.waitForSelector(".verdict.lose", { timeout: 3000 }).catch(() => {});
  check("🌸が無いときにまちがえると「ここまで」（答えときまりを見せる）", await p.locator(".verdict.lose").count() === 1 && (await p.textContent(".verdict.lose")).includes("きまり"));
  // 「ここまで」のあとに開き直しても、続きからにならず結果へ進む（🌸0のまま続けて自己ベストを水増しさせない。2026-11-05 CodeRabbit）
  await p.reload(); await p.waitForTimeout(250);
  check("とことんの「ここまで」は開き直しても続きからにならない", await p.locator("#eres").count() === 1 && await p.locator(".ch").count() === 0);
  check("とことんの自己ベストが残る（3問）", (await mem(p)).ebest === 3 && (await p.textContent("#eres")).includes("3問"));
  {
    // 引き継ぎコードなどで数の所に文字が入っても、画面に HTML として出さない（2026-11-05 CodeRabbit）
    // 正解した直後（次へを押す前）でも「ここでやめる」で終われ、その1問が数に入る（前は cur.done のとき押しても何も起きなかった）
    const q0 = await newPage(); await closeHow(q0);
    await q0.click("#go-e"); await solve(q0);
    check("とことんで正解した直後の「ここでやめる」は、正解した1問を入れた数", (await q0.textContent("#quit")).includes("1問で終える"), await q0.textContent("#quit"));
    await q0.click("#quit"); await q0.waitForTimeout(150);
    check("とことんで正解した直後に「ここでやめる」を押すと結果の画面になり、正解した1問が数に入る", await q0.locator("#eres").count() === 1 && (await q0.textContent("#eres")).includes("1問") && (await mem(q0)).ebest === 1 && !(await mem(q0)).runs.e);
    await q0.context().close();
  }
  {
    const q = await newPage(); await closeHow(q);
    await q.evaluate(() => { const s = JSON.parse(localStorage.getItem("kimari-v1")) || { v: 1 }; s.ebest = '<img id="xss" src=x>'; s.dex = { add: '"><b id="xss2">' }; s.runs = { e: { mode: "e", id: "x", date: "2026-11-05", list: ["add|1"], res: [], life: '"><i id="xss3">' }, h: { list: "bad", res: [] }, p: { mode: "p", id: "y", date: "2026-11-05", list: ["constructor|1"], res: [] }, d: { mode: "d", id: "z", date: "x", list: ["add|1"], res: [] }, a1: { mode: "a", id: "a1", date: "2026-11-04", list: ["add|1"], res: [null] }, a2: { mode: "a", id: "a2", date: "2026-11-03", list: "bad", res: [] }, a3: { mode: "a", id: "a3", date: "2026-11-02", list: ["add|1", "add|2"], res: [{ m: 0 }], cur: { i: 1, tag: "add|2", wrong: "x", hints: 0 } } }; s.days = { "2026-11-05": { m: "x" }, bad: { m: [0] }, "2026-02-30": { m: [0] } }; localStorage.setItem("kimari-v1", JSON.stringify(s)); });
    await q.reload(); await q.waitForTimeout(250);
    const st = await q.evaluate(() => __km.load());
    check("記録の形を直す：数の所の文字は0に・形のちがう途中経過と日ごとの記録は捨てる", st.ebest === 0 && st.dex.add === 0 && st.runs.e.life === 0 && !("h" in st.runs) && !("p" in st.runs) && !("d" in st.runs) && !("a1" in st.runs) && !("a2" in st.runs) && st.runs.a3 && st.runs.a3.cur === null && Object.keys(st.days).length === 0);
    await q.click("#go-e").catch(() => {}); await q.waitForTimeout(150);
    check("記録の文字を HTML として出さない", await q.locator("#xss, #xss2, #xss3").count() === 0);
    await q.context().close();
  }
  {
    // 保存した自信ありの数（ds）も形を確かめる：文字や当たり＞数は捨て、結果の画面に HTML として出さない（2026-11-17 CodeRabbit）
    const q = await newPage(); await closeHow(q);
    await q.evaluate(() => { const s = __km.load(), d = __km.todayKey(); s.runs = { e: { mode: "e", id: "x", date: d, list: ["add|1", "add|2"], res: [{ m: 0 }], ds: { n: '<b id="xssd">', ok: 99 } }, a3: { mode: "a", id: "a3", date: "2026-11-02", list: ["add|1", "add|2"], res: [{ m: 0 }], ds: { n: 2, ok: 5 } }, a4: { mode: "a", id: "a4", date: "2026-11-01", list: ["add|1", "add|2"], res: [{ m: 0 }], ds: { n: 3, ok: 1 } } }; localStorage.setItem(__km.KEY, JSON.stringify(s)); });
    await q.reload(); await q.waitForTimeout(250);
    const st = await q.evaluate(() => __km.load());
    check("保存した自信ありの数の形を直す：文字・当たり＞数は null、正しいものは残る", st.runs.e && st.runs.e.ds === null && st.runs.a3 && st.runs.a3.ds === null && st.runs.a4 && JSON.stringify(st.runs.a4.ds) === '{"n":3,"ok":1}', JSON.stringify([st.runs.e && st.runs.e.ds, st.runs.a3 && st.runs.a3.ds, st.runs.a4 && st.runs.a4.ds]));
    await q.click("#go-e").catch(() => {}); await q.waitForTimeout(150); await q.click("#quit").catch(() => {}); await q.waitForTimeout(150);
    check("壊れた自信ありの数を、とことんの結果に HTML として出さない", await q.locator("#eres").count() === 1 && await q.locator("#xssd").count() === 0 && await q.locator("#surestat").count() === 0);
    await q.context().close();
  }
  // 実績・このゲームについて
  await p.click("#back"); await p.click("#go-ach");
  check("実績は15個で、腕前・集める・続けるの3つの組", await p.locator(".ach").count() === 15 && await p.locator(".agrp").count() === 3 && await p.locator(".ach.got").count() >= 3);
  check("達成した実績は ✓ の文字も付く（色だけで分けない）", (await p.textContent(".ach.got b")).startsWith("✓"));
  await p.click("#back"); await p.click("#f-about");
  check("このゲームについて：言い切らない説明と出典", (await p.textContent("#about")).includes("医療機器ではなく") && await p.locator("#about a").count() >= 4);
  await p.context().close();

  // まちがいなしの日は Ko-fi を1回だけ
  {
    const q = await newPage(); await closeHow(q); await q.click("#go-d");
    for (let i = 0; i < 5; i++) { await solve(q); await q.click("#next"); }
    await q.waitForTimeout(150);
    check("全部まちがいなしで初めて終えたときだけ Ko-fi の一言", await q.locator(".kofi").count() === 1 && (await q.textContent(".big")).includes("まちがいなし"));
    await q.click("#back"); await q.click("#go-d");
    check("結果をもう一度見ても Ko-fi は出さない", await q.locator(".kofi").count() === 0);
    await q.context().close();
  }

  // カレンダー・あとから：過去の日の記録を置いて見る
  {
    const q = await newPage();
    await q.evaluate(([d2, d3]) => { localStorage.setItem("kimari-v1", JSON.stringify({ v: 1, tut: true, days: { [d2]: { m: [0, 0, 0, 0, 0], k: [] }, [d3]: { m: [1, 0, 0, 2, 0], k: [] } }, hdays: {}, adays: {}, dex: {}, runs: {}, kofi: {}, ach: {}, ebest: 0 })); }, [dayBefore(2), dayBefore(3)]);
    await q.reload(); await q.waitForTimeout(150);
    check("ホームの「続けて」は、きのうを休んだら — （休んだ日を責めない）", (await q.textContent(".stats")).includes("—"));
    await q.click("#go-cal");
    const lateList = await q.evaluate(() => __km.lateDays(__km.load()));
    const exp = [1, 4, 5, 6, 7].map(dayBefore).filter((d) => d >= "2026-11-05");
    check("カレンダー：取りこぼした過去7日（第1回より後）を押せる", JSON.stringify(lateList) === JSON.stringify(exp), lateList.join(","));
    check("カレンダー：遊んだ日は★の数の文字も付く", (await q.locator(".cal .c.p3").count()) + (await q.locator(".cal .c.p2").count()) + (await q.locator(".cal .c.p1").count()) >= (dayBefore(3).slice(0, 7) === TODAY.slice(0, 7) ? 2 : 0));
    if (lateList.length) {
      const d = lateList[0];
      await q.evaluate((d) => { const b = document.querySelector(`.cal .miss[data-k="${d}"]`); if (b) b.click(); else { const m = document.querySelector(".calnav #prev"); m && m.click(); } }, d);
      if (!(await q.locator(".ch").count())) await q.click(`.cal .miss[data-k="${d}"]`);
      check("あとから：その日の今日の5問と同じ問題", JSON.stringify(await q.evaluate((d) => __km.load().runs["a:" + d].list, d)) === JSON.stringify(G.dailyTags(d)));
      for (let i = 0; i < 5; i++) { await solve(q); await q.click("#next"); }
      await q.waitForTimeout(150);
      const s = await mem(q);
      check("あとからは adays に入り、今日の記録・続けた日には数えない", s.adays[d] && !s.days[d] && (await q.locator(".share").count()) === 0 && (await q.locator(".kofi").count()) === 0);
    } else check("あとから：遊べる日がある", false, "第1回の日から日がたっていない");
    await q.context().close();
  }

  // 古いタブ：同じ問題を2つのタブで開き、片方で答えたら、もう片方は二重に入れない
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 800 } });
    const a = await newPage(390, ctx); await closeHow(a); await a.click("#go-d");
    const b = await ctx.newPage(); b.on("pageerror", (e) => errors.push(e.message)); await b.goto(url); await b.waitForTimeout(150); await b.click("#go-d");
    await solve(a);
    await b.click(`.ch[data-j="${await ansIdx(b)}"]`);
    await b.waitForTimeout(200);
    const s = await mem(a);
    check("古いタブで同じ問題に答えても二重に数えない", s.runs.d.res.length === 1 && Object.values(s.dex).reduce((x, y) => x + y) === 1);
    // ヒントの数は、別のタブで使った分も減らさない
    await a.click("#next"); await b.goto(url); await b.waitForTimeout(150); await b.click("#go-d");
    await a.click("#hint"); await a.click("#hint");
    await b.click("#hint");
    check("別のタブで使ったヒントの数を減らさない", (await mem(a)).runs.d.cur.hints === 2);
    await ctx.close();
  }

  // スマホ幅・とても大きい文字でもはみ出さない・押す所は44px以上
  {
    const bad = [], small = [];
    for (const [w, fs] of [[320, 3], [390, 2], [320, 1]]) {
      const q = await newPage(w); await closeHow(q);
      await q.evaluate((fs) => (localStorage.setItem("kimari-fs", String(fs)), localStorage.setItem("a11y-v1", JSON.stringify({ ...JSON.parse(localStorage.getItem("a11y-v1") || "{}"), fs: undefined }))), fs); await q.reload(); await q.waitForTimeout(150);
      for (const go of [null, "#go-d", "solve", "#go-cal", "#go-dex", "#go-ach", "#go-e"]) {
        if (go === "solve") { await solve(q); }
        else if (go) { await q.goto(url); await q.waitForTimeout(100); await q.click(go); }
        await q.waitForTimeout(100);
        const ov = await q.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (ov > 0) bad.push(`${w}px 文字${fs} ${go || "ホーム"} ${ov}px`);
        small.push(...(await q.$$eval("button:not([disabled]), a[href]", (bs) => bs.filter((b) => b.checkVisibility() && !b.closest(".cal")).filter((b) => Math.round(b.getBoundingClientRect().height) < 44).map((b) => (b.id || b.className || b.textContent).slice(0, 20)))).map((x) => `${w}/${fs}/${go}:${x}`));
      }
      await q.context().close();
    }
    check("幅320px・とても大きい文字でも横にはみ出さない", bad.length === 0, bad.join(" / "));
    check("押せる所は高さ44px以上", small.length === 0, [...new Set(small)].slice(0, 8).join(","));
  }

  // 見やすさの設定を全部入れても、ページの一番下まで動ける（読み上げの class が html に当たって固まった。2026-11-05）
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 700 } });
    await ctx.addInitScript(() => localStorage.setItem("a11y-v1", JSON.stringify({ read: true, cvd: true, calm: true, say: true, ruby: true })));
    const q = await newPage(390, ctx); await closeHow(q);
    const r = await q.evaluate(() => { window.scrollTo(0, 1e5); const f = document.querySelector("footer").getBoundingClientRect(); return [scrollY, Math.round(f.bottom), innerHeight, getComputedStyle(document.documentElement).position]; });
    check("見やすさの設定を全部入れても、いちばん下まで動ける（html が固定されない）", r[0] > 0 && r[1] <= r[2] && r[3] === "static", r.join(","));
    await ctx.close();
  }
  // キーボードだけで遊べる（Tab と Enter）
  {
    const q = await newPage(); await closeHow(q);
    await q.focus("#go-d"); await q.keyboard.press("Enter"); await q.waitForTimeout(100);
    const j = await ansIdx(q);
    await q.focus(`.ch[data-j="${j}"]`); await q.keyboard.press("Enter"); await q.waitForTimeout(100);
    check("キーボードだけで選んで答えられる", await q.locator(".verdict").count() === 1);
    await q.context().close();
  }
  // 1問を深くする：自信をかける・復習（shared-workflows routines/game-dev.md「1問を深くする」・depth.js）
  {
    const DK = "kimari-depth", dpOf = (q) => q.evaluate((k) => JSON.parse(localStorage.getItem(k) || "{}"), DK);
    const setRv = (q, rv, only) => q.evaluate(([k, rv, only]) => { const d = JSON.parse(localStorage.getItem(k) || '{"v":1}'); d.rv = only ? rv : Object.assign(d.rv || {}, rv); localStorage.setItem(k, JSON.stringify(d)); }, [DK, rv, only]);
    const dayAfter = (n) => new Date(Date.parse(TODAY) + n * 864e5).toISOString().slice(0, 10);
    const q = await newPage(); await closeHow(q);
    await q.click("#go-d"); await q.waitForTimeout(100);
    const sb = await q.$eval("#dp-sure", (b) => [b.getBoundingClientRect().height, b.getAttribute("aria-pressed"), b.textContent]);
    check("問題の画面に「🎯 自信あり？」のボタン（高さ44px以上・押す前は ✓ なし）", Math.round(sb[0]) >= 44 && sb[1] === "false" && !sb[2].includes("✓"), String(sb[0]));
    await q.click("#dp-sure");
    check("自信のボタンを押すと ✓ が出る（色だけで分けない）", (await q.getAttribute("#dp-sure", "aria-pressed")) === "true" && (await q.textContent("#dp-sure")).includes("✓"));
    const t1 = await q.evaluate(() => __km.cur().tag);
    await q.click(`.ch[data-j="${await wrongIdx(q)}"]`); await q.waitForTimeout(100);
    check("自信ありでまちがえると、知らせに「思いこみ」と出て、自信は変えられない", (await q.textContent("#msg")).includes("思いこみ") && (await q.locator("#dp-sure:disabled").count()) === 1);
    check("まちがえたその時に復習へ入る（解き終えずにやめても残る）", !!((await dpOf(q)).rv || {})[t1]);
    await q.click(`.ch[data-j="${await ansIdx(q)}"]`); await q.waitForSelector(".verdict");
    check("正解の説明に「自信ありでまちがえた」と出る", (await q.textContent(".verdict")).includes("自信ありでまちがえた"));
    await q.click("#next");
    check("次の問題には自信のボタンが出直す", (await q.locator("#dp-sure").count()) === 1);
    for (let i = 1; i < 5; i++) { await solve(q); await q.click("#next"); }
    await q.waitForTimeout(100);
    check("終えた直後の結果に「自信ありの当たり 0/1」が出る", (await q.locator("#surestat").count()) === 1 && (await q.textContent("#surestat")).includes("0/1"));
    let dp = await dpOf(q);
    check("まちがえた・ヒントを使った問題だけ復習に入る・自信は1回だけ数える", Object.keys(dp.rv || {}).join() === t1 && dp.sure === 1 && dp.sureOk === 0, Object.keys(dp.rv || {}).join() + " sure=" + dp.sure);
    const before = JSON.stringify((await mem(q)).days);
    await q.goto(url); await q.waitForTimeout(150);
    check("日の来ていない復習は、ホームに出ない", (await q.locator("#go-r").count()) === 0);
    await setRv(q, { [t1]: { s: 0, due: "2026-01-01", t: 1 } });
    await q.goto(url); await q.waitForTimeout(150);
    check("日を進めると（日の来た復習があると）、ホームに「復習 1問」", ((await q.locator("#go-r").count()) ? await q.textContent("#go-r") : "").includes("復習 1問"));
    await q.click("#go-r"); await q.waitForTimeout(100);
    check("復習の画面は「復習」と出る・同じ問題", (await q.textContent("header")).includes("復習") && await q.evaluate(() => __km.cur().tag) === t1);
    await q.click("#dp-sure"); await solve(q);
    check("自信ありで正解すると「自信ありで当てた」", (await q.textContent(".verdict")).includes("自信ありで当てた"));
    await q.click("#next"); await q.waitForTimeout(100);
    dp = await dpOf(q);
    check("復習を終えると結果は「復習」・今日の記録は増えない・シェアは出ない", (await q.textContent("h1")).includes("復習") && JSON.stringify((await mem(q)).days) === before && (await q.locator("#share").count()) === 0);
    check("復習で一度で正解すると、次は3日後へ進む", dp.rv[t1] && dp.rv[t1].s === 1 && dp.rv[t1].due === dayAfter(3) && dp.sureOk === 1);
    await q.goto(url); await q.waitForTimeout(150);
    check("復習を終えたら、ホームの「復習」は消える", (await q.locator("#go-r").count()) === 0);
    await setRv(q, { "nai|1": { s: 0, due: "2026-01-01", t: 2 }, "constructor|x": { s: 0, due: "2026-01-01", t: 3 } });
    await q.goto(url); await q.waitForTimeout(150);
    check("作り直せない鍵（無い種類・constructor）は復習に数えず、ホームも出る", (await q.locator("#go-d").count()) === 1 && (await q.locator("#go-r").count()) === 0);
    // 復習の途中でヒントを使って日の来た問題が0になっても、ホームの「復習の続きから」で戻れる
    await setRv(q, { [t1]: { s: 0, due: "2026-01-01", t: 9 } }, true);
    await q.goto(url); await q.waitForTimeout(150); await q.click("#go-r"); await q.click("#hint"); await q.waitForTimeout(100);
    check("復習の途中でヒントを使うと、その時に1日後へ戻る", (await dpOf(q)).rv[t1].due === dayAfter(1));
    await q.goto(url); await q.waitForTimeout(150);
    check("復習の途中で日の来た問題が0になっても、ホームの「復習の続きから」で戻れる", ((await q.locator("#go-r").count()) ? await q.textContent("#go-r") : "").includes("続きから"));
    await q.click("#go-r"); await q.waitForTimeout(100);
    check("復習の続きは同じ問題・使ったヒントはそのまま", await q.evaluate(() => __km.cur().tag) === t1 && await q.evaluate(() => __km.cur().hints) === 1);
    // 別のタブで先に進んだ古い画面でヒントを押しても、復習の段は戻らない
    await q.evaluate((t) => { __km.save((s) => { s.runs.r.res.push({ m: 0 }); s.runs.r.cur = null; }); const d = JSON.parse(localStorage.getItem("kimari-depth")); d.rv[t] = { s: 2, due: "2099-01-01", t: 99 }; localStorage.setItem("kimari-depth", JSON.stringify(d)); }, t1);
    await q.click("#hint"); await q.waitForTimeout(100);
    check("別のタブで先に進んだ古い画面でヒントを押しても、復習の段は戻らない", (await dpOf(q)).rv[t1].s === 2);
    const m2 = await mem(q);
    check("復習はカレンダー・あとから・連続の記録に入らない", Object.keys(m2.days).length === 1 && Object.keys(m2.adays).length === 0);
    // とことんで🌸が尽きてまちがえた問題も復習に入る
    await q.evaluate(() => { __km.save((s) => { s.runs.r = null; }); localStorage.setItem("kimari-depth", '{"v":1}'); });
    await q.goto(url); await q.waitForTimeout(150); await q.click("#go-e"); await q.waitForTimeout(100);
    await q.evaluate(() => __km.save((s) => { s.runs.e.life = 0; }));
    const te = await q.evaluate(() => __km.cur().tag);
    await q.click(`.ch[data-j="${await wrongIdx(q)}"]`); await q.waitForTimeout(100);
    check("とことんで🌸が尽きてまちがえた問題も復習に入る", !!((await dpOf(q)).rv || {})[te]);
    await q.context().close();
  }
} catch (e) { check("ブラウザでの検査が最後まで動く", false, e.stack.split("\n").slice(0, 3).join(" ")); }

// 深さの部品（shared-workflows template/qa/depth-check.mjs）
{ const e = await checkDepth(readFileSync(path.join(root, "depth.js"), "utf8")); check("depth.js（自信をかける・復習）の動き", e.length === 0, e.join(" / ")); }
// 引き継ぎコード（shared-workflows template/qa/transfer-check.mjs）
try {
  const sample = { "kimari-v1": JSON.stringify({ v: 1, tut: true, days: { "2026-11-05": { m: [0, 1, 0, 0, 2], k: ["week", "add", "clock", "kana2", "alt"] } }, hdays: {}, adays: {}, dex: { week: 1, add: 1, clock: 1, kana2: 1, alt: 1 }, runs: {}, kofi: {}, ach: {}, ebest: 7, t: 1 }), "kimari-fs": "3", "kimari-depth": JSON.stringify({ v: 1, rv: { "add|x1": { s: 1, due: "2026-11-20", t: 5 } } }) }; // 復習の記録も引き継ぐかを見る
  await checkTransfer({ browser: unpinnedBrowser, url, game: "kimari-sagashi", sample, check, open: async (pg) => { await firstClose(pg); } });
} catch (e) { check("引き継ぎの検査が最後まで動く", false, e.message.split("\n")[0]); }
// 保存に失敗したら知らせる（2026-11-07 暑さ指数よみで見つけた。黙って記録が消えないように）
{ const ps = await browser.newPage(); await ps.goto(url); await ps.waitForTimeout(200);
  check("保存に失敗したら、保存できるまで知らせ続け、保存できたら消す", await ps.evaluate(async () => { const orig = Storage.prototype.setItem; Storage.prototype.setItem = function () { throw new Error("full"); }; save(() => {}); save(() => {}); const one = document.querySelectorAll("#savewarn").length === 1 && document.getElementById("savewarn").textContent.includes("保存できませんでした"); await new Promise((r) => setTimeout(r, 2500)); const stay = !!document.getElementById("savewarn"); Storage.prototype.setItem = orig; save(() => {}); return one && stay && !document.getElementById("savewarn"); }));
  check("保存できない帯は画面のいちばん上に場所を取り（ボタンに重ならない）、読み上げの知らせにも出し、ほかの知らせのあとも警告が残る・保存できたら帯と警告が消え、ほかの知らせは残る", await ps.evaluate(async () => { const W = "保存できませんでした", tick = () => new Promise((r) => setTimeout(r, 50)); const orig = Storage.prototype.setItem; Storage.prototype.setItem = function () { throw new Error("full"); }; save(() => {}); const b = document.getElementById("savewarn"); const top = !!b && document.body.firstElementChild === b && getComputedStyle(b).position === "sticky"; const l = document.getElementById("live"); let live = true, kept = true, other = true; if (l) { live = l.textContent.includes(W); l.textContent = ""; await tick(); l.textContent = "べつの知らせ"; await tick(); kept = l.textContent.includes("べつの知らせ") && l.textContent.includes(W); } Storage.prototype.setItem = orig; save(() => {}); await tick(); if (l) other = l.textContent === "べつの知らせ"; return top && live && kept && other && !document.getElementById("savewarn"); }));
  check("保存できない帯は、長い画面を下までスクロールしても画面の上に見えている（body の高さで止まらない）", await ps.evaluate(async () => { const orig = Storage.prototype.setItem; Storage.prototype.setItem = function () { throw new Error("full"); }; save(() => {}); const pad = document.createElement("div"); pad.style.height = "3000px"; document.body.appendChild(pad); scrollTo(0, document.documentElement.scrollHeight); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); const b = document.getElementById("savewarn"), r = b && b.getBoundingClientRect(); const ok = !!r && scrollY > 1000 && r.top >= -1 && r.top < 5; pad.remove(); scrollTo(0, 0); Storage.prototype.setItem = orig; save(() => {}); return ok && !document.getElementById("savewarn"); }));
  await ps.close(); }
{ // 知らせ（.toast）は下のボタンを塞がない（shared-workflows incidents/2026-11-17-known-game-bugs-spread.md）
  const pt = await browser.newPage(); await pt.goto(url);
  check("知らせ（.toast）が出ていても、その下のボタンを押せる（pointer-events:none）", await pt.evaluate(() => { const d = document.createElement("div"); d.className = "toast"; document.body.appendChild(d); const v = getComputedStyle(d).pointerEvents; d.remove(); return v === "none"; }));
  await pt.close(); }
await browser.close();
server.close();
check("画面のエラーが無い", errors.length === 0, errors.slice(0, 3).join(" | "));

{ // 見やすさ・読みやすさ・偏り（shared-workflows template/qa/a11y.mjs の写し）
  const { spawnSync } = await import("node:child_process");
  const a = spawnSync(process.execPath, [path.join(root, "qa", "a11y.mjs")], { encoding: "utf8", env: process.env });
  check("見やすさ・読みやすさの検査（qa/a11y.mjs。中身は qa-report/a11y.md）", a.status === 0, (a.stdout.match(/^- ❌.*$/gm) || []).join(" / ") || (a.status ? a.stderr.slice(-300) : ""));
}

const ng = results.filter((r) => !r.ok);
const md = `# きまり探し QA\n\n${results.map((r) => `- ${r.ok ? "✅" : "❌"} ${r.name}${r.detail ? `（${r.detail}）` : ""}`).join("\n")}\n\n${ng.length ? `❌ ${ng.length}件` : `✅ ${results.length}項目すべて通過`}\n`;
mkdirSync(path.join(root, "qa-report"), { recursive: true });
writeFileSync(path.join(root, "qa-report/report.md"), md);
console.log(md);
process.exit(ng.length ? 1 : 0);
