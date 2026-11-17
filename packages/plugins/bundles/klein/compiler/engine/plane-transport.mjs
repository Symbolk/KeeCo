// The workflow uses the same Runtime dispatcher as upstream MCP, on its admitted in-process port.
export async function withMcp(port, work) {
  return work({ callTool: ({ name, arguments: args }) => port.call(name, args) });
}
export function unwrap(value) {
  return value;
}
