# SPDX-License-Identifier: AGPL-3.0-or-later
import markdown,re,pathlib
d=pathlib.Path(__file__).parent
md=(d/'guide.md').read_text(encoding='utf-8')
body=markdown.markdown(md,extensions=['tables','sane_lists'])
html='''<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>使用说明 · 智慧网课助手</title>
<link rel="stylesheet" href="ds_options.css">
<style>.doc{max-width:780px;margin:0 auto;padding:28px 18px 60px;line-height:1.75}
.doc h1{font-size:24px}.doc h2{font-size:19px;margin-top:30px;border-bottom:1px solid var(--line);padding-bottom:6px}.doc h3{font-size:15.5px;margin-top:22px}
.doc table{border-collapse:collapse;width:100%;margin:12px 0}.doc th,.doc td{border:1px solid var(--line);padding:7px 10px;text-align:left;vertical-align:top}.doc th{background:var(--card)}
.doc blockquote{margin:12px 0;padding:6px 14px;border-left:3px solid var(--accent);background:var(--card);color:var(--muted)}.doc hr{border:0;border-top:1px solid var(--line);margin:26px 0}
.doc code{background:var(--card)}</style></head>
<body><main class="doc">'''+body+'''</main></body></html>'''
html=re.sub(r'<a href="(https?://[^"]+)"',r'<a target="_blank" rel="noreferrer" href="\1"',html)
(d/'guide.html').write_text(html,encoding='utf-8')
