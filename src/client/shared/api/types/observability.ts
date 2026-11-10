import type { AuditPayload, ObservabilityActionPayload, OpsPayload } from './common';

// ---- Observability ----

export type ObservabilityScope = 'platform' | 'tenant';

export interface ObservabilitySummary {
  scope: ObservabilityScope;
  generatedAt: string;
  healthScore: ObservabilityHealthScore;
  lifecycleSteps: ObservabilityLifecycleStep[];
  prometheus: PrometheusIntegration;
  capacity: ObservabilityCapacity;
  resourceWatermarks: ResourceWatermark[];
  profiles: ResourceProfileUsage[];
  topTenants?: ObservabilityAttribution[];
  topUsers?: ObservabilityAttribution[];
  topInstances: InstanceAttribution[];
  hostMetrics: HostMetric[];
  containerMetrics: ContainerMetric[];
  trends: ObservabilityTrendPoint[];
  queue: ObservabilityQueueItem[];
  alerts: ObservabilityAlert[];
  riskTodos: ObservabilityRiskTodo[];
  governanceRecommendations: GovernanceRecommendation[];
  notificationChannels: NotificationChannel[];
  notificationChannelTypes: NotificationChannelType[];
}

export interface ObservabilityHealthScore {
  score: number;
  label: string;
  tone: 'green' | 'orange' | 'red';
  reasons: string[];
  source: string;
}

export interface ObservabilityLifecycleStep {
  key: string;
  title: string;
  detail: string;
  status: 'done' | 'active' | 'warning';
  to: string;
  source: string;
}

export interface ObservabilityRiskTodo {
  key: string;
  title: string;
  reason: string;
  evidence: string;
  suggestedAction: string;
  severity: 'critical' | 'warning' | 'info';
  status: 'open' | 'processing' | 'review' | 'closed';
  domain: 'observability' | 'capacity' | 'usage' | 'audit';
  owner: string;
  impact: string;
  slaSeconds: number;
  createdAt?: string;
  source: string;
  alertKey?: string;
}

export interface PrometheusIntegration {
  metricsEnabled: boolean;
  alertingMode: string;
  prometheusBaseUrl: string;
  alertmanagerBaseUrl: string;
  metricsScrapePath: string;
  runtimeProvider: string;
  runtimeClusterName: string;
  runtimeNamespace: string;
  dataSource: string;
  metricNames: string[];
}

export interface ObservabilityCapacity {
  activeUsers: number;
  totalInstances: number;
  runningInstances: number;
  queuedInstances: number;
  unhealthyInstances: number;
  containerCount: number;
  nodeCount: number;
  onlineNodeCount: number;
  runningCapacity: number;
  remainingRunningCapacity: number;
  runningPercent: number;
  cpuUnitsRunning: number;
  cpuUnitsRequested: number;
  cpuUnitsTotal: number;
  cpuUnitsRemaining: number;
  memoryMbRunning: number;
  memoryMbRequested: number;
  memoryMbTotal: number;
  memoryMbRemaining: number;
  diskGbRequested: number;
  estimatedAdditionalSmallInstances: number;
  source: string;
}

export interface ResourceWatermark {
  key: string;
  label: string;
  used: number;
  limit: number;
  percent: number;
  unit: string;
  source: string;
}

export interface ResourceProfileUsage {
  code: string;
  cpuUnits: number;
  memoryMb: number;
  diskGb: number;
  totalInstances: number;
  runningInstances: number;
  queuedInstances: number;
  unhealthyInstances: number;
}

export interface ObservabilityAttribution {
  id: string;
  label: string;
  tenantId?: string;
  tenantName?: string;
  activeUsers: number;
  totalInstances: number;
  runningInstances: number;
  queuedInstances: number;
  unhealthyInstances: number;
  cpuUnits: number;
  memoryMb: number;
  diskGb: number;
  riskScore: number;
}

