export type PluginConfigurationScope = 'tenant' | 'user';
export type PluginConfigurationStatus =
  'unconfigured' | 'checking' | 'active' | 'invalid' | 'disabled';
export type PluginConfigurationSource = 'none' | 'tenant' | 'user' | 'mixed';

export interface PluginConfigurationSchemaProperty {
  type: 'string' | 'integer' | 'number' | 'boolean';
  title?: string;
  description?: string;
  format?: string;
  writeOnly?: boolean;
  enum?: Array<string | number>;
  default?: string | number | boolean;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
}

export interface PluginConfigurationSchema {
  type: 'object';
  title?: string;
  description?: string;
  required?: string[];
  properties: Record<string, PluginConfigurationSchemaProperty>;
  additionalProperties?: false;
}

export interface PluginConfigurationBinding {
  field: string;
  target: 'connection' | 'endpoint' | 'model' | 'timeout' | 'feature';
  connection?: string;
  modelSlot?: string;
}

export interface PluginConfigurationRecord {
  values?: Record<string, unknown>;
  present: boolean;
  scope: PluginConfigurationScope;
  status: PluginConfigurationStatus;
  controlVersion: number;
  brokerRevision?: string;
  configurationDigest?: string;
  configuredFields: string[];
}

export interface EffectivePluginConfiguration {
  values?: Record<string, unknown>;
  source: PluginConfigurationSource;
  resolutionDigest: string;
  configuredFields: string[];
  overrideFields: string[];
  inheritedFields: string[];
}

export interface PluginConfigurationView {
  configurationScope?: 'tenant';
  applyOutcome?: 'applied' | 'pending' | 'restart-required';
  valuesAvailable?: boolean;
  installationHandle: string;
  packageKey: string;
  pluginKey: string;
  schemaDigest: string;
  schema: PluginConfigurationSchema;
  bindings: PluginConfigurationBinding[];
  configuration: PluginConfigurationRecord;
  effective: EffectivePluginConfiguration;
}

export interface PluginConfigurationValidation {
  status: Exclude<PluginConfigurationStatus, 'unconfigured'>;
  configurationDigest: string;
  configuredFields: string[];
}

export interface PluginConfigurationTarget {
  scope: 'tenant' | 'self';
  tenantId?: string;
  installationHandle?: string;
  packageKey?: string;
  pluginKey: string;
}

export interface PluginConfigurationWrite {
  values: Record<string, unknown>;
  expectedControlVersion: number;
  idempotencyKey: string;
}
