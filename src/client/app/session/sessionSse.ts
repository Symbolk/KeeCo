/** Incremental SSE framing, including delimiters split across network reads. */
export function sessionSseParser(onData: (data: string) => void) {
  let buffer = '';
  return (chunk: string) => {
    buffer = (buffer + chunk).replace(/\r\n/g, '\n');
    for (;;) {
      const boundary = buffer.indexOf('\n\n');
      if (boundary < 0) return;
      const frame = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      let event = 'message';
      const data: string[] = [];
      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
      if (event === 'session' && data.length) onData(data.join('\n'));
    }
  };
}
