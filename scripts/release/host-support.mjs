/**
 * Machine-readable host support declaration (A05, EC-07/EC-08).
 *
 * `entry.ts` must never claim a mobile tier that no host provides, and the
 * packaged desktop must never claim a capability that its verification run
 * reports as blocked. This module validates the declaration and cross-checks
 * it against real evidence: a `verified` capability without an existing
 * evidence anchor is an overclaim, not a formatting nuance.
 *
 * Declaration shape:
 * {
 *   "version": 1,
 *   "hosts": [{
 *     "id": "desktop-darwin",
 *     "platform": "darwin",
 *     "capabilities": [{
 *       "name": "signature" | "update-channel" | "host-control" | ...,
 *       "status": "verified" | "blocked" | "manual",
 *       "evidence": ["tests/desktop-release-manifest.test.ts"],   // verified
 *       "reason": "Apple Developer ID certificate is external",   // blocked
 *       "manualStep": "apps/desktop/MANUAL-ACCEPTANCE.md"         // manual
 *     }]
 *   }]
 * }
 */

import { access } from 'node:fs/promises';
import { constants } from 'node:fs';

export const HOST_SUPPORT_STATUSES = ['verified', 'blocked', 'manual'];

/**
 * Structural + evidence validation. `evidenceExists` defaults to a filesystem
 * probe rooted at the repository; tests inject a predicate instead.
 */
export async function validateHostSupport(declaration, options = {}) {
  const evidenceExists = options.evidenceExists ?? defaultEvidenceExists;
  const errors = [];
  if (declaration === null || typeof declaration !== 'object' || Array.isArray(declaration)) {
    return { ok: false, errors: ['host support declaration is not an object'] };
  }
  if (declaration.version !== 1) {
    errors.push(`unsupported version ${String(declaration.version)}`);
  }
  if (!Array.isArray(declaration.hosts) || declaration.hosts.length === 0) {
    errors.push('hosts must be a non-empty array');
    return { ok: false, errors };
  }
  const hostIds = new Set();
  for (const host of declaration.hosts) {
    if (host === null || typeof host !== 'object' || Array.isArray(host)) {
      errors.push('a host entry is not an object');
      continue;
    }
    if (typeof host.id !== 'string' || host.id.length === 0) {
      errors.push('a host has no id');
      continue;
    }
    if (hostIds.has(host.id)) {
      errors.push(`host ${host.id} appears twice`);
    }
    hostIds.add(host.id);
    if (typeof host.platform !== 'string' || host.platform.length === 0) {
      errors.push(`host ${host.id} has no platform`);
    }
    if (!Array.isArray(host.capabilities) || host.capabilities.length === 0) {
      errors.push(`host ${host.id} declares no capabilities`);
      continue;
    }
    const names = new Set();
    for (const capability of host.capabilities) {
      if (capability === null || typeof capability !== 'object' || Array.isArray(capability)) {
        errors.push(`host ${host.id} has a non-object capability`);
        continue;
      }
      if (typeof capability.name !== 'string' || capability.name.length === 0) {
        errors.push(`host ${host.id} has a capability without a name`);
        continue;
      }
      const where = `${host.id}/${capability.name}`;
      if (names.has(capability.name)) {
        errors.push(`${where} appears twice`);
      }
      names.add(capability.name);
      if (!HOST_SUPPORT_STATUSES.includes(capability.status)) {
        errors.push(`${where} has status ${String(capability.status)}`);
        continue;
      }
      if (capability.status === 'verified') {
        if (!Array.isArray(capability.evidence) || capability.evidence.length === 0) {
          errors.push(`${where} is verified without an evidence anchor`);
          continue;
        }
        for (const anchor of capability.evidence) {
          if (typeof anchor !== 'string' || anchor.length === 0) {
            errors.push(`${where} has a malformed evidence anchor`);
            continue;
          }
          if (!(await evidenceExists(anchor))) {
            errors.push(`${where} cites missing evidence ${anchor}`);
          }
        }
      } else if (capability.status === 'blocked') {
        if (typeof capability.reason !== 'string' || capability.reason.trim().length === 0) {
          errors.push(`${where} is blocked without a reason`);
        }
      } else {
        if (
          typeof capability.manualStep !== 'string' ||
          capability.manualStep.trim().length === 0
        ) {
          errors.push(`${where} is manual without a manualStep`);
        } else if (!(await evidenceExists(capability.manualStep))) {
          errors.push(`${where} cites missing manual step ${capability.manualStep}`);
        }
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

/**
 * Cross-checks one host's verified capabilities against a verification report
 * (`{ checks: [{ id, status }] }`). A capability named like a failing or
 * blocked check may not be declared verified.
 */
export function checkHostSupportAgainstChecks(declaration, hostId, checks) {
  const host = declaration.hosts?.find((entry) => entry.id === hostId);
  if (host === undefined) {
    return { ok: false, detail: `host ${hostId} is not declared` };
  }
  const byId = new Map(checks.map((check) => [check.id, check.status]));
  const overclaims = [];
  for (const capability of host.capabilities) {
    if (capability.status !== 'verified') continue;
    const check = byId.get(capability.name);
    if (check === 'fail' || check === 'blocked') {
      overclaims.push(`${capability.name}=verified but check reports ${check}`);
    }
  }
  return overclaims.length === 0 ? { ok: true } : { ok: false, detail: overclaims.join('; ') };
}

/** Platform -> declared host id used by verify-package; null when undeclared. */
export function hostIdForPlatform(declaration, platform) {
  const host = declaration.hosts?.find((entry) => entry.platform === platform);
  return typeof host?.id === 'string' ? host.id : null;
}

async function defaultEvidenceExists(relativePath) {
  try {
    await access(relativePath, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}
