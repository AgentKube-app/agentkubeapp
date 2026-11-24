#!/bin/sh
# Use-case checks for the standard customer MCP image. Runs INSIDE the container (docker run … sh /tests/usecases-standard.sh),
# as the image's own user 1001, in /data/work. Prints PASS/FAIL per use case.
cd /data/work || exit 1
pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1: $2"; FAILED=1; }
FAILED=0
export PYTHONWARNINGS=ignore

# 1. SMS / email / any REST API: Python requests and Node fetch against a public echo-free endpoint (no keys).
python3 -c "import requests; r=requests.get('https://example.com/', timeout=20); assert r.status_code==200 and 'Example Domain' in r.text" \
  && pass "REST from Python (requests, TLS)" || fail "REST from Python" "requests"
node -e "fetch('https://example.com/').then(r=>r.text()).then(t=>{if(!t.includes('Example Domain'))process.exit(1)}).catch(()=>process.exit(1))" \
  && pass "REST from Node (fetch, TLS)" || fail "REST from Node" "fetch"

# 2. Websites: a JavaScript-built page rendered by the headless browser (the read_page fallback).
cat > js.html <<'EOF'
<html><body><div id="app"></div><script>document.getElementById('app').textContent='Rendered by script: Zuhr 11:37 AM'</script></body></html>
EOF
chromium --headless=new --no-sandbox --disable-gpu --dump-dom "file:///data/work/js.html" 2>/dev/null | grep -q "Rendered by script: Zuhr" \
  && pass "Chromium renders a JavaScript page (--dump-dom)" || fail "Chromium dump-dom" "no rendered text"

# 3. Flyers and design: HTML/CSS with Arabic and Urdu text to a 1159x1500 PNG; SVG to PNG; Pillow compositing.
cat > flyer.html <<'EOF'
<html><body style="margin:0;width:1159px;height:1500px;background:#0b1530;color:#e8d7a0;font-family:'Noto Naskh Arabic','Noto Serif';text-align:center">
<h1 style="padding-top:120px;font-size:72px">Majlis Isaal-e-Sawaab</h1>
<p style="font-size:64px">بِسْمِ اللهِ الرَّحْمٰنِ الرَّحِيْمِ</p>
<p style="font-family:'Noto Nastaliq Urdu';font-size:54px">مجلس ایصال ثواب</p>
<p style="font-size:40px">19 November 2026 · Time: to be announced</p></body></html>
EOF
chromium --headless=new --no-sandbox --disable-gpu --hide-scrollbars --window-size=1159,1500 --screenshot=/data/work/flyer.png "file:///data/work/flyer.html" >/dev/null 2>&1
python3 -c "
from PIL import Image; im=Image.open('flyer.png'); assert im.size==(1159,1500), im.size
assert len(set(im.convert('RGB').resize((60,80)).getdata()))>5" && pass "Flyer HTML to PNG at 1159x1500 with Arabic and Urdu" || fail "Flyer PNG" "size or blank"
python3 -c "
import cairosvg; cairosvg.svg2png(bytestring=b'<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"400\" height=\"200\"><rect width=\"400\" height=\"200\" fill=\"#0b1530\"/><text x=\"20\" y=\"110\" font-size=\"48\" fill=\"#e8d7a0\">Example Org</text></svg>', write_to='logo.png')
from PIL import Image, ImageDraw
base=Image.open('flyer.png').convert('RGBA'); logo=Image.open('logo.png').convert('RGBA')
base.alpha_composite(logo,(380,1250)); ImageDraw.Draw(base).text((40,40),'Draft 1',fill='white'); base.save('flyer-final.png')
assert Image.open('flyer-final.png').size==(1159,1500)" && pass "SVG to PNG (CairoSVG) and compositing (Pillow)" || fail "SVG/Pillow" "error"

