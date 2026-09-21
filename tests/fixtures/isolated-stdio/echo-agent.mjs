// First-party stdio fixture: long-lived echo peer. Not an external Agent.
process.stdin.setEncoding('utf8');
let buffer = '';
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let newline = buffer.indexOf('\n');
  while (newline >= 0) {
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    newline = buffer.indexOf('\n');
    process.stdout.write(`echo:${line}\n`);
  }
});
process.stdin.on('end', () => process.exit(0));
