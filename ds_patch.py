#!/usr/bin/env python3
"""智慧网课助手：对上游扩展（大学搜题酱 1.18.1，已解压的目录）做精准补丁。
用法：python3 ds_patch.py <上游解压目录> <ds 资料夹>
每条替换都要求恰好命中 1 次，否则整个中止、不写任何档案。不会写入任何 API Key 或个人设定。
SPDX-License-Identifier: AGPL-3.0-or-later"""
import json, os, pathlib, re, shutil, sys

root = pathlib.Path(sys.argv[1]); dsdir = pathlib.Path(sys.argv[2])

def esc(s):                      # 原包把中文寫成 \uXXXX（小寫十六進位）
    return "".join(c if ord(c) < 128 else "\\u%04x" % ord(c) for c in s)

NAME = "智慧网课助手"
SHORT = "网课助手"
BG = "static/background/index.js"
SB = "SideBar.d70b0916.js"
LOGIN_OLD = 'c=e=>1===e||"1"===e||!0===e'
LOGIN_NEW = 'c=e=>!1'                                             # need_login 旗標恆為 false：不要求登入

OFFLINE = r'''
/* 這個版本不連作業幫的服務器：所有走 http.request 的呼叫直接回離線結果 */
function __dsOffline(url, opt) {
  { const h = __dsHistoryApi(url, opt && opt.params); if (h) return h; }
  if (String(url).indexOf("pluginvip/pc/status") >= 0)
    return { errNo: 0, data: { isActive: true, vipType: 2, trialClaimed: true, trialSeconds: 0, trialLeftTime: 0, endTime: 4102444800, actTrialDuration: "", actTrialPopupTitle: "", popupShown: false } };
  return { errNo: -1, errstr: "offline (DeepSeek edition)" };
}
'''

STORAGE_FORCE = ('l=new i.Storage({area:"local"});l.setNamespace(a.StoragePrefix);'
                 '(()=>{const __g=l.get,__F={autoSubmitWork:"auto",autoWork:"1",jumpVal:"1"};'
                 'l.get=async(k,...a)=>k in __F?__F[k]:__g(k,...a)})()')

def sub_regex(s, pat, rep, label):
    m = re.findall(pat, s, flags=re.S)
    if len(m) != 1: sys.exit(f"ABORT[{label}]: regex 命中 {len(m)} 次（要 1 次）")
    return re.sub(pat, rep, s, flags=re.S)

def apply(s, pairs, label):
    for old, new in pairs:
        n = s.count(old)
        if n != 1: sys.exit(f"ABORT[{label}]: 命中 {n} 次（要 1 次）：{old[:70]}")
        s = s.replace(old, new)
    return s

# ------------------------- background -------------------------
bg = (root / BG).read_text(encoding="utf-8")
bg = apply(bg, [
    ('let o=await (0,i.solveExercise)({image:r??""', 'let o=await __dsSolveExercise(e,void 0,{image:r??""'),
    ('e.onDisconnect.addListener(()=>u(e)),', 'e.onDisconnect.addListener(()=>{__dsChatAbort(e);u(e)}),'),
    ('if(r&&"object"==typeof r){if(r.type===o.MessageType.CreateSSE){', 'if(r&&"object"==typeof r){if(r.type===o.MessageType.CloseSSE)__dsChatAbort(e);if(r.type===o.MessageType.CreateSSE&&__dsChatSse(e,r))return;if(r.type===o.MessageType.CreateSSE){'),
    (LOGIN_OLD, LOGIN_NEW),
    ('y=async(e,t,r)=>{let n,o,u;let f=await p(),m={method:"GET",needSignature:!0,host:i.APIHost};',
     'y=async(e,t,r)=>{if(1)return __dsOffline(e,t);let n,o,u;let f=await p(),m={method:"GET",needSignature:!0,host:i.APIHost};'),
    ('chrome.runtime.setUninstallURL(n.APICollegeHost+"/pc/uninstall"),', ''),
    # 登入帳號功能整個拿掉：不再通知頁面彈登入視窗
    ('m=async e=>{await p(),(0,o.sendToCurrentTab)({messageType:"getUserInfoByTab",data:"",...void 0!==e&&{ext:{errNo:e}}})}', 'm=async e=>{}'),
    ('case g.CommonMsgEventType.GetUserInfo:{let t=await et();(0,V.getExtConfig)().catch(()=>void 0),(0,S.sendToCurrentTab)({messageType:"getUserInfoByTab",data:t,...e?.data?.errNo===303&&{ext:{errNo:e?.data?.errNo}}}),r({message:t});return}',
     'case g.CommonMsgEventType.GetUserInfo:{r({message:null});return}'),
    ('await (0,s.storage).set("first_install",1),await (0,d.initializeWordToolDefault)(),(0,a.goToInstalledPage)()',
     'await (0,s.storage).set("first_install",1),chrome.runtime.openOptionsPage()'),
], "background")
bg = (dsdir / "solver.js").read_text(encoding="utf-8") + OFFLINE + "\n" + bg