# 4. Word, Excel, PDF from Python.
python3 -c "
from docx import Document; d=Document(); d.add_heading('Quote',1); d.add_paragraph('Hello'); d.save('quote.docx')
from openpyxl import Workbook, load_workbook; wb=Workbook(); ws=wb.active; ws.append(['item','qty']); ws.append(['flyer',2]); ws['C2']='=B2*10'; wb.save('sheet.xlsx'); assert load_workbook('sheet.xlsx').active['A2'].value=='flyer'
from reportlab.pdfgen import canvas; c=canvas.Canvas('report.pdf'); c.drawString(72,720,'Report'); c.save()
from pypdf import PdfReader; assert 'Report' in PdfReader('report.pdf').pages[0].extract_text()
from docx import Document as D; assert D('quote.docx').paragraphs[1].text=='Hello'" && pass "Word, Excel, PDF from Python" || fail "Python documents" "error"
# 5. Word, Excel, PDF from Node.
node -e "
const fs=require('fs');const {Document,Packer,Paragraph}=require('docx');const ExcelJS=require('exceljs');const {PDFDocument}=require('pdf-lib');
(async()=>{fs.writeFileSync('n.docx',await Packer.toBuffer(new Document({sections:[{children:[new Paragraph('Hello')]}]})));
const wb=new ExcelJS.Workbook();wb.addWorksheet('s').addRow(['a',1]);await wb.xlsx.writeFile('n.xlsx');
const p=await PDFDocument.create();p.addPage().drawText('Hi');fs.writeFileSync('n.pdf',await p.save());
for(const f of ['n.docx','n.xlsx','n.pdf'])if(fs.statSync(f).size<100)process.exit(1)})().catch(()=>process.exit(1))" \
  && pass "Word, Excel, PDF from Node (docx, exceljs, pdf-lib)" || fail "Node documents" "error"
# 6. PDF printed from HTML (the replacement for Word-to-PDF).
chromium --headless=new --no-sandbox --disable-gpu --no-pdf-header-footer --print-to-pdf=/data/work/flyer.pdf "file:///data/work/flyer.html" >/dev/null 2>&1
python3 -c "from pypdf import PdfReader; assert len(PdfReader('flyer.pdf').pages)>=1" && pass "HTML to PDF (Chromium print-to-pdf)" || fail "HTML to PDF" "no pdf"

# 7. Power BI and Microsoft APIs: msal builds a client (no tenant call).
python3 -c "
import msal; app=msal.ConfidentialClientApplication('00000000-0000-0000-0000-000000000000', client_credential='x', authority='https://login.microsoftonline.com/common', validate_authority=False)
assert app" && pass "Power BI / Microsoft: msal client" || fail "msal" "error"

# 8. Code: Python and Node scripts as tools (stdin JSON in, JSON out), writing to an out folder.
mkdir -p out
echo '{"name":"EXAMPLE ORG"}' | python3 -c "import sys,json; a=json.load(sys.stdin); open('out/hello.txt','w').write('hi '+a['name']); print(json.dumps({'ok':True}))" | grep -q '"ok": true' \
  && echo '{"n":2}' | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const a=JSON.parse(s);console.log(JSON.stringify({sq:a.n*a.n}))})" | grep -q '"sq":4' \
  && pass "Python and Node command tools (JSON in and out)" || fail "script tools" "error"

# 9. Gateway blocks (harness v2, W4): agentkube-block on PATH, run as user 1001 in a session's work folder, one JSON line
#    each, drafts NAME-v1, NAME-v2 in the out folder, uploads found by name.
W=/data/sessions/check-blocks/files; O=/data/sessions/check-blocks/out-check; rm -rf /data/sessions/check-blocks; mkdir -p "$W" "$O"
cp flyer.png "$W/photo.png"
printf '<html><head></head><body style="margin:0;width:600px;height:400px;background:#0b1530;color:#fff"><img src="photo.png" style="height:200px"><h1>Majlis 19 November</h1></body></html>' > "$W/flyer.html"
blk() { AGENTKUBEAPP_WORK_DIR="$W" AGENTKUBEAPP_OUT_DIR="$O" AGENTKUBEAPP_SESSION_DIR=/data/sessions/check-blocks agentkube-block "$@"; }
command -v agentkube-block >/dev/null && blk --list | grep -q '"html-to-image", "docs", "zip", "read-page"' \
  && pass "agentkube-block on PATH (--list)" || fail "agentkube-block" "missing"
blk html-to-image flyer.html --size 600x400 --out flyer | grep -q '"files": \["flyer-v1.png", "flyer-v1.pdf"\]' \
  && blk html-to-image flyer.html --size 600x400 --out flyer --format png | grep -q '"flyer-v2.png"' \
  && python3 -c "
from PIL import Image; im=Image.open('$O/flyer-v1.png'); assert im.size==(600,400), im.size
assert len(set(im.convert('RGB').resize((30,20)).getdata()))>3
from pypdf import PdfReader; assert len(PdfReader('$O/flyer-v1.pdf').pages)==1" \
  && pass "Block html-to-image: PNG at 600x400 + PDF, upload by name, drafts v1 then v2" || fail "Block html-to-image" "$(blk html-to-image flyer.html --size 600x400 --out flyer)"
