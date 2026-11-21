import type { AssetLocalization, AssetText } from './asset-localization.js';
// Definition grammar ported from the frozen first-party client.
// Shared vocabulary only: no runtime, client, application or I/O dependency.
// Canonicalization and execution authority remain separate and versioned.
export const AGENT_API_VERSION = 'agent.tlaic.io/v1alpha1' as const;
export const AGENT_KIND = 'Agent' as const;
export const AGENT_GRAPH_SCHEMA_VERSION = 'agent-graph.tlaic.io/v1alpha1' as const;
export const WORKFLOW_SCHEMA_VERSION = 'workflow.tlaic.io/v1alpha1' as const;
export const WORKFLOW_API_VERSION = 'workflow.tlaic.io/v1alpha1' as const;
export const WORKFLOW_KIND = 'Workflow' as const;
export const CANONICAL_COMPILER_VERSION = 'agent-spec-canonicalizer/v1' as const;
export const WORKFLOW_CANONICAL_COMPILER_VERSION = 'workflow-spec-canonicalizer/v1' as const;
export const NODE_KIND_VERSION = 'v1' as const;

export const NATIVE_NODE_KINDS = [
  'Start',
  'Input',
  'Output',
  'End',
  'Prompt',
  'ModelCall',
  'AgentStep',
  'Transform',
  'Condition',
  'Router',
  'Loop',
  'Parallel',
  'Join',
  'PluginCall',
  'WebhookCall',
  'SendEmail',
  'SendMessage',
  'DocumentOperation',
  'SpreadsheetOperation',
  'KnowledgeRetrieve',
  'MemoryRead',
  'MemoryWrite',
  'AgentCall',
  'HumanApproval',
  'Wait',
  'Schedule',
  'EventReceive',
  'Checkpoint',
  'Compensate',
  'ArtifactExecution',
  'ToolLoop',
  'VariableAggregator',
  'Break',
  'Continue',
  'IntentDetector',
  'Text',
  'Json',
  'MessageReply',
  'AuthorizationProbe',
  'Batch',
  'Question',
  'SubWorkflow'
] as const;

export const AGENT_NATIVE_NODE_KINDS = [
  'Start',
  'AgentStep',
  'ArtifactExecution',
  'Output',
  'End'
] as const;

export const WORKFLOW_NATIVE_NODE_KINDS = [
  'Start',
  'Input',
  'Output',
  'End',
  'Prompt',
  'ModelCall',
  'Transform',
  'Condition',
  'Router',
  'Loop',
  'Parallel',
  'Join',
  'PluginCall',
  'WebhookCall',
  'SendEmail',
  'SendMessage',
  'DocumentOperation',
  'SpreadsheetOperation',
  'KnowledgeRetrieve',
  'MemoryRead',
  'MemoryWrite',
  'AgentCall',
  'HumanApproval',
  'Wait',
  'Schedule',
  'EventReceive',
  'Checkpoint',
  'Compensate',
  'ArtifactExecution',
  'ToolLoop',
  'VariableAggregator',
  'Break',
  'Continue',
  'IntentDetector',
  'Text',
  'Json',
  'MessageReply',
  'AuthorizationProbe',
  'Batch',
  'Question',
  'SubWorkflow'
] as const;

export const EXPRESSION_KINDS = [
  'literal',
  'ref',
  'object',
  'array',
  'select',
  'coalesce',
  'compare',
  'boolean',
  'map'
] as const;

export const SCHEMA_TYPES = [
  'null',
  'boolean',
  'integer',
  'number',
  'string',
  'object',
  'array'
] as const;

export const SCALAR_KINDS = ['null', 'boolean', 'integer', 'number', 'string'] as const;
export const SCHEMA_FORMATS = ['', 'date-time', 'duration', 'uri'] as const;

export const LOOP_AGGREGATION_MODES = ['collect', 'join', 'sum', 'last', 'concat'] as const;
export const JOIN_MERGE_STRATEGIES = ['select', 'object'] as const;
export const FAILURE_MODES = ['fail', 'errorPort', 'defaultValue'] as const;
export const PREDICATE_SELECTION_MODES = ['firstMatch'] as const;
export const TEXT_OPERATIONS = [
  'split',
  'join',
  'replace',
  'regexExtract',
  'trim',
  'upper',
  'lower'
] as const;
export const JSON_OPERATIONS = ['parse', 'stringify'] as const;

