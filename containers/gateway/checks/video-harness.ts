// FX-RT (problem 8): the live encode check, run INSIDE a throwaway container of the gateway image by video.sh, through the
// connector's own Runner and SandboxManager (bundled from source) with the supervisor given in SUPERVISOR (the image's own
// /app/connector.mjs, or the bundle from this checkout). A 15-second 1080x1920 captioned slideshow (5 slides, 3 s each,
// captions drawn on the slides) is encoded to H.264 by x264 with its default settings, as the short-video tool did, and
// with the settings we recommend (-preset veryfast -threads 2). Prints PASS / FAIL / INFO lines; exits 1 on any FAIL unless
// EXPECT=fail (the old supervisor, which must fail the default encode).
import { promises as fs } from 'node:fs';
import { Runner } from '../../../packages/gateway/connector/src/runner.js';
import { SandboxManager } from '../../../packages/gateway/connector/src/sandbox.js';
import { packageSetHash } from '../../../packages/gateway/connector/src/wire.js';

const expect = process.env.EXPECT ?? 'pass';
let failed = 0;
const pass = (m: string) => console.log(`PASS  ${m}`);
const fail = (m: string, why: unknown) => { failed++; console.log(`FAIL  ${m}: ${String(why instanceof Error ? why.message : JSON.stringify(why)).slice(0, 600)}`); };
const info = (m: string) => console.log(`INFO  ${m}`);

const SCRIPT = (flags: string) => `python3 -c '
import json, os, subprocess, sys, resource
from PIL import Image, ImageDraw, ImageFont
import imageio_ffmpeg
out = os.environ["AGENTKUBEAPP_OUT_DIR"]
font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 84)
small = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 52)
caps = ["Your leads, counted", "Cost per lead", "Your best ad", "Next month plan", "Book a call"]
tmp = os.path.join(out, ".frames"); os.makedirs(tmp, exist_ok=True)
for i, c in enumerate(caps, 1):
    im = Image.new("RGB", (1080, 1920), (16, 32, 80) if i % 2 else (250, 200, 40))
    d = ImageDraw.Draw(im)
    d.text((150, 700), c, font=font, fill=(255, 255, 255) if i % 2 else (16, 32, 80))
    d.text((150, 1400), "Clicksickle  %d/5" % i, font=small, fill=(250, 200, 40) if i % 2 else (16, 32, 80))
    im.save(os.path.join(tmp, "f%d.png" % i))
lst = os.path.join(tmp, "list.txt")
with open(lst, "w") as f:
    for i in range(1, 6): f.write("file %s\\nduration 3\\n" % os.path.join(tmp, "f%d.png" % i))
    f.write("file %s\\n" % os.path.join(tmp, "f5.png"))
mp4 = os.path.join(out, "${flags ? 'tuned' : 'default'}.mp4")
cmd = [imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", lst, "-vf", "fps=30,format=yuv420p", "-c:v", "libx264", "-profile:v", "high"${flags} , "-an", "-movflags", "+faststart", "-t", "15", mp4]
r = subprocess.run(cmd, capture_output=True, text=True)
for p in os.listdir(tmp): os.remove(os.path.join(tmp, p))
os.rmdir(tmp)
if r.returncode:
    sys.stderr.write("ffmpeg failed: " + r.stderr[-400:]); sys.exit(1)
dur = subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-i", mp4], capture_output=True, text=True).stderr
print(json.dumps({"file": os.path.basename(mp4), "bytes": os.path.getsize(mp4), "peak_rss_mb": resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss // 1024, "probe": [l.strip() for l in dur.splitlines() if "Duration" in l or "Video:" in l]}))
'`;
const TOOL = (name: string, cmd: string) => `---\nname: ${name}\ndescription: ${name}\nkind: command\n---\n\n\`\`\`sh\n${cmd}\n\`\`\`\n`;

async function main() {
  const dataDir = '/data';
  let runner: Runner;
  const sandbox = new SandboxManager({ dataDir, script: process.env.SUPERVISOR ?? '/app/connector.mjs', tickMs: 1000, log: (m) => console.log(`      log: ${m}`), config: () => runner.sandboxConfig });
  runner = new Runner({ dataDir, env: process.env, sandbox, log: (m) => console.log(`      log: ${m}`), timeoutMs: 280_000 });
  await sandbox.ready;
  const hello = await runner.handle('meta.hello', {}) as { isolation: string; sandbox: { callMemoryMb: number } };
  info(`uid ${process.getuid?.()}, isolation ${hello.isolation}, call memory ${hello.sandbox.callMemoryMb} MB, supervisor ${process.env.SUPERVISOR ?? '/app/connector.mjs'}`);
  await runner.install({ version: 'video', files: [
    { path: 'tools/video-default/TOOL.md', content: TOOL('video-default', SCRIPT('')) },
    { path: 'tools/video-tuned/TOOL.md', content: TOOL('video-tuned', SCRIPT(', "-preset", "veryfast", "-threads", "2", "-tune", "stillimage"')) },
  ] });
  const pip = ['imageio-ffmpeg==0.5.1'];
  const hash = packageSetHash([], pip);
  const t0 = Date.now();
  await runner.handle('tools.prepare', { hash, npm: [], pip });
  info(`tools.prepare (imageio-ffmpeg 0.5.1, its static ffmpeg 4.2.2 with x264) in ${Date.now() - t0} ms`);
  for (const name of ['video-default', 'video-tuned']) {
    const t1 = Date.now();
    const r = await runner.handle('tools.run', { name, args: {}, session: `s-${name}`, packages: hash }).then((x) => x as { result: Record<string, unknown>; files: Array<{ name: string; size: number }> }, (e: Error) => e);
    if (r instanceof Error) { if (expect === 'fail' && name === 'video-default') pass(`${name}: fails under the old limit, as in sv-21 (${r.message.slice(0, 200)})`); else fail(`${name} encodes a 15 s 1080x1920 MP4`, r); continue; }
    const probe = JSON.stringify(r.result.probe ?? []);
    const ok = r.files.some((f) => f.name.endsWith('.mp4') && f.size > 10_000) && /00:00:15/.test(probe) && /1080x1920/.test(probe) && /h264/.test(probe);
    if (expect === 'fail' && name === 'video-default') fail(`${name} was expected to fail under the old limit`, r.result);
    else if (ok) pass(`${name}: 15 s 1080x1920 H.264 in ${Math.round((Date.now() - t1) / 1000)} s, ${r.files.map((f) => `${f.name} ${f.size} bytes`).join(', ')}, peak ${r.result.peak_rss_mb} MB resident`);
    else fail(`${name} made a 15 s 1080x1920 H.264 MP4`, r.result);
  }
  await sandbox.closeAll();
  await fs.rm('/data/sessions', { recursive: true, force: true }).catch(() => undefined);
  console.log(failed ? `${failed} FAILED` : 'all passed');
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.log(`FAIL  harness: ${(e as Error).stack}`); process.exit(1); });
