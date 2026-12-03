export function nativeToolResultJson(content) {
  const text =
    typeof content === 'string' ? content : content.map((item) => item.text ?? '').join('');
  return text.replace(/Receipt callId: "(?:[^"\\]|\\.)*"$/, '');
}