export const TRIGGER_KINDS = [
  'conversation',
  'http',
  'schedule',
  'event',
  'queue',
  'webhook',
  'manual',
  'agentCall'
] as const;

export const EXPERIENCE_SURFACE_KINDS = [
  'chat',
  'workspace',
  'api',
  'files',
  'terminal',
  'logs',
  'metrics'
] as const;

export const DEPENDENCY_KINDS = [
  'plugin',
  'model',
  'skill',
  'agent',
  'artifact',
  'workflow'
] as const;

export type NativeNodeKind = (typeof NATIVE_NODE_KINDS)[number];
export type ExpressionKind = (typeof EXPRESSION_KINDS)[number];
export type SchemaType = (typeof SCHEMA_TYPES)[number];
export type SchemaFormat = (typeof SCHEMA_FORMATS)[number];
export type ScalarKind = (typeof SCALAR_KINDS)[number];
export type LoopAggregationMode = (typeof LOOP_AGGREGATION_MODES)[number];
export type JoinMergeStrategy = (typeof JOIN_MERGE_STRATEGIES)[number];
export type FailureMode = (typeof FAILURE_MODES)[number];
export type PredicateSelectionMode = (typeof PREDICATE_SELECTION_MODES)[number];
export type TextOperation = (typeof TEXT_OPERATIONS)[number];
export type JsonOperation = (typeof JSON_OPERATIONS)[number];
export type TriggerKind = (typeof TRIGGER_KINDS)[number];
export type ExperienceSurfaceKind = (typeof EXPERIENCE_SURFACE_KINDS)[number];
export type DependencyKind = (typeof DEPENDENCY_KINDS)[number];
export type AgentNativeNodeKind = (typeof AGENT_NATIVE_NODE_KINDS)[number];
export type WorkflowNativeNodeKind = (typeof WORKFLOW_NATIVE_NODE_KINDS)[number];

export interface AgentSpec {
  research?: import('./research.js').AgentResearch;
  authoringExecution?: import('./authoring-execution.js').AuthoringExecution;
  /** Resource references are part of the immutable published definition. */
  workflowId?: string;
  connectorBindings?: import('./session-connectors.js').SessionConnectorSelection[];
  apiVersion: typeof AGENT_API_VERSION;
  kind: typeof AGENT_KIND;
  metadata: AgentMetadata;
  interface: AgentInterface;
  graph: AgentGraphSpec;
  instructions: InstructionSpec;
  conversation?: ConversationSpec;
  /** Explicit opt-in; absent means A2A discovery and invocation are disabled. */
  protocolPolicy?: { a2a: boolean; publicCard?: boolean };
  pluginBindings: PluginBinding[];
  stateContract: StateContract;
  triggerContract: TriggerContract;
  executionRequirements: ExecutionRequirements;
  experience: ExperienceSpec;
  evaluationPolicy: EvaluationPolicy;
  observabilityPolicy: ObservabilityPolicy;
  dependencyRequirements: DependencyRequirement[];
}

export interface WorkflowSpec {
  apiVersion: typeof WORKFLOW_API_VERSION;
  kind: typeof WORKFLOW_KIND;
  metadata: WorkflowMetadata;
  interface: WorkflowInterface;
  graph: WorkflowGraphSpec;
  pluginBindings: PluginBinding[];
  stateContract: StateContract;
  triggerContract: TriggerContract;
  executionRequirements: ExecutionRequirements;
  evaluationPolicy: EvaluationPolicy;
  observabilityPolicy: ObservabilityPolicy;
  dependencyRequirements: DependencyRequirement[];
}

export interface WorkflowMetadata extends Omit<AssetLocalization, 'name' | 'description'> {
  key: string;
  name: AssetText;
  description?: AssetText | undefined;
  tags: string[];
}

export interface WorkflowInterface {
  inputSchemaRef: string;
  outputSchemaRef: string;
}

export interface ConversationSpec {
  i18n?: import('./asset-localization.js').AssetI18n | undefined;
  greeting?: string;
  suggestedQuestions?: string[];
  followUp?: FollowUpSpec;
}

export interface FollowUpSpec {
  enabled?: boolean;
  instruction?: string;
}

