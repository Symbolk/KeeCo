from pathlib import Path
import json
import re

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
modules = []
current = None
branch = None
for line in (HERE / 'modules.txt').read_text().splitlines():
    level = (len(line) - len(line.lstrip())) // 2
    parts = line.strip().split('|')
    if level == 0:
        current = dict(id=parts[0], title=parts[1], description=parts[2], children=[])
        modules.append(current)
    elif level == 1:
        branch = dict(id=f"{current['id']}-{len(current['children'])+1}", title=parts[0], description=parts[1], children=[])
        current['children'].append(branch)
    else:
        assert level == 2 and len(parts) == 2
        branch['children'].append(dict(id=f"{branch['id']}-{len(branch['children'])+1}", title=parts[0], description=parts[1]))

lanes = [
    dict(title='使用入口', description='进入与连接', modules=['entry', 'peers']),
    dict(title='协作中心', description='承接与推进', modules=['session', 'projects']),
    dict(title='工作内容', description='安排与产出', modules=['work', 'content', 'data', 'memory']),
    dict(title='能力生态', description='组合与调用', modules=['creation', 'store', 'external', 'system']),
    dict(title='运行保障', description='判断与执行', modules=['runtime', 'model', 'permission']),
    dict(title='共同基础', description='归属与治理', modules=['identity', 'foundation', 'governance', 'quality'])
]

relations = {
    'entry': [('session','共同入口','各端共用会话、消息与工作目标'),('system','设备能力','实际能力由宿主和操作系统决定'),('identity','身份归属','本机所有者与在线账号各守边界'),('peers','跨端访问','通过明确连接访问远端资源')],
    'session': [('runtime','推动工作','目标与输入进入统一执行过程'),('content','呈现成果','文档、文件和白板在工作区交付'),('memory','持续背景','采用当前获准记忆与工作上下文'),('work','承接行动','日程、会议和自动化复用会话')],
    'work': [('session','协作载体','会议整理和自动化形成共享会话任务'),('external','外部来源','飞书、CalDAV 等提供日程与消息'),('model','内容处理','识别服务生成转写，模型参与整理'),('content','资料沉淀','录音、转写和纪要保留为工作资料')],
    'projects': [('session','组织对话','项目关联会话，保留各自身份'),('content','引用材料','项目资料引用原文档和附件'),('system','使用设备','通过受信宿主访问本地目录与终端'),('external','仓库来源','GitHub、Gitee 等提供远端仓库')],
    'content': [('session','任务成果','从会话创建、读取和修改内容'),('permission','内容范围','原资源权限与具体操作同时核验'),('foundation','持久保存','文件对象和业务记录分别保存'),('data','分析材料','资料可成为获准检索和分析的来源')],
    'data': [('content','内容来源','文件和文档提供授权材料'),('creation','复用方法','数据方法引用已有技能'),('model','分析判断','模型调用通过统一网关'),('permission','来源约束','数据读取与结果使用保留权限')],
    'memory': [('session','当前工作','会话采用记忆并保存任务状态'),('identity','范围归属','个人、团队和项目分别管理'),('model','输入材料','授权内容进入模型上下文'),('creation','经验复用','经验可转化为技能候选')],
    'creation': [('store','发现管理','应用关联智能体、技能与流程组成'),('runtime','执行任务','所有原生能力共用执行记录'),('permission','明确权限','能力声明不替代实际授权'),('quality','比较效果','使用任务评估与结果证据')],
    'store': [('creation','应用组成','智能体、技能和流程可组成应用'),('permission','权限边界','安装与授权分别生效'),('runtime','版本使用','任务使用实际已生效的能力'),('external','平台接入','外部应用按真实用途提供能力')],
    'external': [('work','日历来源','外部日程进入统一可见视图'),('session','消息来源','渠道消息进入共享会话'),('identity','身份核对','业务授权与平台登录分开'),('permission','访问控制','平台授权与 KeeCo 权限共同有效')],
    'system': [('entry','宿主适配','不同客户端开放对应原生能力'),('permission','系统许可','KeeCo 授权不替代操作系统授权'),('content','材料交付','选择的文件和媒体进入附件'),('work','日程来源','原生日历成为日程来源')],
    'peers': [('identity','设备信任','设备密钥与本机所有者确定归属'),('session','会话延续','读取、补充或接续获准会话'),('permission','范围控制','资源与审批答复分别授权'),('foundation','内容交接','保留来源和实际接收结果')],
    'identity': [('permission','授权主体','身份事实参与每次访问判断'),('peers','远端连接','连接引用账号，不改变本地归属'),('memory','记忆范围','成员关系不转移个人记忆'),('governance','企业管理','管理范围跟随资源和成员权限')],
    'permission': [('runtime','执行关口','调用和提交前核对当前权限'),('store','权限声明','应用声明具体操作与范围'),('identity','真实主体','保留发起人、设备和认证依据'),('model','资源控制','模型与凭据同样受权')],
    'model': [('runtime','任务判断','为执行过程提供模型结果'),('memory','输入来源','读取获准上下文和记忆'),('permission','使用资格','核对个人或企业资源权限'),('governance','成本观察','用量、费用和追踪供管理查询')],
    'runtime': [('session','工作事实','执行目标与结果归回会话'),('model','模型调用','统一选择、鉴权与计量'),('store','可用能力','使用已生效版本和工具'),('foundation','恢复依据','持久记录支持接续与对账')],
    'foundation': [('identity','数据归属','资源引用同一权威身份'),('runtime','状态保存','持久记录承载执行事实'),('content','内容保存','附件和正文保有原所属关系'),('entry','共享界面','各端复用控件与页面骨架')],
    'governance': [('identity','管理范围','成员与角色决定可访问管理项'),('model','资源供给','配置模型、语音与服务资源'),('permission','策略约束','治理不越过个人资源边界'),('runtime','观察对象','读取真实任务、调用和异常')],
    'quality': [('entry','版本交付','不同客户端使用对应分发渠道'),('creation','能力评估','比较技能和智能体任务结果'),('permission','边界核验','核对身份、授权和隔离'),('foundation','可靠性','核对存储、恢复与部署条件')]
}

