import fs from 'node:fs/promises';import path from 'node:path';import {Presentation,PresentationFile} from '@oai/artifact-tool';
const root=process.cwd(),dir=path.dirname(new URL(import.meta.url).pathname);const p=Presentation.create({slideSize:{width:1600,height:900}});const pages=[];let s,parts;
const C={ink:'#14213b',blue:'#315ded',purple:'#805bd5',gray:'#68758d',line:'#dbe3f1',pale:'#f2f5fc',lav:'#f6f2fc'};
const assets={logo:'docs/marketing/visual-build/assets/logo.png',outputs:'docs/marketing/visual-build/assets/outputs.png',tools:'docs/marketing/visual-build/assets/tools.png',hero:'docs/marketing/visual-build/assets/hero.png',report:'docs/reviews/assets/2026-10-11-agent-research/html-refined.jpg',work:'docs/reviews/assets/2026-10-10-session-file-collaboration.jpg'};const bytes={};for(const[n,f]of Object.entries(assets))bytes[n]=await fs.readFile(f);
function text(str,x,y,w,size=36,color=C.ink,bold=false,h=size*1.45,align='left'){let q=s.shapes.add({geometry:'textbox',position:{left:x,top:y,width:w,height:h},fill:'none',line:{fill:'none',width:0}});q.text=str;q.text.style={typeface:'PingFang SC',fontSize:size,bold,color,insets:0,alignment:align,verticalAlignment:'top',wrap:'none',autoFit:'none'};parts.push({text:str,x,y,w,h,size});return q}
function rect(x,y,w,h,fill=C.pale){return s.shapes.add({geometry:'rect',position:{left:x,top:y,width:w,height:h},fill,line:{fill:'none',width:0}})}
function rule(x,y,w,col=C.line){rect(x,y,w,2,col)}function vertical(x,y,h,col=C.line){rect(x,y,2,h,col)}
function image(n,x,y,w,h){s.images.add({blob:new Uint8Array(bytes[n]),contentType:assets[n].endsWith('.jpg')?'image/jpeg':'image/png',alt:n==='logo'?'KeeCo':n==='report'?'既有行业报告结构样张':n==='work'?'文件协作界面示例':'成果与能力概念视觉',position:{left:x,top:y,width:w,height:h},fit:'contain'})}
function begin(title,story,refs,status=''){s=p.slides.add();s.background.fill='#fff';parts=[];pages.push({title,story,refs,status,parts});image('logo',76,43,184,43);if(status)text(status,1100,49,420,25,C.purple);s.speakerNotes.text=story+'\n\n依据：'+refs.join('\n')+'\n\n产品能力依据 2026-10-13 当前工作区及专项记录。价值主张不代表量化收益承诺。';}
function title(str){text(str,78,145,1450,60,C.ink,true)}
function label(str,x,y,w=430,col=C.blue){text(str,x,y,w,31,col,true)}
function center(str,x,y,w,size=40,col=C.ink,bold=true){text(str,x,y,w,size,col,bold,size*1.45,'center')}
function table(values,x,y,w,h,widths,header=true){const tb=s.tables.add({rows:values.length,columns:values[0].length,left:x,top:y,width:w,height:h,columnWidths:widths,values});tb.borders.assign({fill:C.line,width:1,style:'solid'});for(let r=0;r<values.length;r++)for(let c=0;c<values[r].length;c++){const z=tb.getCell(r,c);z.fill=r===0&&header?C.ink:r===values.length-1&&values[r][0]==='KeeCo'?C.pale:'#ffffff';z.text.style={typeface:'PingFang SC',fontSize:29,color:r===0&&header?'#fff':c===0?C.blue:C.ink,bold:(r===0&&header)||c===0,insets:{left:22,right:15,top:18,bottom:16},verticalAlignment:'middle',wrap:'word'};}return tb}
const R={creator:'packages/development-runtime/README.md',optimizer:'packages/development-runtime/agent-optimizer/skills/agent-optimizer/references/workflow.md',work:'docs/plans/2026-10-13-unified-file-workbench.md',memory:'packages/memory/README.md',h2h:'docs/reviews/2026-10-13-h2h-intent-router.md',highlights:'docs/reviews/2026-10-11-highlights-acceptance.md',auto:'packages/plugins/documentation/automation/README.md',model:'packages/model-gateway/src/catalog/types.ts',plugin:'docs/reviews/2026-10-12-cordis-session-composition.md',team:'packages/plugins/documentation/team-spaces/README.md',session:'packages/session/src/domain.ts',market:'src/client/app/pages/MarketPage.tsx',community:'docs/plans/2026-10-12-community-cordis-composition-architecture.md',device:'docs/plans/2026-09-23-cordis-device-network-design.md',lite:'docs/reviews/2026-10-13-resource-remediation-continuation.md',case:'docs/sucai/keeco-film/新版操作提示词.md',report:'docs/reviews/2026-10-11-agent-research-delivery.md',dify:'https://www.dify.ai/workflows',manus:'https://manus.im/features/agent-skills',genspark:'https://www.genspark.ai/blog/genspark-ai-workspace-6'};
// 1: Minimal commercial promise.
begin('KeeCo，把你的经验变成持续可用的能力','每个人都有自己做事的方法。KeeCo让这些方法能被描述、创建、验证和反复使用。第一次完成工作，下一次带着确认过的经验继续。',[R.creator,R.memory]);
text('把你的经验',80,235,1410,113,C.ink,true);text('变成持续可用的能力',80,395,1450,103,C.blue,true);text('KeeCo 个人 AI 工作平台',86,662,1410,40,C.ink);text('按你的标准做事，带着你的经验继续',86,745,1410,34,C.gray);
// 2: Buyer pain shown as a repeated sequence, not a features list.
begin('重复发生的工作，不该每次重新组织','用户真正投入的时间还包括交代背景、组织资料、检查质量和返工。这张图表现一个常见工作负担，没有声称所有其他产品都会丢失背景。KeeCo把减少这些重复投入作为产品价值目标。',[R.work,R.creator,R.memory]);
title('做过一次的事，为什么还要重新组织？');label('这一次',82,310);label('下一次',82,548,430,C.gray);
const chain=['交代背景','组织资料','检查结果','重新修改'];chain.forEach((a,i)=>{const x=300+i*306;center(a,x,328,290,39);center(a,x,566,290,39,C.gray);if(i<3){rule(x+249,357,49);rule(x+249,595,49)}});vertical(231,302,364);text('被反复消耗的，是你已经投入过的经验',82,766,1450,46,C.blue,true);
// 3: Audience and concrete jobs.
begin('最适合 KeeCo 的，是反复发生又有标准的工作','优先面向有明确交付物、会持续发生并带有专业判断的工作。产品研究、方案制作、资料整理和团队方法复用是现有能力支持的使用方向，不是已经成交的客户案例。',[R.work,R.creator,R.auto]);
text('反复发生',80,189,750,98,C.blue,true);text('又有自己的标准',80,329,1200,87,C.ink,true);
const jobs=[['产品与研究','每周判断、研究报告'],['业务与运营','方案、简报与文稿'],['专业服务','材料整理与交付'],['团队负责人','可复用的方法与助手']];jobs.forEach(([a,b],i)=>{const x=83+i*381;rule(x,548,325);text(a,x,589,350,37,C.ink,true);text(b,x,664,354,28,C.gray)});text('让熟练的做法，不必从空白开始',83,788,1430,37,C.blue,true);
// 4: The exchange proposition.
begin('一次投入，留下两份价值','一次任务应留下可继续使用的成果，也可以把确认过的做法沉淀为智能体和技能。两种价值的关系决定了KeeCo既要做好交付，也要做好创建和优化。右侧为成果概念视觉。',[R.work,R.creator]);
image('outputs',901,244,699,466);text('一次投入',82,180,1200,87,C.ink,true);text('两份价值',82,288,1200,110,C.blue,true);
label('交到手里的成果',85,523,800);text('报告、文稿、表格与演示',85,589,900,37);label('下次继续用的能力',85,700,800,C.purple);text('专属助手、做事方法与偏好',85,766,970,37);
// 5: A product map showing flow rather than a stack of components.
begin('KeeCo 的完整产品逻辑','从一个人的目标出发，KeeCo连接工作交付和能力积累。模型、插件与工具支持任务完成，智能体与技能承接方法，记忆和项目保留适用背景。使用过程中授权和资源范围始终有效。',[R.creator,R.work,R.memory,R.plugin,R.model]);
title('一个目标，在 KeeCo 里完成并留下来');
center('你的目标',78,429,250,48,C.ink);rule(321,466,99,C.blue);
rect(446,304,678,172,C.pale);text('完成工作',476,332,580,51,C.blue,true);text('资料、工具、协作与成果',476,414,600,31);
rect(446,502,678,172,C.lav);text('留下方法',476,530,580,51,C.purple,true);text('智能体、Skill、评测与优化',476,612,620,31);
rule(1124,390,76,C.blue);rule(1124,590,76,C.purple);text('这次可用',1230,357,320,43,C.blue,true);text('下次复用',1230,557,320,43,C.purple,true);
rule(80,750,1437);text('记忆与项目让工作连续，资源授权让使用有边界',84,787,1430,35,C.gray);
// 6: Position comparison, not an invented exclusivity matrix.
begin('选择智能体产品，要看你想把什么交给它','基于官方公开介绍归纳侧重点，不进行能力缺失推断，也不声称KeeCo独有记忆、Skill或定时任务。Dify强调可视化AI应用编排，Manus强调执行工作及技能复用，Genspark强调综合AI工作空间。KeeCo在此提出自己的选择理由：把使用者的方法创建、验证、运行和改进连接起来。',[R.dify,R.manus,R.genspark,R.creator,R.memory]);
title('你要搭建应用，还是经营自己的工作能力？');
table([['产品','公开介绍的侧重点','适合从什么诉求开始'],['Dify','可视化编排与发布 AI 应用','我有一套应用逻辑要搭建'],['Manus','执行任务与复用 Agent Skills','我有一项工作要交付'],['Genspark','记忆、办公创作与团队工作空间','我想集中处理多种工作'],['KeeCo','个人方法的创建、验证与持续使用','我想让 AI 按我的方法长期做事']],82,294,1436,420,[216,610,610]);
text('这是产品定位的选择，不是互斥的功能边界',83,759,1430,32,C.gray);
// 7: The differentiated combination as a connected model.
begin('KeeCo 的选择理由，在于用户能持续掌握自己的方法','单个功能很容易趋同。KeeCo希望让用户既能使用AI，也能把自己的标准变成可复用能力，持续验证，并管理长期背景。这是组合方式和产品取舍的差异，不是已验证的市场排他性。',[R.creator,R.optimizer,R.memory,'AGENTS.md']);
text('让工作方法',80,178,1370,83,C.ink,true);text('掌握在使用者手里',80,287,1430,97,C.blue,true);
const why=[['你能创建','说清自己的做法'],['你能验证','和原版比较效果'],['你能积累','方法与偏好继续用']];why.forEach(([a,b],i)=>{const x=83+i*514;text(a,x,568,460,52,i===1?C.purple:C.blue,true);text(b,x,663,460,33,C.gray);if(i<2)rule(x+357,612,90)});
// 8: Example-native diagram.
begin('把熟练的做法，交给一个专属助手','通过自然语言讲清目标、资料和标准，创建器规划智能体及所需技能，创建草稿并测试，由用户确认发布。这里用通用表达解释产品过程，不暗示用户一句话必定完整构建任何复杂系统。',[R.creator]);
title('会表达自己的标准，就能开始创建');
text('“先核对来源，再给结论。',88,301,1420,56,C.ink,true);text('证据不足的部分，明确告诉我。”',88,385,1420,56,C.blue,true);
rule(89,513,1422);label('把做法说清楚',88,554,400);text('目标、资料、交付标准',88,623,500,32,C.gray);
label('KeeCo 整理为能力',608,554,560,C.purple);text('一个 Agent，配合所需 Skill',608,623,575,32,C.gray);
label('测试后由你确认',1184,554,400);text('保存、发布、继续用',1184,623,390,32,C.gray);
text('专业经验，有了可以重复使用的载体',88,778,1420,41,C.ink,true);
// 9: Evaluation decision tree.
begin('改进是否值得采用，由比较来回答','优化器固定依赖和预算，以原版作基线，比较候选并进行独立验证，用户决定采用。未提升保留原版。不声称所有样例都能提升，也不把质量测试替代真实交付验证。',[R.optimizer,R.creator]);
title('每一次优化，都要回答：真的更好了吗？');
rect(84,300,650,152,C.pale);text('原来的做法',116,329,577,45,C.ink,true);text('保留基线，知道现在做到什么程度',116,398,580,28,C.gray);
rect(866,300,650,152,C.lav);text('改进后的做法',898,329,577,45,C.purple,true);text('围绕真实反馈，生成候选版本',898,398,580,28,C.gray);
vertical(410,452,76);vertical(1190,452,76);rule(410,527,780);vertical(800,527,52);
center('用独立案例验证',471,597,658,51,C.blue);text('有提升，由你确认采用',84,762,700,38,C.ink,true);text('没有提升，继续用原版',864,762,700,38,C.gray);
// 10: Real product image as the dominant visual.
begin('成果能打开，也能继续修改','文件协作界面截图取自2026-10-10验收素材，内容为演示文件。当前统一工作台支持多种文件查看与处理。界面截图只证明文件协作形态，不作为复杂任务生成质量的证明。',[R.work,assets.work]);
text('成果能打开',79,158,580,63,C.ink,true);text('也能继续改',79,244,600,63,C.blue,true);image('work',614,155,922,519);
text('对话推进工作',83,497,475,38,C.ink,true);text('文件承接交付',83,578,475,38,C.ink,true);text('重要变化可以回看',83,659,480,32,C.gray);
text('文档、表格、演示文稿、网页与代码，在同一工作台继续处理',83,804,1430,32,C.gray);
// 11: Human attention versus automation as a swimlane.
begin('把精力留给判断，把过程交给助手','用户确认目标、来源、边界和时间，KeeCo运行获授权的任务。结果和异常能回看，用户可以继续反馈。按计划开始不是完成保证，外部来源和资源条件仍可能导致失败。',[R.auto,R.work]);
title('你的精力，留给值得判断的地方');
label('你',86,314,200);label('KeeCo',86,520,200,C.purple);
const task=[['确认目标','读取资料','组织与处理','查看成果']];text('确认目标与标准',323,326,540,45,C.ink,true);text('判断、反馈与采用',1120,326,440,41,C.ink,true);
rect(322,513,1070,117,C.pale);text('读取资料',354,548,300,39,C.blue,true);text('组织与处理',704,548,320,39,C.blue,true);text('保存成果',1091,548,300,39,C.blue,true);
vertical(425,398,110);vertical(1296,398,110);text('持续性任务，还可以按你确认的时间继续',85,756,1420,47,C.ink,true);
// 12: Personalized reuse expressed as change in effort.
begin('把重复解释的背景，留到下一次','个人记忆保留适用偏好，项目组织资料与历史，高光保留关键判断，技能保留方法。保存和采用以真实状态及当前权限为准，不表示全部聊天都会自动永久记忆。',[R.memory,R.highlights,R.creator]);
text('这次，说清楚',82,191,1390,84,C.ink,true);text('下次，接着做',82,306,1390,104,C.blue,true);
const reuse=[['你在意什么','记忆保留偏好'],['这件事的背景','项目组织资料'],['怎么把它做好','Skill 保存方法']];reuse.forEach(([a,b],i)=>{const x=84+i*509;rule(x,538,430);text(a,x,580,464,43,C.ink,true);text(b,x,668,464,32,C.gray)});text('积累越适用，下一次越少从头交代',86,799,1420,34,C.purple,true);
// 13: Core product philosophy, not an overclaim of governance completeness.
begin('人先是自己，然后才是员工','KeeCo的产品原则是账号与个人积累围绕本人。团队成员关系增加资源和授权，不将全部个人会话和记忆自动交给企业。该原则的具体治理实施以各项验收为准。',['AGENTS.md',R.team],'产品原则');
text('人先是自己',79,180,1400,109,C.ink,true);text('然后才是员工',79,321,1400,109,C.blue,true);
label('个人的长期积累',85,606,675);text('账号、偏好与自己的资源',85,678,715,35,C.ink);
label('团队提供更多能力',873,606,650,C.purple);text('模型、工具、资料与协作授权',873,678,650,33,C.ink);
// 14: Expertise reuse graph.
begin('把能人的做法，变成可复用的团队能力','个人创建的方法可以作为经授权的智能体、技能及资源被复用。统一会话支持成员角色及智能体委派基础。社区贡献与更开放组合仍在建设，不承诺团队中所有知识自动抽取、同步或传播。',[R.creator,R.team,R.session,R.market]);
title('一个人摸索出的好方法，可以让更多人受益');
text('专业经验',83,378,392,66,C.ink,true);text('来自真实工作',87,483,392,32,C.gray);rule(435,431,149);
rect(620,324,495,228,C.pale);center('经过验证的助手',645,366,450,45,C.blue);center('方法、标准与适用边界',645,458,450,30,C.gray,false);
rule(1115,431,91);text('同事复用',1250,351,315,42,C.purple,true);text('新人参考',1250,471,315,42,C.purple,true);
text('团队积累的不只有文件，也有下一次可以使用的做法',85,744,1430,44,C.ink,true);
// 15: Open resources map.
begin('能力持续扩充，工作在同一个地方继续','个人和获授权的团队模型，以及已安装插件和工具可以为任务提供能力。后续任务按实际版本策略解析资源，已启动任务保留执行绑定。社区插件组合继续建设。',[R.model,R.plugin,R.community]);
title('模型与工具可以扩充，你的工作继续积累');
center('KeeCo',582,416,441,82,C.blue);center('你的任务与方法',553,539,500,35,C.ink);
text('可选模型',88,333,429,43,C.ink,true);text('按任务选择适用能力',88,411,445,29,C.gray);rule(404,505,159);
text('插件与工具',1130,333,410,43,C.ink,true);text('按授权接入所需服务',1130,411,420,29,C.gray);rule(1023,505,88);
rule(280,691,1020);center('交付物、项目背景与确认过的方法持续保留',257,744,1100,39,C.purple);
// 16: Value comparison in user's terms, explicit design goals.
begin('KeeCo 值得用的地方，发生在工作前后','这些是使用价值目标，不是已测得的效率比例。是否成立，应由用户自己的任务、质量标准、权限条件和真实结果判断。',[R.creator,R.optimizer,R.memory,R.auto]);
title('你得到的改变，应该能在工作里感受到');
table([['重复投入的地方','KeeCo 的价值目标'],['每次重新解释背景','用记忆与项目减少重复交代'],['同一类任务反复摸索','把确认过的方法做成可复用助手'],['改完指令，不知道效果','比较原版与候选，验证后采用'],['想起来才去做的跟踪','按计划发起，回看结果与异常']],83,292,1434,455,[654,780]);
// 17: Scenario connects Dev and Exe.
begin('行业报告示例：把一条研究流程做成能力','用户希望持续得到有依据的产品判断。先一次性明确来源、职责和标准，规划并创建一个Agent与七个Skill，统一测试和确认。再运行生成报告，依据实际反馈优化，保存适用偏好并配置周报。七个Skill是场景设计，不是平台限制。',[R.case,R.creator,R.auto],'场景示例');
title('把每周研究，变成一套持续可用的能力');
label('先把方法建好',83,280,1000);text('指定来源与判断标准',83,340,730,38);text('1 个 Agent，7 个 Skill',891,330,627,47,C.blue,true);
const names=['采集来源','筛选去重','论文初读','重点精读','产品研判','报告撰写','HTML 呈现'];names.forEach((a,i)=>{const x=84+i*207;rect(x,428,185,75,i%2?C.lav:C.pale);center(a,x,449,185,29,i%2?C.purple:C.blue)});
label('再让方法持续工作',83,584,1000,C.purple);text('读取新资料',86,660,330,39,C.ink,true);text('生成报告',466,660,315,39,C.ink,true);text('反馈与优化',833,660,330,39,C.ink,true);text('按周继续',1220,660,320,39,C.ink,true);
text('保存偏好与确认过的方法，进入下一期',85,793,1430,35,C.gray);
// 18: Real output proof with precise scope.
begin('先看判断，需要时再看依据','展示2026-10-11已有HTML报告样张。该次报告只分析一篇工程博客，非最新行业综述，也不是国内来源场景的全流程验收。这里只展示已存在成果的阅读结构：结论优先，证据、限制与展开分析随附。',[R.report,assets.report],'报告样张');
text('先看到判断',79,178,1400,68,C.ink,true);text('需要时，再展开依据',79,265,1400,64,C.blue,true);
image('report',484,381,1058,498);text('值得关注什么',85,472,400,40,C.ink,true);text('为什么这样判断',85,581,400,36,C.ink,true);text('证据与限制在哪里',85,686,414,32,C.gray);
// 19: Buyer proof, no unsupported statistics.
begin('用真实工作，检验是否值得长期使用','建议以同一类任务在相近资料条件下比较。除了交付质量，也记录人的投入、重复使用时需要重新说明的内容、模型用量和整体成本。没有量化收益数据时，不许诺固定节省比例。',[R.optimizer,R.work,'packages/plugins/documentation/budget/README.md']);
title('值不值得长期用，用一项真实工作判断');
const proof=[['成果能用','按你的交付标准验收'],['少费精力','记录准备、沟通与返工'],['下次更省事','看方法与背景是否复用'],['成本看得清','结合用量判断投入产出']];proof.forEach(([a,b],i)=>{const x=85+(i%2)*792,y=315+Math.floor(i/2)*226;text(a,x,y,685,52,i===2?C.purple:C.blue,true);text(b,x,y+85,685,32,C.gray);rule(x,y+153,635)});
// 20: Maturity roadmap with clearly marked status.
begin('以个人工作为起点，向协作和生态展开','核心使用、创建优化、记忆及自动任务已有实现和专项验证。更开放的社区组合、轻量本地能力仍在推进，原生多端和设备协作属于后续方向。没有未经确认的交付日期。',[R.creator,R.memory,R.auto,R.community,R.lite,R.device]);
title('围绕个人工作，逐步连接更大的能力');
const roadmap=[['已有基础','交付与积累','工作台、创建优化','记忆与定时任务'],['持续建设','协作与复用','社区能力组合','轻量本地运行'],['规划方向','更多使用入口','原生多端','个人设备协作']];roadmap.forEach(([a,b,c,d],i)=>{const x=85+i*510;label(a,x,337,445,i===0?C.blue:C.purple);text(b,x,415,454,48,C.ink,true);rule(x,506,430);text(c,x,550,454,31,C.gray);text(d,x,620,454,31,C.gray)});
// 21: Commercial adoption proposition.
begin('先完成一件事，再决定扩展多大','最直接的开始方式，是选一项重复发生、交付标准明确的工作。确认资料和验收要求，完成并检查第一份成果，再决定是否保存方法、配置持续执行以及扩展给团队。这是推荐试用路径，不是付费套餐或限时销售承诺。',[R.creator,R.work,R.auto]);
text('先做完一件事',78,179,1460,100,C.ink,true);text('再决定扩展多大',78,314,1460,100,C.blue,true);
const adoption=[['选一项工作','每周都会发生'],['完成第一份成果','按你的标准检查'],['留下有效做法','复用，再持续改进']];adoption.forEach(([a,b],i)=>{const x=85+i*510;label(String(i+1).padStart(2,'0'),x,574,430);text(a,x,636,470,42,C.ink,true);text(b,x,715,470,31,C.gray)});
// 22: Confident close, not another catalogue.
begin('让你擅长的事，成为持续可用的能力','KeeCo希望把一个人的专业判断和做事方法，逐步变成可交付、可检验、可积累的AI工作能力。从个人开始，再通过授权的资源和协作扩展。',[R.creator,R.memory,'AGENTS.md']);
text('让你擅长的事',78,221,1450,112,C.ink,true);text('成为持续可用的能力',78,375,1450,103,C.blue,true);text('这次做成，下一次带着经验继续',85,661,1430,46,C.ink);text('KeeCo',83,765,800,43,C.blue,true);
await fs.writeFile(path.join(dir,'content.json'),JSON.stringify(pages,null,2));await fs.writeFile(path.join(dir,'商业讲述稿.md'),'# KeeCo 商业推广讲述稿\n\n'+pages.map((q,i)=>'## '+(i+1)+'. '+q.title+'\n\n'+q.story+'\n\n依据：'+q.refs.join('；')+'\n').join('\n'));
await(await PresentationFile.exportPptx(p)).save(path.join(dir,'candidate.pptx'));for(const[i,a]of p.slides.items.entries()){const b=await p.export({slide:a,format:'png',scale:1.2});await fs.writeFile(path.join(dir,'renders',`slide-${String(i+1).padStart(2,'0')}.png`),new Uint8Array(await b.arrayBuffer()));console.log(`Rendered ${i+1}/${p.slides.items.length}`)}
