const Decoders = require('@kmamal/media-decoders')

const ELEMENT_SEQ = 0
const READER_SEQ = 1

const VOLUME = 1
const MUTED = 2
const PAUSED = 3
const RATE = 4
const READ_AT = 5
const LATENCY = 6
const SAMPLE_RATE = 7
const READ_RATE = 8
const CONTROL_SIZE = (READ_RATE + 1) * 8

const now = () => Number(process.hrtime.bigint()) / 1e9

const DEFAULTS = { volume: 1, muted: false, paused: false, rate: 1 }

class Control {
	constructor (buffer = new SharedArrayBuffer(CONTROL_SIZE)) {
		if (!(buffer instanceof SharedArrayBuffer) || buffer.byteLength !== CONTROL_SIZE) {
			throw new TypeError("control must be a SharedArrayBuffer from captureAudio()")
		}
		this.buffer = buffer
		this._ints = new Int32Array(buffer, 0, 2)
		this._floats = new Float64Array(buffer)
	}

	_write (seq, write) {
		const value = Atomics.load(this._ints, seq)
		Atomics.store(this._ints, seq, value + 1)
		write(this._floats)
		Atomics.store(this._ints, seq, value + 2)
	}

	_read (seq, read) {
		for (;;) {
			const before = Atomics.load(this._ints, seq)
			if (before & 1) { continue }
			const result = read(this._floats)
			if (Atomics.load(this._ints, seq) === before) { return result }
		}
	}

	setTransport ({ volume, muted, paused, rate }) {
		this._write(ELEMENT_SEQ, (floats) => {
			floats[VOLUME] = volume
			floats[MUTED] = muted ? 1 : 0
			floats[PAUSED] = paused ? 1 : 0
			floats[RATE] = rate
		})
		Atomics.notify(this._ints, ELEMENT_SEQ)
	}

	transport () {
		if (Atomics.load(this._ints, ELEMENT_SEQ) === 0) { return DEFAULTS }
		return this._read(ELEMENT_SEQ, (floats) => ({
			volume: floats[VOLUME],
			muted: floats[MUTED] !== 0,
			paused: floats[PAUSED] !== 0,
			rate: floats[RATE],
		}))
	}

	changed (seq) {
		const result = Atomics.waitAsync(this._ints, ELEMENT_SEQ, seq)
		return result.async ? result.value : null
	}

	sequence () { return Atomics.load(this._ints, ELEMENT_SEQ) }

	wake () { Atomics.notify(this._ints, ELEMENT_SEQ) }

	setRead (latency, sampleRate, rate) {
		const at = now()
		this._write(READER_SEQ, (floats) => {
			floats[READ_AT] = at
			floats[LATENCY] = latency
			floats[SAMPLE_RATE] = sampleRate
			floats[READ_RATE] = rate
		})
	}

	lagFrames () {
		const { at, latency, sampleRate, rate } = this._read(READER_SEQ, (floats) => ({
			at: floats[READ_AT],
			latency: floats[LATENCY],
			sampleRate: floats[SAMPLE_RATE],
			rate: floats[READ_RATE],
		}))
		if (sampleRate === 0) { return 0 }
		return Math.max(0, latency - (now() - at)) * sampleRate * rate
	}
}

class FeedPlayer {
	constructor (audio, options) {
		if (audio === null || typeof audio !== 'object') { throw new TypeError("audio must be an object") }
		const control = new Control(audio.control)
		this._reader = Decoders.createAudioFeedReader(audio.feed, options)
		this._control = control
		this.sampleRate = this._reader.sampleRate
	}

	get channels () { return this._reader.channels }
	get ended () { return this._reader.ended }
	get closed () { return this._reader.closed }

	readInto (channels, latency = 0) {
		const { volume, muted, paused, rate } = this._control.transport()
		if (paused && !this.closed) {
			for (const channel of channels) { channel.fill(0) }
			return 0
		}
		const written = this._reader.readInto(channels, { rate, gain: muted ? 0 : volume })
		if (written > 0) { this._control.setRead(latency + written / this.sampleRate, this.sampleRate, rate) }
		return written
	}

	async wait (frames = 128) {
		for (;;) {
			const seq = this._control.sequence()
			const { paused, rate } = this._control.transport()
			if (paused || this.closed) { return }
			const changed = this._control.changed(seq)
			if (changed === null) { continue }
			const ready = await Promise.race([
				this._reader.wait(frames, { rate }).then(() => true, (error) => {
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
		this._reader.close()
		this._control.wake()
	}
}

const createFeedPlayer = (audio, options) => new FeedPlayer(audio, options)

module.exports = {
	Control,
	createFeedPlayer,
}
