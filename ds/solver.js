// SPDX-License-Identifier: AGPL-3.0-or-later
/* === 智慧网课助手：解題後端（OpenAI 相容 API，任選服務商）＋自帶聯網搜索。設定存在 chrome.storage.local 的 ds_cfg === */
var __DS_DEFAULT_CFG = {
  baseUrl: "https://api.deepseek.com",
  apiKey: "",
  model: "deepseek-flash",
  visionModel: "",                       // 空＝跟答題模型相同
  effort: "low",                         // none / minimal / low / medium / high / xhigh / max / ultra（與 Hermes 同一組）
  search: true,                          // 聯網搜索（模型自己決定要不要搜）
  searchUrl: "https://sear.g18.uk",      // SearXNG 相容的搜索服務，可自行更換
  searchCount: 6,
  timeoutMs: 90000,
  maxTokens: 2048,
};
var __DS_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

function __dsNormEffort(e) {
  e = String(e || "").toLowerCase();
  if (e === "off") return "none";                       // 舊版設定值
  return __DS_EFFORTS.indexOf(e) >= 0 ? e : "low";
}
function __dsBase(u) {
  return String(u || "").trim().replace(/\/+$/, "").replace(/\/chat\/completions$/i, "").replace(/\/+$/, "");
}
function __dsKind(base) { return /(^|\.)deepseek\.com(\/|$)/i.test(String(base || "").replace(/^https?:\/\//i, "")) ? "deepseek" : "generic"; }

async function __dsGetCfg(override) {
  let saved = {};
  try { saved = (await chrome.storage.local.get("ds_cfg")).ds_cfg || {}; } catch (_) {}
  const cfg = Object.assign({}, __DS_DEFAULT_CFG, saved, override || {});
  cfg.effort = __dsNormEffort(cfg.effort);
  cfg.baseUrl = __dsBase(cfg.baseUrl) || __DS_DEFAULT_CFG.baseUrl;
  cfg.searchUrl = String(cfg.searchUrl || "").trim().replace(/\/+$/, "");
  cfg.search = !!cfg.search && !!cfg.searchUrl;
  cfg.searchCount = Math.min(10, Math.max(1, Number(cfg.searchCount) || 6));
  return cfg;
}

function __dsExtractJson(text) {
  let t = String(text || "").trim();
  t = t.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try { return JSON.parse(t); } catch (_) {}
  // 取最後一個含 "answer" 的 {...}
  let best = null, depth = 0, start = -1;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === "{") { if (depth === 0) start = i; depth++; }
    else if (c === "}" && depth > 0) {
      depth--;
      if (depth === 0 && start >= 0) {
        const piece = t.slice(start, i + 1);
        if (/"answer"/.test(piece)) { try { best = JSON.parse(piece); } catch (_) {} }
      }
    }
  }
  return best;
}

var __dsLastOpen = 0;
function __dsNeedKey() {
  try {
    const now = Date.now();
    if (now - __dsLastOpen > 60000) { __dsLastOpen = now; chrome.runtime.openOptionsPage(); }
  } catch (_) {}
}

/* ---------- 思考強度 → 各家 API 的實際參數 ---------- */
function __dsEffortWire(kind, effort) {
  if (effort === "__drop") return kind === "deepseek" ? { thinking: { type: "enabled" } } : {};
  if (kind === "deepseek") {                              // DeepSeek：開關＋ low / high / max 三檔
    if (effort === "none") return { thinking: { type: "disabled" } };
    const m = { minimal: "low", low: "low", medium: "high", high: "high", xhigh: "max", max: "max", ultra: "max" };
    return { thinking: { type: "enabled" }, reasoning_effort: m[effort] || "low" };
  }
  return { reasoning_effort: effort === "ultra" ? "max" : effort };   // 其餘走 OpenAI 相容寫法，ultra 夾到 max
}
function __dsStepDown(e) {                                // 服務商不認某一檔時往下降一檔，最後整個拿掉
  const ladder = ["max", "xhigh", "high", "medium", "low", "minimal"];
  if (e === "ultra") return "xhigh";
  const i = ladder.indexOf(e);
  return i >= 0 && i < ladder.length - 1 ? ladder[i + 1] : "__drop";
}
function __dsMaxTokens(cfg, effort) {
  const base = cfg.maxTokens || 2048;
  if (effort === "none" || effort === "__drop") return base;
  if (effort === "xhigh" || effort === "max" || effort === "ultra") return Math.max(base, 8192);
  return Math.max(base, 4096);
}

/* ---------- 通用呼叫：OpenAI 相容 /chat/completions（可串流），遇到不支援的參數自動調整重試 ---------- */
async function __dsReadStream(resp, io) {
  const reader = resp.body.getReader(), dec = new TextDecoder();
  let buf = "", content = "", reasoning = "", finish = "";
  const calls = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const d = line.slice(5).trim();
      if (d === "[DONE]") continue;
      let j; try { j = JSON.parse(d); } catch (_) { continue; }
      const ch = j.choices && j.choices[0];
      if (!ch) continue;
      const dl = ch.delta || {};
      if (dl.content) { content += dl.content; if (io.onText) io.onText(dl.content); }
      if (dl.reasoning_content) reasoning += dl.reasoning_content;
      if (dl.tool_calls) for (const tc of dl.tool_calls) {
        const i = tc.index === undefined ? 0 : tc.index;
        const c = calls[i] || (calls[i] = { id: "", type: "function", function: { name: "", arguments: "" } });
        if (tc.id) c.id = tc.id;
        if (tc.function) { if (tc.function.name) c.function.name += tc.function.name; if (tc.function.arguments) c.function.arguments += tc.function.arguments; }
      }
      if (ch.finish_reason) finish = ch.finish_reason;
    }
  }
  const tcs = calls.filter(Boolean);
  return { message: { role: "assistant", content, reasoning_content: reasoning || undefined, tool_calls: tcs.length ? tcs : undefined }, finish };
}

