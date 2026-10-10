/** Read-only public files explicitly declared by the plugin's distribution. */
export interface PluginDocumentationFile {
  path: string;
  title: string;
  content: string;
  digest: string;
}
