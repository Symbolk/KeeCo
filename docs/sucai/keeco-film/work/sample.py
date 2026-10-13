from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import json
import subprocess
import sys
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
FFMPEG = '/Users/zhpeng/.cache/uv/archive-v0/MurVzRFSK-cgrFufZ8Xg0/imageio_ffmpeg/binaries/ffmpeg-macos-aarch64-v7.1'
FONT = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', 23)

def capture(job: tuple[str, int, str]) -> Path:
    vid, sec, src = job
    dest = ROOT/'frames'/f'{vid}_t{sec:05}.jpg'
    if not dest.exists():
        subprocess.run([FFMPEG,'-hide_banner','-loglevel','error','-y','-ss',str(sec),'-i',src,'-frames:v','1','-vf','scale=1920:-1','-q:v','2',str(dest)],check=True)
    return dest

inventory = json.loads((ROOT/'work'/'inventory.json').read_text())
vid = sys.argv[1]
start, stop, step = map(int, sys.argv[2:5])
src = next(row['file'] for row in inventory if row['id']==vid)
times = list(range(start,stop,step))
with ThreadPoolExecutor(max_workers=4) as pool:
    paths = list(pool.map(capture, [(vid,t,src) for t in times]))
for offset in range(0,len(paths),12):
    canvas = Image.new('RGB',(1920,1340),'#17202b')
    draw = ImageDraw.Draw(canvas)
    for j,p in enumerate(paths[offset:offset+12]):
        im = Image.open(p).convert('RGB'); im.thumbnail((640,300))
        x,y = j%3*640,j//3*335
        canvas.paste(im,(x,y+30))
        sec = times[offset+j]
        draw.text((x+10,y+2),f'{vid}  {sec//3600:02}:{sec//60%60:02}:{sec%60:02} ({sec}s)',font=FONT,fill='white')
    target = ROOT/'frames'/f'grid_{vid}_{start}_{offset//12}.jpg'
    canvas.save(target)
    print(target,flush=True)
