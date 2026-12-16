import T from '@kmamal/testing'
import { Worker } from 'node:worker_threads'
import E from '../src/index.js'
import M from '@kmamal/media-decoders'
import { root, fixture, sleep, once, frameNumber, picture } from './helpers/common.mjs'

const OPTIONS = { format: 'gray', width: 64, height: 48 }

const play = async (player, seconds) => {
	const channels = [ new Float32Array(4800) ]
	for (let frames = 0; frames < seconds * 48000;) {
		await player.wait(4800)
		frames += player.readInto(channels)
		await sleep(0)
	}
}

const sample = async (sampler, player, feed) => {
	for (let attempt = 0; attempt < 20; attempt++) {
		const position = M.getAudioPosition(feed)
		await sampler.wait(position)
		const { frame } = sampler.at(position)
		if (frame !== null && frame.segment === position.segment) {
			return { frame, expected: Math.floor(position.time * 10) }
		}
		await play(player, 0.1)
	}
	return { frame: null, expected: null }
}

T.test("only video elements capture a video track", (t) => {
	t.equal(new E.Audio().captureStream().getVideoTracks().length, 0)
	const stream = new E.Video().captureStream()
	const [ track ] = stream.getVideoTracks()
	t.equal(track.kind, 'video')
	t.ok(track.feed instanceof SharedArrayBuffer)
	t.equal(track.control, null)
	t.equal(stream.getAudioTracks().length, 1)
	t.throws(() => E.createVideoFeedSampler(track, { format: 'bgr', width: 64, height: 48 }))
	t.throws(() => E.createVideoFeedSampler(track, { format: 'gray' }))
	t.throws(() => E.createVideoFeedSampler(E.MediaStreamTrack._create({ kind: 'video' }), OPTIONS))
})

T.test("a feed sampler reads the picture while the element shows it too", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	video.src = fixture('vp9.webm')
	const stream = video.captureStream()
	const [ audioTrack ] = stream.getAudioTracks()
	const [ videoTrack ] = stream.getVideoTracks()
	await once(video, 'canplaythrough')
	t.equal(frameNumber(picture(video)), 0)

	const sampler = E.createVideoFeedSampler(videoTrack, OPTIONS)
	const player = E.createAudioFeedPlayer(audioTrack, { sampleRate: 48000 })
	await video.play()
	await play(player, 0.5)
	const first = await sample(sampler, player, audioTrack.feed)
	t.equal(first.frame.width, 64)
	t.ok(Math.abs(frameNumber(first.frame) - first.expected) <= 1, `${frameNumber(first.frame)} ${first.expected}`)
	t.ok(Math.abs(frameNumber(picture(video)) - first.expected) <= 1, `${frameNumber(picture(video))} ${first.expected}`)

	video.currentTime = 1.5
	await once(video, 'seeked')
	await play(player, 0.1)
	const { frame } = await sample(sampler, player, audioTrack.feed)
	t.ok(frameNumber(frame) >= 15, frameNumber(frame))
	t.ok(frameNumber(picture(video)) >= 15, frameNumber(picture(video)))

	sampler.close()
	t.ok(sampler.closed)
	t.throws(() => sampler.at({ time: 0 }))
	await sleep(20)
	await play(player, 0.1)
	t.ok(picture(video) !== null)
	t.ok(Math.abs(frameNumber(picture(video)) - Math.floor(video.currentTime * 10)) <= 1)

	player.close()
	video.src = ''
})

T.test("two feed samplers read one element at once", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	video.src = fixture('vp9.webm')
	const stream = video.captureStream()
	const [ audioTrack ] = stream.getAudioTracks()
	const [ videoTrack ] = stream.getVideoTracks()
	await once(video, 'canplaythrough')
	const gray = E.createVideoFeedSampler(videoTrack, OPTIONS)
	const yuv = E.createVideoFeedSampler(videoTrack, { format: 'yuv420p', width: 32, height: 16 })
	const player = E.createAudioFeedPlayer(audioTrack, { sampleRate: 48000 })
	await video.play()
	await play(player, 0.5)
	const position = M.getAudioPosition(audioTrack.feed)
	await Promise.all([ gray.wait(position), yuv.wait(position) ])
	const { frame } = gray.at(position)
	const other = yuv.at(position).frame
	t.equal(frame.segment, position.segment)
	t.equal(other.width, 32)
	t.equal(other.format, 'yuv420p')
	t.equal(frameNumber(other), frameNumber(frame))
	t.ok(Math.abs(frameNumber(frame) - Math.floor(position.time * 10)) <= 1, `${frameNumber(frame)} ${position.time}`)

	gray.close()
	await play(player, 0.3)
	const later = await sample(yuv, player, audioTrack.feed)
	t.ok(Math.abs(frameNumber(later.frame) - later.expected) <= 1, `${frameNumber(later.frame)} ${later.expected}`)
	yuv.close()
	player.close()
	video.src = ''
})

