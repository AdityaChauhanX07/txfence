import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'

export const listen = (server: Server): Promise<string> => new Promise(resolve => {
  server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`))
})

export const close = (server: Server): void => {
  server.close()
  server.closeAllConnections()
}

// Stands between the agent and an endpoint. It answers some requests itself and can
// change the answers of the endpoint.
export async function withRpcProxy(
  target: string,
  answer: (request: { method: string }) => object | undefined,
  test: (url: string) => Promise<void>,
  change: (answer: string) => string = answer => answer,
): Promise<void> {
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', part => { body += part })
    req.on('end', () => {
      const request = JSON.parse(body) as { id: number; method: string }
      const own = answer(request)
      res.setHeader('content-type', 'application/json')
      if (own !== undefined) return void res.end(JSON.stringify({ jsonrpc: '2.0', id: request.id, ...own }))
      void fetch(target, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
        .then(r => r.text()).then(text => res.end(change(text)))
    })
  })
  try {
    await test(await listen(server))
  } finally {
    close(server)
  }
}