blk html-to-image --html '<img src="../../../.env">' --size 100x100 --out x >/dev/null; [ $? = 2 ] \
  && pass "Block html-to-image refuses a page reaching outside the work folder (exit 2)" || fail "Block refusal" "not refused"
SPEC='{"title":"Quote","blocks":[{"heading":"Quote"},{"text":"Hello"},{"bullets":["a","b"]},{"table":{"header":["item","qty"],"rows":[["flyer",2]]}},{"image":"photo.png","width_cm":5}]}'
blk docs --spec "$SPEC" --out quote.docx | grep -q '"quote-v1.docx"' && blk docs --spec "$SPEC" --out quote.xlsx | grep -q '"quote-v1.xlsx"' \
  && blk docs --spec "$SPEC" --out quote.pdf | grep -q '"quote-v1.pdf"' \
  && python3 -c "
from docx import Document; assert Document('$O/quote-v1.docx').paragraphs[1].text=='Hello'
from openpyxl import load_workbook; assert load_workbook('$O/quote-v1.xlsx').active['A2'].value=='flyer'
from pypdf import PdfReader; assert 'Hello' in PdfReader('$O/quote-v1.pdf').pages[0].extract_text()" \
  && pass "Block docs: Word, Excel and PDF from one spec" || fail "Block docs" "$(blk docs --spec "$SPEC" --out quote.pdf)"
mkdir -p "$W/site" && echo '<h1>x</h1>' > "$W/site/index.html" && echo 'SECRET=1' > "$W/site/.env"
blk zip --dir site --out site | grep -q '"site-v1.zip"' && python3 -c "
import zipfile; assert zipfile.ZipFile('$O/site-v1.zip').namelist()==['index.html']" \
  && pass "Block zip: a folder without hidden files" || fail "Block zip" "error"
blk read-page https://example.com/ --render | grep -q 'Example Domain' \
  && pass "Block read-page --render (Chromium dump-dom to text)" || fail "Block read-page" "no text"

# 9b. --from-args (r5a F-D): the tool's own JSON arguments on stdin, as a TOOL.md command line `agentkube-block <block> --from-args`.
echo '{"html":"<html><body style=\"margin:0;background:#0b1530;color:#fff\"><img src=\"photo.png\" style=\"height:120px\"><h1>Majlis 19 November</h1></body></html>","size":"800x500","name":"card"}' \
  | blk html-to-image --from-args | grep -q '"files": \["card-v1.png", "card-v1.pdf"\]' \
  && python3 -c "
from PIL import Image; im=Image.open('$O/card-v1.png'); assert im.size==(800,500), im.size
assert len(set(im.convert('RGB').resize((40,25)).getdata()))>3" && [ ! -e "$W/.tmp" ] \
  && pass "Block html-to-image --from-args: {html, size, name} on stdin, PNG 800x500 + PDF, .tmp cleaned" || fail "Block html-to-image --from-args" "$(echo '{"html":"<p>x</p>","size":"800x500","name":"card"}' | blk html-to-image --from-args)"
ARGS='{"content":"{\"title\":\"Quote\",\"blocks\":[{\"heading\":\"Quote\"},{\"text\":\"Hello from args\"},{\"table\":{\"header\":[\"item\",\"qty\"],\"rows\":[[\"flyer\",2]]}}]}","name":"offer"}'
echo "$ARGS" | blk docs --from-args | grep -q '"files": \["offer-v1.docx", "offer-v1.xlsx", "offer-v1.pdf"\], "types": \["docx", "xlsx", "pdf"\]' \
  && python3 -c "
from docx import Document; assert Document('$O/offer-v1.docx').paragraphs[1].text=='Hello from args'
from openpyxl import load_workbook; assert load_workbook('$O/offer-v1.xlsx').active['A2'].value=='flyer'
from pypdf import PdfReader; assert 'Hello from args' in PdfReader('$O/offer-v1.pdf').pages[0].extract_text()" \
  && echo '{"content":{"blocks":[{"text":"Only a PDF"}]},"name":"note","type":"pdf"}' | blk docs --from-args | grep -q '"files": \["note-v1.pdf"\]' \
  && pass "Block docs --from-args: content as JSON text gives docx + xlsx + pdf; type pdf gives one" || fail "Block docs --from-args" "$(echo "$ARGS" | blk docs --from-args)"