function __dsFail(code, msg) { const e = new Error(msg); e.code = code; return e; }

async function __dsChatCompletion(cfg, p, io) {
  io = io || {};
  const kind = __dsKind(cfg.baseUrl);
  let effort = p.effort || "none";
  let useMCT = false, dropJson = false, toolsOn = !!(p.tools && p.tools.length), toolsDropped = false, last = "";
  for (let attempt = 0; attempt < 9; attempt++) {
    const body = { model: p.model, messages: p.messages, stream: !!io.stream };
    const mt = p.maxTokens || __dsMaxTokens(cfg, effort);
    if (useMCT) body.max_completion_tokens = mt; else body.max_tokens = mt;
    Object.assign(body, __dsEffortWire(kind, effort));
    if (toolsOn) body.tools = p.tools;
    else if (p.json && !dropJson) body.response_format = { type: "json_object" };
    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    if (io.signal) { if (io.signal.aborted) throw __dsFail("abort", "已取消"); io.signal.addEventListener("abort", onAbort); }
    const timer = setTimeout(() => ctrl.abort(), (cfg.timeoutMs || 90000) * (io.stream ? 2 : 1));
    try {
      const r = await fetch(cfg.baseUrl + "/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + cfg.apiKey },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      if (r.ok) {
        let res;
        const ct = String(r.headers.get("content-type") || "");
        if (io.stream && r.body && /event-stream/i.test(ct)) res = await __dsReadStream(r, io);
        else {
          const data = await r.json();
          const ch = data.choices && data.choices[0];
          res = { message: (ch && ch.message) || {}, finish: (ch && ch.finish_reason) || "" };
          if (io.stream && io.onText && res.message.content) io.onText(res.message.content);
        }
        res.toolsDropped = toolsDropped; res.effortUsed = effort; res.kind = kind;
        return res;
      }
      const errText = await r.text().catch(() => "");
      last = "HTTP " + r.status + (errText ? " " + errText.slice(0, 200) : "");
      if (r.status === 401 || r.status === 403) throw __dsFail("auth", "API Key 无效或没有权限（HTTP " + r.status + "）");
      if (r.status === 402) throw __dsFail("balance", "账户余额不足（HTTP 402），请充值");
      if (r.status === 400 || r.status === 422) {
        if (/max_completion_tokens/i.test(errText) && !useMCT) { useMCT = true; continue; }
        if (/reasoning|thinking/i.test(errText) && effort !== "__drop") { effort = __dsStepDown(effort); continue; }
        if (/tool|function/i.test(errText) && toolsOn) { toolsOn = false; toolsDropped = true; continue; }
        if (/response_format|json_object|json_schema/i.test(errText) && !dropJson) { dropJson = true; continue; }
        throw __dsFail("http", "请求被拒绝：" + last);
      }
      if (r.status === 429 || r.status >= 500) { await new Promise((ok) => setTimeout(ok, 1200 * (attempt + 1))); continue; }
      throw __dsFail("http", "请求失败：" + last);
    } catch (err) {
      if (err && err.code) throw err;
      if (io.signal && io.signal.aborted) throw __dsFail("abort", "已取消");
      last = String((err && err.message) || err);
      if (attempt >= 2) throw __dsFail("net", "网络请求失败：" + last);
      await new Promise((ok) => setTimeout(ok, 1200 * (attempt + 1)));
    } finally {
      clearTimeout(timer);
      if (io.signal) io.signal.removeEventListener("abort", onAbort);
    }
  }
  throw __dsFail("http", "请求失败：" + last);
}

