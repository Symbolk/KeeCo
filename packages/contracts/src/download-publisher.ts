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
    .max(512)
    .regex(/^\/downloads\/mobile\/android\/(?:[\w-][\w.+-]*\/)*[\w-][\w.+-]*\.apk$/)
    .optional(),
  iosTestFlightUrl: z
    .string()
    .max(128)
    .regex(/^https:\/\/testflight\.apple\.com\/join\/[a-zA-Z0-9]+$/)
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