foundations=(ROOT/'src/client/components/basic/foundations.css').read_text()
tokens=':root {\n'+'\n'.join(line for line in foundations.splitlines() if re.match(r'  --keeco-(font|leading|weight|space|radius|width|page-padding)[\w-]*:',line))+'\n'
tokens+='''--tlaic-color-bg-container:#ffffff;--tlaic-color-bg-fill:#f7f7f7;--tlaic-color-text-body:#171717;--tlaic-color-text-secondary:#5c5c5c;--tlaic-color-text-tertiary:#707070;--tlaic-color-border:#d4d4d4;--tlaic-color-split:#e5e5e5;--tlaic-color-primary:#3264d6;}
@media(prefers-color-scheme:dark){:root{--tlaic-color-bg-container:#171717;--tlaic-color-bg-fill:#242424;--tlaic-color-text-body:#ededed;--tlaic-color-text-secondary:#b3b3b3;--tlaic-color-text-tertiary:#a3a3a3;--tlaic-color-border:#444444;--tlaic-color-split:#333333;--tlaic-color-primary:#8babf2;}}
'''
data=dict(modules=modules,lanes=lanes,relations=relations)
assert set(x['id'] for x in modules)==set(x for lane in lanes for x in lane['modules'])
assert all(target in relations for values in relations.values() for target,_,_ in values)
template=(HERE/'atlas.template.html').read_text()
result=template.replace('/*TOKENS*/',tokens).replace('/*DATA*/',json.dumps(data,ensure_ascii=False,separators=(',',':')).replace('</','<\\/'))
(HERE/'keeco-atlas.html').write_text(result)
(HERE/'atlas-data.json').write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
count=sum(1+len(m['children'])+sum(len(b['children']) for b in m['children']) for m in modules)
print(json.dumps(dict(domains=len(modules),groups=sum(len(m['children']) for m in modules),nodes=count,relations=sum(map(len,relations.values())),bytes=len(result.encode())),ensure_ascii=False))
