import fs from 'node:fs/promises';
import path from 'node:path';
import {Presentation,PresentationFile} from '@oai/artifact-tool';
const dir=path.dirname(new URL(import.meta.url).pathname);
const p=Presentation.create({slideSize:{width:1600,height:900}}),pages=[];
let s,parts;
const C={ink:'#101c35',blue:'#3158f5',purple:'#8057e4',gray:'#73809a',white:'#ffffff'};
const files={logo:'docs/marketing/visual-build/assets/logo.png',hero:'docs/marketing/launch-build/assets/hero.png',outputs:'docs/marketing/visual-build/assets/outputs.png',report:'docs/reviews/assets/2026-10-11-agent-research/html-refined.jpg'};
for(const k of ['dev-exe','capability','method','validation','continuity','personal','supply','assembly'])files[k]=path.join(dir,'assets',k+'.png');
const bytes={};for(const[k,v]of Object.entries(files))bytes[k]=await fs.readFile(v);
function img(k,x,y,w,h,fit='contain'){return s.images.add({blob:new Uint8Array(bytes[k]),contentType:files[k].endsWith('.jpg')?'image/jpeg':'image/png',position:{left:x,top:y,width:w,height:h},fit,alt:k==='report'?'既有研究报告样张':k==='logo'?'KeeCo':'KeeCo 品牌概念视觉'});}
function tx(v,x,y,w,size=44,color=C.ink,bold=false,align='left',h=size*1.4){const z=s.shapes.add({geometry:'textbox',position:{left:x,top:y,width:w,height:h},fill:'none',line:{fill:'none',width:0}});z.text=v;z.text.style={fontSize:size,typeface:'PingFang SC',color,bold,insets:0,alignment:align,verticalAlignment:'middle',autoFit:'none',wrap:'none'};parts.push({text:v,x,y,w,h,size});return z;}
function base(title,story,refs,bg){s=p.slides.add();s.background.fill='#fff';parts=[];pages.push({title,story,refs,parts});if(bg==='supply')img(bg,0,415,1600,485,'cover');else if(bg==='validation')img(bg,0,340,1600,560,'cover');else if(bg)img(bg,0,0,1600,900,'cover');img('logo',76,44,178,42);s.speakerNotes.text=story+'\n\n来源与范围：\n'+refs.join('\n')+(bg?'\n视觉：AI 生成的品牌概念背景，不代表实体产品、测试结果或实拍场景。':'');}
const R={dev:'packages/development-runtime/README.md',opt:'packages/development-runtime/agent-optimizer/skills/agent-optimizer/references/workflow.md',memory:'packages/memory/README.md',work:'docs/plans/2026-10-13-unified-file-workbench.md',auto:'packages/plugins/documentation/automation/README.md',team:'packages/plugins/documentation/team-spaces/README.md',plugin:'docs/reviews/2026-10-12-cordis-session-composition.md',model:'packages/model-gateway/src/catalog/types.ts',case:'docs/sucai/keeco-film/新版操作提示词.md',report:'docs/reviews/2026-10-11-agent-research-delivery.md',community:'docs/plans/2026-10-12-community-cordis-composition-architecture.md',device:'docs/plans/2026-09-23-cordis-device-network-design.md'};
const A={design:'docs/plans/2026-10-09-lingji-os-agentic-creation-design.md',adr:'docs/plans/2026-10-09-lingji-os-dev-execution-runtime-adr.md',binding:'packages/plugins/documentation/execution-binding/README.md',driver:'packages/plugins/documentation/agent-driver/README.md',sandbox:'packages/plugins/documentation/sandbox/README.md',intent:'docs/reviews/2026-10-13-h2h-intent-router.md'};
// 01 Approved visual, updated category statement.
base('KeeCo：Agentic 智能体公共基础设施','KeeCo 的定位是 Agentic 智能体公共基础设施。通过一个超级入口连接智能体创作与运行，把需求和经验转化为可复用能力，再通过运行时用于真实工作。个人、创作者和组织都可以成为供给或使用的一方。公共基础设施表示共性能力与生态供给的产品定位，不表示资源公开无权限或已有普遍外部兼容。',[A.design,A.adr,R.dev],'hero');
tx('让经验',78,219,680,120,C.ink,true);tx('成为能力',78,367,680,120,C.blue,true);tx('KeeCo',86,676,700,45,C.ink,true);tx('Agentic 智能体公共基础设施',86,754,1140,35,C.ink);
// 02 Put the supply chain at the top of the story.
base('智能体，也需要一条供应链','上游接收需求、专业经验和能力缺口，中游形成 Agent、Skill 及其组合，下游以受治理的运行支撑交付真实成果。运行事实与反馈回到创作过程。统一供应链是产品整体方向，已有 Agent/Skill 创建优化及执行基础，不把全部产物类别的自动研发说成已经实现。',[A.design,A.adr,R.dev],'supply');
tx('智能体，也需要一条供应链',80,140,1450,82,C.ink,true);
tx('需求与经验',81,293,455,43,C.blue,true);tx('可复用能力',641,293,510,43,C.blue,true);tx('真实工作',1219,293,351,43,C.purple,true);
// 03 One entry, with a precise scope.
base('一个超级入口','KeeCo 以自然语言会话作为发现、创作和使用能力的统一入口。创建与优化命令留在会话中，项目、智能体及资源选择与工作台衔接。意图路由提供真实去向建议，但仍由用户决定进入或发起，不能把建议理解为任意任务已自动完成或所有界面合并成一个页面。',[R.dev,A.intent,R.work],'personal');
tx('一个',80,163,650,111,C.ink,true);tx('超级入口',80,305,700,111,C.blue,true);
tx('发现能力',87,586,650,43,C.ink,true);tx('创作能力',87,658,650,43,C.ink,true);tx('运行能力',87,730,650,43,C.purple,true);
// 04 Parallel responsibilities with shared execution underneath.
base('开发与运行，并行协同','Agent Development Runtime 组织需求分析、设计、生成、调试及迭代，Agent Execution Runtime 承载研发 Agent、候选试运行和业务任务。开发与运行是并行协同的职责域，开发侧依赖共同执行服务，而不是两套相互独立的执行引擎。可用产物向运行侧供给，真实状态和反馈反向支持改进。',[A.adr,A.design,R.dev],'dev-exe');
tx('开发与运行',80,165,665,72,C.ink,true);tx('并行协同',80,269,650,86,C.blue,true);
tx('创作产生能力',84,577,610,41,C.ink,true);tx('运行带回反馈',84,643,610,41,C.purple,true);
tx('创作与验证',643,773,405,40,C.blue,true,'center');tx('执行与供给',1155,773,405,40,C.purple,true,'center');
// 05 Four pillars framed as one platform.
base('四项能力，一条供应链','自动创建、自动优化、自动组合与运行时供给构成统一产品主张。自动创建与优化已有 Agent/Skill 路径；组合已有技能配套和内置插件依赖装配基础，开放社区的通用组合仍在建设。运行时供给包括授权模型、工具、上下文、环境及任务状态等共同支撑，不能解读为任意模型、插件或资源始终可用。',[R.dev,R.opt,R.plugin,R.community,A.binding,A.driver],'capability');
tx('四项能力，一条供应链',80,134,1450,81,C.ink,true);
tx('自动创建',80,278,380,43,C.blue,true);tx('自动优化',467,278,380,43,C.blue,true);tx('自动组合',854,278,380,43,C.purple,true);tx('运行时供给',1241,278,350,43,C.purple,true);
tx('Agentic',558,512,490,70,C.white,true,'center');tx('智能体供应链',556,603,500,36,C.ink,true,'center');
// 06 Competitor facts, not a fabricated exclusion matrix.
base('KeeCo 的差异：贯通创作与运行','依据官方公开定位，Dify 强调可视化工作流和应用发布，Manus 支持任务执行与技能复用，Genspark 将办公成果、记忆和协作纳入工作空间。KeeCo 希望以智能体供应链为重心，将能力创造、验证改进、组合及运行时供给接在一起。各产品存在能力重叠，本页不是全面功能评测、性能排名或独占能力声明。',['https://dify.ai/workflows','https://manus.im/features/agent-skills','https://www.genspark.ai/blog/genspark-ai-workspace-6',A.design,A.adr,R.dev]);
tx('KeeCo 的重心：能力的全程供给',80,140,1450,72,C.ink,true);
const rows=[['Dify','构建与发布 AI 应用'],['Manus','执行任务，复用技能'],['Genspark','办公成果、记忆与协作']];
const tb=s.tables.add({rows:3,columns:2,left:88,top:294,width:1415,height:292,columnWidths:[356,1059],values:rows});tb.styleOptions={headerRow:false,bandedRows:false};tb.borders.assign({fill:'#ffffff',width:0});
for(let r=0;r<3;r++){tb.rows[r].height=97;for(let c=0;c<2;c++){const cell=tb.getCell(r,c);cell.fill='#ffffff';cell.text.style={fontSize:c===0?42:37,typeface:'PingFang SC',color:c===0?C.ink:C.gray,bold:c===0,insets:0,verticalAlignment:'middle',autoFit:'none'};}}
tx('KeeCo',83,643,420,69,C.blue,true);tx('贯通智能体的创作与运行',445,643,1100,53,C.blue,true);tx('把创建、优化、组合与供给接在一起',445,726,1100,35,C.ink);tx('公开定位侧重对照，产品能力存在重叠',88,831,1350,25,C.gray);
// 07 Creation is an actual process, not a prompt library.
base('自动创建：把需求落成能力','Agent Creator 在会话中创建 Agent，按需复用或生成配套 Skill，保留可检查草稿、关联及实际测试证据。测试和有限修复由宿主协调，最终发布需要用户确认。当前已有 Agent 与 Skill 路径；自动生成 Plugin、Workflow 和完整应用的更广研发范围属于整体方向。',[R.dev,'packages/development-runtime/agent-creator/README.md',A.design],'method');
tx('说出需求',80,165,635,85,C.ink,true);tx('生成能力',80,277,635,103,C.blue,true);
tx('Agent 与配套 Skill',85,572,660,42,C.ink,true);tx('草稿、关联与测试',85,640,650,39,C.ink);tx('确认后发布',85,770,650,32,C.gray);
// 08 Evidence rather than autonomous improvement claims.
base('自动优化：改进有据','优化器按明确目标和预算运行原版基线、产生候选，开发案例和独立验证分开。符合门槛后由用户确认采用，未提升则保留原版。当前主要优化指令质量，Agent 优化固定模型、图与依赖，不宣称任意结构自我进化。',[R.opt,R.dev],'validation');
tx('自动优化，改进有据',80,133,1450,86,C.ink,true);tx('原版与候选',80,261,470,38,C.gray);tx('独立案例验证',608,261,500,38,C.blue,true);tx('由你确认采用',1135,261,440,38,C.purple,true);
// 09 Composition has an explicit visible maturity boundary.
base('自动组合：按任务组织能力','创建器已经支持按需复用或生成配套 Skill，已验证的会话内置插件组合支持依赖补齐、配置校验和执行绑定。自动组合的完整方向是让可用 Agent、Skill、Plugin 按任务和契约组成能力。开放社区任意包的发现、组合实例一致性、持久化与发布复用仍有设计和实现缺口，不能把内置依赖装配宣称为全部生态自动组合已完成。',[R.dev,R.plugin,R.community],'assembly');
tx('按任务',80,168,610,91,C.ink,true);tx('自动组合',80,287,675,103,C.blue,true);
tx('Skill 配套复用',85,580,670,41,C.ink,true);tx('插件依赖装配',85,649,670,41,C.purple,true);tx('开放社区组合持续建设',85,804,1090,30,C.gray);
// 10 Runtime supply is a shared operating foundation.
base('运行时供给：让能力真正运行','执行运行时在任务启动时解析模型、技能、插件及资源绑定，组织上下文，提供受管调用、沙箱环境、任务状态和用量结果。开发中的试运行和发布后的业务任务复用这些执行机制。授权、版本、预算、外部服务状态仍需检查，供给不等于无限资源或成功保证。',[A.binding,A.driver,A.sandbox,'packages/plugins/documentation/agent-context/README.md',A.adr],'capability');
tx('运行时，供给整套支撑',80,138,1450,80,C.ink,true);
tx('模型与工具',95,285,570,45,C.blue,true);tx('环境与资源',1220,285,355,45,C.purple,true);
tx('Runtime',554,518,507,69,C.white,true,'center');tx('共同的运行支撑',554,608,507,34,C.ink,false,'center');
tx('上下文与记忆',84,805,600,41,C.ink,true);tx('任务与状态',1190,805,320,41,C.ink,true);
// 11 Explain supply units in an image-led composition.
base('Agent 与 Skill 是可复用的能力单元','Agent 组织完整目标与行为，Skill 保存具体方法和使用条件，插件提供实际扩展与连接。智能体供应链产出的不是一段临时回答，而是可管理版本、可检查并可用于后续任务的能力对象。其他研发产物类别按自己的契约演进，不能全部视为相同安装包。',[R.dev,A.design],'personal');
tx('Agent',80,163,600,102,C.blue,true);tx('承接完整任务',84,293,650,48,C.ink,true);tx('Skill',80,500,580,102,C.purple,true);tx('复用专业方法',84,630,650,48,C.ink,true);
// 12 Two destinations for production.
base('一次工作，交付成果也形成能力','任务交付物与可复用能力是不同的产物去向。报告、文稿、表格和网页进入工作区；确认过的方法可以通过显式创建或转化形成 Agent、Skill 等资产。文件生成不会自动变成已发布资产，成果质量与复用范围都需检查。',[R.work,A.design,R.dev]);
img('outputs',558,70,1042,735,'cover');tx('交付成果',80,164,690,82,C.blue,true);tx('报告、文稿、表格、网页',87,279,900,35,C.ink);tx('沉淀能力',80,482,690,82,C.purple,true);tx('可再次使用的 Agent 与 Skill',87,597,930,35,C.ink);tx('成果用于当下，能力进入后续工作',87,795,1430,36,C.ink);
// 13 Persistence across use.
base('运行过程也有持续性','记忆保留适用偏好与背景，定时任务按确认的计划发起后续执行。二者支持周期性工作，但记忆不是运行检查点，定时也不保证外部服务始终成功。用户可以修正、停用或忘记适用记忆，任务记录显示结果与失败状态。',[R.memory,R.auto],'continuity');
tx('工作，带着积累继续',80,139,1450,91,C.ink,true);tx('记忆保留背景',1044,281,510,41,C.blue,true);tx('计划接续任务',1044,347,510,41,C.purple,true);
// 14 Who participates in the common infrastructure.
base('让供给者与使用者接在一起','公共基础设施的价值面向多方：创作者把专业方法做成可复用能力，使用者把能力用于任务，组织提供获准使用的资源并实施相应治理。个人使用优先是体验和身份原则，不将平台限定为个人助理产品。社区开放供给和统一产物分发属于持续建设方向，不宣称已具备付费交易或分成市场。',[A.design,R.community,'AGENTS.md'],'personal');
tx('让专业能力',80,164,740,78,C.ink,true);tx('被更多人使用',80,269,810,78,C.blue,true);
tx('创作者',84,511,290,43,C.ink,true);tx('把方法做成能力',325,511,630,37,C.ink);tx('使用者',84,606,290,43,C.ink,true);tx('把能力用于任务',325,606,630,37,C.ink);tx('组织',84,701,290,43,C.purple,true);tx('接入资源与治理',325,701,630,37,C.ink);
tx('生态方向',1300,51,250,26,C.gray,false,'right');
// 15 Scenes follow infrastructure, not the other way around.
base('同一套能力体系，支撑不同工作','研究判断、内容生产和业务跟踪是统一创作与运行能力可以支持的应用方向。每个场景由目标、来源、工具、标准和输出契约决定，不能仅因平台具备基本机制就声称所有行业流程都已上线验收。连接业务系统需要配置和授权。',[R.dev,R.work,R.auto,A.design],'supply');
tx('同一套能力体系，不同工作场景',80,135,1450,74,C.ink,true);
tx('研究判断',80,270,460,53,C.blue,true);tx('有依据的行业报告',82,345,480,32,C.ink);tx('内容生产',627,270,460,53,C.blue,true);tx('按标准生成文稿与演示',629,345,580,32,C.ink);tx('业务跟踪',1172,270,420,53,C.purple,true);tx('定期更新的专题简报',1174,345,420,32,C.ink);
// 16 A concrete supply-chain example, no box-arrow diagram.
base('行业报告：把流程创作为能力，再投入运行','一次性说明行业研究来源、产品判断标准和 HTML 交付形式。上游先整体规划并创建一个 Agent 与七个 Skill，测试后确认发布。下游按职责完成采集、去重、初读、精读、产品与框架研判、撰写、HTML 呈现。真实反馈驱动优化，适用偏好保留为记忆，确认后配置定时任务。此页是完整场景设计，不将所有阶段描述为已完成验收。',[R.case,R.dev,R.opt,R.auto]);
tx('把行业研究，做成可运行的能力',80,140,1450,70,C.ink,true);
tx('1',76,278,210,174,C.blue,true);tx('个 Agent',264,391,345,44,C.ink,true);tx('7',783,278,210,174,C.purple,true);tx('个 Skill',969,391,345,44,C.ink,true);
tx('创作侧建立 Agent + Skill，运行侧用这套能力交付产品判断',89,531,1450,35,C.ink);
tx('资料准备',86,678,440,45,C.blue,true);tx('采集、去重',88,750,450,32,C.gray);tx('证据研判',615,678,510,45,C.blue,true);tx('初读、精读、产品研判',617,750,580,32,C.gray);tx('报告交付',1180,678,360,45,C.purple,true);tx('撰写、HTML 呈现',1182,750,400,32,C.gray);
// 17 Real outcome evidence.
base('最终交付：有判断，也有依据','这是一份2026-10-11的既有 HTML 研究报告样张，围绕一篇2024-12-19工程博客。它展示已有成果的可读结构，不代表最新一期行业综述，也不是指定国内来源全链路成功的证明。报告区分来源观点、分析判断与限制。',[R.report,files.report]);
tx('看到判断，也看得到依据',80,137,1450,76,C.ink,true);tx('既有报告样张',1237,55,310,26,C.gray,false,'right');img('report',80,258,1450,625,'contain');
// 18 Visible maturity boundary for the broader infrastructure vision.
base('可供给的产物持续扩展','Agent 与 Skill 创建、优化已经有实际路径，模型、工具、记忆、文件、调度及执行治理构成运行基础。Plugin、Workflow、GenUI 与应用纳入开发运行时的整体研发产物方向；自动组合与统一开放供给仍按契约及验收逐步扩展。不声称当前自动研发已经覆盖所有产物。',[R.dev,A.design,R.community,A.binding],'method');
tx('可供给的产物',80,146,870,78,C.ink,true);tx('持续扩展',80,250,740,100,C.blue,true);
tx('Agent / Skill',85,527,800,48,C.blue,true);tx('已有创建与优化路径',87,598,770,34,C.ink);tx('Plugin / Workflow / GenUI',85,724,1390,39,C.purple,true);tx('自动研发与开放供给的扩展方向',87,786,1320,30,C.gray);
// 19 Commercial value, not invented ROI.
base('一次创作，持续供给','平台希望降低重复建设能力的投入，让创作者的专业方法成为可复用产物，让使用者更容易调用已验证的能力，让组织在授权范围内共享资源和方法。一次创作后仍可能需要维护、再验证和适配。没有承诺固定节省比例、无限自动运行或无成本扩展。',[A.design,R.dev,R.opt,R.community],'supply');
tx('一次创作，持续供给',80,136,1450,92,C.ink,true);tx('让专业方法进入能力，让能力进入真实工作',84,270,1450,40,C.blue,true);
// 20 Return to the strong visual with the newly confirmed category.
base('KeeCo：连接智能体的创作与运行','KeeCo 以 Agentic 智能体公共基础设施为定位，通过一个超级入口连接自动创建、自动优化、自动组合和运行时供给。创作与运行并行协同，形成面向创作者、使用者与组织的智能体供应链。现有能力与扩展方向按前述边界推进。',[A.design,A.adr,R.dev,R.community],'hero');
tx('KeeCo',80,184,690,110,C.ink,true);tx('智能体的',80,333,800,96,C.blue,true);tx('创作与运行',80,454,860,96,C.blue,true);tx('Agentic 智能体公共基础设施',85,741,1190,35,C.ink);
await fs.writeFile(path.join(dir,'content.json'),JSON.stringify(pages,null,2));
await fs.writeFile(path.join(dir,'讲述稿.md'),'# KeeCo Agentic 智能体供应链\n\n'+pages.map((q,i)=>`## ${i+1}. ${q.title}\n\n${q.story}\n\n依据：${q.refs.join('；')}\n`).join('\n'));
await(await PresentationFile.exportPptx(p)).save(path.join(dir,'candidate.pptx'));
for(const[i,slide]of p.slides.items.entries()){const png=await p.export({slide,format:'png',scale:1.2});await fs.writeFile(path.join(dir,'renders',`slide-${String(i+1).padStart(2,'0')}.png`),new Uint8Array(await png.arrayBuffer()));console.log(`Rendered ${i+1}/${p.slides.items.length}`);}
