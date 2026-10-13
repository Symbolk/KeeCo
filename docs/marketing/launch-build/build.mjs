import fs from 'node:fs/promises';import path from 'node:path';import {Presentation,PresentationFile} from '@oai/artifact-tool';
const dir=path.dirname(new URL(import.meta.url).pathname);const p=Presentation.create({slideSize:{width:1600,height:900}});const pages=[];let s,parts;
const C={ink:'#101c35',blue:'#3158f5',purple:'#8057e4',gray:'#73809a',line:'#dfe5f2',pale:'#f1f4ff',lav:'#f5efff',white:'#ffffff'};
const files={logo:'docs/marketing/visual-build/assets/logo.png',hero:'docs/marketing/launch-build/assets/hero.png',outputs:'docs/marketing/visual-build/assets/outputs.png',tools:'docs/marketing/visual-build/assets/tools.png',report:'docs/reviews/assets/2026-10-11-agent-research/html-refined.jpg'};
const bytes={};for(const[k,v]of Object.entries(files))bytes[k]=await fs.readFile(v);
function img(k,x,y,w,h,fit='contain'){return s.images.add({blob:new Uint8Array(bytes[k]),contentType:files[k].endsWith('.jpg')?'image/jpeg':'image/png',position:{left:x,top:y,width:w,height:h},fit,alt:k==='report'?'既有研究报告样张':k==='logo'?'KeeCo':'KeeCo 品牌概念视觉'});}
function tx(v,x,y,w,size=44,color=C.ink,bold=false,align='left',h=size*1.4){let z=s.shapes.add({geometry:'textbox',position:{left:x,top:y,width:w,height:h},fill:'none',line:{fill:'none',width:0}});z.text=v;z.text.style={fontSize:size,typeface:'PingFang SC',color,bold,insets:0,alignment:align,verticalAlignment:'middle',autoFit:'none',wrap:'none'};parts.push({text:v,x,y,w,h,size});return z;}
function box(x,y,w,h,fill=C.pale,stroke='none',r=false){return s.shapes.add({geometry:r?'roundRect':'rect',position:{left:x,top:y,width:w,height:h},fill,line:{fill:stroke,width:stroke==='none'?0:2},...(r?{borderRadius:24}:{})});}
function circle(x,y,d,fill=C.pale,stroke='none',width=2){return s.shapes.add({geometry:'ellipse',position:{left:x,top:y,width:d,height:d},fill,line:{fill:stroke,width:stroke==='none'?0:width}});}
function rule(x,y,w,color=C.line,h=2){box(x,y,w,h,color)}
function link(a,b,color=C.blue,from='right',to='left',kind='straight',width=4){return s.shapes.connect(a,b,{kind,fromSide:from,toSide:to,line:{fill:color,width},tail:{type:'arrow',width:'med',length:'med'}});}
function node(v,x,y,w,h,fill=C.pale,color=C.blue,size=40){let z=box(x,y,w,h,fill,'none',true);tx(v,x+12,y+(h-size*1.4)/2,w-24,size,color,true,'center');return z;}
function orb(v,x,y,d,fill=C.blue,color='#fff',size=48){let z=circle(x,y,d,fill);tx(v,x,y+(d-size*1.4)/2,d,size,color,true,'center');return z;}
function base(title,story,refs,hero=false){s=p.slides.add();s.background.fill='#fff';parts=[];pages.push({title,story,refs,parts});if(hero)img('hero',0,0,1600,900,'cover');img('logo',76,44,178,42);s.speakerNotes.text=story+'\n\n来源与范围：\n'+refs.join('\n');}
function heading(v,x=78,y=127,w=1444,size=62){tx(v,x,y,w,size,C.ink,true);}
const R={dev:'packages/development-runtime/README.md',opt:'packages/development-runtime/agent-optimizer/skills/agent-optimizer/references/workflow.md',memory:'packages/memory/README.md',work:'docs/plans/2026-10-13-unified-file-workbench.md',auto:'packages/plugins/documentation/automation/README.md',team:'packages/plugins/documentation/team-spaces/README.md',plugin:'docs/reviews/2026-10-12-cordis-session-composition.md',model:'packages/model-gateway/src/catalog/types.ts',case:'docs/sucai/keeco-film/新版操作提示词.md',report:'docs/reviews/2026-10-11-agent-research-delivery.md',community:'docs/plans/2026-10-12-community-cordis-composition-architecture.md',lite:'docs/reviews/2026-10-13-resource-remediation-continuation.md',device:'docs/plans/2026-09-23-cordis-device-network-design.md'};
// 01. Hero: a product promise, not a catalogue.
base('让经验，成为能力','KeeCo 面向希望让 AI 按自身标准持续做事的人。把专业经验描述为目标和方法，创建专属助手，通过实际任务检验，再持续使用和改进。主视觉为品牌概念，不代表真实产品硬件。',[R.dev,R.memory],true);
tx('让经验',78,219,680,120,C.ink,true);tx('成为能力',78,367,680,120,C.blue,true);tx('KeeCo 个人 AI 工作平台',86,690,720,36,C.ink);tx('你的标准。你的助手。你的积累。',86,757,780,29,C.gray);
// 02. Work is repeatedly reset: a conceptual effort map, not measured data.
base('最贵的，是每次重来','重复交代背景、整理方法和检查成果是常见的工作投入。此图对比两种组织工作的方法，不代表竞品都不能保留上下文，也不是节省工时的统计结果。',[R.memory,R.dev]);
heading('最贵的，是每次重来');
tx('重新交代',94,270,295,35,C.gray);tx('重新整理',574,270,295,35,C.gray);tx('重新检查',1054,270,360,35,C.gray);
for(let i=0;i<3;i++){let y=360+i*125;let a=node('背景',94,y,235,82,i===0?C.pale:'#f7f8fb',i===0?C.ink:C.gray,35),b=node('方法',574,y,235,82,i===0?C.pale:'#f7f8fb',i===0?C.ink:C.gray,35),c=node('结果',1054,y,235,82,i===0?C.pale:'#f7f8fb',i===0?C.ink:C.gray,35);link(a,b,C.line);link(b,c,C.line);tx(['这次','下次','再下次'][i],1358,y+13,190,31,C.gray);}
tx('经验已经投入，下一次应该用得上',94,782,1410,42,C.blue,true);
// 03. Two outputs at a glance.
base('一次工作，两种收获','KeeCo 既交付可以打开和继续编辑的成果，也支持将确认过的做法保存为智能体与技能。右图为成果概念视觉，不是实际收益数据。',[R.work,R.dev]);
img('outputs',820,116,780,634,'cover');tx('一次工作',82,144,690,76,C.ink,true);tx('两种收获',82,246,690,104,C.blue,true);
tx('成果',85,458,300,71,C.ink,true);tx('这次交付',91,559,390,32,C.gray);tx('能力',470,458,300,71,C.purple,true);tx('下次复用',477,559,390,32,C.gray);
tx('报告与文稿',883,786,345,37,C.ink,true);tx('专属助手与方法',1226,786,360,34,C.purple,true);
// 13. Product choice, no exclusivity claims.
base('为什么选择 KeeCo','市场各类产品存在能力重叠。Dify 官方强调可视化编排与发布 AI 应用；Manus 官方提供执行任务与 Agent Skills；Genspark 官方强调记忆和工作空间。此处选择路径是理解产品定位的简化，而非独占功能比较。KeeCo 的重点是将使用者的标准、工作成果、方法积累和验证改进连接起来。',['https://www.dify.ai/workflows','https://manus.im/features/agent-skills','https://www.genspark.ai/blog/genspark-ai-workspace-6',R.dev,R.memory]);
tx('你希望 AI 留下什么？',80,138,1450,79,C.ink,true);
let x1=node('一个应用',86,369,393,241,'#f6f7fb',C.gray,54),x2=node('一次交付',603,369,393,241,'#f6f7fb',C.gray,54),x3=node('持续可用的能力',1120,330,400,318,C.blue,'#fff',42);
tx('把逻辑搭起来',89,662,390,31,C.gray,false,'center');tx('把事情做出来',605,662,390,31,C.gray,false,'center');tx('KeeCo 的重心',1118,692,403,34,C.blue,true,'center');tx('让 AI 按你的方法，持续做事',82,799,1100,42,C.ink,true);
// 04. Closed loop, with the user at the centre.
base('KeeCo 的核心：让工作形成积累','将创建、执行、反馈和复用连接为完整产品过程。用户提供标准并确认关键决定。图中各环节代表能力关系，不承诺无人审核或每次自动提升。',[R.dev,R.opt,R.memory,R.auto]);
tx('工作完成',85,278,570,78,C.ink,true);tx('经验继续',85,386,570,94,C.blue,true);
let center=orb('你',979,393,214,C.ink,'#fff',88);let a=node('说清标准',956,169,260,93),b=node('交付成果',1280,454,260,93),c=node('留下方法',956,739,260,93,C.lav,C.purple),d=node('继续使用',653,454,260,93,C.lav,C.purple);
link(a,b,C.blue,'right','top','elbow',5);link(b,c,C.blue,'bottom','right','elbow',5);link(c,d,C.purple,'left','bottom','elbow',5);link(d,a,C.purple,'top','left','elbow',5);
tx('KeeCo',970,632,230,29,C.gray,false,'center');
// 05. Natural language to agent, with skill branches.
base('你说清标准，KeeCo 组织能力','创建器通过自然语言规划智能体与技能，生成草稿并测试，最后由用户确认发布。输入示例是设计表达，不暗示一句话必然完成任意复杂任务。',[R.dev]);
tx('你说清标准',80,131,720,79,C.ink,true);tx('KeeCo 组织能力',80,229,950,79,C.blue,true);
let input=node('“先给结论，依据要能核查”',80,452,673,158,C.pale,C.ink,42);let agent=orb('Agent',967,366,226,C.blue,'#fff',55);link(input,agent,C.blue,'right','left','straight',5);
let s1=node('采集',929,714,155,83,C.lav,C.purple,35),s2=node('研判',1127,714,155,83,C.lav,C.purple,35),s3=node('呈现',1325,714,155,83,C.lav,C.purple,35);link(agent,s1,C.line,'bottom','top','elbow',3);link(agent,s2,C.line,'bottom','top','elbow',3);link(agent,s3,C.line,'right','top','elbow',3);tx('配套 Skill',1282,402,248,32,C.gray);tx('草稿、测试、由你确认',85,739,735,35,C.gray);
// 06. Reusable method is executable.
base('把你擅长的做法，变成可调用的能力','智能体组织任务，技能保存可复用的方法与标准，工具提供实际执行能力。图中四个技能仅作通用流程示例，不是平台数量限制。',[R.dev,R.plugin]);
heading('好方法，可以反复调用');
tx('你的专属助手',82,315,425,67,C.ink,true);tx('负责整件事',86,409,414,35,C.gray);
let ag=orb('Agent',108,522,199,C.blue,'#fff',47);let prev=null;['读取','筛选','判断','交付'].forEach((v,i)=>{let q=node(v,581+i*235,442,180,158,i%2?C.lav:C.pale,i%2?C.purple:C.blue,47);if(prev)link(prev,q,C.line,'right','left','straight',4);else link(ag,q,C.blue,'right','left','elbow',4);prev=q;tx('Skill',618+i*235,626,117,29,C.gray,false,'center')});
tx('专业经验，成为下一次工作的起点',580,774,935,37,C.blue,true);
// 07. Editable outcome graph, not a product screenshot mockup.
base('交到你手里的是成果','统一文件工作台支持文档、表格、演示文稿、网页及代码的查看和处理。图示文件类型是产品支持的成果类型，不承诺任意任务都能生成合格文件。',[R.work]);
tx('交到你手里',80,138,1250,88,C.ink,true);tx('是可以继续使用的成果',80,252,1390,88,C.blue,true);
let task=node('一次任务',83,526,293,167,C.ink,'#fff',45);let outputsGroup=box(557,470,991,240,'none');link(task,outputsGroup,C.blue,'right','left','straight',4);const formats=[['文档','DOCX'],['表格','XLSX'],['演示','PPTX'],['网页','HTML']];formats.forEach(([v,f],i)=>{let n=node(v,596+i*235,470,182,240,i%2?C.lav:C.pale,i%2?C.purple:C.blue,44);tx(f,612+i*235,651,151,23,C.gray,false,'center')});tx('打开',598,780,240,35,C.ink,true);tx('修改',949,780,240,35,C.ink,true);tx('再次使用',1268,780,270,35,C.ink,true);
// 08. Independent evaluation decision.
base('改进，看得见才值得用','以原版作为基线，基于真实反馈生成候选，通过独立验证比较。达到目标后由用户确认采用，否则保留原版。图中没有虚构分数或提升比例。',[R.opt,R.dev]);
tx('改进',80,153,500,113,C.ink,true);tx('看得见才值得用',80,292,700,65,C.blue,true);
let v1=node('原来的做法',755,207,332,121,C.pale,C.ink,41),v2=node('候选做法',1185,207,332,121,C.lav,C.purple,41),check=orb('比较验证',999,433,223,C.blue,'#fff',40);link(v1,check,C.line,'bottom','top','elbow',3);link(v2,check,C.purple,'bottom','right','elbow',3);
let keep=node('保留原版',720,749,298,83,C.pale,C.gray,36),adopt=node('确认采用',1214,749,298,83,C.lav,C.purple,36);link(check,keep,C.line,'left','top','elbow',3);link(check,adopt,C.purple,'bottom','top','elbow',3);
tx('反馈驱动',88,592,600,39,C.ink,true);tx('独立案例检验',88,661,600,39,C.ink,true);tx('由你决定采用',88,730,600,39,C.ink,true);
// 09. Context convergence into next task.
base('下一次，带着积累继续','记忆保存适用偏好，项目保存背景和资料，Skill 保存确认过的方法。三者支持后续任务复用，遵循范围和授权。并非全部聊天自动保存为长期记忆。',[R.memory,R.dev,R.work]);
heading('下一次，带着积累继续');
let pref=node('你的偏好',92,319,385,111,C.pale,C.blue,48),context=node('项目背景',92,492,385,111,C.pale,C.blue,48),method=node('成熟做法',92,665,385,111,C.lav,C.purple,48),next=orb('下一次工作',993,423,311,C.blue,'#fff',48);
link(pref,next,C.line,'right','top','elbow',4);link(context,next,C.blue,'right','left','straight',5);link(method,next,C.purple,'right','bottom','elbow',4);
tx('记忆',535,315,212,30,C.gray);tx('项目',535,488,212,30,C.gray);tx('Skill',535,662,212,30,C.gray);tx('少一些从头交代',978,783,494,35,C.blue,true);
// 10. Recurrence across time.
base('你定节奏，KeeCo 接着做','定时任务按用户确认的时间、时区和资源范围发起，保存运行记录、结果和异常。时间轴是周期任务机制示意，不声称所有周报已真实运行或保证总能成功。',[R.auto]);
tx('你定节奏',81,132,830,93,C.ink,true);tx('KeeCo 接着做',81,248,1120,93,C.blue,true);
let nodes=[];['本周','下周','再下一周'].forEach((v,i)=>{let x=137+i*492;nodes.push(orb(v,x,491,198,i===0?C.blue:C.lav,i===0?'#fff':C.purple,i===2?33:42));tx('读取更新',x-36,733,270,30,C.gray,false,'center');tx('保存成果',x-36,784,270,30,C.ink,true,'center')});link(nodes[0],nodes[1],C.blue,'right','left','straight',5);link(nodes[1],nodes[2],C.purple,'right','left','straight',5);tx('按确认的计划持续执行',866,154,664,31,C.gray,false,'right');
// 11. Personal-first, resource-specific extension.
base('你始终是你','个人优先是 KeeCo 的产品原则。成员关系扩展可用模型、工具、资料及协作授权，不应覆盖个人配置、自动移交全部个人会话和记忆。具体治理落地以专项验收为准。',['AGENTS.md',R.team],'');
tx('你始终是你',80,143,1250,102,C.ink,true);tx('团队，让你拥有更多能力',86,280,1390,47,C.purple,true);
let me=orb('你',285,470,248,C.blue,'#fff',105),personal=node('自己的积累',80,772,644,77,C.pale,C.blue,37),team=node('团队授权',969,436,406,114,C.lav,C.purple,47);link(team,me,C.line,'left','right','straight',4);link(me,personal,C.blue,'bottom','top','straight',3);tx('模型',922,645,180,40,C.ink,true);tx('工具',1128,645,180,40,C.ink,true);tx('资料',1334,645,180,40,C.ink,true);tx('产品原则',1290,52,255,26,C.gray,false,'right');
// 12. Ecosystem scene, low text.
base('能力可扩充，积累继续用','已有的模型网关、插件与工具支持按实际授权和版本策略扩充能力。社区组合仍在推进。本页为资源关系概念，图像不是实际界面。',[R.model,R.plugin,R.community]);
img('tools',646,129,954,636,'cover');tx('能力可扩充',80,154,740,91,C.ink,true);tx('积累继续用',80,270,740,91,C.blue,true);
tx('模型',84,515,390,59,C.ink,true);tx('插件与工具',84,617,550,59,C.purple,true);tx('围绕你的任务接入',84,774,1145,37,C.gray);
// 14. Industry case with a clear development/execution bridge.
base('每周行业研究，成为一套能力','此场景将指定来源和产品判断标准设计为一个 Agent 与七个 Skill。先规划和创建、测试，再运行和交付，根据真实反馈优化并保存偏好，配置后续计划。此图是使用设计，不把完整场景描述为已经全部验收的实际结果。',[R.case,R.dev,R.auto]);
tx('每周行业研究',80,135,1450,75,C.ink,true);tx('先把方法建好，再让它持续工作',85,245,1450,43,C.blue,true);
let researchAgent=node('行业报告 Agent',80,414,513,165,C.blue,'#fff',45);let out=node('每周产品判断',1045,414,471,165,C.lav,C.purple,45);link(researchAgent,out,C.blue,'right','left','straight',5);tx('7 个 Skill 协同',650,428,345,33,C.ink,true,'center');
['采集','去重','初读','精读','研判','撰写','呈现'].forEach((v,i)=>{let q=node(v,80+i*207,698,171,100,i%2?C.lav:C.pale,i%2?C.purple:C.blue,37);});tx('创建与验证',90,601,500,29,C.gray);tx('运行、反馈与继续',1060,601,470,29,C.gray);
// 15. Output fills the canvas, sparse annotation.
base('看到判断，也看得到依据','既有研究报告样张，取自2026-10-11，仅覆盖一篇工程博客，不是最新行业综述或国内来源全链路证明。展示已有成果的阅读结构：核心判断、来源观点、分析判断、证据边界与可展开分析。',[R.report,files.report]);
tx('看到判断',80,141,720,74,C.ink,true);tx('也看得到依据',80,232,820,74,C.blue,true);tx('报告样张',1260,53,268,27,C.gray,false,'right');
img('report',445,365,1107,520,'contain');tx('先看重点',84,516,290,38,C.ink,true);tx('再看依据',84,642,290,38,C.blue,true);tx('限制说清',84,768,290,38,C.purple,true);
// 16. Growth direction with maturity boundaries.
base('一个人的能力，可以连接更大的世界','工作台、创建优化、记忆和定时任务已有实现及专项记录。社区能力组合与轻量本地运行持续建设，原生多端及个人设备协作属于规划方向。没有交付日期承诺。',[R.dev,R.community,R.lite,R.device]);
heading('从个人积累，走向更大的协作');
let now=orb('个人能力',95,392,260,C.blue,'#fff',45),soon=orb('社区复用',652,392,260,C.lav,C.purple,45),future=orb('设备协作',1213,392,260,C.pale,C.ink,45);link(now,soon,C.line,'right','left','straight',4);link(soon,future,C.line,'right','left','straight',4);
tx('已有基础',81,718,286,33,C.blue,true,'center');tx('持续建设',637,718,286,33,C.purple,true,'center');tx('规划方向',1199,718,286,33,C.gray,true,'center');
// 17. Value belongs to the user, one continuous ladder.
base('你投入的经验，值得留下来','评价 KeeCo 是否值得使用，应看真实成果能否采用、用户精力投入是否减少，以及后续任务能否复用确认过的方法。这是价值目标，不是量化投资回报承诺。',[R.dev,R.opt,R.memory]);
tx('你的投入',80,141,1430,99,C.ink,true);tx('应该留下长期价值',80,260,1430,99,C.blue,true);
let r1=node('这次做成',86,588,357,126,C.pale,C.ink,48),r2=node('下次复用',622,588,357,126,C.lav,C.purple,48),r3=node('持续改进',1160,588,357,126,C.blue,'#fff',48);link(r1,r2,C.line,'right','left','straight',4);link(r2,r3,C.purple,'right','left','straight',4);
tx('从一项反复发生的工作开始',89,790,1400,36,C.gray);
// 18. Return to the same brand background as a deliberate visual bookend.
base('让你的经验，成为 AI 的工作能力','KeeCo 的产品方向是将使用者的专业经验、工作标准与持续交付相连接。用户可以从一项重复任务开始，检查成果，再保留并改进有效做法。',[R.dev,R.memory],true);
tx('让你的经验',79,205,782,97,C.ink,true);tx('成为 AI 的',79,331,782,97,C.blue,true);tx('工作能力',79,457,782,97,C.blue,true);tx('KeeCo',83,716,620,55,C.ink,true);
await fs.writeFile(path.join(dir,'content.json'),JSON.stringify(pages,null,2));await fs.writeFile(path.join(dir,'讲述稿.md'),'# KeeCo 发布会版\n\n'+pages.map((q,i)=>`## ${i+1}. ${q.title}\n\n${q.story}\n\n依据：${q.refs.join('；')}\n`).join('\n'));
await(await PresentationFile.exportPptx(p)).save(path.join(dir,'candidate.pptx'));
for(const[i,slide]of p.slides.items.entries()){let png=await p.export({slide,format:'png',scale:1.2});await fs.writeFile(path.join(dir,'renders',`slide-${String(i+1).padStart(2,'0')}.png`),new Uint8Array(await png.arrayBuffer()));console.log(`Rendered ${i+1}/${p.slides.items.length}`);}
