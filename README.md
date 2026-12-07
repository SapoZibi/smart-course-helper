# 智慧网课助手

在学习通等网课平台上自动看视频、答题、提交的浏览器扩展（Edge / Chrome，Manifest V3）。
答题走**你自己的模型 API**，没有登录、会员和付费，也没有任何遥测。

## 功能

- **网课托管**：自动看视频、做章节测验，答完直接提交，跳到下一节。
- **AI 会话**：侧栏里直接提问、截图问题，会话记录只存在本机浏览器里。
- **任选服务商**：DeepSeek、OpenAI、OpenRouter、硅基流动、Moonshot、智谱，或任何 **OpenAI 兼容**接口（自建中转、Ollama 等）。每次打开设置页自动拉取可用模型列表。
- **联网搜索**：扩展自己调用 SearXNG 的 JSON 接口，换成任何模型都能搜。默认地址 `https://sear.g18.uk`，设置页可随时改成自己的或关掉。
- **思考强度**：none / minimal / low / medium / high / xhigh / max / ultra 八档，DeepSeek 自动映射到它支持的档位，其他服务商不认某一档时自动降档重试。
- **恢复出厂设置**：一键清回初始状态（包括 API Key），弹窗二次确认。
- 答题容错：模型回复格式不对会自动重问一次；有题没答出来时照样提交，不会卡在「未做完」。

## 安装（直接用）

1. 到 [Releases](../../releases) 下载 `smart-course-helper-v*.zip`，**解压到一个固定的文件夹**（装好后不要删或移动）。
2. 浏览器打开 `edge://extensions`（Chrome 用 `chrome://extensions`），打开「开发人员模式」。
3. 点「加载解压缩的扩展」，选刚解压出来的文件夹。
4. 装好会自动打开设置页：填 API Key，点「保存」。怎么拿 Key、充多少钱够用多久，见扩展里的使用说明（`guide.md`）。

## 隐私

- API Key 和设置只保存在你自己浏览器的本地存储里。
- 所有请求只发往你在设置页填的模型服务商和搜索服务。**默认搜索服务是作者自己的服务器**，不想用就在设置页改地址或关闭联网搜索。
- 上游扩展原有的账号登录、统计埋点、付费相关请求都已移除，并用 `declarativeNetRequest` 规则拦截。

## 从源码构建

本仓库只包含改造部分（`ds/`、`ds_patch.py`、`build.py`），**不包含上游扩展的代码**。构建需要先自行取得上游「大学搜题酱插件 1.18.1」并解压。

```bash
pip install -r requirements.txt        # Pillow, markdown；系统需要 Noto CJK 字体（生成图标用）
python3 build.py /path/to/upstream-1.18.1 dist
# 产物：dist/extension/（可直接加载）和 dist/smart-course-helper-v1.0.0.zip
```

`ds_patch.py` 的每条替换都要求恰好命中一次，上游版本不对会直接中止，不会写出半成品。

## 测试

```bash
node tests/provider.test.js            # 本机模拟各种服务商 + 真实搜索服务
DEEPSEEK_API_KEY=sk-... node tests/provider.test.js   # 额外跑真实 DeepSeek（花很少的钱）
```

## 许可与声明

- 本仓库自有代码以 **AGPL-3.0-or-later** 授权，全文见 [LICENSE](LICENSE)。
- Release 里的扩展包含经补丁改造的上游代码，这部分的权利归原权利人，见 [NOTICE.md](NOTICE.md)。
- 本项目与上游无关联，也未获其授权或背书。使用本扩展的账号风险与后果由使用者自行承担，软件按「现状」提供，不含任何担保。