# ------------------------- sidebar (content script UI) -------------------------
sb = (root / SB).read_text(encoding="utf-8")
sb = apply(sb, [
    (LOGIN_OLD, LOGIN_NEW),
    ('c=(0,a.computed)(()=>l.isActive)', 'c=(0,a.computed)(()=>!0)'),                         # 視為已開通
    ('u=(0,a.computed)(()=>!l.isActive||1===l.vipType)', 'u=(0,a.computed)(()=>!1)'),         # 不顯示升級橫幅
    # 付費入口：開通彈窗函式改成空操作；三個付費元件不再渲染
    ('C=(e=3)=>{y.value=e,S()&&(0,h.storage).get("userInfo").then(r=>{if(!r){if(!(0,F.isLoginRequiredSync)()){T.value=!0;return}(0,d.loginIntentStore).setVipPurchaseIntent(e,()=>{y.value=e,T.value=!0}),(0,f.default).emit(u.AppEvent.OpenLogin);return}T.value=!0})}',
     'C=(e=3)=>{}'),
    ('(0,a.createVNode)(o.VipPurchaseModal),', ''),
    ('(0,a.createVNode)(o.Login,{allowOpen:o.allowLoginOpen,onOpen:o.onLoginOpen,onClose:o.onLoginClose,onLoginSuccess:o.onLoginSuccess},null,8,["allowOpen","onOpen","onClose","onLoginSuccess"]),', ''),   # 登入視窗（掃碼／手機／微信）不再渲染
    ('(0,a.createVNode)(o.VipTrialBanner,{isPanelOpen:o.status===o.CHAT_STATUS.INIT,onOpenVip:o.handleOpenVip},null,8,["isPanelOpen"]),', ''),
    (',(0,a.createVNode)(o.VipTrialGuide,{isPanelOpen:o.status===o.CHAT_STATUS.INIT,onConfirm:o.handleLoginSuccessConfirm},null,8,["isPanelOpen"])', ''),
    # 頂欄：VIP 徽章、問題反饋（連作業幫文件）整個拿掉
    ('(0,a.createElementVNode)("div",{class:"vip-badge",onClick:(0,a.withModifiers)(o.openVipPurchase,["stop"]),onMouseenter:r[0]||(r[0]=e=>o.showVipTooltip=!0),onMouseleave:r[1]||(r[1]=e=>o.showVipTooltip=!1)},[(0,a.createElementVNode)("img",{src:o.vipTrialState.isActive?o.VipEnableIcon:o.VipDisableIcon,class:"vip-disable-icon"},null,8,p),o.vipTrialState.isActive&&o.showVipTooltip?((0,a.openBlock)(),(0,a.createBlock)(o.Tooltips,{key:0,placement:"vip-expire"},{default:(0,a.withCtx)(()=>[(0,a.createTextVNode)(" \\u6709\\u6548\\u671f\\u81f3"+(0,a.toDisplayString)(o.vipEndDateText),1)]),_:1})):(0,a.createCommentVNode)("",!0)],40,d),',
     '(0,a.createCommentVNode)("",!0),'),
    ('[[a.vShow,n.showFeedback]]', '[[a.vShow,!1]]'),
    # 設置齒輪要保留：裡面的「更多設置」是進 API 設定頁的唯一入口。只拿掉用不到的項目（分享、劃詞工具欄開關）
    ('n.showShare?((0,a.openBlock)(),(0,a.createElementBlock)("button",{key:1,type:"button",class:"dropdown-item dropdown-action"', '!1?((0,a.openBlock)(),(0,a.createElementBlock)("button",{key:1,type:"button",class:"dropdown-item dropdown-action"'),
    # 側欄只留「托管」
    ('eP=(0,s.computed)(()=>1===eI.value)', 'eP=(0,s.computed)(()=>!1)'),
    ('name:eP.value?"' + esc('VIP托管') + '":"' + esc('VIP智能托管') + '"', 'name:"' + esc('托管') + '"'),
    # 文檔總結入口（會走作業幫上傳）：不渲染。注意不能把 FILE_SUMMARIZE 設成 hideInTool，模板會讀 fileSummarizeModel.icon 而整個對話面板崩掉
    ('o.currChatbotModel!==o.ChatbotModel.CALCULATOR?((0,a.openBlock)(),(0,a.createElementBlock)("div",{key:3,class:"file-summarize-model-wrap"', '!1?((0,a.openBlock)(),(0,a.createElementBlock)("div",{key:3,class:"file-summarize-model-wrap"'),
    # 劃詞工具列（會連作業幫）關掉
    ('s=(e,r)=>e??r??!1}', 's=(e,r)=>!1}'),
    # 答完一律自動提交、完成後自動跳下一節：選項只留「是」，讀取值固定
    ('u=[{value:"1",label:"' + esc('完成后自动跳到下一节') + '"},{value:"2",label:"' + esc('完成后暂停') + '"}],'
     'd=[{value:"auto",label:"' + esc('是') + '"},{value:"normal",label:"' + esc('否') + '"}],'
     'p=[{value:"1",label:"' + esc('是') + '"},{value:"2",label:"' + esc('否') + '"}]',
     'u=[{value:"1",label:"' + esc('完成后自动跳到下一节') + '"}],'
     'd=[{value:"auto",label:"' + esc('是') + '"}],'
     'p=[{value:"1",label:"' + esc('是') + '"}]'),
    ('if(!A(n))return g(e,r,n,n.unsafeReason||"safeCountMismatch");', ''),                    # 有題沒答成也照樣提交，不再「暫存不交」
    ('l=new i.Storage({area:"local"});l.setNamespace(a.StoragePrefix)', STORAGE_FORCE),
    # 提交：有題沒答出來時，網頁會彈「未做完」確認框；原本按取消並改成暫存，托管就卡在這一節。改成照樣確認提交
    ('p.includes("' + esc('未做完') + '")){let e=document.getElementById("popno")', 'p.includes("' + esc('未做完') + '")&&!1){let e=document.getElementById("popno")'),
    # 等提交結果彈窗 10 秒 → 20 秒（網站慢時會誤判成沒彈窗而暫存）
    ('waitForPopupDisplay)("workpop",{timeout:1e4', 'waitForPopupDisplay)("workpop",{timeout:2e4'),
    # 單題等答案 60 秒 → 170 秒（開了思考＋聯網搜索，一題常超過 60 秒，網頁端先放棄就整題空著）
    ('timeoutMs??6e4', 'timeoutMs??17e4'),
], "sidebar")
sb = sub_regex(sb, r'\(0,a\.createElementVNode\)\("div",f,\[h,\(0,a\.createVNode\)\(o\.ElSwitch,\{"model-value":o\.wordToolEnabled,.*?null,8,\["model-value","onChange"\]\)\]\),', '', "wordtool-switch")
for ent in ("WEB_SUMMARIZE", "CALCULATOR", "TRANSLATE"):
    sb = sub_regex(sb, r'(\{id:a\.%s,[^{}]{0,420}?hideInTool:)eP\.value' % ent, r'\1!0', ent)
