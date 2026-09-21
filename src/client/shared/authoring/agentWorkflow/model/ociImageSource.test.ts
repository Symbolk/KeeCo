import { describe, expect, it } from 'vitest';
import {
  isLocalDockerDigestReference,
  isOciImageSourceKind,
  isRegistryOciImageSource,
  OCI_IMAGE_SOURCES,
  ociImageAcquisition,
  ociImageSourceOption,
  parseOciImageInputReference,
  restoreOciImageSourceKind,
  shouldInspectImageFromLocalDaemon
} from './ociImageSource';

describe('ociImageSource', () => {
  it('exposes the four OCI Studio image sources', () => {
    expect(OCI_IMAGE_SOURCES.map((entry) => entry.kind)).toEqual([
      'public_registry',
      'private_registry',
      'docker_archive',
      'local_image'
    ]);
  });

  it('makes every platform-backed source selectable', () => {
    expect(ociImageSourceOption('public_registry').available).toBe(true);
    expect(ociImageSourceOption('private_registry').available).toBe(true);
    expect(ociImageSourceOption('docker_archive').available).toBe(true);
    expect(ociImageSourceOption('local_image').available).toBe(true);
  });

  it('validates persisted source selectors without accepting arbitrary values', () => {
    expect(isOciImageSourceKind('local_image')).toBe(true);
    expect(isOciImageSourceKind('registry')).toBe(false);
    expect(isOciImageSourceKind(null)).toBe(false);
  });

  it('classifies registry sources for shared address/tag fields', () => {
    expect(isRegistryOciImageSource('public_registry')).toBe(true);
    expect(isRegistryOciImageSource('private_registry')).toBe(true);
    expect(isRegistryOciImageSource('docker_archive')).toBe(false);
    expect(isRegistryOciImageSource('local_image')).toBe(false);
  });

  it('preserves acquisition identity instead of inferring trust from the resolved reference', () => {
    expect(ociImageAcquisition('public_registry')).toBe('registry');
    expect(ociImageAcquisition('private_registry')).toBe('registry');
    expect(ociImageAcquisition('local_image')).toBe('local-daemon');
    expect(ociImageAcquisition('docker_archive')).toBe('docker-archive');
  });

  it('distinguishes local digest identities from registry-qualified references', () => {
    const digest = 'a'.repeat(64);
    expect(isLocalDockerDigestReference(`openclaw@sha256:${digest}`)).toBe(true);
    expect(isLocalDockerDigestReference(`team/openclaw@sha256:${digest}`)).toBe(true);
    expect(
      isLocalDockerDigestReference(`registry.example.com/team/openclaw@sha256:${digest}`)
    ).toBe(false);
    expect(isLocalDockerDigestReference(`localhost:5000/openclaw@sha256:${digest}`)).toBe(false);
    expect(isLocalDockerDigestReference('openclaw:latest')).toBe(false);
  });

  it('never routes persisted local image identities through registry resolution', () => {
    const digest = 'a'.repeat(64);
    const localReference = `openclaw@sha256:${digest}`;
    const registryReference = `registry.example.com/team/openclaw@sha256:${digest}`;

    expect(shouldInspectImageFromLocalDaemon('local_image', localReference)).toBe(true);
    expect(shouldInspectImageFromLocalDaemon('docker_archive', localReference)).toBe(true);
    expect(shouldInspectImageFromLocalDaemon('public_registry', localReference)).toBe(true);
    expect(shouldInspectImageFromLocalDaemon('public_registry', registryReference)).toBe(false);
    expect(shouldInspectImageFromLocalDaemon('private_registry', registryReference)).toBe(false);
  });

  it('restores editable repository and tag fields from the saved input identity', () => {
    expect(parseOciImageInputReference('registry.example.com:5000/team/agent:v2')).toEqual({
      repository: 'registry.example.com:5000/team/agent',
      version: 'v2'
    });
    expect(parseOciImageInputReference('registry.example.com:5000/team/agent')).toEqual({
      repository: 'registry.example.com:5000/team/agent',
      version: ''
    });
    expect(parseOciImageInputReference(`team/agent@sha256:${'a'.repeat(64)}`)).toEqual({
      repository: 'team/agent',
      version: ''
    });
  });

  it('restores all persisted acquisition modes without upgrading source trust', () => {
    const digest = 'a'.repeat(64);
    const localReference = `openclaw@sha256:${digest}`;
    const registryReference = `registry.example.com/team/openclaw@sha256:${digest}`;

    expect(restoreOciImageSourceKind('local-daemon', undefined, undefined, localReference)).toBe(
      'local_image'
    );
    expect(restoreOciImageSourceKind('docker-archive', undefined, undefined, localReference)).toBe(
      'docker_archive'
    );
    expect(restoreOciImageSourceKind('registry', true, undefined, registryReference)).toBe(
      'private_registry'
    );
    expect(restoreOciImageSourceKind('registry', false, undefined, registryReference)).toBe(
      'public_registry'
    );
    expect(restoreOciImageSourceKind(undefined, undefined, undefined, localReference)).toBe(
      'local_image'
    );
  });

  it('lets an explicit in-page source selection override persisted recovery', () => {
    const digest = 'a'.repeat(64);
    expect(
      restoreOciImageSourceKind(
        'local-daemon',
        false,
        'private_registry',
        `openclaw@sha256:${digest}`
      )
    ).toBe('private_registry');
  });
});