/* ---------- 聯網搜索：呼叫 SearXNG 相容的 JSON 介面，讓任何模型都能用 ---------- */
async function __dsWebSearch(cfg, query) {
  const q = String(query || "").trim();
  if (!q) return { text: "搜索关键词为空。", n: 0 };
  if (!cfg.searchUrl) return { text: "未配置搜索服务。", n: 0 };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const r = await fetch(cfg.searchUrl + "/search?format=json&q=" + encodeURIComponent(q), { signal: ctrl.signal, credentials: "omit" });
    if (!r.ok) return { text: "搜索服务返回 HTTP " + r.status + "。", n: 0 };
    const j = await r.json();
    const seen = new Set(), lines = [];
    for (const a of (j.answers || []).slice(0, 2)) { const t = typeof a === "string" ? a : (a && a.answer) || ""; if (t) lines.push("答案：" + String(t).slice(0, 300)); }
    for (const it of (j.results || [])) {
      if (!it.url || seen.has(it.url)) continue;
      seen.add(it.url);
      lines.push(`${seen.size}. ${String(it.title || "").slice(0, 120)}\n   ${it.url}\n   ${String(it.content || "").replace(/\s+/g, " ").slice(0, 260)}`);
      if (seen.size >= cfg.searchCount) break;
    }
    return { text: lines.length ? lines.join("\n") : "没有搜到结果。", n: seen.size };
  } catch (err) {
    return { text: "搜索失败：" + String((err && err.message) || err), n: 0 };
  } finally { clearTimeout(timer); }
}
var __DS_SEARCH_TOOL = {
  type: "function",
  function: {
    name: "web_search",
    description: "联网搜索。遇到事实、时事、具体数据、专有名词或没把握的内容时调用，传入搜索关键词，返回前几条网页标题、网址和摘要。",
    parameters: { type: "object", properties: { query: { type: "string", description: "搜索关键词" } }, required: ["query"] },
  },
};

