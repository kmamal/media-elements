import T from '@kmamal/testing'
import V8 from 'node:v8'
import Vm from 'node:vm'
import E from '../src/index.js'
import { fixture, sleep, once, startServer } from './helpers/common.mjs'

V8.setFlagsFromString('--expose-gc')
const gc = Vm.runInNewContext('gc')

const collect = async (done) => {
	for (let i = 0; i < 100 && !done(); i++) {
		gc()
		await sleep(10)
	}
}

const tracker = () => {
	const collected = new Set()
	const registry = new FinalizationRegistry((key) => { collected.add(key) })
	const track = (value, key) => {
		registry.register(value, key)
		return value
	}
	return { collected, track }
}

const grayVideo = (options = {}) => new E.Video({ videoOutput: { format: 'gray' }, ...options })

const loadVideo = async (track, src) => {
	const video = track(grayVideo(), 'element')
	video.src = src
	await once(video, 'canplaythrough')
	const { _file: file, _reader: reader, _loader: loader } = video
	return { file, reader, loader }
}

T.test("a dropped video element releases its file", async (t) => {
	t.timeout(10e3)
	const { collected, track } = tracker()
	const { file, reader } = await loadVideo(track, fixture('vp9.webm'))
	t.ok(!file.closed && !reader.closed)
	await collect(() => collected.has('element'))
	t.ok(collected.has('element'))
	t.ok(file.closed)
	t.ok(reader.closed)
})

T.test("a dropped element releases its network loader", async (t) => {
	t.timeout(20e3)
	const server = await startServer({ delay: 5, chunk: 1024 })
	try {
		const { collected, track } = tracker()
		const { file, loader } = await loadVideo(track, server.url('vp9.mp4'))
		t.ok(!file.closed && !loader.source.closed)
		await collect(() => collected.has('element'))
		t.ok(collected.has('element'))
		t.ok(file.closed)
		t.ok(loader.source.closed)
	}
	finally { await server.close() }
})

T.test("a dropped audio element releases its file after handing out its sound", async (t) => {
	t.timeout(10e3)
	const { collected, track } = tracker()
	const create = async () => {
		const audio = track(new E.Audio(fixture('sine.wav')), 'element')
		await once(audio, 'canplaythrough')
		const { feed } = audio.captureAudio()
		return { file: audio._file, feed }
	}
	const { file, feed } = await create()
	t.ok(!file.closed)
	await collect(() => collected.has('element'))
	t.ok(collected.has('element'))
	t.ok(file.closed)
	t.throws(() => { E.decoders.createAudioFeedReader(feed, { sampleRate: 48000 }) })
})

T.test("a playing element is kept until it pauses", async (t) => {
	t.timeout(10e3)
	const { collected, track } = tracker()
	const start = async () => {
		const video = track(grayVideo(), 'element')
		video.src = fixture('vp9.webm')
		await video.play()
		return { ref: new WeakRef(video), file: video._file }
	}
	const { ref, file } = await start()
	await collect(() => false)
	t.ok(!collected.has('element'))
	t.ok(!file.closed)
	ref.deref().pause()
	await collect(() => collected.has('element'))
	t.ok(collected.has('element'))
	t.ok(file.closed)
})

T.test("an element that loads again releases only its new file", async (t) => {
	t.timeout(10e3)
	const { collected, track } = tracker()
	const create = async () => {
		const video = track(grayVideo(), 'element')
		video.src = fixture('vp9.webm')
		await once(video, 'canplaythrough')
		const first = video._file
		let closes = 0
		first.on('close', () => { closes += 1 })
		video.src = fixture('h264.mp4')
		await once(video, 'canplaythrough')
		return { first, second: video._file, closes: () => closes }
	}
	const { first, second, closes } = await create()
	t.ok(first.closed && !second.closed)
	await collect(() => collected.has('element'))
	t.ok(collected.has('element'))
	t.ok(second.closed)
	t.equal(closes(), 1)
})