export interface AgentMetadata extends Omit<AssetLocalization, 'name' | 'description'> {
  key: string;
  name: AssetText;
  description?: AssetText | undefined;
  tags: string[];
}

export interface AgentInterface {
  inputSchemaRef: string;
  outputSchemaRef: string;
}

export interface InstructionSpec {
  system: string;
  guardrails: string[];
}

export interface PluginBinding {
  id: string;
  pluginDependencyId: string;
  operations: string[];
  /** Exact installed component chosen by the author; version pins remain in the candidate resolution. */
  packageSource?: { installationHandle: string; componentKey: string };
}

export interface StateContract {
  slots: StateSlot[];
}

export interface StateSlot {
  id: string;
  schemaRef: string;
  persistence: 'execution' | 'session' | 'durable';
}

export interface TriggerContract {
  triggers: TriggerSpec[];
}

interface TriggerSpecBase {
  id: string;
  inputSchemaRef: string;
}

type TriggerPayloadKey = 'http' | 'schedule' | 'event' | 'queue' | 'webhook';
type NoTriggerPayload = Partial<Record<TriggerPayloadKey, never>>;
type ExactTriggerPayload<K extends TriggerPayloadKey, V> = Record<K, V> &
  Partial<Record<Exclude<TriggerPayloadKey, K>, never>>;

export type TriggerSpec =
  | (TriggerSpecBase & {
      kind: 'conversation' | 'manual' | 'agentCall';
    } & NoTriggerPayload)
  | (TriggerSpecBase & { kind: 'http' } & ExactTriggerPayload<'http', HTTPTriggerSpec>)
  | (TriggerSpecBase & { kind: 'schedule' } & ExactTriggerPayload<'schedule', ScheduleTriggerSpec>)
  | (TriggerSpecBase & { kind: 'event' } & ExactTriggerPayload<'event', EventTriggerSpec>)
  | (TriggerSpecBase & { kind: 'queue' } & ExactTriggerPayload<'queue', QueueTriggerSpec>)
  | (TriggerSpecBase & { kind: 'webhook' } & ExactTriggerPayload<'webhook', WebhookTriggerSpec>);

export interface HTTPTriggerSpec {
  method: 'GET' | 'POST';
  path: string;
}

export interface ScheduleTriggerSpec {
  cron: string;
  timezone: string;
}

export interface EventTriggerSpec {
  eventType: string;
}

export interface QueueTriggerSpec {
  messageType: string;
}

export interface WebhookTriggerSpec {
  path: string;
  signaturePolicy: string;
}

export interface ExecutionRequirements {
  maxWallTimeSeconds: number;
  /** @deprecated Retained for compatibility; does not limit execution. */
  maxNodeRuns: number;
  networkPolicy: 'denied' | 'declared';
  sandbox?: boolean;
  /** Immutable workload placement selected by OCI Studio. */
  deploymentTarget?: 'docker' | 'kubernetes';
  /** Immutable isolation runtime selected independently from workload placement. */
  sandboxProvider?: 'docker' | 'opensandbox';
}

export interface ExperienceSpec {
  surfaces: ExperienceSurface[];
}

export interface ExperienceSurface {
  i18n?: import('./asset-localization.js').AssetI18n | undefined;
  id: string;
  kind: ExperienceSurfaceKind;
  title: AssetText;
  serviceName?: string;
  path?: string;
}

export interface EvaluationPolicy {
  requiredSuites: string[];
}

export interface ObservabilityPolicy {
  traceLevel: 'none' | 'execution' | 'node';
  logRetentionDays: number;
  metrics: string[];
}

export interface DependencyRequirement {
  id: string;
  kind: DependencyKind;
  revisionDigest: string;
}

interface GraphSpecBase {
  entryNodeId: string;
  controlEdges: ControlEdge[];
  schemas: NamedSchema[];
}

export interface AgentGraphSpec extends GraphSpecBase {
  schemaVersion: typeof AGENT_GRAPH_SCHEMA_VERSION;
  nodes: AgentNodeSpec[];
  limits: AgentLimits;
}

export interface WorkflowGraphSpec extends GraphSpecBase {
  schemaVersion: typeof WORKFLOW_SCHEMA_VERSION;
  nodes: WorkflowNodeSpec[];
  limits: WorkflowLimits;
}