/* 帶搜索工具的對話：模型可呼叫 web_search（最多 3 輪）；服務商不支援工具時改成「先搜一次再把結果附上」 */
async function __dsRunWithTools(cfg, p, io) {
  const kind = __dsKind(cfg.baseUrl);
  const messages = p.messages.slice();
  let searched = 0, effortUsed = p.effort;
  const wantTools = !!cfg.search;
  let tools = wantTools ? [__DS_SEARCH_TOOL] : null;
  for (let round = 0; round < 4; round++) {
    const res = await __dsChatCompletion(cfg, Object.assign({}, p, { messages, tools: round < 3 ? tools : null }), io);
    effortUsed = res.effortUsed;
    const msg = res.message || {};
    if (res.toolsDropped && wantTools && !searched) {
      const lastUser = [...messages].reverse().find((m) => m.role === "user");
      const qt = lastUser ? (typeof lastUser.content === "string" ? lastUser.content : (lastUser.content.find((c) => c.type === "text") || {}).text || "") : "";
      const s = await __dsWebSearch(cfg, qt.replace(/\s+/g, " ").slice(0, 120));
      searched++;
      if (s.n) messages.unshift({ role: "system", content: "以下是联网搜索结果，仅供参考，请自行判断：\n" + s.text });
      tools = null;
      continue;
    }
    if (msg.tool_calls && msg.tool_calls.length && round < 3) {
      const asst = { role: "assistant", content: msg.content || "", tool_calls: msg.tool_calls };
      if (kind === "deepseek" && msg.reasoning_content !== undefined) asst.reasoning_content = msg.reasoning_content;
      messages.push(asst);
      for (const tc of msg.tool_calls) {
        let args = {}; try { args = JSON.parse((tc.function && tc.function.arguments) || "{}"); } catch (_) {}
        const s = tc.function && tc.function.name === "web_search" ? await __dsWebSearch(cfg, args.query) : { text: "未知工具。", n: 0 };
        searched++;
        messages.push({ role: "tool", tool_call_id: tc.id, content: s.text });
      }
      continue;
    }
    return { message: msg, searched, effortUsed, kind, messages };
  }
  return { message: { content: "" }, searched, effortUsed, kind, messages };
}

