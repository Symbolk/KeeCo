import { APP_INSTRUCTION_MAX_BYTES, appPackagePathSchema } from '@keeco/contracts';
import { sha256BytesHex } from '@keeco/contracts/sha256';
import { parseAgentSkill } from '@keeco/imports/agent-skill';
import {
  ApplicationError,
  decodeAppPackageUpload,
  parseAppPackage,
  type ApplicationComponentDriver,
  type ApplicationService
} from '@keeco/app-store';
import type { BoundApplicationInstruction } from '@keeco/agent-runtime';
import type { ApplicationCapabilitySource } from './application-session-authority.js';

/** Read-only instructions are owned by the immutable application package.
 * Scripts are retained as package assets, never evaluated during preparation. */
export class ApplicationSkills {
  constructor(private readonly applications: ApplicationService) {}

  readonly driver: ApplicationComponentDriver = {
    prepare: async ({ component, files, signal }) => {
      if (component.driver !== 'skill') throw new ApplicationError('app_invalid');
      const bytes = files.find((file) => file.path === component.entry)?.bytes;
      if (!bytes) throw new ApplicationError('app_invalid');
      const skill = parseAgentSkill(bytes, component.entry.split('/').at(-2)!, component.entry);
      let closed = false;
      const verify = async () => {
        signal.throwIfAborted();
        if (closed) throw new ApplicationError('app_unavailable');
      };
      await verify();
      return {
        exports: [
          {
            name: 'instruction',
            kind: 'instruction',
            title: skill.name,
            description: String(skill.metadata['description']),
            availability: { state: 'available' }
          }
        ],
        verify,
        dispose: async () => {
          closed = true;
        }
      };
    }
  };

  async load(source: ApplicationCapabilitySource) {
    const component = source.version.definition.components.find(
      (entry) => entry.key === source.binding.componentKey
    );
    if (
      component?.driver !== 'skill' ||
      source.capability.kind !== 'instruction' ||
      source.binding.exportName !== 'instruction'
    )
      throw new ApplicationError('app_invalid');
    const files = decodeAppPackageUpload(
      await this.applications.readVersionPackage(
        source.installation.owner,
        source.installation.appId,
        source.version.id
      )
    );
    if (parseAppPackage(files).artifactDigest !== source.version.artifactDigest)
      throw new ApplicationError('app_invalid');
    const bytes = files.find((file) => file.path === component.entry)?.bytes;
    if (!bytes || bytes.byteLength > APP_INSTRUCTION_MAX_BYTES)
      throw new ApplicationError('app_invalid');
    const skill = parseAgentSkill(bytes, component.entry.split('/').at(-2)!, component.entry);
    const pin: BoundApplicationInstruction = {
      application: {
        kind: 'invocation',
        installationId: source.installation.id,
        versionId: source.version.id,
        componentKey: component.key,
        controlRevision: source.installation.controlRevision,
        revisionId: source.revision.id,
        capabilityId: source.capability.id
      },
      artifactDigest: source.version.artifactDigest,
      entry: component.entry,
      entryDigest: skill.digest
    };
    return { pin, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
  }
  async reference(source: ApplicationCapabilitySource, path: string) {
    const { pin } = await this.load(source);
    appPackagePathSchema.parse(path);
    if (!/^(references|assets|scripts)\//.test(path)) throw new ApplicationError('app_forbidden');
    const root = pin.entry.slice(0, pin.entry.lastIndexOf('/') + 1);
    const files = decodeAppPackageUpload(
      await this.applications.readVersionPackage(
        source.installation.owner,
        source.installation.appId,
        source.version.id
      )
    );
    if (parseAppPackage(files).artifactDigest !== pin.artifactDigest)
      throw new ApplicationError('app_invalid');
    const file = files.find((entry) => entry.path === root + path);
    if (!file || file.bytes.length > APP_INSTRUCTION_MAX_BYTES)
      throw new ApplicationError('app_not_found');
    return {
      path,
      text: new TextDecoder('utf-8', { fatal: true }).decode(file.bytes),
      contentDigest: `sha256:${sha256BytesHex(file.bytes)}`,
      manifestDigest: pin.artifactDigest
    };
  }
}