export interface AgentLimits {
  /** @deprecated Retained for compatibility; does not limit execution. */
  maxNodeRuns: number;
  maxWallTimeSeconds: number;
}

export interface WorkflowLimits {
  /** @deprecated Retained for compatibility; does not limit execution. */
  maxNodeRuns: number;
  maxWallTimeSeconds: number;
}

interface NodeSpecBase {
  id: string;
  /** User-facing business step name. The stable node id remains the execution identity. */
  i18n?: import('./asset-localization.js').AssetI18n | undefined;
  displayName?: AssetText;
  kindVersion: typeof NODE_KIND_VERSION;
  inputs: InputBinding[];
  outputs: OutputPort[];
  failurePolicy: FailurePolicy;
}

type NodeSpecByKind = {
  [K in NativeNodeKind]: NodeSpecBase & {
    kind: K;
    config: NodeConfigByKind[K];
  };
};

export type NodeSpec = NodeSpecByKind[NativeNodeKind];
export type AgentNodeSpec = NodeSpecByKind[AgentNativeNodeKind];
export type WorkflowNodeSpec = NodeSpecByKind[WorkflowNativeNodeKind];

export interface InputBinding {
  name: string;
  schemaRef: string;
  expression: Expression;
}

export interface OutputPort {
  name: string;
  schemaRef: string;
}

export interface FailurePolicy {
  mode?: FailureMode;
  maxAttempts?: number;
  timeoutSeconds?: number;
  /**
   * Output fallbacks published when the defaultValue mode exhausts its
   * retries. Exactly one entry per declared output; absent for other modes.
   */
  defaults?: FailureDefault[];
}

export interface FailureDefault {
  output: string;
  value: ScalarValue;
}

export type NodeConfigKey =
  | 'prompt'
  | 'modelCall'
  | 'agentStep'
  | 'transform'
  | 'condition'
  | 'router'
  | 'loop'
  | 'batch'
  | 'parallel'
  | 'join'
  | 'pluginCall'
  | 'enterpriseAction'
  | 'knowledgeRetrieve'
  | 'memoryRead'
  | 'memoryWrite'
  | 'agentCall'
  | 'subWorkflow'
  | 'humanApproval'
  | 'wait'
  | 'schedule'
  | 'eventReceive'
  | 'checkpoint'
  | 'compensate'
  | 'artifactExecution'
  | 'toolLoop'
  | 'variableAggregator'
  | 'intentDetector'
  | 'text'
  | 'json'
  | 'authorizationProbe'
  | 'question';

type EmptyNodeConfig = Partial<Record<NodeConfigKey, never>>;
type ExactNodeConfig<K extends NodeConfigKey, V> = Record<K, V> &
  Partial<Record<Exclude<NodeConfigKey, K>, never>>;