/* ---------- 網課解題（托管答題用） ---------- */
async function __dsSolveExercise(req, override) {
  const fail = (msg) => ({ errNo: 5001, errstr: String(msg) });
  try {
    const cfg = await __dsGetCfg(override);
    if (!cfg.apiKey) { __dsNeedKey(); return fail("尚未设置 API Key：请在扩展的设置页填写"); }
    const type = String(req.questionType || "");
    const text = String(req.questionText || "").trim();
    const rawOpts = Array.isArray(req.options) ? req.options : [];
    const opts = rawOpts
      .map((o) => (typeof o === "string" ? o : (o && (o.text || o.content || o.label)) || ""))
      .map((o) => String(o).trim())
      .filter(Boolean);
    let img = String(req.base64 || "").trim();
    if (img && !/^data:/i.test(img)) img = "data:image/jpeg;base64," + img;
    const useImg = !!img;
    if (!text && !opts.length && !useImg) return fail("题目没有文字内容，也没有可用的截图");

    const hasLetter = (s) => /^[A-Z][\s.．、)）:：]/.test(s);
    const lettered = opts.map((o, i) => (hasLetter(o) ? o : String.fromCharCode(65 + i) + "、" + o));
    const blankNum = Number(req.blankNum) || 0;
    const isMulti = /多选|多選|multi|checkbox/i.test(type);
    const isJudge = /判断|判斷|true.?false|judge/i.test(type);
    const isBlank = /填空|fill|blank|cloze/i.test(type) || blankNum > 0;
    const isChoice = opts.length > 0 && !isBlank;
    const imgChoice = !isChoice && !isBlank && useImg && /单选|單選|多选|多選|选择|choice/i.test(type);

    let rule, kind;
    if (isChoice) {
      kind = "choice";
      rule = isMulti
        ? '這是多選題。只回傳 JSON：{"answer":"所有正確選項的字母，例如 ACD"}'
        : isJudge
          ? '這是判斷題。只回傳 JSON：{"answer":"正確選項的字母，例如 A"}'
          : '這是單選題。只回傳 JSON：{"answer":"唯一正確選項的字母，例如 B"}';
    } else if (imgChoice) {
      kind = "imgchoice";
      rule = isMulti
        ? '選項在圖片裡。這是多選題。只回傳 JSON：{"answer":"所有正確選項的字母，例如 ACD"}'
        : '選項在圖片裡。這是單選題。只回傳 JSON：{"answer":"唯一正確選項的字母，例如 B"}';
    } else if (isJudge) {
      kind = "judge";
      rule = '這是判斷題。只回傳 JSON：{"answer":"正确"} 或 {"answer":"错误"}';
    } else if (isBlank) {
      kind = "blank";
      const n = blankNum || 1;
      rule = `這是填空題，共 ${n} 個空，按順序作答。只回傳 JSON：{"answer":["第1空","第2空",...]}，陣列長度必須是 ${n}，每項只寫答案本身，不要編號、不要解釋。`;
    } else {
      kind = "text";
      rule = '這是主觀題。只回傳 JSON：{"answer":"完整、簡潔、可直接作答的答案"}';
    }

    const system =
      "你是大學課程的答題助手。根據題目作答，最終回覆只輸出符合要求的 JSON，不要多餘文字或 Markdown。" +
      "題目若含 LaTeX 或公式，答案裡數學式用純文字寫法。" +
      (cfg.search ? "題目涉及事實、時事、具體數據、專有名詞或你沒把握時，先呼叫 web_search 查證再作答（搜索結果僅供參考）。" : "") +
      (req.courseName ? `課程：${req.courseName}。` : "") +
      (req.chapterName ? `章節：${req.chapterName}。` : "");
    const userText =
      `題型：${type || "未標註"}\n題目：${text || "（見圖片）"}\n` +
      (isChoice ? "選項：\n" + lettered.join("\n") + "\n" : "") +
      (useImg ? "（附圖是這題的截圖，文字與圖不一致時以圖為準。）\n" : "") +
      "\n" + rule;
    const user = useImg
      ? [{ type: "text", text: userText }, { type: "image_url", image_url: { url: img } }]
      : userText;

    let model = cfg.model || __DS_DEFAULT_CFG.model;
    if (useImg) {
      model = cfg.visionModel || model;
      if (__dsKind(cfg.baseUrl) === "deepseek" && /pro/i.test(model) && !/flash/i.test(model)) model = "deepseek-flash";   // DeepSeek pro 不能識圖
    }

    const ctl = new AbortController();
    const deadline = setTimeout(() => ctl.abort(), 150000);        // 單題總時限；網頁端 170 秒才放棄，這裡先收尾，避免卡到被判超時
    let lastErr = "模型没有返回可用答案";
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const msgs = [{ role: "system", content: system }, { role: "user", content: user }];
        if (attempt > 0) msgs.push({ role: "user", content: "上一次的回覆格式不符合要求。請嚴格只輸出符合要求的 JSON，不要任何其他文字。" });
        let result;
        try {
          result = await __dsRunWithTools(cfg, { model, messages: msgs, effort: cfg.effort, json: true }, { signal: ctl.signal });
        } catch (e) {
          if (e && e.code === "auth") __dsNeedKey();
          if (e && e.code === "abort") return fail("答题超时（超过 150 秒）");
          return fail((e && e.message) || e);
        }
        const searched = result.searched > 0;
        const parsed = __dsExtractJson((result.message || {}).content || "");
        const ans = parsed && parsed.answer;
        const lastTry = attempt === 1;
        if (ans === undefined || ans === null || ans === "") { lastErr = "模型没有返回可用答案"; continue; }

        let option;
        if (kind === "imgchoice") {
          const letters = [...new Set(String(Array.isArray(ans) ? ans.join("") : ans).toUpperCase().replace(/[^A-Z]/g, "").split(""))];
          if (!letters.length) { lastErr = "没读到选项字母"; continue; }
          option = (isMulti ? letters : letters.slice(0, 1)).join("");
        } else if (kind === "choice") {
          const letters = String(Array.isArray(ans) ? ans.join("") : ans).toUpperCase().replace(/[^A-Z]/g, "");
          const valid = new Set(lettered.map((_, i) => String.fromCharCode(65 + i)));
          let picked = [...new Set(letters.split(""))].filter((c) => valid.has(c));
          if (!isMulti) picked = picked.slice(0, 1);
          if (!picked.length) { lastErr = "答案字母不在选项内：" + letters; continue; }
          option = picked.join("");
        } else if (kind === "judge") {
          const s = String(ans);
          option = /^(对|對|正确|正確|true|t|是|√|✓)$/i.test(s.trim()) ? "正确" : "错误";
        } else if (kind === "blank") {
          let arr = (Array.isArray(ans) ? ans : String(ans).split("#")).map((x) => String(x).trim()).filter((x) => x !== "");
          const n = blankNum || arr.length;
          if (!arr.length) { lastErr = "填空答案为空"; continue; }
          if (blankNum && arr.length !== n) {
            if (!lastTry) { lastErr = `填空数量对不上（要 ${n}，得到 ${arr.length}）`; continue; }
            arr = arr.slice(0, n); while (arr.length < n) arr.push("无");     // 第二次還對不上：截斷或補齊，保證一定有東西填、托管不會因此卡住
          }
          option = arr.join("#");
        } else {
          option = String(Array.isArray(ans) ? ans.join("\n") : ans).trim();
        }
        return { errNo: 0, data: { option: option, answer: option, searched: searched, model: model } };
      }
      return fail(lastErr);
    } finally { clearTimeout(deadline); }
  } catch (err) {
    return fail((err && err.message) || err);
  }
}

