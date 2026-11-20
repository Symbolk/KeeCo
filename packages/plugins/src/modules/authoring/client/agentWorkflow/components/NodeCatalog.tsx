import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import type { WorkflowNativeNodeKind } from '@keeco/plugins/agents/client/lifecycle';
import type { WorkflowSecurityMaterial } from '@keeco/shared/api/types/agentLifecycle';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { Button, Empty, Tooltip, Typography } from '@keeco/components/basic';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  BookOpen,
  Bot,
  Braces,
  CalendarClock,
  CircleHelp,
  CirclePlay,
  CircleStop,
  Clock3,
  Code2,
  Combine,
  Database,
  DatabaseBackup,
  FileText,
  GitBranch,
  GitFork,
  Layers,
  Mail,
  Merge,
  MessageSquare,
  MessageSquareReply,
  MessageSquareText,
  OctagonPause,
  PackageCheck,
  RadioTower,
  Repeat2,
  Route,
  Save,
  Search,
  Shield,
  ShieldCheck,
  SkipForward,
  Sparkles,
  Table2,
  Type,
  Undo2,
  UserCheck,
  Webhook,
  Workflow,
  Wrench
} from 'lucide-react';
import { useMemo, useState, type ComponentType } from 'react';
import {
  WORKFLOW_FORM_MATERIALS_BY_NODE_KIND,
  type WorkflowFormMaterial
} from '../canvas/workflowFormMaterials';
import { UCP_DAP_AUTHORIZATION_MATERIAL_KEY } from '../model/ucpDapAuthorizationRecipe';
import {
  WORKFLOW_ADVANCED_AUTHORING_NODE_KINDS,
  WORKFLOW_AUTHORABLE_NODE_KIND_SET,
  WORKFLOW_RECOMMENDED_NODE_KIND_SET
} from '../model/workflowAuthoringRules';
import {
  WORKFLOW_NODE_CATALOG_DEFINITIONS,
  WORKFLOW_NODE_CATALOG_GROUP_ORDER,
  WORKFLOW_NODE_SEARCH_ALIASES,
  workflowNodeKindLabel,
  type WorkflowNodeCatalogDefinition
} from '../model/workflowNodeCatalog';
import type { WorkflowCatalogInsertionContext } from '../model/workflowPorts';

const { Text } = Typography;

export type WorkflowCatalogMaterialKey =
  WorkflowNativeNodeKind | typeof UCP_DAP_AUTHORIZATION_MATERIAL_KEY;

interface NodeMaterial {
  key: WorkflowCatalogMaterialKey;
  /** Native canvas card used while dragging a recipe material. */
  kind: WorkflowNativeNodeKind;
  title: string;
  description: string;
  group: WorkflowNodeCatalogDefinition['group'];
  icon: ComponentType<{ size?: number; className?: string; 'aria-hidden'?: boolean }>;
  searchAliases: readonly string[];
  recipe?: 'ucp-dap-authorization';
  disabledReason?: string;
  /**
   * Official editor materials used by the node's semantic form. An empty
   * array means the node only needs the canvas form engine plus the product's
   * standard controls.
   */
  formMaterials?: readonly WorkflowFormMaterial[];
}

export type { NodeMaterial };