export interface NodeConfigByKind {
  Start: EmptyNodeConfig;
  Input: EmptyNodeConfig;
  Output: EmptyNodeConfig;
  End: EmptyNodeConfig;
  Prompt: ExactNodeConfig<'prompt', PromptConfig>;
  ModelCall: ExactNodeConfig<'modelCall', ModelCallConfig>;
  AgentStep: ExactNodeConfig<'agentStep', AgentStepConfig>;
  Transform: ExactNodeConfig<'transform', TransformConfig>;
  Condition: ExactNodeConfig<'condition', ConditionConfig>;
  Router: ExactNodeConfig<'router', RouterConfig>;
  Loop: ExactNodeConfig<'loop', LoopConfig>;
  Parallel: ExactNodeConfig<'parallel', ParallelConfig>;
  Join: ExactNodeConfig<'join', JoinConfig>;
  PluginCall: ExactNodeConfig<'pluginCall', PluginCallConfig>;
  WebhookCall: ExactNodeConfig<'enterpriseAction', EnterpriseActionConfig>;
  SendEmail: ExactNodeConfig<'enterpriseAction', EnterpriseActionConfig>;
  SendMessage: ExactNodeConfig<'enterpriseAction', EnterpriseActionConfig>;
  DocumentOperation: ExactNodeConfig<'enterpriseAction', EnterpriseActionConfig>;
  SpreadsheetOperation: ExactNodeConfig<'enterpriseAction', EnterpriseActionConfig>;
  KnowledgeRetrieve: ExactNodeConfig<'knowledgeRetrieve', KnowledgeRetrieveConfig>;
  MemoryRead: ExactNodeConfig<'memoryRead', MemoryReadConfig>;
  MemoryWrite: ExactNodeConfig<'memoryWrite', MemoryWriteConfig>;
  AgentCall: ExactNodeConfig<'agentCall', AgentCallConfig>;
  SubWorkflow: ExactNodeConfig<'subWorkflow', SubWorkflowConfig>;
  HumanApproval: ExactNodeConfig<'humanApproval', HumanApprovalConfig>;
  Wait: ExactNodeConfig<'wait', WaitConfig>;
  Schedule: ExactNodeConfig<'schedule', ScheduleConfig>;
  EventReceive: ExactNodeConfig<'eventReceive', EventReceiveConfig>;
  Checkpoint: ExactNodeConfig<'checkpoint', CheckpointConfig>;
  Compensate: ExactNodeConfig<'compensate', CompensateConfig>;
  ArtifactExecution: ExactNodeConfig<'artifactExecution', ArtifactExecutionConfig>;
  ToolLoop: ExactNodeConfig<'toolLoop', ToolLoopConfig>;
  VariableAggregator: ExactNodeConfig<'variableAggregator', VariableAggregatorConfig>;
  Break: EmptyNodeConfig;
  Continue: EmptyNodeConfig;
  IntentDetector: ExactNodeConfig<'intentDetector', IntentDetectorConfig>;
  Text: ExactNodeConfig<'text', TextOperationConfig>;
  Json: ExactNodeConfig<'json', JsonOperationConfig>;
  MessageReply: EmptyNodeConfig;
  AuthorizationProbe: ExactNodeConfig<'authorizationProbe', AuthorizationProbeConfig>;
  Batch: ExactNodeConfig<'batch', BatchConfig>;
  Question: ExactNodeConfig<'question', QuestionConfig>;
}

export type NodeConfig = NodeConfigByKind[NativeNodeKind];

export interface PromptConfig {
  template: string;
}

export interface ModelCallConfig {
  modelDependencyId: string;
  /** Stable role/task instruction for this model step; input bindings carry changing content. */
  instructions?: string;
  parameters?: ModelParameters;
}

export interface ModelParameters {
  temperatureMilli?: number;
  topPMilli?: number;
  maxOutputTokens?: number;
  /** Milli form of OpenAI frequency_penalty; range [-2000, 2000], absent = unset. */
  frequencyPenaltyMilli?: number;
  /** Milli form of OpenAI presence_penalty; range [-2000, 2000], absent = unset. */
  presencePenaltyMilli?: number;
  /** Candidate-token bound; range [1, 1000], absent or 0 = unset. */
  topK?: number;
  /** Closed OpenAI-shaped response format; absent = provider default. */
  responseFormat?: 'text' | 'json_object';
}

export interface AgentStepConfig {
  modelDependencyId: string;
  instructions: string;
  tools: AgentStepTool[];
  /** @deprecated Retained only for compatibility; runtime execution is model-directed. */
  /** @deprecated Retained for compatibility; does not limit execution. */
  maxTurns?: number;
  parameters?: ModelParameters;
}

export interface AgentStepTool {
  pluginBindingId: string;
  operation: string;
  description: string;
}

export interface TransformConfig {
  expression: Expression;
}

export interface TextOperationConfig {
  input: Expression;
  op: TextOperation;
  /** split/join only; empty separator splits characters / concatenates. */
  separator?: string;
  /** replace only; must be non-empty when replace is selected. */
  oldValue?: string;
  /** replace only; empty deletes the matched substring. */
  newValue?: string;
  /** regexExtract only; Go RE2 ∩ JS RegExp common subset. */
  pattern?: string;
  /** regexExtract only; closed set '', 'i'. */
  flags?: string;
}

export interface JsonOperationConfig {
  input: Expression;
  op: JsonOperation;
  /** parse only; pins the parsed output shape for downstream typing. */
  schema?: ValueSchema;
}

export interface ConditionConfig {
  selectionMode: PredicateSelectionMode;
  branches: ConditionBranch[];
  defaultPort: string;
}

export interface ConditionBranch {
  name: string;
  predicate: Expression;
}

