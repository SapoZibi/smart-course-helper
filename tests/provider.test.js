// SPDX-License-Identifier: AGPL-3.0-or-later
// 通用服務商＋自帶聯網搜索的測試。前半用本機假的 OpenAI 相容伺服器（不花錢、可模擬各種怪脾氣），後半真打 DeepSeek 與 sear.g18.uk。
const fs = require('fs');
const http = require('http');
const src = fs.readFileSync(__dirname + '/../ds/solver.js', 'utf8');
let store = {};
let opened = 0;
global.chrome = {
  runtime: { id: 'testid', getURL: (p) => 'ext://' + p, openOptionsPage: () => { opened++; },
    onMessage: { addListener() {} }, onInstalled: { addListener() {} }, onStartup: { addListener() {} } },
  storage: { local: { get: async (k) => (k in store ? { [k]: store[k] } : {}), set: async (o) => Object.assign(store, o), remove: async (k) => { delete store[k]; } }, onChanged: { addListener() {} } },
  action: { setBadgeText() {}, setBadgeBackgroundColor() {}, setTitle() {} },
};
eval(src + ';global.S={solve:__dsSolveExercise,admin:__dsHandleAdmin,cfg:__dsGetCfg,wire:__dsEffortWire,step:__dsStepDown,chat:__dsChatRun,search:__dsWebSearch,kind:__dsKind,hist:__dsHistoryApi};');

let pass = 0, failn = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('PASS', name, extra || ''); } else { failn++; console.log('FAIL', name, extra || ''); } };

// ---------- 假伺服器 ----------
let mode = 'full', seen = [], searchQs = [], flakyCalls = 0;
const mock = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/search') {                               // 假 SearXNG
      searchQs.push(u.searchParams.get('q'));
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ results: [
        { title: '结果一', url: 'https://a.example/1', content: '内容 一 ' + 'x'.repeat(400) },
        { title: '结果一重复', url: 'https://a.example/1', content: '重复' },
        { title: '结果二', url: 'https://b.example/2', content: '内容二' }], answers: [] }));
    }
    if (u.pathname === '/v1/models') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ data: [{ id: 'm-a' }, { id: 'm-b' }] })); }
    if (u.pathname === '/v1/chat/completions') {
      const b = JSON.parse(body || '{}'); seen.push(b);
      const bad = (msg) => { res.statusCode = 400; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ error: { message: msg } })); };
      if (mode === 'strict') {
        if ('reasoning_effort' in b) return bad("Unrecognized request argument supplied: reasoning_effort");
        if (b.tools) return bad('tools are not supported by this model');
        if ('max_tokens' in b) return bad("Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.");
      }
      if (mode === 'effort-ladder' && ['max', 'xhigh'].includes(b.reasoning_effort)) return bad("Invalid value for reasoning_effort: " + b.reasoning_effort);
      if (mode === 'flaky' || mode === 'blankbad') {
        flakyCalls++;
        res.setHeader('content-type', 'application/json');
        const body2 = mode === 'flaky' ? (flakyCalls === 1 ? '我觉得答案是B' : '{"answer":"B"}') : '{"answer":["只有一个"]}';
        return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: body2 }, finish_reason: 'stop' }] }));
      }
      if (mode === 'slow') { return; }
      const hasToolMsg = b.messages.some((m) => m.role === 'tool');
      const answerJson = '{"answer":"B"}';
      if (b.tools && !hasToolMsg && mode === 'full') {
        const msg = { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'web_search', arguments: JSON.stringify({ query: 'mock 查证' }) } }] };
        if (b.stream) {
          res.setHeader('content-type', 'text/event-stream');
          const ch = (d, f) => 'data: ' + JSON.stringify({ choices: [{ delta: d, finish_reason: f || null }] }) + '\n\n';
          res.write(ch({ role: 'assistant', tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'web_', arguments: '' } }] }));
          res.write(ch({ tool_calls: [{ index: 0, function: { name: 'search', arguments: '{"query":' } }] }));
          res.write(ch({ tool_calls: [{ index: 0, function: { arguments: '"mock 查证"}' } }] }, 'tool_calls'));
          return res.end('data: [DONE]\n\n');
        }
        res.setHeader('content-type', 'application/json');
        return res.end(JSON.stringify({ choices: [{ message: msg, finish_reason: 'tool_calls' }] }));
      }
      const text = b.stream ? '你好，这是流式回答。' : answerJson;
      if (b.stream) {
        res.setHeader('content-type', 'text/event-stream');
        for (const part of ['你好，', '这是', '流式回答。']) res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: part } }] }) + '\n\n');
        res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\n\n');
        return res.end('data: [DONE]\n\n');
      }
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }] }));
    }
    res.statusCode = 404; res.end('nope');
  });
});

