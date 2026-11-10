import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { AgentCatalogView, AgentLaunchContext } from '@keeco/shared/api';

const agentLaunchContinuationTtlMs = 30_000;

export interface AgentLaunchContinuation {
  source: 'agent-center';
  agentId: string;
  agentName: string;
  enteredAt: number;
  runtimeContext?: AgentLaunchContext;
}

export function createAgentLaunchContinuation(
  agentId: string,
  agentName: string,
  enteredAt = Date.now(),
  runtimeContext?: AgentLaunchContext
): AgentLaunchContinuation {
  return {
    source: 'agent-center',
    agentId: agentId.trim(),
    agentName: agentName.trim(),
    enteredAt,
    ...(runtimeContext ? { runtimeContext } : {})
  };
}

export function readAgentLaunchContinuation(
  state: unknown,
  now = Date.now()
): AgentLaunchContinuation | undefined {
  if (!isRecord(state) || !isRecord(state.agentLaunch)) return undefined;

  const candidate = state.agentLaunch;
  if (
    candidate.source !== 'agent-center' ||
    typeof candidate.agentId !== 'string' ||
    candidate.agentId.trim().length === 0 ||
    typeof candidate.agentName !== 'string' ||
    candidate.agentName.trim().length === 0 ||
    typeof candidate.enteredAt !== 'number' ||
    !Number.isFinite(candidate.enteredAt)
  ) {
    return undefined;
  }

  const age = now - candidate.enteredAt;
  if (age < 0 || age > agentLaunchContinuationTtlMs) return undefined;

  return {
    source: 'agent-center',
    agentId: candidate.agentId,
    agentName: candidate.agentName,
    enteredAt: candidate.enteredAt,
    ...(isAgentLaunchContext(candidate.runtimeContext)
      ? { runtimeContext: candidate.runtimeContext }
      : {})
  };
}

export function removeAgentLaunchContinuation(state: unknown): unknown {
  if (!isRecord(state) || !Object.hasOwn(state, 'agentLaunch')) return state;

  const remainingState = { ...state };
  delete remainingState.agentLaunch;
  return Object.keys(remainingState).length > 0 ? remainingState : null;
}

export function matchesAgentLaunchContinuation(
  continuation: AgentLaunchContinuation | undefined,
  agent: Pick<AgentCatalogView, 'id' | 'tenantAgentId'> | undefined
): boolean {
  if (!continuation || !agent) return false;
  return continuation.agentId === agent.id || continuation.agentId === agent.tenantAgentId;
}

export function useAgentLaunchContinuation(): AgentLaunchContinuation | undefined {
  const location = useLocation();
  const navigate = useNavigate();
  const initialLocationRef = useRef(location);
  const consumedRef = useRef(false);
  const [continuation] = useState(() => readAgentLaunchContinuation(location.state));

  useEffect(() => {
    if (!continuation || consumedRef.current) return;

    consumedRef.current = true;
    const initialLocation = initialLocationRef.current;
    navigate(
      {
        pathname: initialLocation.pathname,
        search: initialLocation.search,
        hash: initialLocation.hash
      },
      {
        replace: true,
        state: removeAgentLaunchContinuation(initialLocation.state)
      }
    );
  }, [continuation, navigate]);

  return continuation;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAgentLaunchContext(value: unknown): value is AgentLaunchContext {
  if (!isRecord(value)) return false;
  return (
    value.targetKind === 'installation' &&
    typeof value.installationId === 'string' &&
    Boolean(value.installationId.trim()) &&
    typeof value.agentId === 'string' &&
    Boolean(value.agentId.trim()) &&
    value.executionMode === 'platform' &&
    typeof value.runtimeSessionId === 'string' &&
    Boolean(value.runtimeSessionId.trim()) &&
    typeof value.triggerId === 'string' &&
    Boolean(value.triggerId.trim()) &&
    (value.triggerKind === 'conversation' ||
      value.triggerKind === 'http' ||
      value.triggerKind === 'manual')
  );
}