export interface RouterConfig {
  selectionMode: PredicateSelectionMode;
  routes: RouterRoute[];
  defaultPort: string;
}

export interface RouterRoute {
  name: string;
  predicate: Expression;
}

export interface IntentDetectorConfig {
  modelDependencyId: string;
  intents: IntentDetectionIntent[];
  defaultPort: string;
}

export interface IntentDetectionIntent {
  name: string;
  description?: string;
  examples?: string[];
}

export interface LoopConfig {
  collection: Expression;
  itemName: string;
  itemKey: Expression;
  /** @deprecated Retained for compatibility; does not limit execution. */
  maxIterations: number;
  maxConcurrency: number;
  aggregations: LoopAggregation[];
}

/**
 * Processes a collection in fixed-size chunks: iteration k binds itemName to
 * chunk k — a sub-array of the collection sharing its element type — and the
 * done run reduces per-chunk source values with the same closed aggregation
 * family Loop uses. Iterations run in deterministic single-token order; the
 * platform never promises physical concurrency.
 */
export interface BatchConfig {
  collection: Expression;
  itemName: string;
  batchSize: number;
  /** @deprecated Retained for compatibility; does not limit execution. */
  maxBatches: number;
  aggregations: LoopAggregation[];
}

/**
 * Human-in-the-loop question. The question body is an Expression (may reference
 * upstream outputs); options is a closed choice list (empty = free-text
 * answer). Rides the Wait event substrate: an answer signals the wait through
 * the question-answer endpoint (signal_key=DataRef of the {"answer":...}
 * envelope) and resumes on the success port; the deadline converts to the
 * timeout port.
 */
export interface QuestionConfig {
  question: Expression;
  options: string[];
  timeoutSeconds: number;
}

export interface ToolLoopConfig {
  /** @deprecated Retained for compatibility; does not limit execution. */
  maxTurns: number;
  toolCalls: Expression;
}

export interface VariableAggregatorConfig {
  groups: VariableAggregationGroup[];
}

export interface VariableAggregationGroup {
  outputName: string;
  sources: string[];
}

export interface LoopAggregation {
  outputName: string;
  mode: LoopAggregationMode;
  sourceReference: string;
  /** Joins string values in join mode; rejected on every other mode. */
  separator?: string;
}

export interface ParallelConfig {
  branches: string[];
  joinNodeId: string;
}

export interface JoinConfig {
  sourceNodeId: string;
  mode: 'all' | 'any';
  branches: string[];
  merges: JoinMerge[];
}

export interface JoinMerge {
  outputName: string;
  strategy: JoinMergeStrategy;
  sources: JoinBranchSource[];
}

export interface JoinBranchSource {
  branch: string;
  sourceReference: string;
}

export interface PluginCallConfig {
  pluginBindingId: string;
  operation: string;
}

export type EnterpriseActionSetupMode = 'connection' | 'direct' | 'extension';

export interface EnterpriseActionConfig {
  setupMode: EnterpriseActionSetupMode;
  /** Managed enterprise connection id; credentials remain outside the workflow spec. */
  connectionId?: string;
  /** Direct endpoint is supported only by WebhookCall and must be HTTPS. */
  endpoint?: string;
  method?: 'POST' | 'PUT' | 'PATCH';
  /** Optional plugin/skill/MCP extension, never the default enterprise path. */
  pluginBindingId?: string;
  operation: string;
}

export interface KnowledgeRetrieveConfig {
  pluginBindingId: string;
  operation: string;
}

export type AuthorizationProbeScenario = 'allow' | 'ask' | 'deny';

export interface AuthorizationProbeConfig {
  scenario: AuthorizationProbeScenario;
}

export interface MemoryReadConfig {
  stateSlotId: string;
}

export interface MemoryWriteConfig {
  stateSlotId: string;
}

export interface AgentCallConfig {
  agentDependencyId: string;
  mode: 'synchronous' | 'asynchronous';
}

export interface SubWorkflowConfig {
  workflowDependencyId: string;
  /** Absent means the compiled default 'synchronous'. */
  mode?: 'synchronous' | 'asynchronous';
  /** Binds a released workflow that reverses this node's effects when a Compensate node targets it. */
  compensation?: { workflowDependencyId: string };
}

