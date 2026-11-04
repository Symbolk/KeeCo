import fs from 'node:fs/promises';
const file = 'docs/marketing/platform-build/build.mjs';
let src = await fs.readFile(file, 'utf8');
src = src.replace("['logo','hero']", "['logo','hero','tools','outputs']");
function block(start, end, body) {
  const a = src.indexOf(start),
    b = src.indexOf(end, a);
  if (a < 0 || b < 0) throw Error(start);
  src = src.slice(0, a) + body + '\n' + src.slice(b);
}
block(
  '// 1 —',
  '// 4 —',
  `// 1 — Product category and ambition.
begin('KeeCo，让每个人拥有自己的 AI 工作能力','KeeCo把交流、执行、成果和可复用的方法放在一个产品里。用户可以先完成眼前的工作，再把有效经验留下来，逐步拥有适合自己的AI工作能力。',[R.principle,R.creator,R.work]);
t('让每个人拥有',78,223,1460,109,C.ink,true);t('自己的 AI 工作能力',78,369,1460,109,C.blue,true);
t('KeeCo 个人 AI 工作平台',84,652,1420,43,C.ink,true);
t('认识你，完成工作，让经验继续发挥价值',84,740,1410,36,C.gray);
// 2 — Establish the problem before introducing features.
begin('工作是一整件事','一项工作的难点不只在某次生成。人还要准备资料、选择工具、检查结果，并在下一次重新组织这些步骤。KeeCo希望承接这段连续的工作，让用户把更多精力留给目标和判断。',[R.work,R.creator,R.auto]);
t('工作是',82,196,1400,73,C.ink,true);t('一整件事',78,287,1420,133,C.blue,true);
steps(['说清需求','准备资料','调用工具','检查成果'],534,{size:43});
t('下一次，还要重新来一遍？',84,740,1410,48,C.ink,true);
// 3 — The user-facing promise, before the product map.
begin('完成这次工作，也为下一次留下能力','用户拿到能打开和继续使用的成果，也能保存经过确认的方法与偏好。当前交付和长期积累共同构成KeeCo的价值。画面是成果概念视觉，不是虚构的客户交付记录。',[R.work,R.creator,R.memory]);
img('outputs',830,210,760,506);
t('完成这次工作',78,207,980,81,C.ink,true);t('也为下一次',78,322,970,81,C.blue,true);t('留下能力',78,430,970,81,C.blue,true);
t('报告、文稿、表格与演示',83,627,930,35,C.ink);t('可复用的助手、方法与偏好',83,706,980,35,C.gray);
// 4 — One layered platform, relationships are editable native objects.
begin('KeeCo 产品全景','顶层是用户每天接触的交心、对话、项目与成果。中间是相互连接的能力创建和任务执行，分别把方法做成智能体与技能、把这些能力用于具体工作。记忆与高光保存上下文和经验，模型、插件与工具提供资源。个人和团队的授权边界贯穿使用。',[R.principle,R.h2h,R.work,R.creator,R.memory,R.plugins,R.models]);
title('一个 KeeCo，连接工作的全过程');
box(84,324,1432,105,C.pale);t('日常入口',110,352,240,35,C.blue,true);t('交心     对话     项目     文件与成果',377,352,1090,37,C.ink,true);
box(84,454,697,173,C.pale);box(819,454,697,173,C.lav);
t('把经验做成能力',112,477,634,45,C.blue,true);t('智能体与 Skill 的创建、测试、优化',112,555,634,30,C.gray);
t('让能力完成工作',846,477,635,45,C.purple,true);t('任务执行、持续协作与定时交付',846,555,635,30,C.gray);
line(781,539,38,C.blue);
box(84,652,1432,81,C.pale);t('长期积累',110,672,240,33,C.blue,true);t('记忆、项目资料与高光',377,672,1070,33,C.ink);
box(84,752,1432,81,C.lav);t('能力与边界',110,772,240,33,C.purple,true);t('模型     插件与工具     资源授权与用量',377,772,1070,33,C.ink);
`
);
block(
  '// 4 —',
  '// 5 —',
  `// 5 — The two product engines.
begin('工作与能力相互推动','用户可以直接调用已有助手完成工作，也可以把自己的方法做成新助手。任务中的真实反馈进入优化，经过测试与确认的改进再用于下一次任务。创建与执行形成持续循环，用户始终决定采用什么。',[R.creator,R.optimizer,R.session,R.auto]);
title('这次的工作，','成为下次的能力');
t('创建与优化',84,480,640,64,C.purple,true);t('把目标、方法与标准交给助手',88,585,650,33,C.gray);
t('运行与交付',865,480,640,64,C.blue,true);t('用这套能力，完成真实任务',869,585,650,33,C.gray);
line(688,526,110,C.blue);line(688,676,110,C.purple);
t('确认好的能力用于工作',84,714,720,36,C.blue,true);t('真实工作反馈改进能力',865,714,720,36,C.purple,true);
`
);
block(
  '// 8 —',
  '// 9 —',
  `// Scheduled work turns a one-off job into continuity.
begin('值得持续做的事，按计划继续','用户确认任务的时间、来源和要求后，KeeCo按计划发起任务。下一次运行时间、结果和失败状态都可以回看。示例时间不代表某个真实任务已经启用，执行仍受权限、预算和外部条件约束。',[R.auto]);
title('值得持续做的事，按计划继续');
t('09:00',72,312,1090,232,C.blue,true,285);
t('到点开始',85,641,450,45,C.ink,true);t('完成后查看成果',585,641,510,45,C.ink,true);t('异常有记录',1151,641,400,45,C.ink,true);
t('时间与范围由你确认',85,760,1410,34,C.gray);
`
);
block(
  '// 12 —',
  '// 13 —',
  `// Experience accumulates in distinct, understandable forms.
begin('越了解你，越容易按你的方式工作','记忆保存长期背景，技能保存做事方法，高光保留值得再次找到的决定与依据。这些积累帮助下一次任务少重复解释和摸索，但并非每次对话都会自动变成永久记忆。用户可以管理和更正。',[R.memory,R.highlights,R.creator]);
title('越了解你，','越容易按你的方式工作');
t('记忆',84,471,370,56,C.blue,true);t('你在意什么',85,564,420,34,C.gray);
t('Skill',618,471,390,56,C.purple,true);t('你认可的做法',620,564,440,34,C.gray);
t('高光',1165,471,370,56,C.blue,true);t('值得留下的判断',1167,564,430,34,C.gray);
line(84,677,1434);t('下一次，带着这些积累继续',84,731,1430,55,C.ink,true);
`
);
block(
  '// 14 —',
  '// 15 —',
  `// Extend the same product, rather than opening another story.
begin('更大的能力，接入同一份工作','检索、文件处理和业务工具通过插件与工具接入扩展任务能力。用户选择并授权适用资源，助手在当前任务中使用。画面为能力组合概念视觉，不表示所有第三方系统均已接通。',[R.plugins,R.lite,'packages/plugins/documentation/websearch/README.md']);
img('tools',808,253,786,524);title('更大的能力，','接入同一份工作');
t('查资料',85,492,690,43,C.blue,true);t('处理文件',85,584,690,43,C.blue,true);t('连接工具与服务',85,676,750,43,C.blue,true);
t('按任务选择，按授权使用',85,792,1400,33,C.gray);
`
);
block(
  '// 20 —',
  '// 21 —',
  `// Value expansion is an explicit product strategy, not fabricated traction.
begin('个人的经验，成为更多人的能力','个人完成工作并积累方法，团队复用有效的助手和标准，创作者将专业方法贡献给更多使用者。KeeCo的产品发展围绕这条扩展路径展开。开放社区组合仍在建设，不把商业分成或付费市场说成已经上线。',[R.principle,R.teams,R.market,R.community],'产品发展方向');
title('个人的经验，','成为更多人的能力');
t('个人',84,640,400,57,C.blue,true);t('做好自己的工作',87,742,430,32,C.gray);
t('团队',616,510,450,70,C.blue,true);t('复用有效的做法',620,625,470,32,C.gray);
t('生态',1160,367,430,87,C.purple,true);t('让专业能力被更多人使用',1036,515,510,30,C.gray);
line(87,708,411);line(620,592,411);line(1070,482,445);
`
);
// End with a concrete user invitation rather than another feature list.
const end = src.indexOf("await fs.writeFile(path.join(dir,'content.json')");
src =
  src.slice(0, end) +
  `begin('从一件你每周都要做的事开始','先选择一项会反复发生、成果标准可以讲清楚的工作。把目标、资料和标准交给KeeCo，完成第一份成果，再决定哪些方法值得保存为助手。今天的投入，成为下一次工作的起点。',[R.creator,R.work,R.auto]);
t('从一件你每周',78,221,1440,106,C.ink,true);t('都要做的事开始',78,367,1440,106,C.blue,true);
t('说清目标，把第一份成果做出来',85,617,1420,47,C.ink,true);t('再把有效的做法，变成自己的助手',85,716,1420,37,C.gray);
` +
  src.slice(end);
await fs.writeFile(file, src);
for (const f of ['finalize.mjs', 'export-pdf.mjs', 'publish.mjs']) {
  let q = await fs.readFile('docs/marketing/platform-build/' + f, 'utf8');
  q = q
    .replaceAll('24', '26')
    .replaceAll('Math.min(23,n)', 'Math.min(25,n)')
    .replaceAll('current===23', 'current===25')
    .replaceAll('go(23)', 'go(25)');
  await fs.writeFile('docs/marketing/platform-build/' + f, q);
}
