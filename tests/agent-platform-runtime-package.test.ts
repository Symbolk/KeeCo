import {
  compileRuntimePackage,
  decodeAuthoringPackageManifest,
  decodePackageManifest,
  PackageManifestIssueError
} from '@keeco/agent-platform';
import { describe, expect, it } from 'vitest';
import { baselinePackageManifestYaml } from './fixtures/legacy-package-manifests.js';
const BASELINE_KEY = 'tl-claw';
const BASELINE_YAML = (() => {
  const yaml = baselinePackageManifestYaml(BASELINE_KEY);
  if (yaml === null) throw new Error('embedded baseline tl-claw is missing');
  return yaml;
})();

/** A fully admissible manifest: the baseline with a resolved image digest. */
const ADMISSIBLE_YAML = BASELINE_YAML.replace(
  `sha256:${'0'.repeat(64)}`,
  `sha256:${'a'.repeat(64)}`
);

describe('package manifest codec', () => {
  it('decodes the embedded baseline in authoring mode with a stable digest', () => {
    const document = decodeAuthoringPackageManifest(BASELINE_YAML);
    expect(document.packageKey).toBe(BASELINE_KEY);
    expect(document.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(document.operatorConfig).toHaveLength(3);
    expect(document.injection).toEqual({
      modelEgressConfigured: true,
      modelEnvironmentBinding: false,
      modelConfigProjection: true,
      pluginEnvironmentBinding: false,
      pluginConfigProjection: false
    });
    // Canonical form round-trips: YAML and its canonical JSON digest alike.
    const reparsed = decodeAuthoringPackageManifest(document.canonicalJson);
    expect(reparsed.digest).toBe(document.digest);
    expect(reparsed.canonicalJson).toBe(document.canonicalJson);
  });

  it('defers admissibility in authoring mode but enforces it on admission', () => {
    expect(() => decodePackageManifest(BASELINE_YAML)).toThrowError(PackageManifestIssueError);
    try {
      decodePackageManifest(BASELINE_YAML);
      expect.unreachable();
    } catch (error) {
      const issue = error as PackageManifestIssueError;
      expect(issue.issueCode).toBe('PackageImageDigestRequired');
      expect(issue.issuePath).toBe('/spec/image/ref');
    }
    expect(decodePackageManifest(ADMISSIBLE_YAML).digest).toMatch(/^sha256:/);
  });

  it('resolves scalars with go-yaml v3 semantics (no YAML 1.1 booleans)', () => {
    const manifest = (description: string, mode: string): string => `
apiVersion: sandbox.tlaic.io/v1alpha1
kind: AgentRuntimePackage
metadata: { key: tl-claw, version: 1.0.0, description: ${description} }
spec:
  image: { ref: registry.invalid/x@sha256:${'0'.repeat(64)} }
  storage:
    - { slot: home, class: persistent, mountPath: /home/node,
        owner: { uid: 1000, gid: 1000 }, mode: ${mode}, writer: workload, capacityMB: 1,
        atomicWriteRequired: true }
`;
    // yes stays a string (go-yaml v3 dropped YAML 1.1 booleans)
    const yesDoc = decodeAuthoringPackageManifest(manifest('yes', '448'));
    expect(yesDoc.manifest.metadata.description).toBe('yes');
    // leading-zero octal: 0777 → 511; decimal 448 stays 448
    const octalDoc = decodeAuthoringPackageManifest(manifest('x', '0777'));
    expect(octalDoc.canonicalJson).toContain('"mode":511');
    const decimalDoc = decodeAuthoringPackageManifest(manifest('x', '448'));
    expect(decimalDoc.canonicalJson).toContain('"mode":448');
    // 08 is not octal-parseable and resolves to a float like Go
    const floatDoc = decodeAuthoringPackageManifest(manifest('x', '08'));
    expect(floatDoc.canonicalJson).toContain('"mode":8');
    // implicit timestamps are forbidden
    try {
      decodeAuthoringPackageManifest(manifest('2020-01-01', '448'));
      expect.unreachable();
    } catch (error) {
      expect((error as PackageManifestIssueError).issueCode).toBe('PackageManifestMalformed');
    }
  });

  it('rejects aliases, merge keys and duplicate fields', () => {
    const withAlias = `${BASELINE_YAML}\nanchor-test: &a 1\nalias-test: *a\n`;
    try {
      decodeAuthoringPackageManifest(withAlias);
      expect.unreachable();
    } catch (error) {
      expect((error as PackageManifestIssueError).issueCode).toBe('PackageManifestAliasForbidden');
    }
    const duplicate =
      'apiVersion: sandbox.tlaic.io/v1alpha1\napiVersion: sandbox.tlaic.io/v1alpha1\n';
    try {
      decodeAuthoringPackageManifest(duplicate);
      expect.unreachable();
    } catch (error) {
      const issue = error as PackageManifestIssueError;
      expect(issue.issueCode).toBe('PackageManifestDuplicateField');
      expect(issue.issuePath).toBe('/apiVersion');
    }
    const mergeKey = 'metadata:\n  <<: { key: tl-claw }\n';
    try {
      decodeAuthoringPackageManifest(mergeKey);
      expect.unreachable();
    } catch (error) {
      expect((error as PackageManifestIssueError).issueCode).toBe('PackageManifestAliasForbidden');
    }
  });

  it('rejects unknown fields and malformed shapes as closed-contract issues', () => {
    const unknown = `${ADMISSIBLE_YAML}\nsurprise: true\n`;
    try {
      decodePackageManifest(unknown);
      expect.unreachable();
    } catch (error) {
      expect((error as PackageManifestIssueError).issueCode).toBe('PackageManifestUnknownField');
    }
    const wrongType = ADMISSIBLE_YAML.replace('containerPort: 14200', 'containerPort: "oops"');
    try {
      decodePackageManifest(wrongType);
      expect.unreachable();
    } catch (error) {
      expect((error as PackageManifestIssueError).issueCode).toBe('PackageManifestMalformed');
    }
  });

  it('enforces the admissibility gates with legacy codes and paths', () => {
    const expectIssue = (mutate: (source: string) => string, code: string, path: string): void => {
      try {
        decodePackageManifest(mutate(ADMISSIBLE_YAML));
        expect.unreachable();
      } catch (error) {
        const issue = error as PackageManifestIssueError;
        expect(issue.issueCode).toBe(code);
        expect(issue.issuePath).toBe(path);
      }
    };
    expectIssue(
      (source) => source.replace('preserveDataOnRollback: true', 'preserveDataOnRollback: false'),
      'PackageDataPreservationRequired',
      '/spec/lifecycle/preserveDataOnRollback'
    );
    expectIssue(
      (source) => source.replace('mode: 448', 'mode: 447'),
      'PackageUnsafeMode',
      '/spec/storage/0/mode'
    );
    expectIssue(
      (source) => source.replace('noNewPrivileges: true', 'noNewPrivileges: false'),
      'PackageValueInvalid',
      '/spec/security/noNewPrivileges'
    );
    expectIssue(
      (source) => source.replace('capabilityDrop: [ALL]', 'capabilityDrop: [SYS_ADMIN]'),
      'PackageValueInvalid',
      '/spec/security/capabilityDrop'
    );
    expectIssue(
      (source) => source.replace('atomicWrite: true', 'atomicWrite: false'),
      'PackageValueInvalid',
      '/spec/configuration/atomicWrite'
    );
  });
});

describe('generic runtime package compiler', () => {
  it('still compiles pinned containers for Docker and Kubernetes', () => {
    const compilation = compileRuntimePackage(ADMISSIBLE_YAML);
    expect(compilation.digest).toBe(decodeAuthoringPackageManifest(ADMISSIBLE_YAML).digest);
    expect(compilation.outputs).toHaveLength(2);
    expect(compilation.outputs[0]).toMatchObject({
      target: 'docker',
      valid: true,
      executable: true
    });
    expect(compilation.outputs[0]?.content).toContain('@sha256:' + 'a'.repeat(64));
    expect(compilation.outputs[1]).toMatchObject({
      target: 'kubernetes',
      valid: true,
      executable: false
    });
  });
});