/* ---------- 設定頁用：模型列表 / 餘額 / 測試連線 / 測試搜索 / 試答一題 ---------- */
async function __dsHandleAdmin(msg) {
  const cfg = await __dsGetCfg(msg.cfg);
  if (msg.__ds === "test-solve") return await __dsSolveExercise(msg.req, msg.cfg);
  if (msg.__ds === "search-test") {
    if (!cfg.searchUrl) return { ok: false, error: "还没填搜索服务地址" };
    const s = await __dsWebSearch(Object.assign({}, cfg, { searchCount: 3 }), msg.query || "DeepSeek");
    return { ok: s.n > 0, count: s.n, sample: s.n ? s.text.split("\n")[0] : s.text };
  }
  if (!cfg.apiKey) return { ok: false, error: "还没填 API Key" };
  const H = { Authorization: "Bearer " + cfg.apiKey };
  if (msg.__ds === "models") {
    const r = await fetch(cfg.baseUrl + "/models", { headers: H });
    const j = await r.json().catch(() => ({}));
    const list = (j.data || j.models || []).map((m) => (typeof m === "string" ? m : m.id || m.name)).filter(Boolean);
    return { ok: r.ok, status: r.status, models: list, error: r.ok ? "" : String((j.error && (j.error.message || j.error)) || ("HTTP " + r.status)) };
  }
  if (msg.__ds === "ping") {                                   // 沒有 /models 的服務商：直接發一句最小的對話驗證 Key 與模型
    try {
      const res = await __dsChatCompletion(cfg, { model: cfg.model, messages: [{ role: "user", content: "回复 ok" }], effort: "none", maxTokens: 16 }, {});
      return { ok: true, reply: String((res.message && res.message.content) || "").slice(0, 40) };
    } catch (e) { return { ok: false, error: (e && e.message) || String(e) }; }
  }
  if (msg.__ds === "balance") {
    if (__dsKind(cfg.baseUrl) !== "deepseek") return { ok: false, error: "该服务商没有余额接口", unsupported: true };
    const r = await fetch(cfg.baseUrl + "/user/balance", { headers: H });
    const j = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, balance: j.balance_infos || [], error: r.ok ? "" : (j.error && j.error.message) || ("HTTP " + r.status) };
  }
  return { ok: false, error: "unknown admin action" };
}

