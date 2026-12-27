import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { describeError } from '../errors/describe.js'
import {
  digestOfApproval,
  isFormSignature,
  isRequestSignature,
  requireSecret,
  signDecision,
  signForm,
  SIGNATURE_HEADER,
} from './signature.js'
import type { SignedDecision } from './signature.js'
import type { ApprovalDecision, ApprovalRequest } from './types.js'

export type ApprovalServerOptions = {
  // Shared with the agent. At least 32 characters, from the environment.
  secret: string
  // Address people reach this server at, used in the review link.
  publicUrl: string
  // Tell a person that a request waits. Whoever has the link can decide, so send it
  // only to people who may approve, and never to the agent.
  onRequest: (event: { reviewUrl: string; request: ApprovalRequest }) => void | Promise<void>
}

type Entry = { request: ApprovalRequest; decision?: SignedDecision }

const MAX_BODY_BYTES = 256 * 1024

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)

const page = (title: string, body: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>` +
  '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">' +
  '<style>body{font:16px/1.5 system-ui,sans-serif;max-width:42rem;margin:2rem auto;padding:0 1rem}' +
  'dt{font-weight:600;margin-top:.75rem}dd{margin:0;overflow-wrap:anywhere}button{font:inherit;padding:.5rem 1.25rem;margin:1.5rem .5rem 0 0}</style>' +
  `</head><body><h1>${escapeHtml(title)}</h1>${body}</body></html>`

function reviewPage(request: ApprovalRequest, formSignature: string): string {
  const { transaction, spends, reasons, action } = request
  const rows: Array<[string, string]> = [
    ['Leaves the wallet', spends.map(s => `${s.amount} ${s.token}`).join(', ') || 'nothing'],
    ['Why you are asked', reasons.join('. ')],
    ['Action', action.kind === 'transfer' ? `Transfer to ${action.to}` : action.kind === 'swap' ? `Swap to ${action.to} through ${action.via}` : `Call ${action.method} with ${JSON.stringify(action.args)}`],
    ['Chain', transaction.chain],
    ['From', transaction.from],
    ['Sent to contract or address', transaction.to],
    ['Data', transaction.data],
    ['Hash of the above', request.digest],
    ['Decide before', request.expiresAt],
  ]
  return page(
    'Approve this transaction?',
    `<dl>${rows.map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`).join('')}</dl>` +
      `<form method="post"><input type="hidden" name="form" value="${formSignature}">` +
      '<button name="decision" value="approved">Approve</button><button name="decision" value="rejected">Reject</button></form>',
  )
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new Error('the request is too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

// A small approval server. Opening the review link only shows a page. The decision
// is sent by pressing a button, can be made once, and is signed for one transaction.
// Open requests are kept in memory. Serve it over HTTPS.
export function createApprovalServer(options: ApprovalServerOptions): Server {
  const secret = requireSecret(options.secret)
  const publicUrl = options.publicUrl.replace(/\/+$/, '')
  const entries = new Map<string, Entry>()

  const find = (token: string): Entry | undefined => {
    for (const [key, entry] of entries) {
      if (Date.parse(entry.request.expiresAt) <= Date.now()) entries.delete(key)
    }
    return entries.get(token)
  }

  const json = (res: ServerResponse, status: number, body: unknown): void => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body))
  }
  const html = (res: ServerResponse, status: number, body: string): void => {
    res.writeHead(status, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
    }).end(body)
  }

  async function receiveRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readBody(req)
    if (!isRequestSignature(secret, body, req.headers[SIGNATURE_HEADER])) return json(res, 401, { error: 'bad signature' })
    const request = JSON.parse(body) as ApprovalRequest
    if (request.digest !== digestOfApproval(request)) return json(res, 400, { error: 'the digest does not match the transaction' })
    if (!(Date.parse(request.expiresAt) > Date.now())) return json(res, 400, { error: 'expired' })
    if (find(request.token) !== undefined) return json(res, 409, { error: 'already received' })
    entries.set(request.token, { request })
    try {
      await options.onRequest({ reviewUrl: `${publicUrl}/review/${request.token}`, request })
    } catch (error) {
      entries.delete(request.token)
      throw error
    }
    json(res, 201, { received: true })
  }

  async function receiveDecision(req: IncomingMessage, res: ServerResponse, entry: Entry): Promise<void> {
    const form = new URLSearchParams(await readBody(req))
    const decision = form.get('decision')
    const { token, digest, expiresAt } = entry.request
    if (!isFormSignature(secret, token, form.get('form')) || (decision !== 'approved' && decision !== 'rejected')) {
      return html(res, 400, page('Not accepted', '<p>Open the review link again and use the buttons.</p>'))
    }
    if (find(token) === undefined) return html(res, 404, page('Too late', '<p>This request has expired.</p>'))
    if (entry.decision !== undefined) return html(res, 409, decidedPage(entry.decision.decision))
    entry.decision = signDecision(secret, { token, digest, decision: decision satisfies ApprovalDecision, expiresAt })
    html(res, 200, decidedPage(decision))
  }

  const decidedPage = (decision: ApprovalDecision): string =>
    page(decision === 'approved' ? 'Approved' : 'Rejected', '<p>The decision is recorded and cannot be changed.</p>')

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const [, route, token = ''] = new URL(req.url ?? '/', 'http://localhost').pathname.split('/')

    if (route === 'requests' && req.method === 'POST') return receiveRequest(req, res)

    if (route === 'decisions' && req.method === 'GET') {
      const entry = find(token)
      return entry === undefined ? json(res, 404, { decision: null }) : json(res, 200, entry.decision ?? { decision: null })
    }

    if (route === 'review') {
      const entry = find(token)
      if (entry === undefined) return html(res, 404, page('Nothing to decide', '<p>This request does not exist or has expired.</p>'))
      if (req.method === 'POST') return receiveDecision(req, res, entry)
      return html(res, 200, entry.decision === undefined ? reviewPage(entry.request, signForm(secret, token)) : decidedPage(entry.decision.decision))
    }

    json(res, 404, { error: 'not found' })
  }

  return createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      console.error(`[txfence] approval server: ${describeError(error)}`)
      if (!res.headersSent) json(res, 500, { error: 'the request could not be handled' })
    })
  })
}
