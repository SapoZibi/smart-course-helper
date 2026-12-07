// SPDX-License-Identifier: AGPL-3.0-or-later
(() => {
  "use strict";
  // 出廠設定（與背景程式的預設值一致）
  const DEFAULTS = {
    baseUrl: "https://api.deepseek.com",
    apiKey: "",
    model: "deepseek-flash",
    visionModel: "",
    effort: "low",
    search: true,
    searchUrl: "https://sear.g18.uk",
    searchCount: 6,
    timeoutMs: 90000,
    maxTokens: 2048,
  };
  const PRESETS = [
    { id: "deepseek", name: "DeepSeek", base: "https://api.deepseek.com", model: "deepseek-flash" },
    { id: "openai", name: "OpenAI", base: "https://api.openai.com/v1", model: "gpt-4o-mini" },
    { id: "openrouter", name: "OpenRouter", base: "https://openrouter.ai/api/v1", model: "" },
    { id: "siliconflow", name: "硅基流动", base: "https://api.siliconflow.cn/v1", model: "" },
    { id: "moonshot", name: "Moonshot（Kimi）", base: "https://api.moonshot.cn/v1", model: "" },
    { id: "zhipu", name: "智谱 GLM", base: "https://open.bigmodel.cn/api/paas/v4", model: "" },
    { id: "custom", name: "自定义（OpenAI 兼容）", base: "", model: "" },
  ];
  const EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

  const $ = (id) => document.getElementById(id);
  const el = {};
  ["preset", "baseUrl", "apiKey", "eye", "model", "visionModel", "modelList", "refreshModels", "modelState", "proWarn",
    "search", "searchUrl", "testSearch", "effort", "timeoutSec", "maxTokens", "dot", "statusText", "balanceLine", "msg", "log",
    "save", "test", "trySolve", "reset", "mask", "dlgYes", "dlgNo"].forEach((id) => { el[id] = $(id); });

  const send = (m) => new Promise((res) => chrome.runtime.sendMessage(m, (r) => res(chrome.runtime.lastError ? { ok: false, error: chrome.runtime.lastError.message } : r)));
  const say = (t, kind) => { el.msg.textContent = t || ""; el.msg.className = "msg" + (kind ? " " + kind : ""); };
  const logLine = (t) => { el.log.hidden = false; el.log.textContent += t + "\n"; };
  const clearLog = () => { el.log.textContent = ""; el.log.hidden = true; };
  const stripBase = (u) => String(u || "").trim().replace(/\/+$/, "").replace(/\/chat\/completions$/i, "").replace(/\/+$/, "");
  const isDeepseek = (b) => /(^|\.)deepseek\.com(\/|$)/i.test(String(b || "").replace(/^https?:\/\//i, ""));

  // ---- 服務商下拉 ----
  PRESETS.forEach((p) => { const o = document.createElement("option"); o.value = p.id; o.textContent = p.name; el.preset.appendChild(o); });
  const presetOf = (base) => { const b = stripBase(base).toLowerCase(); const p = PRESETS.find((x) => x.base && stripBase(x.base).toLowerCase() === b); return p ? p.id : "custom"; };

  function read() {
    const num = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) && v !== "" ? Math.min(hi, Math.max(lo, n)) : d; };
    return {
      baseUrl: stripBase(el.baseUrl.value) || DEFAULTS.baseUrl,
      apiKey: el.apiKey.value.trim(),
      model: el.model.value.trim() || DEFAULTS.model,
      visionModel: el.visionModel.value.trim(),
      effort: EFFORTS.includes(el.effort.value) ? el.effort.value : DEFAULTS.effort,
      search: el.search.checked,
      searchUrl: el.searchUrl.value.trim().replace(/\/+$/, ""),
      searchCount: DEFAULTS.searchCount,
      timeoutMs: num(el.timeoutSec.value, 90, 10, 180) * 1000,
      maxTokens: num(el.maxTokens.value, DEFAULTS.maxTokens, 256, 16384),
    };
  }
  function fill(c) {
    c = Object.assign({}, DEFAULTS, c);
    el.baseUrl.value = c.baseUrl;
    el.preset.value = presetOf(c.baseUrl);
    el.apiKey.value = c.apiKey || "";
    el.model.value = c.model || "";
    el.visionModel.value = c.visionModel || "";
    const e = String(c.effort || "").toLowerCase();
    el.effort.value = e === "off" ? "none" : (EFFORTS.includes(e) ? e : DEFAULTS.effort);
    el.search.checked = !!c.search;
    el.searchUrl.value = c.searchUrl || "";
    el.timeoutSec.value = Math.round((c.timeoutMs || DEFAULTS.timeoutMs) / 1000);
    el.maxTokens.value = c.maxTokens || DEFAULTS.maxTokens;
    syncWarn();
  }

  function syncWarn() {
    const base = el.baseUrl.value, m = el.model.value.trim();
    el.proWarn.hidden = !(isDeepseek(base) && /pro/i.test(m) && !/flash/i.test(m));
    el.searchUrl.disabled = !el.search.checked;
    el.testSearch.disabled = !el.search.checked;
  }

  // ---- 模型列表 ----
  function setModelList(list) {
    el.modelList.textContent = "";
    list.forEach((m) => { const o = document.createElement("option"); o.value = m; el.modelList.appendChild(o); });
  }
  async function loadModels() {
    const c = read();
    if (!c.apiKey) { el.modelState.textContent = ""; setModelList([]); return; }
    el.modelState.textContent = "获取中…";
    const r = await send({ __ds: "models", cfg: c });
    if (r && r.ok && r.models && r.models.length) {
      const list = r.models.slice().sort((a, b) => a.localeCompare(b));
      setModelList(list);
      el.modelState.textContent = "";
    } else {
      setModelList([]);
      el.modelState.textContent = "获取失败：" + ((r && r.error) || "未知错误") + "（可直接手填模型名）";
    }
  }

  // ---- 狀態卡 ----
  async function refreshStatus() {
    const c = read();
    if (!c.apiKey) { el.dot.className = "dot bad"; el.statusText.textContent = "还没填 API Key —— 暂时答不了题"; el.balanceLine.textContent = ""; return; }
    el.dot.className = "dot"; el.statusText.textContent = "检查中…"; el.balanceLine.textContent = "";
    let ok = false, err = "";
    const m = await send({ __ds: "models", cfg: c });
    if (m && m.ok) ok = true;
    else {
      const p = await send({ __ds: "ping", cfg: c });
      ok = !!(p && p.ok); err = (p && p.error) || (m && m.error) || "未知错误";
    }
    if (!ok) { el.dot.className = "dot bad"; el.statusText.textContent = "接口不可用：" + err; return; }
    el.dot.className = "dot ok"; el.statusText.textContent = "接口可用";
    if (isDeepseek(c.baseUrl)) {
      const b = await send({ __ds: "balance", cfg: c });
      if (b && b.ok) {
        const cny = (b.balance || []).find((x) => x.currency === "CNY") || (b.balance || [])[0];
        el.balanceLine.textContent = cny ? `账户余额：${cny.total_balance} ${cny.currency}` : "";
      }
    }
  }

  async function load() {
    const o = await chrome.storage.local.get("ds_cfg");
    fill(o.ds_cfg || {});
    refreshStatus();
    loadModels();                 // 每次打开设置页都自动抓一次当前可用的模型列表
  }

  // ---- 事件 ----
  el.eye.addEventListener("click", () => { el.apiKey.type = el.apiKey.type === "password" ? "text" : "password"; });
  el.preset.addEventListener("change", () => {
    const p = PRESETS.find((x) => x.id === el.preset.value);
    if (p && p.base) {
      el.baseUrl.value = p.base;
      if (p.model) el.model.value = p.model;
      else if (isDeepseek(el.model.value) || /^deepseek/i.test(el.model.value)) el.model.value = "";
      el.visionModel.value = "";
    } else { el.baseUrl.focus(); }
    setModelList([]); syncWarn(); refreshStatus(); loadModels();
  });
  el.baseUrl.addEventListener("change", () => { el.baseUrl.value = stripBase(el.baseUrl.value); el.preset.value = presetOf(el.baseUrl.value); syncWarn(); refreshStatus(); loadModels(); });
  el.apiKey.addEventListener("change", () => { refreshStatus(); loadModels(); });
  el.model.addEventListener("input", syncWarn);
  el.search.addEventListener("change", syncWarn);
  el.refreshModels.addEventListener("click", loadModels);

  el.testSearch.addEventListener("click", async () => {
    const c = read(); say("搜索测试中…"); el.testSearch.disabled = true;
    try {
      const r = await send({ __ds: "search-test", cfg: c });
      if (r && r.ok) say(`搜索可用（${r.count} 条结果）`, "ok"); else say("搜索失败：" + ((r && (r.error || r.sample)) || "无响应"), "bad");
    } finally { syncWarn(); }
  });

  el.save.addEventListener("click", async () => {
    const c = read();
    if (!c.apiKey) { say("API Key 不能为空", "bad"); el.apiKey.focus(); return; }
    await chrome.storage.local.set({ ds_cfg: c });
    say("已保存", "ok");
    refreshStatus();
  });

  el.test.addEventListener("click", async () => {
    clearLog(); const c = read(); say("测试中…");
    el.test.disabled = true;
    try {
      if (!c.apiKey) { say("先填 API Key", "bad"); return; }
      const m = await send({ __ds: "models", cfg: c });
      if (m.ok) logLine(`✔ 接口连通，可用模型 ${(m.models || []).length} 个`);
      else {
        const p = await send({ __ds: "ping", cfg: c });
        if (p && p.ok) logLine("✔ 接口连通（该服务商没有模型列表接口，已用一句对话验证）");
        else { logLine(`✘ 连接失败：${(p && p.error) || m.error}`); say("连接失败", "bad"); return; }
      }
      if (isDeepseek(c.baseUrl)) {
        const b = await send({ __ds: "balance", cfg: c });
        logLine(b.ok ? "✔ 余额：" + (b.balance || []).map((x) => `${x.total_balance} ${x.currency}`).join("，") : `✘ 查询余额失败：${b.error}`);
      }
      if (c.search) {
        const s = await send({ __ds: "search-test", cfg: c });
        logLine(s && s.ok ? `✔ 联网搜索可用（${s.count} 条）` : `✘ 联网搜索失败：${(s && (s.error || s.sample)) || "无响应"}`);
      }
      const t0 = Date.now();
      const r = await send({ __ds: "test-solve", cfg: c, req: { questionType: "单选题", questionText: "下列哪个是中国的首都？", options: ["A、上海", "B、北京", "C、广州", "D、深圳"] } });
      if (r && r.errNo === 0) { logLine(`✔ 解题通路正常：答案 ${r.data.option}（${((Date.now() - t0) / 1000).toFixed(1)} 秒，模型 ${r.data.model}）`); say("全部通过", "ok"); }
      else { logLine(`✘ 解题失败：${(r && r.errstr) || "无响应"}`); say("解题失败", "bad"); }
    } finally { el.test.disabled = false; }
  });

  el.trySolve.addEventListener("click", async () => {
    clearLog(); const c = read();
    if (!c.apiKey) { say("先填 API Key", "bad"); return; }
    el.trySolve.disabled = true; say("试答中…");
    try {
      const samples = [
        { name: "单选题", req: { questionType: "单选题", questionText: "下列哪个是 Python 中不可变的数据类型？", options: ["A、list", "B、dict", "C、tuple", "D、set"] } },
        { name: "填空题", req: { questionType: "填空题", questionText: "中国的首都是____，美国的首都是____。", options: [], blankNum: 2 } },
        { name: "时事题（考验联网搜索）", req: { questionType: "填空题", questionText: "DeepSeek 官方 API 目前对外提供的主力模型名称是____。（只写一个模型名）", options: [], blankNum: 1 } },
      ];
      for (const s of samples) {
        const t0 = Date.now(); const r = await send({ __ds: "test-solve", cfg: c, req: s.req });
        logLine(r && r.errNo === 0
          ? `${s.name}：${r.data.option}　［${((Date.now() - t0) / 1000).toFixed(1)}s · ${r.data.model}${r.data.searched ? " · 已联网搜索" : ""}］`
          : `${s.name}：失败 —— ${(r && r.errstr) || "无响应"}`);
      }
      say("完成", "ok");
    } finally { el.trySolve.disabled = false; }
  });

  // ---- 恢復出廠設定：先彈窗確認，確認後才清掉儲存 ----
  const openDlg = () => { el.mask.hidden = false; el.dlgNo.focus(); };
  const closeDlg = () => { el.mask.hidden = true; el.reset.focus(); };
  el.reset.addEventListener("click", openDlg);
  el.dlgNo.addEventListener("click", closeDlg);
  el.mask.addEventListener("click", (e) => { if (e.target === el.mask) closeDlg(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !el.mask.hidden) closeDlg(); });
  el.dlgYes.addEventListener("click", async () => {
    await chrome.storage.local.remove("ds_cfg");
    closeDlg();
    clearLog();
    fill({});
    setModelList([]);
    say("已恢复出厂设置", "ok");
    refreshStatus();
    el.modelState.textContent = "";
  });

  load();
})();