T.test("a feed sampler gives black frames for a disabled track and none for an ended one", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	video.src = fixture('vp9.webm')
	const stream = video.captureStream()
	const [ audioTrack ] = stream.getAudioTracks()
	const [ videoTrack ] = stream.getVideoTracks()
	await once(video, 'canplaythrough')
	const gray = E.createVideoFeedSampler(videoTrack, OPTIONS)
	const player = E.createAudioFeedPlayer(audioTrack, { sampleRate: 48000 })
	await video.play()
	await play(player, 0.5)
	const { frame } = await sample(gray, player, audioTrack.feed)
	video.pause()
	const position = M.getAudioPosition(audioTrack.feed)
	const yuv = E.createVideoFeedSampler(videoTrack, { format: 'yuv420p', width: 32, height: 16 })
	const raw = E.createVideoFeedSampler({ feed: videoTrack.feed }, OPTIONS)
	await Promise.all([ gray.wait(position), yuv.wait(position), raw.wait(position) ])
	const shown = gray.at(position).frame
	const luma = shown.fullRange ? 0 : 16
	t.ok(frame.data.some((value) => value !== luma))

	videoTrack.enabled = false
	const black = gray.at(position).frame
	t.equal(black.timestamp, shown.timestamp)
	t.ok(black.data.every((value) => value === luma))
	t.equal(gray.at(position).frame, black)
	const planes = yuv.at(position).frame.planes
	t.ok(planes[0].every((value) => value === luma))
	t.ok(planes[1].every((value) => value === 128) && planes[2].every((value) => value === 128))
	t.equal(raw.at(position).frame, shown)

	videoTrack.enabled = true
	t.equal(gray.at(position).frame, shown)

	videoTrack.stop()
	t.equal(gray.at(position), { frame: null, ended: true })
	t.ok(gray.ended)
	await gray.wait(position)
	t.equal(raw.at(position).frame, shown)

	gray.close()
	yuv.close()
	raw.close()
	player.close()
	video.src = ''
})

T.test("a feed sampler follows the element across sources", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	const stream = video.captureStream()
	const [ audioTrack ] = stream.getAudioTracks()
	const [ videoTrack ] = stream.getVideoTracks()
	const sampler = E.createVideoFeedSampler(videoTrack, OPTIONS)
	const player = E.createAudioFeedPlayer(audioTrack, { sampleRate: 48000 })
	for (const name of [ 'vp9.webm', 'vp9.mp4' ]) {
		video.src = fixture(name)
		await video.play()
		await play(player, 0.3)
		const { frame, expected } = await sample(sampler, player, audioTrack.feed)
		t.ok(Math.abs(frameNumber(frame) - expected) <= 1, `${name} ${frameNumber(frame)} ${expected}`)
		t.ok(Math.abs(frameNumber(picture(video)) - expected) <= 1, `${name} ${frameNumber(picture(video))} ${expected}`)
	}
	sampler.close()
	player.close()
	video.src = ''
})

T.test("a feed sampler reads the picture on a worker thread", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	video.src = fixture('vp9.webm')
	const stream = video.captureStream()
	const [ audioTrack ] = stream.getAudioTracks()
	const [ videoTrack ] = stream.getVideoTracks()
	await once(video, 'canplaythrough')
	await video.play()
	const script = `
		const { workerData, parentPort } = require('node:worker_threads')
		const E = require(${JSON.stringify(`${root}/src/index.js`)})
		const M = require('@kmamal/media-decoders')
		const { audio, video } = workerData
		const player = E.createAudioFeedPlayer(audio, { sampleRate: 48000 })
		const sampler = E.createVideoFeedSampler(video, ${JSON.stringify(OPTIONS)})
		const channels = [ new Float32Array(4800) ]
		;(async () => {
			for (let frames = 0; frames < 24000;) {
				await player.wait(4800)
				frames += player.readInto(channels)
				await new Promise((resolve) => { setTimeout(resolve, 0) })
			}
			for (;;) {
				const position = M.getAudioPosition(audio.feed)
				await sampler.wait(position)
				const { frame } = sampler.at(position)
				if (frame !== null && frame.segment === position.segment) {
					const message = { value: frame.planes[0][0], time: position.time }
					sampler.close()
					player.close()
					parentPort.postMessage(message)
					break
				}
				await player.wait(4800)
				player.readInto(channels)
				await new Promise((resolve) => { setTimeout(resolve, 0) })
			}
		})()
	`
	const worker = new Worker(script, {
		eval: true,
		workerData: {
			audio: { feed: audioTrack.feed, control: audioTrack.control },
			video: { feed: videoTrack.feed },
		},
	})
	const { value, time } = await new Promise((resolve) => { worker.once('message', resolve) })
	t.ok(Math.abs(frameNumber({ planes: [ [ value ] ] }) - Math.floor(time * 10)) <= 1, `${value} ${time}`)
	await worker.terminate()
	const player = E.createAudioFeedPlayer(audioTrack, { sampleRate: 48000 })
	await play(player, 0.3)
	t.ok(picture(video) !== null)
	player.close()
	video.src = ''
})

T.test("a feed sampler that opens while the element is paused shows the same frame", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	video.src = fixture('vp9.webm')
	const stream = video.captureStream()
	const [ audioTrack ] = stream.getAudioTracks()
	const [ videoTrack ] = stream.getVideoTracks()
	await once(video, 'canplaythrough')
	const player = E.createAudioFeedPlayer(audioTrack, { sampleRate: 48000 })
	await video.play()
	await play(player, 0.5)
	video.pause()
	await sleep(20)
	const shown = frameNumber(picture(video))
	const { segment, time } = M.getAudioPosition(audioTrack.feed)

	const sampler = E.createVideoFeedSampler(videoTrack, OPTIONS)
	await sampler.wait({ segment, time })
	const { frame } = sampler.at({ segment, time })
	t.equal(frame.segment, segment)
	t.equal(frameNumber(frame), shown)

	sampler.close()
	await sleep(50)
	t.ok(picture(video) !== null)
	t.equal(picture(video).segment, segment)
	t.equal(frameNumber(picture(video)), shown)

	player.close()
	video.src = ''
})