export interface HumanApprovalConfig {
  policyRef: string;
  /** Named tenant members who may decide this task. Empty is reserved for legacy policy-based drafts. */
  approverUserIds?: string[];
  /** any: first decision completes; all: any rejection fails, every approval is required. */
  approvalMode?: 'any' | 'all';
  timeoutSeconds: number;
}

export interface WaitConfig {
  durationSeconds?: number;
  timeoutSeconds: number;
}

export interface ScheduleConfig {
  cron: string;
  timezone: string;
}

export interface EventReceiveConfig {
  eventType: string;
  timeoutSeconds: number;
}

export interface CheckpointConfig {
  name: string;
}

export interface CompensateConfig {
  targetNodeId: string;
}

export interface ArtifactExecutionConfig {
  artifactDependencyId: string;
  serviceName: string;
  configuration: ArtifactConfigurationBinding[];
}

export type ArtifactConfigurationBinding =
  | {
      name: string;
      value: Expression;
      secretRef?: never;
    }
  | {
      name: string;
      value?: never;
      secretRef: string;
    };

export interface ControlEdge {
  from: ControlEndpoint;
  to: ControlEndpoint;
}

export interface ControlEndpoint {
  nodeId: string;
  port: string;
}

export type Expression =
  | {
      kind: 'literal';
      literal: LiteralExpression;
    }
  | {
      kind: 'ref';
      ref: RefExpression;
    }
  | {
      kind: 'object';
      object: ObjectExpression;
    }
  | {
      kind: 'array';
      array: ArrayExpression;
    }
  | {
      kind: 'select';
      select: SelectExpression;
    }
  | {
      kind: 'coalesce';
      coalesce: CoalesceExpression;
    }
  | {
      kind: 'compare';
      compare: CompareExpression;
    }
  | {
      kind: 'boolean';
      boolean: BooleanExpression;
    }
  | {
      kind: 'map';
      map: MapExpression;
    };

export interface LiteralExpression {
  value: ScalarValue;
}

export interface RefExpression {
  reference: string;
}

export interface ObjectExpression {
  fields: ObjectExpressionField[];
}

export interface ObjectExpressionField {
  name: string;
  value: Expression;
}

export interface ArrayExpression {
  items: Expression[];
}

export interface SelectExpression {
  source: Expression;
  path: string[];
}

export interface CoalesceExpression {
  values: Expression[];
}

export interface CompareExpression {
  operator: 'eq' | 'ne' | 'lt' | 'lte' | 'gt' | 'gte';
  left: Expression;
  right: Expression;
}

export interface BooleanExpression {
  operator: 'and' | 'or' | 'not';
  operands: Expression[];
}

export interface MapExpression {
  source: Expression;
  itemName: string;
  value: Expression;
}

export type ScalarValue =
  | {
      kind: 'null';
    }
  | {
      kind: 'boolean';
      boolean?: boolean;
    }
  | {
      kind: 'integer';
      integer?: number;
    }
  | {
      kind: 'number';
      number: string;
    }
  | {
      kind: 'string';
      string?: string;
    };

export interface NamedSchema {
  name: string;
  schema: ValueSchema;
}

export interface ValueSchema {
  i18n?: import('./asset-localization.js').AssetI18n | undefined;
  presentation?: {
    i18n?: import('./asset-localization.js').AssetI18n | undefined;
    label?: AssetText;
    help?: AssetText;
    placeholder?: AssetText;
    options?: {
      value: string | number | boolean | null;
      label: AssetText;
      i18n?: import('./asset-localization.js').AssetI18n | undefined;
    }[];
  };
  type: SchemaType;
  description?: string;
  nullable?: boolean;
  format?: SchemaFormat;
  enum: ScalarValue[];
  properties: SchemaProperty[];
  required: string[];
  items?: ValueSchema;
}

export interface SchemaProperty {
  name: string;
  schema: ValueSchema;
}

export interface AgentSpecDraftFingerprint {
  compilerVersion: typeof CANONICAL_COMPILER_VERSION;
  schemaVersion: typeof AGENT_API_VERSION;
  json: string;
  digest: string;
}

export interface WorkflowSpecDraftFingerprint {
  compilerVersion: typeof WORKFLOW_CANONICAL_COMPILER_VERSION;
  schemaVersion: typeof WORKFLOW_API_VERSION;
  json: string;
  digest: string;
}