export interface InstanceAttribution {
  id: string;
  tenantId: string;
  tenantName?: string;
  ownerUserId: string;
  ownerLabel: string;
  resourceProfile: string;
  desiredState: string;
  scheduleStatus: string;
  observedState: string;
  containerId?: string;
  routeStatus?: string;
  cpuUnits: number;
  memoryMb: number;
  diskGb: number;
  riskScore: number;
  updatedAt: string;
}

export interface ObservabilityQueueItem {
  id: string;
  tenantId: string;
  tenantName?: string;
  instanceId: string;
  ownerUserId?: string;
  ownerLabel?: string;
  resourceProfile?: string;
  reason: string;
  priority: number;
  status: string;
  waitSeconds: number;
  createdAt: string;
}

export interface ContainerMetric {
  tenantId: string;
  tenantName?: string;
  ownerUserId?: string;
  ownerLabel?: string;
  hostId?: string;
  hostName?: string;
  instanceId: string;
  containerId: string;
  cpuUsageRatio: number;
  memoryUsageBytes: number;
  diskUsageBytes: number;
  networkRxBytes: number;
  networkTxBytes: number;
  restartsTotal: number;
  oomTotal: number;
  healthStatus: string;
  updatedAt: string;
  source: string;
}

export interface HostMetric {
  id: string;
  name: string;
  status: string;
  cpuPercent: number;
  memoryPercent: number;
  diskPercent: number;
  networkRxBytes: number;
  networkTxBytes: number;
  load1: number;
  runningContainers: number;
  agentInstances: number;
  capacitySlots: number;
  updatedAt: string;
  source: string;
}

export interface ObservabilityTrendPoint {
  timestamp: string;
  runningInstances: number;
  queuedInstances: number;
  cpuPercent: number;
  memoryPercent: number;
  activeUsers: number;
  source: string;
}

export interface ObservabilityAlert {
  key: string;
  severity: 'critical' | 'warning' | 'info';
  status: string;
  title: string;
  description: string;
  source: string;
  resourceType: string;
  resourceId?: string;
  suggestedAction: string;
  createdAt: string;
}

export interface GovernanceRecommendation {
  key: string;
  priority: string;
  title: string;
  description: string;
  action: string;
  reason: string;
}

export interface NotificationChannelType {
  type: 'dingtalk' | 'wecom' | 'feishu' | 'webhook' | 'email';
  label: string;
  description: string;
}

