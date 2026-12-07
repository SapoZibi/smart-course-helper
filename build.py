#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""一键构建：python3 build.py <上游解压目录> [输出目录]

1. 把上游扩展目录复制到 <输出目录>/extension
2. 由 ds/guide.md 生成 guide.html
3. 运行 ds_patch.py 打补丁（改名、去登录/付费、接入 OpenAI 兼容接口与联网搜索）
4. 打成 <输出目录>/smart-course-helper-v<版本>.zip（解压即可「加载解压缩的扩展」）
需要：Python 3.9+、Pillow、markdown（pip install -r requirements.txt）、系统装有 Noto CJK 字体（生成图标用）。
"""
import json, pathlib, shutil, subprocess, sys, zipfile

here = pathlib.Path(__file__).resolve().parent
if len(sys.argv) < 2:
    sys.exit(__doc__)
upstream = pathlib.Path(sys.argv[1]).resolve()
out = pathlib.Path(sys.argv[2]).resolve() if len(sys.argv) > 2 else here / "dist"
ext = out / "extension"
if not (upstream / "manifest.json").exists():
    sys.exit(f"{upstream} 里没有 manifest.json：请先解压上游扩展 (大学搜题酱 1.18.1)")
if ext.exists():
    shutil.rmtree(ext)
out.mkdir(parents=True, exist_ok=True)
shutil.copytree(upstream, ext)
subprocess.run([sys.executable, str(here / "ds" / "build_guide.py")], check=True)
subprocess.run([sys.executable, str(here / "ds_patch.py"), str(ext), str(here / "ds")], check=True)
version = json.loads((ext / "manifest.json").read_text(encoding="utf-8"))["version"]
zpath = out / f"smart-course-helper-v{version}.zip"
if zpath.exists():
    zpath.unlink()
with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED) as z:
    for p in sorted(ext.rglob("*")):
        if p.is_file():
            z.write(p, p.relative_to(ext).as_posix())
print("OK:", zpath)