const NODE_MATERIAL_ICONS: Record<WorkflowNativeNodeKind, NodeMaterial['icon']> = {
  Start: CirclePlay,
  Input: ArrowDownToLine,
  Output: ArrowUpFromLine,
  End: CircleStop,
  Prompt: MessageSquareText,
  ModelCall: Sparkles,
  Transform: Code2,
  Text: Type,
  Json: Braces,
  AgentCall: Bot,
  SubWorkflow: Workflow,
  IntentDetector: Search,
  Condition: GitBranch,
  Router: Route,
  Loop: Repeat2,
  ToolLoop: Wrench,
  VariableAggregator: Combine,
  Break: OctagonPause,
  Continue: SkipForward,
  Parallel: GitFork,
  Join: Merge,
  Batch: Layers,
  Wait: Clock3,
  Schedule: CalendarClock,
  EventReceive: RadioTower,
  HumanApproval: UserCheck,
  Question: CircleHelp,
  PluginCall: spectrumIcons.plugin,
  WebhookCall: Webhook,
  SendEmail: Mail,
  SendMessage: MessageSquare,
  DocumentOperation: FileText,
  SpreadsheetOperation: Table2,
  KnowledgeRetrieve: BookOpen,
  ArtifactExecution: PackageCheck,
  Checkpoint: Save,
  Compensate: Undo2,
  MemoryRead: DatabaseBackup,
  MemoryWrite: Database,
  MessageReply: MessageSquareReply,
  AuthorizationProbe: Shield
};

const NATIVE_NODE_MATERIAL_DEFINITIONS: readonly Omit<NodeMaterial, 'formMaterials'>[] =
  WORKFLOW_NODE_CATALOG_DEFINITIONS.map((definition) => ({
    ...definition,
    key: definition.kind,
    searchAliases: WORKFLOW_NODE_SEARCH_ALIASES[definition.kind],
    icon: NODE_MATERIAL_ICONS[definition.kind]
  }));

const SECURITY_RECIPE_MATERIAL: NodeMaterial = {
  key: UCP_DAP_AUTHORIZATION_MATERIAL_KEY,
  kind: 'PluginCall',
  title: '授权 SDK',
  description: '请求记忆访问权限，确认后读取获准内容',
  group: '安全',
  icon: ShieldCheck,
  searchAliases: ['ucp', 'dap', '授权', '安全', '隐私', 'grant'],
  recipe: 'ucp-dap-authorization'
};

const GROUPS: NodeMaterial['group'][] = [...WORKFLOW_NODE_CATALOG_GROUP_ORDER];
const NATIVE_NODE_MATERIALS: readonly NodeMaterial[] = NATIVE_NODE_MATERIAL_DEFINITIONS.map(
  (material) => ({
    ...material,
    formMaterials: WORKFLOW_FORM_MATERIALS_BY_NODE_KIND[material.kind]
  })
);
export const nativeNodeMaterials = NATIVE_NODE_MATERIALS;
export const canvasCatalogMaterials = [
  ...NATIVE_NODE_MATERIALS.filter(({ kind }) => WORKFLOW_AUTHORABLE_NODE_KIND_SET.has(kind)),
  SECURITY_RECIPE_MATERIAL
];
export const recommendedCanvasCatalogMaterials = canvasCatalogMaterials.filter(({ kind }) =>
  WORKFLOW_RECOMMENDED_NODE_KIND_SET.has(kind)
);
export const advancedCanvasCatalogMaterials = canvasCatalogMaterials.filter(({ kind }) =>
  WORKFLOW_ADVANCED_AUTHORING_NODE_KINDS.has(kind)
);
export const nodeCatalogKinds = NATIVE_NODE_MATERIALS.map(({ kind }) => kind);
export const canvasCatalogKinds = canvasCatalogMaterials
  .filter(({ recipe }) => !recipe)
  .map(({ kind }) => kind);

export function selectCanvasCatalogMaterials(
  keyword = '',
  includeAdvanced = false,
  securityMaterial?: WorkflowSecurityMaterial
) {
  const normalizedKeyword = keyword.trim().toLocaleLowerCase('zh-CN');
  const source =
    includeAdvanced || normalizedKeyword
      ? canvasCatalogMaterials
      : recommendedCanvasCatalogMaterials;
  const availabilityAware = securityMaterial
    ? source.map((material) =>
        material.recipe === 'ucp-dap-authorization'
          ? {
              ...material,
              disabledReason:
                securityMaterial?.available === true
                  ? undefined
                  : (securityMaterial?.unavailableReason ?? '正在检查授权服务…')
            }
          : material
      )
    : source;
  if (!normalizedKeyword) return availabilityAware;
  return availabilityAware.filter(({ title, description, key, group, searchAliases }) =>
    [
      title,
      description,
      key,
      group,
      interfaceCopy(title === '开始' ? '工作流开始节点' : title),
      interfaceCopy(description),
      interfaceCopy(group),
      ...searchAliases
    ]
      .join(' ')
      .toLocaleLowerCase('zh-CN')
      .includes(normalizedKeyword)
  );
}

