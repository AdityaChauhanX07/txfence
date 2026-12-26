import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import type { TxfenceConfig } from './config.js'
import { registerTools } from './tools.js'
import { packageVersion } from './version.js'

export function createServer(config: TxfenceConfig): McpServer {
  const server = new McpServer({ name: 'txfence', version: packageVersion })
  registerTools(server, config)
  return server
}

// Talks over standard input and output, so everything else is written to stderr.
export async function startServer(config: TxfenceConfig): Promise<void> {
  const server = createServer(config)
  await server.connect(new StdioServerTransport())
  console.error(`txfence MCP server running${config.signer === undefined ? ' without a wallet, so it cannot simulate or send' : ''}`)
}
