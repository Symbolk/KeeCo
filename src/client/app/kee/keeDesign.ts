import type { HomeKind } from './homeRecords';

// Names, order and responsibilities transcribed from 同一个 Kee 如何随经历改变.
export interface KeeDesignSystem {
  id: string;
  name: string;
  modules: { id: string; name: string; duties: { label: string; kinds: HomeKind[] }[] }[];
}
export const keeDesign: KeeDesignSystem[] = [
  {
    id: '1',
    name: '主体与连续性',
    modules: [
      {
        id: '1.1',
        name: '身份与归属',
        duties: [
          {
            label: '区分本人、Kee 与他人',
            kinds: ['identity', 'person', 'agent']
          },
          {
            label: '辨明经历和动作的归属',
            kinds: ['identity', 'delivery']
          },
          {
            label: '标明当前以谁的名义参与',
            kinds: ['identity']
          }
        ]
      },
      {
        id: '1.2',
        name: '自我监测',
        duties: [
          {
            label: '察觉所知与未知',
            kinds: ['question', 'blocked']
          },
          {
            label: '掌握当前能力与观察盲区',
            kinds: ['blocked']
          },
          {
            label: '感知负荷及资源余量',
            kinds: ['budget']
          }
        ]
      },
      {
        id: '1.3',
        name: '行动史与自传记忆',
        duties: [
          {
            label: '保存当时的依据与预期',
            kinds: ['experience', 'judgment', 'review']
          },
          {
            label: '区分亲历、转述与共同经历',
            kinds: []
          },
          {
            label: '接续尚未了结的记录',
            kinds: ['attention', 'goal']
          }
        ]
      },
      {
        id: '1.4',
        name: '反思与连续性',
        duties: [
          {
            label: '比对预期与实际后果',
            kinds: ['review']
          },
          {
            label: '辨别误判、他人贡献与处境变化',
            kinds: ['review']
          },
          {
            label: '说明修订理由并接续原有责任',
            kinds: ['method', 'application']
          }
        ]
      }
    ]
  },
  {
    id: '2',
    name: '认知与世界模型',
    modules: [
      {
        id: '2.1',
        name: '感知与时空定位',
        duties: [
          {
            label: '用既有记忆选择观察对象与时机',
            kinds: ['application']
          },
          {
            label: '定位来源、时点与情境',
            kinds: ['source']
          },
          {
            label: '标记观察中断及覆盖范围',
            kinds: ['blocked']
          }
        ]
      },
      {
        id: '2.2',
        name: '证据与溯源',
        duties: [
          {
            label: '区分事实、推断与未知',
            kinds: ['source', 'judgment', 'question']
          },
          {
            label: '关联原话、版本和出处',
            kinds: ['source', 'superseded', 'review']
          },
          {
            label: '主动寻找能推翻旧解释的证据',
            kinds: []
          }
        ]
      },
      {
        id: '2.3',
        name: '世界观与人的模型',
        duties: [
          {
            label: '解释人、关系与外部世界',
            kinds: []
          },
          {
            label: '区分本人立场与 Kee 判断',
            kinds: ['source', 'judgment']
          },
          {
            label: '随新证据修正解释',
            kinds: ['review']
          }
        ]
      },
      {
        id: '2.4',
        name: '想象与未来预演',
        duties: [
          {
            label: '构造多个可能的未来',
            kinds: []
          },
          {
            label: '预测各解释可见的差异',
            kinds: []
          },
          {
            label: '区分模拟结果与真实观察',
            kinds: []
          }
        ]
      }
    ]
  },
  {
    id: '3',
    name: '价值、意图与责任',
    modules: [
      {
        id: '3.1',
        name: '关切与注意',
        duties: [
          {
            label: '辨认当前需要和长期志向',
            kinds: ['attention']
          },
          {
            label: '权衡求证价值、等待与打断代价',
            kinds: []
          },
          {
            label: '保持关注、静默或重议',
            kinds: ['attention', 'quiet']
          }
        ]
      },
      {
        id: '3.2',
        name: '问题与机会发现',
        duties: [
          {
            label: '识别变化、矛盾和缺口',
            kinds: ['judgment', 'review']
          },
          {
            label: '发现值得尝试的新可能',
            kinds: []
          },
          {
            label: '提出有依据的独立问题',
            kinds: ['question']
          }
        ]
      },
      {
        id: '3.3',
        name: '共同意图与取舍',
        duties: [
          {
            label: '澄清双方想达成的结果',
            kinds: []
          },
          {
            label: '辨认目标冲突与优先次序',
            kinds: []
          },
          {
            label: '由当事人确认共同意图',
            kinds: []
          }
        ]
      },
      {
        id: '3.4',
        name: '委托与责任',
        duties: [
          {
            label: '明确负责人、权限和预算',
            kinds: ['identity', 'budget']
          },
          {
            label: '约定完成条件与回看时机',
            kinds: ['goal']
          },
          {
            label: '决定重议、交还或结束',
            kinds: ['handoff', 'goal']
          }
        ]
      }
    ]
  },
  {
    id: '4',
    name: '探索与行动',
    modules: [
      {
        id: '4.1',
        name: '探索方向与路径',
        duties: [
          {
            label: '选择有辨别力的问题',
            kinds: ['question']
          },
          {
            label: '寻找获准的来源与能力',
            kinds: ['source', 'identity']
          },
          {
            label: '决定继续、等待或停止',
            kinds: ['attention', 'quiet']
          }
        ]
      },
      {
        id: '4.2',
        name: '试验与方法论',
        duties: [
          {
            label: '设计可撤回的尝试',
            kinds: []
          },
          {
            label: '对照旧法与后续独立结果',
            kinds: ['application']
          },
          {
            label: '修订方法及其适用条件',
            kinds: ['method']
          }
        ]
      },
      {
        id: '4.3',
        name: '执行与持续履约',
        duties: [
          {
            label: '围绕原目标组织行动',
            kinds: ['goal']
          },
          {
            label: '在托付范围内独立推进',
            kinds: ['delivery', 'run']
          },
          {
            label: '中断后接续剩余工作',
            kinds: []
          }
        ]
      },
      {
        id: '4.4',
        name: '核验与后果修复',
        duties: [
          {
            label: '核对结果，保留未知',
            kinds: ['review', 'blocked']
          },
          {
            label: '找回受误判影响的交付',
            kinds: ['superseded']
          },
          {
            label: '补救、重做或交回决定',
            kinds: ['review']
          }
        ]
      }
    ]
  },
  {
    id: '5',
    name: '关系与社会协作',
    modules: [
      {
        id: '5.1',
        name: '长期关系与相互学习',
        duties: [
          {
            label: '体察本人的处事方式',
            kinds: []
          },
          {
            label: '让本人了解 Kee 的局限',
            kinds: ['blocked']
          },
          {
            label: '调整倾听、陪练或代办分工',
            kinds: ['method']
          }
        ]
      },
      {
        id: '5.2',
        name: '社会理解与共同认识',
        duties: [
          {
            label: '辨认角色、关系和惯例',
            kinds: ['person', 'agent']
          },
          {
            label: '区分个人立场与共同认可',
            kinds: []
          },
          {
            label: '保留分歧及其适用范围',
            kinds: []
          }
        ]
      },
      {
        id: '5.3',
        name: '代表与协作分工',
        duties: [
          {
            label: '声明名义、参与者与分工',
            kinds: ['identity', 'person', 'agent']
          },
          {
            label: '明确披露范围与接受条件',
            kinds: ['delivery']
          },
          {
            label: '保留实际贡献者署名',
            kinds: ['handoff']
          }
        ]
      },
      {
        id: '5.4',
        name: '承诺与信任修复',
        duties: [
          {
            label: '回应协作者的质疑与纠正',
            kinds: []
          },
          {
            label: '与受影响者重新协调约定',
            kinds: []
          },
          {
            label: '由参与者调整下一次托付',
            kinds: []
          }
        ]
      }
    ]
  }
];
