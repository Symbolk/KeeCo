import { z } from 'zod';
import { appEntityIdSchema, appKeySchema, appOwnerSchema } from './app-definition.js';

/** Standard App MCP configuration. Parsing does not connect or authorize tools. */
export const applicationMcpEndpointSchema = z
  .url()
  .max(4096)
  .refine((value) => {
    const url = new URL(value);
    return (
      ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && !url.hash
    );
  });
export const applicationMcpTransportSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('http'),
    url: applicationMcpEndpointSchema,
    addresses: z
      .array(z.union([z.ipv4(), z.ipv6()]))
      .min(1)
      .max(64),
    allowPrivateNetwork: z.boolean()
  }),
  z.strictObject({
    kind: z.literal('stdio'),
    executableId: appKeySchema,
    isolationProfile: appKeySchema
  })
]);
const secretMap = z
  .record(z.string().min(1).max(256), z.string().max(16384))
  .refine((value) => Object.keys(value).length <= 64);
export const applicationMcpConfigurationSchema = z.strictObject({
  expectedInstallationRevision: z.number().int().positive(),
  expectedRevision: z.number().int().positive().nullable(),
  transport: applicationMcpTransportSchema,
  profile: z.enum(['2026-07-28', '2025-11-25']),
  tools: z
    .array(z.string().min(1).max(512))
    .max(256)
    .refine((value) => new Set(value).size === value.length),
  credentials: secretMap
});
export type ApplicationMcpConfiguration = z.infer<typeof applicationMcpConfigurationSchema>;
export const applicationMcpApprovalViewSchema = z.strictObject({
  id: appEntityIdSchema,
  owner: appOwnerSchema,
  installationId: appEntityIdSchema,
  versionId: appEntityIdSchema,
  componentKey: appKeySchema,
  connectionKey: appKeySchema,
  artifactDigest: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  subject: z.strictObject({
    tenantId: z.string().min(1),
    workspaceId: z.string().min(1),
    subjectId: z.string().min(1),
    subjectKind: z.enum(['user', 'service'])
  }),
  revision: z.number().int().positive(),
  status: z.enum(['approved', 'revoked']),
  transport: applicationMcpTransportSchema,
  profile: z.enum(['2026-07-28', '2025-11-25']),
  tools: z.array(z.string().min(1).max(512)).max(256),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime()
});
export type ApplicationMcpApprovalView = z.infer<typeof applicationMcpApprovalViewSchema>;

export const applicationMcpInspectionSchema = z.strictObject({
  url: applicationMcpEndpointSchema,
  addresses: z
    .array(z.union([z.ipv4(), z.ipv6()]))
    .min(1)
    .max(64),
  privateNetwork: z.boolean()
});
export type ApplicationMcpInspection = z.infer<typeof applicationMcpInspectionSchema>;
export const applicationMcpOptionsSchema = z.strictObject({
  programs: z
    .array(z.strictObject({ executableId: appKeySchema, isolationProfile: appKeySchema }))
    .max(256)
});
export type ApplicationMcpOptions = z.infer<typeof applicationMcpOptionsSchema>;
