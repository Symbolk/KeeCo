/** Immutable display facts from the plugin host's current publication, never a plugin-supplied URL. */
export interface PluginDeliveryAttachment {
  artifactId: string;
  mediaType: string;
  fileName: string;
  sizeBytes: number;
  posterId?: string;
}