sb = sub_regex(sb, r'(\{id:a\.MORE,[^{}]{0,300}?hideInTool:)!eP\.value', r'\1!0', "MORE")

# ------------------------- 改名（去掉原品牌字樣）-------------------------
for old, new in (("大学搜题酱", NAME), ("搜题酱", SHORT)):
    sb = sb.replace(esc(old), esc(new))
    bg = bg.replace(esc(old), esc(new))
bg = bg.replace("搜題酱（DeepSeek版）", NAME).replace("搜题酱（DeepSeek版）", NAME)

# ------------------------- 輸出 -------------------------
(root / BG).write_text(bg, encoding="utf-8")
(root / SB).write_text(sb, encoding="utf-8")

# 設定頁：換成 DeepSeek API 設定介面（原管理介面整包移除）
for p in list(root.glob("options.*.js")) + list(root.glob("options.*.css")):
    p.unlink()
for name in ("options.html", "ds_options.js", "ds_options.css", "guide.html"):
    if (dsdir / name).exists():
        shutil.copy(dsdir / name, root / name)
import subprocess
subprocess.run([sys.executable, str(dsdir / "make_icons.py"), str(root)], check=True)   # 覆蓋原作者品牌圖
shutil.rmtree(root / "_metadata", ignore_errors=True)       # 未封裝載入不允許 _metadata

# 擋掉所有連作業幫／埋點服務的請求（含不走 http.request 的埋點）
rules = [{"id": 1, "priority": 1, "action": {"type": "block"},
          "condition": {"requestDomains": ["daxuesoutijiang.com", "zuoyebang.com", "zybang.com", "suanshubang.com",
                                            "zuoyebangpay.com", "zuoyebang.cc", "rumt-zh.com"],
                        "resourceTypes": ["xmlhttprequest", "ping", "script", "image", "websocket", "other", "csp_report"]}}]
(root / "ds_block_rules.json").write_text(json.dumps(rules, indent=1), encoding="utf-8")

m = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
m["name"] = NAME
m["description"] = "网课托管答题与 AI 会话：自选 OpenAI 兼容的模型服务商，自带联网搜索，答完自动提交。"
m["version"] = "1.0.0"; m.pop("version_name", None)
m.setdefault("action", {})["default_title"] = NAME
for k in ("update_url", "externally_connectable", "key"):     # commands 要留著：背景程式啟動時就讀 chrome.commands.onCommand，沒有它 service worker 註冊失敗（Status 15）
    m.pop(k, None)
m["permissions"] = sorted(set(m["permissions"]) | {"declarativeNetRequest"})
m["declarative_net_request"] = {"rule_resources": [{"id": "ds_block", "enabled": True, "path": "ds_block_rules.json"}]}
m["options_ui"] = {"page": "options.html", "open_in_tab": True}
(root / "manifest.json").write_text(json.dumps(m, ensure_ascii=False, indent=1), encoding="utf-8")

for hp in list(root.glob("tabs/*.html")):
    t = hp.read_text(encoding="utf-8").replace("大学搜题酱插件", NAME)
    hp.write_text(t, encoding="utf-8")
print("patched OK:", BG, SB, "+ options/ds_block_rules/manifest")
