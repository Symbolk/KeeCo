import fs from 'node:fs/promises';
import path from 'node:path';
import {Presentation,PresentationFile} from '@oai/artifact-tool';
const dir=path.dirname(new URL(import.meta.url).pathname);
const p=Presentation.create({slideSize:{width:1600,height:900}}),pages=[];
let s,parts;
const C={ink:'#101c35',blue:'#3158f5',purple:'#8057e4',gray:'#73809a',white:'#ffffff'};
const files={logo:'docs/marketing/visual-build/assets/logo.png',hero:'docs/marketing/launch-build/assets/hero.png',outputs:'docs/marketing/visual-build/assets/outputs.png',report:'docs/reviews/assets/2026-10-11-agent-research/html-refined.jpg'};
for(const k of ['dev-exe','capability','method','validation','continuity','personal'])files[k]=path.join(dir,'assets',k+'.png');
const bytes={};for(const[k,v]of Object.entries(files))bytes[k]=await fs.readFile(v);
function img(k,x,y,w,h,fit='contain'){return s.images.add({blob:new Uint8Array(bytes[k]),contentType:files[k].endsWith('.jpg')?'image/jpeg':'image/png',position:{left:x,top:y,width:w,height:h},fit,alt:k==='report'?'既有研究报告样张':k==='logo'?'KeeCo':'KeeCo 品牌概念视觉'});}
function tx(v,x,y,w,size=44,color=C.ink,bold=false,align='left',h=size*1.4){const z=s.shapes.add({geometry:'textbox',position:{left:x,top:y,width:w,height:h},fill:'none',line:{fill:'none',width:0}});z.text=v;z.text.style={fontSize:size,typeface:'PingFang SC',color,bold,insets:0,alignment:align,verticalAlignment:'middle',autoFit:'none',wrap:'none'};parts.push({text:v,x,y,w,h,size});return z;}
function base(title,story,refs,bg){s=p.slides.add();s.background.fill='#fff';parts=[];pages.push({title,story,refs,parts});if(bg)img(bg,0,0,1600,900,'cover');img('logo',76,44,178,42);s.speakerNotes.text=story+'\n\n来源与范围：\n'+refs.join('\n')+(bg?'\n视觉：AI 生成的品牌概念背景，不代表实体产品、测试结果或实拍场景。':'');}
const R={dev:'packages/development-runtime/README.md',opt:'packages/development-runtime/agent-optimizer/skills/agent-optimizer/references/workflow.md',memory:'packages/memory/README.md',work:'docs/plans/2026-10-13-unified-file-workbench.md',auto:'packages/plugins/documentation/automation/README.md',team:'packages/plugins/documentation/team-spaces/README.md',plugin:'docs/reviews/2026-10-12-cordis-session-composition.md',model:'packages/model-gateway/src/catalog/types.ts',case:'docs/sucai/keeco-film/新版操作提示词.md',report:'docs/reviews/2026-10-11-agent-research-delivery.md',community:'docs/plans/2026-10-12-community-cordis-composition-architecture.md',device:'docs/plans/2026-09-23-cordis-device-network-design.md'};
// 01 Preserve the approved cover.
base('让经验，成为能力','KeeCo 面向希望让 AI 按自身标准持续做事的人。把专业经验描述为目标和方法，创建专属助手，通过实际任务检验，再持续使用和改进。',[R.dev,R.memory],'hero');
tx('让经验',78,219,680,120,C.ink,true);tx('成为能力',78,367,680,120,C.blue,true);tx('KeeCo 个人 AI 工作平台',86,690,720,36,C.ink);tx('你的标准。你的助手。你的积累。',86,757,780,29,C.gray);
// 02 Category and positioning, before any feature list.
base('KeeCo 的定位：个人智能体工作平台','KeeCo 的产品定位是面向个人的智能体工作平台。使用者说清结果、方法与边界，在同一个产品中把方法设计为 Agent 与 Skill，验证后用于实际工作。企业成员关系扩展资源及授权，个人账号仍然独立。定位表达的是产品重心，不代表其他产品没有类似能力。',[R.dev,R.memory,'AGENTS.md'],'personal');
tx('个人的',80,163,720,98,C.ink,true);tx('智能体',80,282,720,114,C.blue,true);tx('工作平台',80,419,720,114,C.blue,true);
tx('把工作方法',86,692,670,37,C.ink);tx('变成可创建、可运行、可改进的能力',86,754,1400,37,C.ink);
// 03 Explain the commercial value of retaining methods.
base('专业投入，值得被继续使用','交付一个文件之外，工作还投入了来源选择、判断标准、表达偏好与检查方法。KeeCo 支持把确认过的方法保留为技能，并用记忆保存适用偏好。价值目标是减少后续重复组织方法的投入，并非量化工时承诺。',[R.dev,R.memory],'method');
tx('经验',80,145,600,164,C.blue,true);tx('不该每次',86,371,560,70,C.ink,true);tx('从头交代',86,468,560,70,C.ink,true);
tx('这次交付成果',88,697,590,37,C.ink);tx('下次带着方法继续',88,760,650,37,C.purple,true);
// 04 Editable, flat market-position comparison; no unsupported exclusivity.
base('为什么选择 KeeCo','几类产品的公开定位有不同重心，也存在明显能力重叠。Dify 强调把可视化逻辑做成可生产运行的应用；Manus 支持任务执行与技能复用；Genspark 把记忆、创作与协作纳入办公空间。KeeCo 的主张是把个人做事标准串成创建、运行和验证改进的完整过程。这是产品定位对照，不是全面功能评测、独占能力或性能排名。',['https://dify.ai/workflows','https://manus.im/features/agent-skills','https://www.genspark.ai/blog/genspark-ai-workspace-6',R.dev,R.opt,R.memory]);
tx('你要把 AI 用成什么？',80,142,1450,84,C.ink,true);
const rows=[['Dify','构建与发布 AI 应用'],['Manus','执行任务，复用技能'],['Genspark','办公成果、记忆与协作']];
const tb=s.tables.add({rows:3,columns:2,left:88,top:294,width:1415,height:292,columnWidths:[356,1059],values:rows});
tb.styleOptions={headerRow:false,bandedRows:false};tb.borders.assign({fill:'#ffffff',width:0});
for(let r=0;r<3;r++){tb.rows[r].height=97;for(let c=0;c<2;c++){const cell=tb.getCell(r,c);cell.fill='#ffffff';cell.text.style={fontSize:c===0?42:37,typeface:'PingFang SC',color:c===0?C.ink:C.gray,bold:c===0,insets:0,verticalAlignment:'middle',autoFit:'none'};}}
tx('KeeCo',83,643,420,69,C.blue,true);tx('把你的方法建成能力',445,643,1100,59,C.blue,true);tx('运行它，验证它，继续改进它',445,726,1100,39,C.ink);
tx('公开定位侧重对照，产品能力存在重叠',88,831,1350,25,C.gray);
// 05 The primary product difference: development and execution are connected.
base('创建与执行在同一个产品中','KeeCo 把能力建设和能力使用放在连续过程里。创建阶段把需求与方法落成 Agent 和 Skill 草稿，测试后确认发布；执行阶段使用这些能力交付成果，真实问题再进入优化。灵玑 OS Agent Development Runtime 与 Agent Execution Runtime 是这两个过程的架构支撑。草稿失败后的有限修复与已发布版本的独立评测是不同路径。',[R.dev,R.opt,R.auto],'dev-exe');
tx('建好能力',80,168,560,82,C.blue,true);tx('持续工作',80,276,560,82,C.purple,true);
tx('创建与执行',85,568,565,39,C.ink,true);tx('在一个产品里',85,626,565,39,C.ink,true);
tx('创建和验证',645,776,405,39,C.blue,true,'center');tx('运行与交付',1155,776,405,39,C.purple,true,'center');
// 06 A single system image, direct labels instead of boxes and arrows.
base('围绕工作组织能力','Agent 组织任务，Skill 保存方法，模型提供推理能力，插件与工具连接实际动作。记忆为后续请求提供适用的偏好和背景。资源按授权和版本策略装配；插件在商店出现不代表已获执行权限。图像用于展示围绕任务组合资源的关系，不表示物理设备。',[R.dev,R.memory,R.model,R.plugin],'capability');
tx('一项工作，需要一整套能力',80,139,1450,77,C.ink,true);
tx('模型',110,281,315,48,C.blue,true);tx('提供推理',110,346,315,30,C.gray);
tx('插件与工具',1224,279,320,46,C.purple,true);tx('连接实际动作',1224,344,340,30,C.gray);
tx('Agent',597,497,410,73,C.white,true,'center');tx('组织整件事',599,592,410,34,C.white,false,'center');
tx('记忆',100,782,370,45,C.ink,true);tx('保留偏好与背景',100,843,450,28,C.gray);
tx('Skill',1250,773,300,47,C.blue,true);tx('保存专业方法',1250,838,335,28,C.gray);
// 07 An intentional typographic pause: the user's standard is the input.
base('工作从结果标准开始','用户先说明想得到什么、依据什么判断、怎样算做好。KeeCo 在自然语言交流中规划并创建相应能力，工具是否可用及需要确认的决定以真实状态为准。这里的输入是行业研究场景示例，不表示任意复杂任务都能一次自动完成。',[R.dev,R.case]);
tx('你说清楚',80,164,1400,88,C.ink,true);tx('什么才算做好',80,280,1450,118,C.blue,true);
tx('“',76,461,180,170,C.purple,true);tx('每周读指定来源，',257,488,1200,53,C.ink);tx('先给值得关注的产品判断，',257,570,1200,53,C.ink);tx('把依据和限制一起交付。',257,652,1200,53,C.ink);
tx('目标、标准和边界，成为助手的工作要求',257,794,1200,32,C.gray);
// 08 Explain the core pair without technical process charts.
base('Agent 与 Skill：整件事与专业方法','Agent 负责组织完整工作，Skill 保存可反复调用的方法、输入输出和质量要求。比如一个行业报告 Agent 可以配备采集、筛选、论文解读、研判及呈现技能。技能数量由任务需要决定，没有七个的系统限制。',[R.dev,R.case],'method');
tx('Agent',80,168,600,100,C.blue,true);tx('组织整件事',84,293,590,48,C.ink,true);
tx('Skill',80,495,580,100,C.purple,true);tx('留下好方法',84,620,590,48,C.ink,true);
tx('你的经验，有了可执行的形式',84,793,1370,37,C.ink);
// 09 Outcomes remain concrete.
base('交付可以继续使用的成果','统一文件工作台支持 Word、Excel、PowerPoint、PDF 阅读、HTML 和代码等成果的查看与处理。Office 与 HTML 已有专项验证。PDF 当前为只读，不宣称支持 PDF 编辑。文件格式支持不等于每个生成任务都能达到质量要求，结果仍要检查。',[R.work,'docs/reviews/2026-10-13-office-workbench-acceptance.md']);
img('outputs',542,74,1058,736,'cover');
tx('交付',80,185,570,151,C.blue,true);tx('拿来就能',85,423,590,64,C.ink,true);tx('继续用',85,506,590,80,C.ink,true);
tx('文稿',88,775,250,42,C.ink,true);tx('表格',474,775,250,42,C.ink,true);tx('演示',857,775,250,42,C.ink,true);tx('网页',1240,775,250,42,C.ink,true);
// 10 The strongest concrete differentiator: evidence-driven adoption.
base('改进必须经过检验','KeeCo 的优化器以原版为基线，根据失败例子和改进目标生成候选，开发案例与独立验证案例分开。符合门槛后由用户确认采用；否则保留原版。当前主要优化指令质量，固定模型、图及依赖，不能把它宣传为任意结构自进化或持续自动提升。',[R.opt,R.dev],'validation');
tx('改得好不好，用证据说话',80,134,1450,82,C.ink,true);
tx('原版与候选',80,261,470,38,C.gray);tx('独立案例验证',608,261,500,38,C.blue,true);tx('由你确认采用',1135,261,440,38,C.purple,true);
// 11 One continuous image communicates memory plus scheduled execution.
base('工作带着积累继续','长期记忆保存适用偏好与背景，用户可以修正、停用或忘记；它不是无条件保存所有聊天。定时任务按已确认计划发起执行，显示下一次时间、运行记录和失败状态。资源权限、预算及外部服务状态仍可能影响运行。',[R.memory,R.auto],'continuity');
tx('下次，接着做',80,140,1450,99,C.ink,true);
tx('记忆保留偏好',1031,284,500,41,C.blue,true);tx('计划安排下一次',1031,351,510,41,C.purple,true);
// 12 Personal-first is a product principle, not a blanket data-control claim.
base('先服务于你，再连接团队资源','KeeCo 先完成个人使用闭环，再通过企业成员关系增加工具、模型、资料与协作授权。加入企业不应覆盖个人配置或自动移交全部个人会话与记忆，离开企业不删除独立账号与个人资源。这是明确产品原则，相关治理能力以专项验收为准。',['AGENTS.md',R.team],'personal');
tx('先服务于你',80,187,680,84,C.blue,true);tx('再连接',80,422,640,70,C.ink,true);tx('团队资源',80,514,680,82,C.ink,true);tx('个人优先的产品原则',85,772,760,34,C.gray);
// 13 Suitable work is defined by recurring method and reviewable output.
base('适合有方法、会重复的工作','KeeCo 适合有明确成果、有可说明的方法、需要反复执行并由人检查的工作。研究判断、内容生产和周期跟踪是由已有创建、文件、记忆及调度能力支持的应用方向，不是三套已经验收上线的行业解决方案。具体场景需配置来源、工具及评测标准。',[R.dev,R.work,R.memory,R.auto],'continuity');
tx('有方法、会重复的工作',80,135,1450,79,C.ink,true);
tx('研究判断',83,279,450,58,C.blue,true);tx('带依据的行业报告',85,358,520,33,C.ink);
tx('内容生产',626,279,450,58,C.blue,true);tx('符合标准的文稿与演示',628,358,630,33,C.ink);
tx('周期跟踪',1181,279,390,58,C.purple,true);tx('定期更新的专题简报',1183,358,410,33,C.ink);
// 14 Case: readable sequence carried by typography, no UI tiles.
base('行业研究：一个 Agent 与七个 Skill','以行业发展报告为例，上游先一次性确认指定来源、筛选标准、最多精读论文数量和 HTML 交付形式，再统一创建 Agent 与七个 Skill，测试并确认发布。下游按职责采集、去重、初读、精读、产品框架研判、撰写及 HTML 呈现。反馈进入优化，确认的偏好进入记忆，后续任务可按计划运行。此页表达场景设计，不把完整流程描述成已经全部验收。',[R.case,R.dev,R.opt,R.auto]);
tx('行业研究，成为一套工作能力',80,140,1450,70,C.ink,true);
tx('1',76,278,210,174,C.blue,true);tx('个 Agent',264,391,345,44,C.ink,true);tx('7',783,278,210,174,C.purple,true);tx('个 Skill',969,391,345,44,C.ink,true);
tx('统筹研究目标与交付',89,531,700,37,C.ink);tx('分工完成证据到判断',796,531,730,37,C.ink);
tx('资料准备',86,678,440,45,C.blue,true);tx('采集、去重',88,750,450,32,C.gray);
tx('证据研判',615,678,510,45,C.blue,true);tx('初读、精读、产品研判',617,750,580,32,C.gray);
tx('报告交付',1180,678,360,45,C.purple,true);tx('撰写、HTML 呈现',1182,750,400,32,C.gray);
// 15 Actual evidence rather than a fabricated UI.
base('最后拿到有判断、有依据的报告','此图为2026-10-11的既有报告样张，围绕一篇2024-12-19工程博客，不是最近一期行业综述，也不是指定国内来源全链路成功的证明。可以看到核心判断、来源观点与分析判断分开、限制和证据边界。场景目标是交付可直接打开、按需要展开阅读的 HTML 报告。',[R.report,files.report]);
tx('看到判断，也看得到依据',80,137,1450,76,C.ink,true);tx('既有报告样张',1237,55,310,26,C.gray,false,'right');
img('report',80,258,1450,625,'contain');
// 16 Roadmap uses visible maturity labels.
base('个人能力是起点','创建优化、记忆、文件工作区与自动任务已有基础实现及专项记录。社区能力组合正在持续建设，个人设备协作及原生多端属于规划方向。图中不承诺交付日期、任意插件兼容或设备协作已可用。',[R.dev,R.community,R.device],'capability');
tx('个人能力，是起点',80,135,1450,87,C.ink,true);
tx('个人能力',81,282,455,48,C.blue,true);tx('已有基础',83,349,455,30,C.gray);
tx('社区复用',658,282,455,48,C.purple,true);tx('持续建设',660,349,455,30,C.gray);
tx('设备协作',1217,282,342,48,C.ink,true);tx('规划方向',1219,349,342,30,C.gray);
// 17 State the buying logic, with one value-led composition.
base('为什么值得选择：让标准持续起作用','KeeCo 最适合已经有自己判断标准，又有反复要做的工作的人。选择价值是能把标准保存成工作方法，获得可检查的成果，再用验证过的改进影响后续任务。是否省时、质量是否提升，应由实际任务对比决定，不能预先承诺。',[R.dev,R.opt,R.memory],'dev-exe');
tx('你有自己的',80,168,610,67,C.ink,true);tx('标准',80,257,600,152,C.blue,true);
tx('也有反复要做的工作',84,497,840,43,C.ink);tx('KeeCo，让标准',84,695,890,43,C.ink,true);tx('持续成为工作方式',84,759,910,43,C.purple,true);
// 18 Same approved visual, deliberate bookend.
base('让你的经验，成为 AI 的工作能力','从一项反复发生的工作开始，说清成果和标准，把有效方法建成专属能力，检查真实交付，再保留和改进。这是 KeeCo 面向个人智能体工作的产品主张。',[R.dev,R.memory],'hero');
tx('让你的经验',79,205,782,97,C.ink,true);tx('成为 AI 的',79,331,782,97,C.blue,true);tx('工作能力',79,457,782,97,C.blue,true);tx('KeeCo',83,716,620,55,C.ink,true);
await fs.writeFile(path.join(dir,'content.json'),JSON.stringify(pages,null,2));
await fs.writeFile(path.join(dir,'讲述稿.md'),'# KeeCo 定位与能力发布会\n\n'+pages.map((q,i)=>`## ${i+1}. ${q.title}\n\n${q.story}\n\n依据：${q.refs.join('；')}\n`).join('\n'));
await(await PresentationFile.exportPptx(p)).save(path.join(dir,'candidate.pptx'));
for(const[i,slide]of p.slides.items.entries()){const png=await p.export({slide,format:'png',scale:1.2});await fs.writeFile(path.join(dir,'renders',`slide-${String(i+1).padStart(2,'0')}.png`),new Uint8Array(await png.arrayBuffer()));console.log(`Rendered ${i+1}/${p.slides.items.length}`);}
