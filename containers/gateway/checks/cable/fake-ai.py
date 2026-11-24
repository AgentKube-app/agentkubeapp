# A fake AI for the Docker test (no real key): an OpenAI-compatible /v1/chat/completions that answers the cable's
# "write the value of its argument" calls with a known design, document, script or app, chosen by the argument's name.
# It also checks that the request carried what the cable promises (the skill text, the shared image) and says so in a
# comment inside what it returns, so the test can read it back from the tool's output.
import json, re
from http.server import BaseHTTPRequestHandler, HTTPServer

def text_of(content):
    if isinstance(content, str): return content
    return "\n".join(p.get("text", "") for p in content if isinstance(p, dict) and p.get("type") == "text")

def has_image(messages):
    for m in messages:
        c = m.get("content")
        if isinstance(c, list) and any(isinstance(p, dict) and p.get("type") == "image_url" for p in c): return True
    return False

def answer(messages):
    system = text_of(messages[0]["content"]) if messages else ""
    m = re.search(r'Write the value of its argument "([^"]+)"', system)
    arg = m.group(1) if m else ""
    shared = re.findall(r"^- ([^ ]+\.(?:png|jpe?g|webp)) \(", system, re.M)
    img = shared[0] if shared else ""
    saw_skill = "USE THE EXAMPLE ORG LOGO" in system
    revision = "What you wrote last time" in system
    checks = f"<!-- cable: skill={'yes' if saw_skill else 'no'} image_shown={'yes' if has_image(messages) else 'no'} revision={'yes' if revision else 'no'} -->"
    if arg == "html":
        size = "140px" if revision else "96px"
        return f"""```html
<html><head><style>body{{margin:0;background:#0b1530;color:#e8d7a0;font-family:'Noto Serif','Noto Naskh Arabic';text-align:center}}
h1{{font-size:{size};padding-top:120px;margin:0}} .p{{width:420px;height:420px;object-fit:cover;object-position:80% 75%;border-radius:12px;border:4px solid #e8d7a0}}</style></head>
<body>{checks}<h1>MAJLIS E BARSI</h1><p style="font-size:44px">Syed AA Abbas</p><p style="font-size:56px">بِسْمِ اللهِ</p>
{f'<img class="p" src="{img}">' if img else ''}<p style="font-size:34px">Date &amp; time: to be announced</p>
<p style="font-size:30px">1269 Goodrich Ave, Glendale Heights, IL 60139</p></body></html>
```"""
    if arg == "content":
        return json.dumps({"title": "Majlis plan", "checks": checks, "paragraphs": ["Speaker: Moulana Mehboob Mehdi Abidi", "Venue: 1269 Goodrich Ave"], "rows": [["Item", "Qty"], ["Chairs", 120], ["Niyaz plates", 300]]})
    if arg == "code":
        return "import os, json\nfrom PIL import Image, ImageDraw\nim = Image.new('RGB', (600, 300), '#0b1530')\nd = ImageDraw.Draw(im)\nfor i, h in enumerate([120, 200, 90, 260]):\n    d.rectangle([40 + i * 130, 280 - h, 130 + i * 130, 280], fill='#e8d7a0')\nim.save(os.path.join(os.environ['AGENTKUBEAPP_OUT_DIR'], 'chart.png'))\nprint(json.dumps({'ok': True, 'bars': 4, 'checks': '" + checks.replace("'", "") + "'}))"
    if arg == "script":
        return "const fs=require('fs'),path=require('path');const rows=[['day','attendees'],['Thu',180],['Fri',240]];fs.writeFileSync(path.join(process.env.AGENTKUBEAPP_OUT_DIR,'attendance.csv'),rows.map(r=>r.join(',')).join('\\n'));console.log(JSON.stringify({ok:true,rows:rows.length-1}))"
    if arg == "files":
        return json.dumps({
            "package.json": json.dumps({"name": "example-org-app", "private": True, "type": "module", "scripts": {"build": "vite build"}}),
            "index.html": "<!doctype html><html><body><div id=\"root\"></div><script type=\"module\" src=\"/src/main.jsx\"></script></body></html>",
            "src/main.jsx": "import React from 'react';import {createRoot} from 'react-dom/client';createRoot(document.getElementById('root')).render(<h1>Example Org events</h1>);",
            "vite.config.js": "import react from '@vitejs/plugin-react';export default {plugins:[react()]};",
        })
    return "ok"

class H(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
        msgs = body.get("messages", [])
        print("fake-ai call:", re.search(r'argument "([^"]+)"', text_of(msgs[0]["content"]) if msgs else "") , flush=True)
        out = {"id": "fake", "object": "chat.completion", "model": body.get("model", "fake"), "choices": [{"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": answer(msgs)}}], "usage": {"prompt_tokens": 10, "completion_tokens": 10, "total_tokens": 20}}
        b = json.dumps(out).encode()
        self.send_response(200); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        b = json.dumps({"data": [{"id": "fake-model"}]}).encode()
        self.send_response(200); self.send_header("content-type", "application/json"); self.end_headers(); self.wfile.write(b)
    def log_message(self, *a): pass

HTTPServer(("0.0.0.0", 8080), H).serve_forever()