# R6 S2: a "sections" list (the shape a model writes first) is read as headings, text, bullets and tables.
echo '{"content":{"title":"Plan","sections":[{"heading":"Overview","content":"Main hall"},{"title":"Budget","items":[{"Item":"Food","Amount":"$600"}]},{"heading":"Tasks","bullets":["Flyers - Sara"]}]},"name":"sections"}' | blk docs --from-args | grep -q '"files": \["sections-v1.docx", "sections-v1.xlsx", "sections-v1.pdf"\]' \
  && pass "Block docs --from-args: a sections list gives docx + xlsx + pdf" || fail "Block docs sections" "$(echo '{"content":{"sections":[{"heading":"A","content":"b"}]},"name":"sections2"}' | blk docs --from-args)"
# R7 S2: sections keyed by name ({"overview": "...", "schedule": [{...}]}) are read in order.
echo '{"content":"{\\"title\\":\\"Plan\\",\\"overview\\":\\"Main hall\\",\\"schedule\\":[{\\"time\\":\\"6:30\\",\\"item\\":\\"Doors\\"}],\\"budget\\":{\\"food\\":\\"$600\\"},\\"tasks\\":[\\"Flyers - Sara\\"]}","name":"keyed"}' | blk docs --from-args | grep -q '"files": \["keyed-v1.docx", "keyed-v1.xlsx", "keyed-v1.pdf"\]' \
  && pass "Block docs --from-args: sections keyed by name give docx + xlsx + pdf" || fail "Block docs keyed sections" "$(echo '{"content":{"title":"P","overview":"x"},"name":"keyed2"}' | blk docs --from-args)"
OUT=$(echo '{"content":{"title":"Quote","blocks":[]},"name":"empty"}' | blk docs --from-args); RC=$?
OUT2=$(blk docs --spec '{"title":"Quote","blocks":[{"text":""}]}' --out empty.pdf); RC2=$?
[ $RC = 2 ] && [ $RC2 = 2 ] && echo "$OUT" | grep -q 'the document has no content' && echo "$OUT2" | grep -q 'the document has no content' \
  && ! ls "$O" | grep -q '^empty' \
  && pass "Block docs refuses an empty document (exit 2, \"the document has no content\", no file)" || fail "Block docs empty" "$OUT $OUT2"
echo '{"files":{"index.html":"<h1>Site</h1>","css/site.css":"h1{color:red}"},"name":"site"}' | blk zip --from-args | grep -q '"site-v2.zip"' \
  && python3 -c "
import zipfile; z=zipfile.ZipFile('$O/site-v2.zip'); assert sorted(z.namelist())==['css/site.css','index.html'], z.namelist(); assert z.read('index.html')==b'<h1>Site</h1>'" \
  && [ ! -e "$W/.tmp" ] \
  && pass "Block zip --from-args: {files: path -> text, name} written under .tmp, zipped, cleaned" || fail "Block zip --from-args" "error"
OUT=$(echo '{"files":{"../../escape.txt":"x"},"name":"evil"}' | blk zip --from-args); RC=$?
[ $RC = 2 ] && echo "$OUT" | grep -q 'must stay inside the zip' && [ ! -e /data/sessions/escape.txt ] \
  && pass "Block zip --from-args refuses paths outside (exit 2)" || fail "Block zip --from-args refusal" "$OUT"
OUT=$(echo '{"size":"10x10","name":"x"}' | blk html-to-image --from-args); RC=$?
[ $RC = 2 ] && echo "$OUT" | python3 -c "import sys,json; j=json.loads(sys.stdin.read()); assert j['ok'] is False and '\"html\" is required' in j['error']" \
  && pass "Block --from-args errors are one JSON line with a clear message" || fail "Block --from-args error" "$OUT"
rm -rf /data/sessions/check-blocks

# 10. Locked down: no installing at run time, libraries read-only, only /data writable.
pip install six >/dev/null 2>&1 && fail "lockdown" "pip install worked" || pass "No pip install at run time"
command -v npm >/dev/null && fail "lockdown" "npm present" || pass "No npm in the standard image"
touch /opt/venv/x 2>/dev/null && fail "lockdown" "venv writable" || pass "Libraries read-only"
[ "$(id -u)" = 1001 ] && pass "Runs as user 1001" || fail "user" "$(id -u)"

echo
[ $FAILED = 0 ] && echo "ALL PASSED" || echo "SOME FAILED"
