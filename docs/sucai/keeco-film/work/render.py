from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass
from pathlib import Path
import json
import subprocess
import sys
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT/'work'
FFMPEG = '/Users/zhpeng/.cache/uv/archive-v0/MurVzRFSK-cgrFufZ8Xg0/imageio_ffmpeg/binaries/ffmpeg-macos-aarch64-v7.1'
FONT = '/System/Library/Fonts/STHeiti Medium.ttc'

@dataclass
class Clip:
    source: str
    start: float
    end: float
    duration: float
    chapter: str
    caption: str
    note: str
    freeze: bool = False

clips: list[Clip] = [
    Clip('v08',0,8,12,'KeeCo · Agent 行业发展报告','从一个研究需求，到 Agent 与七个配套技能','操作实录剪辑版 · 按新版方案分章整理 · 保留原始界面与实际状态'),
    Clip('v09',0,17,18,'01 / 项目起点','创建「智能体创建」项目，组织这次工作','历史录屏中的项目创建 · 新版提示词沿用当前对话，无需新建项目'),
    Clip('v11',0,20,20,'02 / 整体目标与来源','先明确目标：为产品判断服务，关注能力、证据和局限','一次规划 Agent 与全部七个技能'),
    Clip('v11',1655,1681,26,'02 / 整体目标与来源','统一说明来源范围：六家国内机构与 openJiuwen 两个仓库','来源片段前置汇总 · 新版流程要求在首次输入时一次性提供'),
    Clip('v11',125,170,45,'03 / 规划完整链路','资料采集 → 筛选去重 → 论文解读 → 行业研判 → HTML 呈现','先说清职责、输入输出和所需工具，再确认整套方案'),
    Clip('v11',170,195,25,'04 / 生成整套草稿','创建器开始建立 Agent 与七个技能','原素材中创建器会自动带测；新版目标是草稿齐备后集中测试'),
    Clip('v11',195,215,20,'04 / 生成整套草稿','整套产物出现在同一张创建卡片中','七个技能与一个 Agent · 这里展示真实草稿状态'),
]
skills = [
('资料采集与来源记录','记录标题、作者、日期、链接与版本；区分全文、摘要和获取失败'),
('相关性筛选与事件去重','判断产品相关性；合并同一事件，保留原始来源与筛选理由'),
('论文初读与价值筛选','先看研究问题、贡献、证据与局限；最多选择两篇重点精读'),
('重点论文精读与证据评估','核对方法、基线、实验条件和消融；明确适用边界与产品启发'),
('产品、框架与落地案例研判','比较版本、迁移与弃用；区分官方声明和实际验证'),
('行业研判与报告撰写','区分事实、来源观点与分析判断；证据不足时明确保留意见'),
('行业报告 HTML 呈现','结论优先、论文可展开、引用可打开；交付可实际打开的 HTML'),
]
for name, note in skills:
    clips.append(Clip('v11',2700,2701,10,'05 / 七个技能的职责',name,'方案解读 · '+note,True))
clips += [
    Clip('v11',215,235,20,'06 / Agent 与技能整体检查','检查整套产物是否齐备','以界面中的对象与测试状态为依据；草稿出现不等于已经发布'),
    Clip('v11',235,280,30,'06 / Agent 与技能整体检查','查看计划进度与各项产物的状态','精简等待 · 原始录屏保留创建器的自动测试行为'),
    Clip('v11',1681,1741,30,'07 / 集中测试','来源与验收要求落实到 Agent 和七个技能草稿','按同一方案检查整套能力，保留真实工具执行过程'),
    Clip('v11',1741,1811,35,'07 / 集中测试','启动整套验收：技能检查与 Agent 链路检查','真实来源读取、资料不足处理和 HTML 交付都需要验证'),
    Clip('v11',1811,1861,25,'07 / 集中测试','确认测试任务正在运行','运行中的任务状态与已完成结果分别展示'),
    Clip('v11',2300,2350,30,'08 / 根据真实反馈修正','测试反馈指出报告撰写环节的判断标准存在问题','对已有草稿修正并重新测试，继续沿用同一套对象'),
    Clip('v11',2390,2450,30,'08 / 根据真实反馈修正','修正后再次验证，继续检查资料采集环节','原始反馈中仍出现未通过项；不把重试描述为测试成功'),
    Clip('v11',2510,2570,30,'08 / 根据真实反馈修正','重新运行验收，查看逐项结果','通过、执行中和未通过状态，以创建卡片显示为准'),
    Clip('v11',2650,2670,20,'09 / 查看实际运行结果','技能与 Agent 的结果集中列出','单个技能通过，仍不能替代完整链路与 HTML 成果验证'),
    Clip('v11',14475,14505,20,'09 / 查看实际运行结果','后续运行仍遇到阻塞，保留现有草稿','已跳过长时间停留；这里保留实际结果与继续处理的过程'),
    Clip('v11',14520,14560,20,'09 / 查看实际运行结果','根据反馈继续推进已有任务','不重复创建整套对象；本轮剪辑不在产品中执行任何操作'),
    Clip('v11',14680,14710,20,'09 / 查看实际运行结果','再次查看 Agent 与七个技能的运行状态','录屏尚未展示最终验收收敛、确认发布或报告成功打开'),
    Clip('v11',15620,15621,14,'KeeCo · 本次实录到这里','已展示：项目、整体需求、整套草稿与运行测试','尚缺画面：报告交付、发布、优化、记忆与定时任务完成',True),
]
# Keep the first cut approximately ten minutes without stretching long idle spans.
total = sum(c.duration for c in clips)
print(f'Timeline: {total:.2f} seconds / {len(clips)} clips',flush=True)
(WORK/'edit-list.json').write_text(json.dumps([asdict(c) for c in clips],ensure_ascii=False,indent=2))
inventory = json.loads((WORK/'inventory.json').read_text())
source_map: dict[str,str] = {r['id']:r['file'] for r in inventory}