function __dsUpdateBadge() {
  try {
    __dsGetCfg().then((c) => {
      chrome.action.setBadgeBackgroundColor({ color: "#d93025" });
      chrome.action.setBadgeText({ text: c.apiKey ? "" : "!" });
      chrome.action.setTitle({ title: c.apiKey ? "智慧网课助手" : "智慧网课助手：请先到设置页填 API Key" });
    });
  } catch (_) {}
}
try {
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.__ds || (sender && sender.id && sender.id !== chrome.runtime.id)) return false;
    __dsHandleAdmin(msg).then(sendResponse, (e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
    return true;
  });
  chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && ch.ds_cfg) __dsUpdateBadge(); });
  chrome.runtime.onInstalled.addListener(__dsUpdateBadge);
  chrome.runtime.onStartup.addListener(__dsUpdateBadge);
  __dsUpdateBadge();
} catch (_) {}

/* ---- 會話歷史：存在瀏覽器本機（chrome.storage.local 的 ds_chats），側欄的「聊天歷史記錄」讀這裡 ---- */
var __DS_CHATS_KEY = "ds_chats", __DS_CHATS_MAX = 50, __DS_MSGS_MAX = 200;
async function __dsChatsLoad() {
  try { return (await chrome.storage.local.get(__DS_CHATS_KEY))[__DS_CHATS_KEY] || {}; } catch (_) { return {}; }
}
async function __dsChatsSave(all) {
  const ids = Object.keys(all).sort((a, b) => (all[b].ts || 0) - (all[a].ts || 0));
  for (const id of ids.slice(__DS_CHATS_MAX)) delete all[id];
  await chrome.storage.local.set({ [__DS_CHATS_KEY]: all });
}
var __dsChatsQueue = Promise.resolve();
function __dsChatsAppend(sessionId, q, a) {
  __dsChatsQueue = __dsChatsQueue.then(async () => {
    const all = await __dsChatsLoad();
    const now = Math.floor(Date.now() / 1000);
    const s = all[sessionId] || (all[sessionId] = { sessionId, title: "", replyPreview: "", updateTime: now, messages: [] });
    if (!s.title) s.title = String(q).replace(/\s+/g, " ").slice(0, 30);
    s.messages.push(
      { isAsk: true, messageCategory: 200, contentType: 2, content: { text: q }, createTime: now * 1000 },
      { isAsk: false, messageCategory: 100, contentType: 2, content: { text: a }, createTime: now * 1000 + 1 });
    if (s.messages.length > __DS_MSGS_MAX) s.messages = s.messages.slice(-__DS_MSGS_MAX);
    s.replyPreview = String(a).replace(/\s+/g, " ").slice(0, 60);
    s.updateTime = now; s.ts = Date.now();
    await __dsChatsSave(all);
  }).catch(() => {});
  return __dsChatsQueue;
}
function __dsHistoryApi(url, p) {
  const u = String(url || "");
  p = p || {};
  if (u.indexOf("/aisearch/pc/session/create") >= 0)
    return { errNo: 0, data: { sessionId: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random() } };
  if (u.indexOf("/aisearch/pc/sessionlist") >= 0)
    return __dsChatsQueue.then(__dsChatsLoad).then((all) => ({
      errNo: 0,
      data: { list: Object.values(all).filter((s) => s.messages && s.messages.length)
        .sort((a, b) => (b.ts || 0) - (a.ts || 0))
        .map((s) => ({ sessionId: s.sessionId, title: s.title, replyPreview: s.replyPreview, updateTime: s.updateTime })) },
    }));
  if (u.indexOf("/aisearch/pc/chatlist") >= 0)
    return __dsChatsQueue.then(__dsChatsLoad).then((all) => {
      const s = all[p.sessionId];
      return s ? { errNo: 0, data: { list: s.messages } } : { errNo: 0, data: { list: [] } };
    });
  if (u.indexOf("/aisearch/pc/sessiondel") >= 0)
    return __dsChatsQueue.then(async () => { const all = await __dsChatsLoad(); delete all[p.sessionId]; await __dsChatsSave(all); return { errNo: 0, data: {} }; });
  if (u.indexOf("/aisearch/pc/aichat/stop") >= 0) return { errNo: 0, data: {} };
  return null;
}

