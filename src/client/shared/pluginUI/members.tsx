import { createContext, type ComponentType } from 'react';
import type { PluginClientMember } from '@keeco/contracts';

export interface PluginMemberViewProps {
  mode: 'use' | 'manage';
  memberId: string;
  kind: PluginClientMember['kind'];
  installationId: string;
  packageId: string;
  packageDigest: string;
  controlVersion: number;
  signal: AbortSignal;
}

export type PluginMemberView = { View: ComponentType<PluginMemberViewProps>; signal: AbortSignal };
export const PluginMemberViewsContext = createContext<ReadonlyMap<string, PluginMemberView>>(
  new Map()
);

export function pluginMemberViewKey(
  installation: string,
  generation: string,
  pkg: string,
  kind: PluginClientMember['kind'],
  id: string
) {
  return JSON.stringify([installation, generation, pkg, kind, id]);
}