def overlay(index: int, clip: Clip) -> Path:
    im = Image.new('RGBA',(1920,1080),(0,0,0,0))
    d = ImageDraw.Draw(im)
    d.rectangle((0,0,1920,79),fill='#f7f8fc')
    d.rectangle((0,970,1920,1080),fill='#172031')
    d.rectangle((36,24,42,55),fill='#bd165a')
    d.text((58,20),clip.chapter,font=ImageFont.truetype(FONT,30),fill='#202a3c')
    badge = '关键帧停留' if clip.freeze else ('片段精剪' if clip.duration >= clip.end-clip.start else f'{(clip.end-clip.start)/clip.duration:.1f}× 精剪')
    d.text((1720,27),badge,font=ImageFont.truetype(FONT,21),fill='#667187')
    d.text((40,989),clip.caption,font=ImageFont.truetype(FONT,30),fill='white')
    d.text((40,1034),clip.note,font=ImageFont.truetype(FONT,21),fill='#c5cedd')
    if 7 <= index <= 13:
        row_bounds = [(35,124),(124,214),(214,304),(304,394),(394,458),(458,522),(522,586)]
        top,bottom = row_bounds[index-7]
        d.rounded_rectangle((674,top+64,1560,bottom+64),radius=7,outline='#bd165a',width=3)
    d.rectangle((0,1076,int(1920*sum(c.duration for c in clips[:index+1])/total),1079),fill='#cc4d80')
    path=WORK/f'overlay-{index:02}.png'; im.save(path); return path

def render(index: int) -> str:
    clip = clips[index]
    dest=WORK/f'clip-{index:02}.mp4'
    graphic=overlay(index,clip)
    log=WORK/f'clip-{index:02}.log'
    args=[FFMPEG,'-hide_banner','-loglevel','warning','-y']
    if clip.freeze:
        still=ROOT/'frames'/f'render-{index:02}.png'
        if not still.exists():
            subprocess.run(args+['-ss',str(clip.start),'-i',source_map[clip.source],'-frames:v','1',str(still)],check=True,capture_output=True)
        args += ['-loop','1','-framerate','25','-i',str(still)]
        pts='PTS-STARTPTS'
    else:
        args += ['-ss',str(clip.start),'-t',str(clip.end-clip.start),'-i',source_map[clip.source]]
        pts=f'(PTS-STARTPTS)*{clip.duration/(clip.end-clip.start):.9f}'
    args += ['-i',str(graphic)]
    vf=f'[0:v]setpts={pts},fps=25,crop=iw:ih-32:0:32,scale=1920:888:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:80:color=0xf7f8fc,setsar=1[base];[base][1:v]overlay=0:0:format=auto,format=yuv420p[v]'
    args += ['-filter_complex',vf,'-map','[v]','-an','-t',str(clip.duration),'-c:v','libx264','-crf','18','-preset','veryfast','-threads','4','-r','25','-video_track_timescale','25000',str(dest)]
    with log.open('w') as out:
        subprocess.run(args,stdout=out,stderr=out,check=True)
    return f'Finished {index+1}/{len(clips)}: {clip.caption}'

with ThreadPoolExecutor(max_workers=2) as pool:
    for result in pool.map(render,([int(x) for x in sys.argv[1:]] if len(sys.argv)>1 else range(len(clips)))):
        print(result,flush=True)
(WORK/'concat.txt').write_text(''.join(f"file '{(WORK/f'clip-{i:02}.mp4').as_posix()}'\n" for i in range(len(clips))))
chapter_text=';FFMETADATA1\ntitle=KeeCo：Agent 行业发展报告·操作实录\n'
time=0.0
for i,c in enumerate(clips):
    if i==0 or c.chapter != clips[i-1].chapter:
        end=time+c.duration
        for following in clips[i+1:]:
            if following.chapter!=c.chapter: break
            end+=following.duration
        chapter_text+=f'[CHAPTER]\nTIMEBASE=1/1000\nSTART={round(time*1000)}\nEND={round(end*1000)}\ntitle={c.chapter}\n'
    time+=c.duration
(WORK/'chapters.ffmeta').write_text(chapter_text)
subprocess.run([FFMPEG,'-hide_banner','-loglevel','warning','-y','-f','concat','-safe','0','-i',str(WORK/'concat.txt'),'-i',str(WORK/'chapters.ffmeta'),'-map_metadata','1','-map_chapters','1','-c','copy','-movflags','+faststart',str(ROOT/'KeeCo-Agent行业发展报告-实录初剪.mp4')],check=True)
print('EXPORT COMPLETE',flush=True)
