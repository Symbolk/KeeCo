from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import json
import re
import subprocess

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
FFMPEG = '/Users/zhpeng/.cache/uv/archive-v0/MurVzRFSK-cgrFufZ8Xg0/imageio_ffmpeg/binaries/ffmpeg-macos-aarch64-v7.1'
FONT = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', 22)

def frame(job: tuple[Path, float, Path]) -> None:
    src, t, dest = job
    subprocess.run([FFMPEG, '-hide_banner', '-loglevel', 'error', '-y', '-ss', str(t), '-i', str(src), '-frames:v', '1', '-vf', 'scale=960:-1', str(dest)], check=True)

def sheet(paths: list[Path], times: list[float], dest: Path) -> None:
    canvas = Image.new('RGB', (1920, 4 * 490), '#151b24')
    draw = ImageDraw.Draw(canvas)
    for i, (path, t) in enumerate(zip(paths, times)):
        im = Image.open(path).convert('RGB')
        im.thumbnail((640, 450))
        x, y = (i % 3) * 640, (i // 3) * 490
        canvas.paste(im, (x, y+30))
        draw.text((x+8, y+3), f'{path.stem}  {int(t)//3600:02}:{int(t)//60%60:02}:{int(t)%60:02}', font=FONT, fill='white')
    canvas.save(dest)

rows: list[dict[str, str | float]] = []
for idx, src in enumerate(sorted(ROOT.parent.glob('*.mov'))):
    info = subprocess.run([FFMPEG, '-hide_banner', '-i', str(src)], capture_output=True, text=True).stderr
    match = re.search(r'Duration: (\d+):(\d+):([\d.]+)', info)
    if match is None:
        raise ValueError(src)
    h, m, s = map(float, match.groups())
    duration = h*3600 + m*60 + s
    rows.append({'id': f'v{idx+1:02}', 'file': str(src), 'duration': duration, 'metadata': info})
    times = [min(duration-1, max(0, duration*j/12)) for j in range(12)]
    paths = [ROOT / 'frames' / f'v{idx+1:02}_{j:02}.jpg' for j in range(12)]
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(frame, [(src,t,p) for t,p in zip(times,paths)]))
    sheet(paths, times, ROOT / 'frames' / f'overview_v{idx+1:02}.jpg')
    print(f'v{idx+1:02} {src.name} {duration:.2f}s', flush=True)
(ROOT/'work'/'inventory.json').write_text(json.dumps(rows, ensure_ascii=False, indent=2))