/* ---- AI 會話：原本走作業幫的 SSE，改成直接串流目前選的模型 ---- */
const __dsChatCtl = new WeakMap();
function __dsChatAbort(port) {
  const c = __dsChatCtl.get(port);
  if (c) { try { c.abort(); } catch (_) {} __dsChatCtl.delete(port); }
}
function __dsChatSse(port, r) {
  if (!/\/askstream|\/pc\/aisearch/.test(String(r.url || ""))) return false;
  __dsChatRun(port, r).catch(() => {});
  return true;
}
async function __dsChatRun(port, r) {
  __dsChatAbort(port);
  const ctl = new AbortController(); __dsChatCtl.set(port, ctl);
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random());
  const post = (m) => { try { port.postMessage(m); } catch (_) {} };
  const send = (event, obj) => post({ type: 23, data: { event, data: JSON.stringify(obj) } });
  const p = r.params || {};
  let q = ""; try { q = String(JSON.parse(p.questionData || "{}").text || "").trim(); } catch (_) {}
  const img = p.image ? String(p.image).replace(/^data:image\/\w+;base64,/, "") : "";
  post({ type: 24 });
  send("verification", { errNo: 0, data: { questionId: uid(), ban: 1 } });
  send("recognition", { errNo: 0, data: { answerId: uid(), contentType: 2, messageCategory: 100 } });
  let seq = 0;
  const say = (t) => send("notification", { errNo: 0, data: { content: { text: t }, seq: seq++ } });
  let full = "";
  const done = async () => {
    // 截圖回覆一收到「結束」就停止打字動畫、剩下的字不再顯示，所以要等動畫跑完（約每字 33ms）才送結束
    if (img && full) await new Promise((r) => setTimeout(r, Math.min(90000, full.length * 45 + 1500)));
    send("finish", { errNo: 0, data: {} }); post({ type: 26 }); __dsChatCtl.delete(port);
  };
  try {
    const cfg = await __dsGetCfg();
    if (!cfg.apiKey) { __dsNeedKey(); say("还没有填 API Key，请到设置页填写。"); return done(); }
    let model = cfg.model || __DS_DEFAULT_CFG.model;
    if (img) {
      model = cfg.visionModel || model;
      if (__dsKind(cfg.baseUrl) === "deepseek" && /pro/i.test(model) && !/flash/i.test(model)) model = "deepseek-flash";
    }
    const key = String(p.sessionId || "default");
    const stored = (await __dsChatsLoad())[key];
    const hist = ((stored && stored.messages) || []).slice(-20).map((m) => ({ role: m.isAsk ? "user" : "assistant", content: (m.content && m.content.text) || "" }));
    const userContent = img
      ? [{ type: "text", text: q || "请解答图片中的题目，给出答案和简要解析。" }, { type: "image_url", image_url: { url: "data:image/jpeg;base64," + img } }]
      : q;
    if (!q && !img) { say("没有收到内容。"); return done(); }
    const system = "你是大学生的学习助手。用简体中文回答，先给结论，再简要说明；公式用 LaTeX。" + (cfg.search ? "遇到事实、时事、数据等没把握的内容，先呼叫 web_search 查证。" : "");
    const messages = [{ role: "system", content: system }, ...hist, { role: "user", content: userContent }];
    const res = await __dsRunWithTools(cfg, { model, messages, effort: cfg.effort }, { stream: true, signal: ctl.signal, onText: (t) => { full += t; if (!img) say(t); } });
    const answer = (res.message && res.message.content) || "";
    if (!full && answer) { full = answer; if (!img) say(answer); }
    if (!full) say("（模型没有返回内容，请重试。）");
    else {
      if (img) say(full);
      await __dsChatsAppend(key, q || "[图片]", full);
    }
    done();
  } catch (err) {
    if (ctl.signal.aborted && !__dsChatCtl.has(port)) return;      // 使用者按了停止／面板已關
    say((err && err.message) || ("请求失败：" + err)); done();
  }
}
/* === end DeepSeek solver === */
