import T from '@kmamal/testing'
import Fs from 'node:fs'
import E from '../src/index.js'
import { NetworkLoader } from '../src/loader.js'
import { once, frameNumber, picture, startServer, fixture, sleep, recordEvents } from './helpers/common.mjs'

T.test("ranged requests", async (t) => {
	t.timeout(20e3)
	const server = await startServer()
	try {
		const video = new E.Video()
		video.src = server.url('big-tail.mp4')
		await once(video, 'canplay')
		t.equal(video.duration, 3)
		t.equal(server.requests[0], 'bytes=0-')
		t.ok(server.requests.includes('bytes=478723-'), { requests: server.requests })
		t.equal(video.seekable.end(0), 3)
		video.currentTime = 2.45
		await once(video, 'seeked')
		t.ok(Math.abs(picture(video).timestamp - 2.4) < 1e-6)
		video.src = ''
	}
	finally { await server.close() }
})

T.test("sequential download", async (t) => {
	t.timeout(20e3)
	const server = await startServer({ ranges: false })
	try {
		const video = new E.Video()
		video.src = server.url('vp9.webm')
		await once(video, 'canplay')
		t.equal(video.duration, 2)
		video.currentTime = 1.5
		await once(video, 'seeked')
		t.equal(frameNumber(picture(video)), 15)
		video.src = ''

		const tail = new E.Video()
		tail.src = server.url('big-tail.mp4')
		await once(tail, 'loadedmetadata')
		t.equal(tail.duration, 3)
		t.ok(server.requests.length === 2, { requests: server.requests })
		tail.src = ''
	}
	finally { await server.close() }
})

T.test("slow download plays through", async (t) => {
	t.timeout(20e3)
	const server = await startServer({ delay: 5, chunk: 1024 })
	try {
		const video = new E.Video()
		video.src = server.url('vp9.mp4')
		await video.play()
		await once(video, 'ended')
		t.equal(video.currentTime, 2)
		t.equal(video.networkState, video.NETWORK_IDLE)
		video.src = ''
	}
	finally { await server.close() }
})

T.test("a slow download can play but not play through", async (t) => {
	t.timeout(20e3)
	const server = await startServer({ delay: 100, chunk: 256 })
	try {
		const audio = new E.Audio()
		const events = recordEvents(audio, [ 'canplay', 'canplaythrough', 'suspend' ])
		audio.src = server.url('short-audio.webm')
		await once(audio, 'canplay')
		t.equal(audio.readyState, audio.HAVE_FUTURE_DATA)
		await once(audio, 'canplaythrough')
		t.equal(audio.readyState, audio.HAVE_ENOUGH_DATA)
		t.equal(audio.networkState, audio.NETWORK_LOADING)
		t.equal(events, [ 'canplay', 'canplaythrough' ])
		audio.src = ''
	}
	finally { await server.close() }
})

T.test("the loader reports the buffered part of a download", async (t) => {
	const bytes = Fs.readFileSync(fixture('sine.wav'))
	const half = bytes.length >> 1
	const fetch = () => Promise.resolve(new Response(new ReadableStream({
		start (controller) { controller.enqueue(bytes.subarray(0, half)) },
	}), { headers: { 'Content-Length': String(bytes.length) } }))
	const loader = new NetworkLoader('http://example.invalid/sine.wav', fetch, {})
	await loader.start()
	await sleep(20)
	t.equal(loader.bufferedFraction(), [ [ 0, half / bytes.length ] ])
	loader.close()
})

T.test("a download that stops sending data stalls", async (t) => {
	t.timeout(20e3)
	const bytes = Fs.readFileSync(fixture('vp9.webm'))
	const half = bytes.length >> 1
	const fetch = () => Promise.resolve(new Response(new ReadableStream({
		start (controller) { controller.enqueue(bytes.subarray(0, half)) },
	}), { headers: { 'Content-Length': String(bytes.length) } }))
	const video = new E.Video({ fetch })
	const events = []
	for (const type of [ 'progress', 'suspend', 'stalled' ]) {
		video.addEventListener(type, () => { events.push(type) })
	}
	video.src = 'http://example.invalid/vp9.webm'
	const start = performance.now()
	await once(video, 'stalled')
	const elapsed = performance.now() - start
	t.ok(elapsed > 2.5e3 && elapsed < 4.5e3, { elapsed })
	t.equal(video.networkState, video.NETWORK_LOADING)
	await sleep(3.5e3)
	t.equal(events.filter((type) => type === 'stalled').length, 1)
	video.src = ''
})

T.test("custom fetch without ranges", async (t) => {
	t.timeout(20e3)
	const server = await startServer()
	try {
		const fetch = (url) => globalThis.fetch(url)
		const video = new E.Video({ fetch })
		video.src = server.url('vp9.webm')
		await once(video, 'canplay')
		t.equal(server.requests[0], null)
		t.equal(video.duration, 2)
		video.src = ''
	}
	finally { await server.close() }
})

T.test("network errors", async (t) => {
	t.timeout(20e3)
	const server = await startServer()
	try {
		const video = new E.Video()
		video.src = server.url('missing.webm')
		await once(video, 'error')
		t.equal(video.error.code, E.MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED)
	}
	finally { await server.close() }
})
