const Decoders = require('@kmamal/media-decoders')
const { createAudioFeedPlayer } = require('./feed-player')
const { wallNow } = require('./clock')

const PUMP_RATE = 48000
const PUMP_INTERVAL = 10
const MAX_CHANNELS = 8
const MAX_FRAMES = PUMP_RATE / 10

const playable = (track) => track.feed instanceof SharedArrayBuffer && track.readyState === 'live'

class StreamPump {
	constructor (feed, pick) {
		this._pick = pick
		this._track = null
		this._player = null
		this._writer = Decoders.createAudioFeedWriter(feed, { sampleRate: PUMP_RATE })
		this._channels = Array.from({ length: MAX_CHANNELS }, () => new Float32Array(MAX_FRAMES))
		this._start = wallNow()
		this._done = 0
		this._timer = setInterval(() => { this._pump() }, PUMP_INTERVAL)
		this.sync()
	}

	sync () {
		if (this._timer === null) { return }
		const picked = this._pick()
		const track = picked !== null && playable(picked) ? picked : null
		if (track === this._track) { return }
		this._player?.close()
		this._track = track
		this._player = track && createAudioFeedPlayer(track, { sampleRate: PUMP_RATE, applyVolume: false })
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

		const views = this._channels.map((channel) => channel.subarray(0, frames))
		if (this._player === null) {
			views[0].fill(0)
			this._writer.write(views.slice(0, 1))
			return
		}
		this._player.readInto(views)
		this._writer.write(views.slice(0, Math.max(1, this._player.channels)))
	}

	close () {
		if (this._timer === null) { return }
		clearInterval(this._timer)
		this._timer = null
		this._writer.end()
		this._player?.close()
		this._player = null
		this._track = null
	}
}

module.exports = { StreamPump }
