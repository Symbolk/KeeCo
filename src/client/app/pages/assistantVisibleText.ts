// Some chat-compatible providers put a leading reasoning block in content.
// This is a display projection only: keep the original response in storage
// and model history, including the reasoning needed for later tool turns.
export function assistantVisibleText(text: string, streaming = false): string {
  let remaining = text;
  while (true) {
    const start = remaining.trimStart();
    if (streaming && start && '<think>'.startsWith(start.toLowerCase())) return '';
    if (!/^<think>/iu.test(start)) return remaining;
    const end = start.toLowerCase().indexOf('</think>', 7);
    if (end < 0) return '';
    remaining = start.slice(end + 8).trimStart();
  }
}