export interface NotificationChannel {
  id: string;
  scope: ObservabilityScope;
  tenantId?: string;
  type: NotificationChannelType['type'];
  name: string;
  targetHint: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertNotificationChannelRequest {
  name?: string;
  targetHint?: string;
  enabled?: boolean;
}

export interface ObservabilityAlertActionRequest {
  action: 'acknowledge' | 'close' | 'note' | 'silence' | 'test_rule' | 'assign';
  note?: string;
  payload?: ObservabilityActionPayload;
}

export interface OpsMetric {
  key: string;
  label: string;
  value: string;
  unit?: string;
  tone: string;
  meta: string;
}

export interface OpsInstancesRuntimePage {
  scope: ObservabilityScope;
  generatedAt: string;
  metrics: OpsMetric[];
  runtimeTabs: OpsRuntimeTab[];
  instances: OpsInstanceRow[];
  events: OpsRuntimeEvent[];
  auditTrail: OpsAuditTrailRow[];
}

export interface OpsRuntimeTab {
  key: string;
  label: string;
  count: number;
}

export interface OpsInstanceRow {
  id: string;
  tenantId: string;
  tenantName?: string;
  ownerUserId: string;
  ownerLabel: string;
  agentName: string;
  runtime: string;
  runtimeProvider: string;
  image: string;
  resourceProfile: string;
  desiredState: string;
  scheduleStatus: string;
  observedState: string;
  statusTone: string;
  stableUrl: string;
  containerId?: string;
  containerName?: string;
  routeStatus?: string;
  targetUrl?: string;
  cpuUnits: number;
  memoryMb: number;
  diskGb: number;
  cpuPercent: number;
  memoryPercent: number;
  diskPercent: number;
  dataVolumeName: string;
  mountedSecrets: OpsSecretRef[];
  networkPolicy: OpsNetworkPolicy;
  eventCount: number;
  auditCount: number;
  alertKey?: string;
  lastActiveAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface OpsSecretRef {
  name: string;
  status: string;
  source: string;
}

export interface OpsNetworkPolicy {
  egressMode: string;
  privateCidr: string;
  allowedPorts: string[];
}

export interface OpsCapacitySchedulingPage {
  scope: ObservabilityScope;
  generatedAt: string;
  metrics: OpsMetric[];
  capacity: ObservabilityCapacity;
  profiles: ResourceProfileUsage[];
  nodePools: OpsNodePool[];
  heatmap: OpsCapacityHeatmapCell[];
  queue: ObservabilityQueueItem[];
  simulation: OpsSchedulingSimulation;
  auditTrail: OpsAuditTrailRow[];
}

export interface OpsNodePool {
  id: string;
  name: string;
  region: string;
  runtimeProvider: string;
  nodeCount: number;
  onlineNodeCount: number;
  cpuUnitsTotal: number;
  cpuUnitsUsed: number;
  memoryMbTotal: number;
  memoryMbUsed: number;
  gpuTotal: number;
  gpuUsed: number;
  pressurePercent: number;
  pressureLevel: string;
  status: string;
  availableProfiles: string[];
  updatedAt: string;
}

export interface OpsCapacityHeatmapCell {
  nodePoolId: string;
  nodePool: string;
  resource: string;
  slot: string;
  used: number;
  limit: number;
  percent: number;
  tone: string;
  label: string;
}

export interface OpsSchedulingSimulation {
  subject: string;
  candidateNodes: OpsSchedulingCandidateNode[];
  admissionChecks: OpsSchedulingAdmissionCheck[];
  suggestedActions: string[];
}

export interface OpsSchedulingCandidateNode {
  id: string;
  name: string;
  matchPercent: number;
  availableCpu: number;
  availableMemoryMb: number;
  status: string;
}

export interface OpsSchedulingAdmissionCheck {
  key: string;
  label: string;
  status: string;
  detail: string;
}

export interface OpsObservabilityAlertsPage {
  scope: ObservabilityScope;
  generatedAt: string;
  metrics: OpsMetric[];
  summary: ObservabilitySummary;
  alerts: ObservabilityAlert[];
  alertActions: OpsAlertAction[];
  auditTrail: OpsAuditTrailRow[];
}

export interface OpsAlertAction {
  id: string;
  scope: ObservabilityScope;
  tenantId?: string;
  alertKey: string;
  action: string;
  note: string;
  actorId?: string;
  actorEmail?: string;
  payload?: OpsPayload;
  createdAt: string;
}

export interface OpsRuntimeEventsPage {
  scope: ObservabilityScope;
  generatedAt: string;
  metrics: OpsMetric[];
  events: OpsRuntimeEvent[];
  correlation: OpsCorrelationEdge[];
  auditTrail: OpsAuditTrailRow[];
}

export interface OpsRuntimeEvent {
  id: string;
  tenantId?: string;
  tenantName?: string;
  event: string;
  eventType: string;
  level: string;
  source: string;
  resourceType: string;
  resourceId?: string;
  resourceName?: string;
  requestId?: string;
  traceId?: string;
  alertKey?: string;
  auditId?: string;
  message: string;
  payload?: OpsPayload;
  payloadRedacted: boolean;
  createdAt: string;
}

export interface OpsCorrelationEdge {
  from: string;
  to: string;
  label: string;
  tone: string;
}

export interface OpsAuditTrailRow {
  id: string;
  tenantId?: string;
  actorId?: string;
  actorEmail?: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  payload?: AuditPayload;
  createdAt: string;
}

export interface OpsActionRequest {
  action: string;
  resourceId?: string;
  reason?: string;
  acknowledged?: boolean;
  payload?: OpsPayload;
}

export interface OpsActionResult {
  status: string;
  action: string;
  resourceId?: string;
  audit: string;
  warnings?: string[];
  expiresAt?: string;
  payload?: OpsPayload;
}
