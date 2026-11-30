import Fs from 'node:fs'
import Http from 'node:http'
import Path from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = Path.resolve(Path.dirname(fileURLToPath(import.meta.url)), '../..')

export const fixture = (name) => Path.join(root, 'tests/fixtures', name)

export const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms) })

export const once = (target, type) => new Promise((resolve) => {
	target.addEventListener(type, resolve, { once: true })
})

export const frameNumber = (frame) => frame.format === 'rgba'
	? Math.round(frame.planes[0][0] * 219 / 2550)
	: Math.round((frame.planes[0][0] - 16) / 10)

export const picture = (video) => video.captureStream().getVideoTracks()[0].currentFrame

export const recordEvents = (element, types) => {
	const events = []
	for (const type of types) {
		element.addEventListener(type, () => { events.push(type) })
	}
	return events
}

export const startServer = async ({ ranges = true, delay = 0, chunk = 4096 } = {}) => {
	const requests = []
	const server = Http.createServer(async (request, response) => {
		const name = decodeURIComponent(request.url.slice(1))
		let bytes
		try {
			bytes = Fs.readFileSync(fixture(name))
		}
		catch {
			response.writeHead(404)
			response.end()
			return
		}
		const header = request.headers.range
		requests.push(header ?? null)
		let start = 0
		if (ranges && header) {
			start = Number(header.match(/bytes=(?<start>\d+)-/u).groups.start)
			response.writeHead(206, {
				'Content-Range': `bytes ${start}-${bytes.length - 1}/${bytes.length}`,
				'Content-Length': bytes.length - start,
			})
		}
		else {
			response.writeHead(200, { 'Content-Length': bytes.length })
		}
		for (let offset = start; offset < bytes.length && !response.destroyed; offset += chunk) {
			response.write(bytes.subarray(offset, offset + chunk))
			if (delay) { await sleep(delay) }
		}
		response.end()
	})
	await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve) })
	const { port } = server.address()
	return {
		url: (name) => `http://127.0.0.1:${port}/${name}`,
		requests,
		close: () => new Promise((resolve) => {
			server.closeAllConnections()
			server.close(resolve)
		}),
	}
}
