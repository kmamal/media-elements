const Decoders = require('@kmamal/media-decoders')
const { createAudioFeedPlayer } = require('./feed-player')

const PUMP_RATE = 48000
const PUMP_INTERVAL = 10
const MAX_CHANNELS = 8
const MAX_FRAMES = PUMP_RATE / 10

const wallNow = () => performance.now() / 1e3

class StreamPump {
	constructor (feed, stream) {
		this._player = null
		this._writer = null
		this._timer = null
		const track = stream.getAudioTracks().find((item) => item.feed instanceof SharedArrayBuffer && item.readyState === 'live')
		if (track === undefined) { return }
		this._player = createAudioFeedPlayer(track, { sampleRate: PUMP_RATE, applyVolume: false })
		this._writer = Decoders.createAudioFeedWriter(feed, { sampleRate: PUMP_RATE })
		this._channels = Array.from({ length: MAX_CHANNELS }, () => new Float32Array(MAX_FRAMES))
		this._start = wallNow()
		this._done = 0
		this._timer = setInterval(() => { this._pump() }, PUMP_INTERVAL)
	}

	_pump () {
		const due = Math.floor((wallNow() - this._start) * PUMP_RATE)
		let frames = due - this._done
		if (frames > MAX_FRAMES) {
			this._done = due - MAX_FRAMES
			frames = MAX_FRAMES
		}
		if (frames <= 0) { return }
		this._done += frames
		const channels = this._channels.map((channel) => channel.subarray(0, frames))
		this._player.readInto(channels)
		this._writer.write(channels.slice(0, Math.max(1, this._player.channels)))
	}

	close () {
		if (this._timer === null) { return }
		clearInterval(this._timer)
		this._timer = null
		this._writer.end()
		this._player.close()
	}
}

module.exports = { StreamPump }
