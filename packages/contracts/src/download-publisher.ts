import { z } from 'zod';

/** A publisher is selected by the operator. Only canonical HTTPS origins are accepted. */
export const downloadPublisherSchema = z.strictObject({
  origin: z.string().refine((value) => {
    try {
      const url = new URL(value);
      return (
        url.protocol === 'https:' &&
        value === url.origin &&
        /^(?:[a-z0-9.-]+|\[[0-9a-f:]+\])$/.test(url.hostname)
      );
    } catch {
      return false;
    }
  }, 'Expected a canonical HTTPS origin without a path, credentials, query or fragment'),
  channel: z.enum(['stable', 'beta']),
  androidApkPath: z
    .string()
    .regex(
      /^\/downloads\/mobile\/android\/(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*\.apk$/
    )
    .optional(),
  iosTestFlightUrl: z
    .string()
    .regex(/^https:\/\/testflight\.apple\.com\/join\/[A-Za-z0-9]{8}$/)
    .optional(),
  mobilePlatforms: z
    .array(z.enum(['android', 'ios']))
    .max(2)
    .refine((values) => new Set(values).size === values.length)
    .default([])
});

export type DownloadPublisher = z.infer<typeof downloadPublisherSchema>;

export function desktopDownloadRoot(publisher: DownloadPublisher): string {
  return publisher.origin + '/downloads/desktop/';
}

export function desktopCatalogUrl(publisher: DownloadPublisher): string {
  return desktopDownloadRoot(publisher) + 'channels/' + publisher.channel + '/downloads.json';
}

export const downloadPublisherPath = '/api/public/v1/download-publisher';