export function NodeCatalog({
  onAdd,
  securityMaterial
}: {
  onAdd: (key: WorkflowCatalogMaterialKey) => void;
  insertionContext?: WorkflowCatalogInsertionContext;
  securityMaterial?: WorkflowSecurityMaterial;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [keyword, setKeyword] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const visible = useMemo(
    () => selectCanvasCatalogMaterials(keyword, showAdvanced, securityMaterial),
    [keyword, securityMaterial, showAdvanced, interfaceLanguage]
  );

  return (
    <section className="agent-workbench-catalog is-expanded" aria-label={interfaceCopy('节点组件')}>
      <div className="agent-workbench-panel-heading">
        <div aria-label={interfaceCopy('{{v0}} 个可用节点', { v0: visible.length })}>
          <Text type="secondary">{interfaceCopy('{{v0}} 个可用节点', { v0: visible.length })}</Text>
        </div>
        {!keyword.trim() ? (
          <Button
            type="text"
            size="small"
            className="agent-workbench-catalog-scope-toggle"
            aria-label={
              showAdvanced ? interfaceCopy('只显示常用节点') : interfaceCopy('显示高级节点')
            }
            aria-pressed={showAdvanced}
            onClick={() => setShowAdvanced((current) => !current)}
          >
            {showAdvanced ? interfaceCopy('只看常用') : interfaceCopy('高级节点')}
          </Button>
        ) : null}
      </div>
      <UnifiedSearchInput
        allowClear
        value={keyword}

        placeholder={interfaceCopy('搜索节点')}
        aria-label={interfaceCopy('搜索节点')}
        onChange={(value) => setKeyword(value)}
      />
      <div className="agent-workbench-material-groups">
        {visible.length > 0 ? (
          GROUPS.map((group) => {
            const materials = visible.filter((material) => material.group === group);
            if (materials.length === 0) return null;
            return (
              <div className="agent-workbench-material-group" key={group}>
                <Text type="secondary">{interfaceCopy(group)}</Text>
                <div className="agent-workbench-material-list">
                  {materials.map(({ key, title, description, icon: Icon, disabledReason }) => (
                    <Tooltip
                      title={disabledReason}
                      placement="right"
                      classNames={{ root: 'agent-workbench-material-tooltip-popup' }}
                      key={key}
                    >
                      <Button
                        className="agent-workbench-material"
                        aria-label={interfaceCopy('添加{{v0}}节点', {
                          v0: interfaceCopy(title === '开始' ? '工作流开始节点' : title)
                        })}
                        disabled={Boolean(disabledReason)}
                        onClick={() => onAdd(key)}
                      >
                        <span className="agent-workbench-material-icon">
                          <Icon size={17} aria-hidden />
                        </span>
                        <span className="agent-workbench-material-copy">
                          <strong>
                            {interfaceCopy(title === '开始' ? '工作流开始节点' : title)}
                          </strong>
                          <small>{interfaceCopy(description)}</small>
                        </span>
                      </Button>
                    </Tooltip>
                  ))}
                </div>
              </div>
            );
          })
        ) : (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={interfaceCopy('没有匹配的节点')}
            className="agent-workbench-material-empty"
          />
        )}
      </div>
    </section>
  );
}

export function nodeTitle(kind: WorkflowNativeNodeKind) {
  return workflowNodeKindLabel(kind);
}
