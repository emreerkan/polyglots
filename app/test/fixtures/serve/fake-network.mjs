// The network of a run that a test starts as a process of its own, where no
// function can be handed in: loaded before the command line by NODE_OPTIONS
// (test/serve/fake-network.ts), it takes the place of fetch. It answers the
// addresses of FAKE_NETWORK, a JSON file of { address: { status, body } }, and
// a local model at /api/chat. Every other address is a 404, so nothing ever
// leaves this computer. What was asked is written beside the file.
import { appendFileSync, readFileSync } from 'node:fs'

const file = process.env.FAKE_NETWORK

const chat = (body) => {
  const { messages } = JSON.parse(body)
  const { items } = JSON.parse(messages.at(-1).content)
  const drafts = { items: items.map((item) => ({ id: item.id, drafts: [item.msgid, item.msgidPlural ?? item.msgid].map((text) => `[draft] ${text}`) })) }
  return `${JSON.stringify({ message: { content: JSON.stringify(drafts) }, done: true })}\n`
}

if (file) {
  globalThis.fetch = async (input, init = {}) => {
    const address = String(input?.url ?? input)
    appendFileSync(`${file}.asked`, `${address}\n`)
    if (new URL(address).pathname === '/api/chat') return new Response(chat(init.body))
    const { status = 404, body = 'Not found' } = JSON.parse(readFileSync(file, 'utf8'))[address] ?? {}
    return new Response(body, { status })
  }
}