const Q = { questionType: '单选题', questionText: '测试题', options: ['A、甲', 'B、乙', 'C、丙', 'D、丁'] };
const last = () => seen[seen.length - 1];

(async () => {
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + mock.address().port;
  const KEY = process.env.DEEPSEEK_API_KEY;

  // ---------- 純邏輯 ----------
  store = { ds_cfg: { effort: 'off', baseUrl: 'https://api.example.com/v1/chat/completions/', search: true } };
  let c = await S.cfg();
  ok('舊設定 off → none', c.effort === 'none');
  ok('接口地址去掉 /chat/completions 與結尾斜線', c.baseUrl === 'https://api.example.com/v1', c.baseUrl);
  store = {}; c = await S.cfg();
  ok('出廠預設', c.baseUrl === 'https://api.deepseek.com' && c.model === 'deepseek-flash' && c.effort === 'low' && c.search === true && c.searchUrl === 'https://sear.g18.uk' && c.apiKey === '');
  store = { ds_cfg: { searchUrl: '' } }; c = await S.cfg(); ok('搜索地址留空 → 搜索自動關閉', c.search === false);
  ok('DeepSeek 判斷', S.kind('https://api.deepseek.com') === 'deepseek' && S.kind('https://api.openai.com/v1') === 'generic' && S.kind('https://x.deepseek.com.evil.io/v1') === 'generic');
  const W = (k, e) => JSON.stringify(S.wire(k, e));
  ok('DeepSeek none → 關思考', W('deepseek', 'none') === '{"thinking":{"type":"disabled"}}');
  ok('DeepSeek 八檔映射', ['minimal:low', 'low:low', 'medium:high', 'high:high', 'xhigh:max', 'max:max', 'ultra:max'].every((x) => { const [e, w] = x.split(':'); const r = S.wire('deepseek', e); return r.thinking.type === 'enabled' && r.reasoning_effort === w; }));
  ok('一般服務商原樣送，ultra 夾到 max', S.wire('generic', 'medium').reasoning_effort === 'medium' && S.wire('generic', 'xhigh').reasoning_effort === 'xhigh' && S.wire('generic', 'ultra').reasoning_effort === 'max');
  ok('降檔順序', S.step('ultra') === 'xhigh' && S.step('max') === 'xhigh' && S.step('low') === 'minimal' && S.step('minimal') === '__drop');

  // ---------- 沒填 Key ----------
  store = { ds_cfg: { baseUrl: base + '/v1', searchUrl: base } };
  opened = 0; let r = await S.solve(Q);
  ok('沒 Key → 失敗並打開設定頁', r.errNo === 5001 && /API Key/.test(r.errstr) && opened === 1, r.errstr);

  // ---------- 假的 OpenAI 相容服務：支援工具 ----------
  store = { ds_cfg: { baseUrl: base + '/v1', apiKey: 'k', model: 'gpt-x', effort: 'medium', searchUrl: base, search: true } };
  mode = 'full'; seen = []; searchQs = [];
  r = await S.solve(Q);
  ok('一般服務商：呼叫搜索工具並答題', r.errNo === 0 && r.data.option === 'B' && r.data.searched === true && searchQs[0] === 'mock 查证', JSON.stringify(r));
  ok('送出參數：reasoning_effort=medium、有 tools、沒有 thinking', seen[0].reasoning_effort === 'medium' && seen[0].tools && seen[0].tools[0].function.name === 'web_search' && !('thinking' in seen[0]));
  ok('第二輪帶回 tool 結果且搜索結果被截短去重', (() => { const t = last().messages.find((m) => m.role === 'tool'); return t && t.content.includes('结果一') && t.content.includes('结果二') && !t.content.includes('重复') && t.content.length < 900; })());
  ok('最後一輪不再要求 JSON 以外的格式（無 tools 時才用 response_format）', last().tools ? !('response_format' in last()) : true);

  // 搜索關閉
  store.ds_cfg.search = false; seen = []; searchQs = [];
  r = await S.solve(Q);
  ok('關閉搜索：不送 tools、用 json 模式、不打搜索服務', r.errNo === 0 && !seen[0].tools && seen[0].response_format && searchQs.length === 0 && r.data.searched === false);
  store.ds_cfg.search = true;

  // ---------- 假的老派服務商：什麼都不認 ----------
  mode = 'strict'; seen = []; searchQs = [];
  r = await S.solve(Q);
  ok('老派服務商：自動降級後仍能答題', r.errNo === 0 && r.data.option === 'B', JSON.stringify(r));
  const f = last();
  ok('降級結果：沒有 reasoning_effort / tools，改用 max_completion_tokens', !('reasoning_effort' in f) && !f.tools && 'max_completion_tokens' in f && !('max_tokens' in f), Object.keys(f).join(','));
  ok('不支援工具時改成先搜一次再附上結果', searchQs.length === 1 && f.messages[0].role === 'system' && /联网搜索结果/.test(f.messages[0].content));

  // ---------- 降檔：服務商不認 max / xhigh ----------
  mode = 'effort-ladder'; seen = []; store.ds_cfg.effort = 'ultra'; store.ds_cfg.search = false;
  r = await S.solve(Q);
  ok('ultra → max → xhigh → high 逐級降到服務商接受為止', r.errNo === 0 && last().reasoning_effort === 'high' && seen.length === 3, seen.map((b) => b.reasoning_effort).join('>'));
  mode = 'full';

  // ---------- 答題容錯：格式不對自動重問一次、填空數量對不上補齊 ----------
  store.ds_cfg.search = false; store.ds_cfg.effort = 'none';
  mode = 'flaky'; flakyCalls = 0; seen = [];
  r = await S.solve(Q);
  ok('第一次回覆不是 JSON → 自動重問並成功', r.errNo === 0 && r.data.option === 'B' && seen.length === 2, JSON.stringify(r) + ' calls=' + seen.length);
  ok('重問時有附上格式提醒', seen[1] && /只輸出符合要求的 JSON|只输出/.test(seen[1].messages[seen[1].messages.length - 1].content));
  mode = 'blankbad'; seen = [];
  r = await S.solve({ questionType: '填空题', questionText: '____和____', options: [], blankNum: 2 });
  ok('填空數量兩次都對不上 → 補齊而不是失敗', r.errNo === 0 && r.data.option === '只有一个#无', JSON.stringify(r));
  ok('填空重問恰好一次', seen.length === 2);
  mode = 'full'; store.ds_cfg.search = true;

  // ---------- 設定頁用的管理介面 ----------
  store.ds_cfg.search = true;
  let a = await S.admin({ __ds: 'models' }); ok('模型列表（OpenAI 相容 /models）', a.ok && a.models.join() === 'm-a,m-b', JSON.stringify(a));
  a = await S.admin({ __ds: 'balance' }); ok('非 DeepSeek 沒有餘額接口，回報不支援', a.ok === false && a.unsupported === true);
  a = await S.admin({ __ds: 'search-test' }); ok('搜索測試', a.ok && a.count === 2, JSON.stringify(a));
  a = await S.admin({ __ds: 'ping' }); ok('ping（沒有 /models 時用的連線驗證）', a.ok === true, JSON.stringify(a));
  a = await S.admin({ __ds: 'search-test', cfg: { searchUrl: 'http://127.0.0.1:1' } }); ok('搜索服務連不上 → 回報失敗不報錯', a.ok === false, JSON.stringify(a));

  // ---------- AI 會話（串流）----------
  const mkPort = () => { const ev = []; return { ev, postMessage: (m) => ev.push(m) }; };
  const txt = (p) => p.ev.filter((e) => e.type === 23 && e.data.event === 'notification').map((e) => JSON.parse(e.data.data).data.content.text).join('');
  store.ds_cfg.search = false; store.ds_cfg.effort = 'low'; delete store.ds_chats;
  let port = mkPort(); await S.chat(port, { url: '/dxkits/aisearch/pc/askstream', params: { sessionId: 's1', questionData: JSON.stringify({ text: '你好' }) } });
  ok('串流對話：文字逐段送出並正常結束', txt(port) === '你好，这是流式回答。' && port.ev.some((e) => e.type === 26) && port.ev.some((e) => e.data && e.data.event === 'finish'), txt(port));
  ok('對話寫進本機歷史（2 則）', (store.ds_chats.s1 || { messages: [] }).messages.length === 2 && store.ds_chats.s1.title === '你好');
  let sl = await S.hist('/dxkits/aisearch/pc/sessionlist', { curSessionId: 'x' });
  ok('歷史列表：欄位齊全', sl.errNo === 0 && sl.data.list.length === 1 && sl.data.list[0].sessionId === 's1' && sl.data.list[0].title === '你好' && /流式/.test(sl.data.list[0].replyPreview) && sl.data.list[0].updateTime > 1e9, JSON.stringify(sl));
  let cl = await S.hist('/dxkits/aisearch/pc/chatlist', { sessionId: 's1' });
  ok('歷史內容：一問一答、格式與側欄一致', cl.data.list.length === 2 && cl.data.list[0].isAsk === true && cl.data.list[0].content.text === '你好' && cl.data.list[0].contentType === 2 && cl.data.list[1].isAsk === false && cl.data.list[1].messageCategory === 100 && /流式回答/.test(cl.data.list[1].content.text));
  seen = []; store.ds_cfg.search = false;
  port = mkPort(); await S.chat(port, { url: '/x/askstream', params: { sessionId: 's1', questionData: JSON.stringify({ text: '第二句' }) } });
  ok('續聊：舊會話的前文帶進請求', seen[0].messages.filter((m) => m.role !== 'system').map((m) => m.content).join('|') === '你好|你好，这是流式回答。|第二句', JSON.stringify(seen[0].messages.map((m) => m.role)));
  ok('續聊後同一會話變 4 則', store.ds_chats.s1.messages.length === 4);
  let cr = S.hist('/dxkits/aisearch/pc/session/create', {});
  ok('新建會話回傳獨立 sessionId', cr.errNo === 0 && typeof cr.data.sessionId === 'string' && cr.data.sessionId.length > 8 && cr.data.sessionId !== S.hist('/dxkits/aisearch/pc/session/create', {}).data.sessionId);
  ok('不認識的網址不攔截', S.hist('/dxai/submit/exercise/solve', {}) === null);
  store.ds_cfg.search = true; seen = []; searchQs = [];
  port = mkPort(); await S.chat(port, { url: '/dxkits/aisearch/pc/askstream', params: { sessionId: 's2', questionData: JSON.stringify({ text: '查一下' }) } });
  ok('串流對話中呼叫搜索工具（工具參數分段到達也能拼好）', searchQs[0] === 'mock 查证' && txt(port) === '你好，这是流式回答。', searchQs.join() + '|' + txt(port));
  store.ds_cfg.apiKey = ''; port = mkPort(); await S.chat(port, { url: '/x/askstream', params: { questionData: JSON.stringify({ text: 'x' }) } });
  ok('對話沒填 Key → 回提示文字而不是壞掉', /API Key/.test(txt(port)) && port.ev.some((e) => e.type === 26));
  ok('沒填 Key 的提示不寫進歷史', !('default' in store.ds_chats));
  store.ds_cfg.apiKey = 'k'; store.ds_cfg.search = false;
  let del = await S.hist('/dxkits/aisearch/pc/sessiondel', { sessionId: 's1' });
  sl = await S.hist('/dxkits/aisearch/pc/sessionlist', {});
  ok('刪除會話', del.errNo === 0 && !sl.data.list.some((x) => x.sessionId === 's1') && sl.data.list.some((x) => x.sessionId === 's2'));
  for (let i = 0; i < 55; i++) await S.chat(mkPort(), { url: '/x/askstream', params: { sessionId: 'bulk' + i, questionData: JSON.stringify({ text: 'q' + i }) } });
  ok('歷史最多留 50 個會話', Object.keys(store.ds_chats).length === 50 && 'bulk54' in store.ds_chats && !('bulk0' in store.ds_chats));
  store.ds_cfg.apiKey = 'k';

  // ---------- 真搜索服務 ----------
  const real = await S.search({ searchUrl: 'https://sear.g18.uk', searchCount: 4 }, 'DeepSeek API 文档');
  ok('sear.g18.uk 真實搜索', real.n >= 3, real.n + ' 條｜' + real.text.split('\n')[0].slice(0, 60));

  // ---------- 真 DeepSeek ----------
  if (KEY) {
    store = { ds_cfg: { apiKey: KEY, effort: 'low' } };
    r = await S.solve(Q); ok('DeepSeek 一般題', r.errNo === 0 && /^[A-D]$/.test(r.data.option), JSON.stringify(r.data));
    for (const e of ['none', 'minimal', 'medium', 'high', 'xhigh', 'max', 'ultra']) {
      store.ds_cfg.effort = e; store.ds_cfg.search = false;
      const t0 = Date.now(); r = await S.solve({ questionType: '单选题', questionText: '2+3 等于几？', options: ['A、4', 'B、5', 'C、6', 'D、7'] });
      ok(`DeepSeek 思考強度 ${e}`, r.errNo === 0 && r.data.option === 'B', ((Date.now() - t0) / 1000).toFixed(1) + 's');
    }
    store.ds_cfg = { apiKey: KEY, effort: 'low', search: true };
    r = await S.solve({ questionType: '填空题', questionText: '搜索确认：DeepSeek 官方 API 文档的域名是 api-docs.____.com。', options: [], blankNum: 1 });
    ok('DeepSeek＋自帶搜索（填空）', r.errNo === 0 && /deepseek/i.test(r.data.option), JSON.stringify(r));
    // 思考＋工具＋多輪歷史（DeepSeek 要求回傳 reasoning_content）
    delete store.ds_chats; store.ds_cfg = { apiKey: KEY, effort: 'high', search: true };
    port = mkPort(); await S.chat(port, { url: '/a/askstream', params: { sessionId: 'd1', questionData: JSON.stringify({ text: '记住数字 417。只回答：好' }) } });
    const t1 = txt(port);
    port = mkPort(); await S.chat(port, { url: '/a/askstream', params: { sessionId: 'd1', questionData: JSON.stringify({ text: '我让你记住的数字是多少？只回答数字' }) } });
    ok('DeepSeek 思考＋工具＋多輪對話不報 400', /417/.test(txt(port)) && !/请求被拒绝|HTTP 400/.test(t1 + txt(port)), t1.slice(0, 20) + ' / ' + txt(port).slice(0, 40));
    port = mkPort(); await S.chat(port, { url: '/a/askstream', params: { sessionId: 'd2', questionData: JSON.stringify({ text: '请联网查一下 searxng 项目的 GitHub 仓库地址，一句话回答' }) } });
    ok('DeepSeek 對話自己決定聯網搜索', /github\.com\/searxng/i.test(txt(port)), txt(port).slice(0, 80));
    a = await S.admin({ __ds: 'models' }); ok('DeepSeek 模型列表', a.ok && a.models.includes('deepseek-flash'), a.models && a.models.join());
    a = await S.admin({ __ds: 'balance' }); ok('DeepSeek 餘額', a.ok === true);
    store.ds_cfg = { apiKey: 'sk-bad', effort: 'low' }; r = await S.solve(Q); ok('錯誤的 Key → 401 提示', r.errNo === 5001 && /无效|权限/.test(r.errstr), r.errstr);
  } else console.log('SKIP DeepSeek 真實測試（沒有 DEEPSEEK_API_KEY）');

  mock.close();
  console.log(`\n${pass} passed, ${failn} failed`);
  process.exit(failn ? 1 : 0);
})();
