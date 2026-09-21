import { describe, expect, it } from 'vitest';
import {
  composeImageRef,
  isValidImmutableImageRef,
  parseImageRef,
  validateImageDigest
} from './sandboxManifestImage';

describe('sandboxManifestImage', () => {
  it('parses and composes immutable references', () => {
    const digest = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const ref = composeImageRef('registry.example.com/sandbox/generic-http', digest);
    expect(ref).toBe(`registry.example.com/sandbox/generic-http@sha256:${digest}`);
    expect(parseImageRef(ref)).toEqual({
      repository: 'registry.example.com/sandbox/generic-http',
      digest
    });
    expect(isValidImmutableImageRef(ref)).toBe(true);
    expect(validateImageDigest('0'.repeat(64))).toBeTruthy();
  });
});
