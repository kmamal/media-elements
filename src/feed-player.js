const Decoders = require('@kmamal/media-decoders')
const { MediaStreamTrack } = require('./stream')
const { ReaderControl } = require('./control')

class AudioFeedPlayer {
	constructor (audio, options) {
		if (audio === null || typeof audio !== 'object') { throw new TypeError("audio must be a MediaStreamTrack or an object") }
		if (audio.feed === null) { throw new TypeError("the track has no feed") }
		const { _reserved: reserved = false, applyVolume = true, ...rest } = options ?? {}
		const control = new ReaderControl(audio.control ?? undefined)
		this._reader = Decoders.createAudioFeedReader(audio.feed, rest)
		this._control = control
		this._applyVolume = applyVolume
		this._track = audio instanceof MediaStreamTrack ? audio : null
		this.sampleRate = this._reader.sampleRate
		this._reading = true
		if (!reserved) { control.addReaders(1) }
	}

	get channels () { return this._reader.channels }
	get ended () { return this._reader.ended }
	get closed () { return this._reader.closed }
	get gain () {
		const { volume, muted } = this._control.transport()
		return muted || this._silenced() ? 0 : volume
	}

	_silenced () { return this._track !== null && (!this._track.enabled || this._track.readyState === 'ended') }

	readInto (channels, latency = 0) {
		const { volume, muted, paused, rate, preservesPitch } = this._control.transport()
		if (paused && !this.closed) {
			for (const channel of channels) { channel.fill(0) }
			return 0
		}
		const gain = this._silenced() ? 0 : !this._applyVolume ? 1 : muted ? 0 : volume
		const written = this._reader.readInto(channels, { rate, gain, preservesPitch })
		if (written > 0 && this._reader.primary) { this._control.setRead(latency + written / this.sampleRate, this.sampleRate, rate) }
		return written
	}

	async wait (frames = 128) {
		for (;;) {
			const seq = this._control.sequence()
			const { paused, rate, preservesPitch } = this._control.transport()
			if (paused || this.closed) { return }
			const changed = this._control.changed(seq)
			if (changed === null) { continue }
			const ready = await Promise.race([
				this._reader.wait(frames, { rate, preservesPitch }).then(() => true, (error) => {
					if (this.closed) { return true }
					throw error
				}),
				changed.then(() => false),
			])
			if (ready) {
				this._control.wake()
				return
			}
		}
	}

	close () {
		if (this._reading) {
			this._reading = false
			this._control.addReaders(-1)
		}
		this._reader.close()
		this._control.wake()
	}
}

const createAudioFeedPlayer = (audio, options) => new AudioFeedPlayer(audio, options)

const _reserveAudioFeedPlayer = (audio) => {
	if (audio === null || typeof audio !== 'object') { throw new TypeError("audio must be a MediaStreamTrack or an object") }
	if (audio.control === null || audio.control === undefined) { return }
	new ReaderControl(audio.control).addReaders(1)
}

module.exports = {
	createAudioFeedPlayer,
	_reserveAudioFeedPlayer,
}
