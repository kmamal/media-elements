const Decoders = require('@kmamal/media-decoders')

const ELEMENT_SEQ = 0
const READER_SEQ = 1
const READERS = 2

const VOLUME = 2
const MUTED = 3
const PAUSED = 4
const RATE = 5
const READ_AT = 6
const LATENCY = 7
const SAMPLE_RATE = 8
const READ_RATE = 9
const CONTROL_SIZE = (READ_RATE + 1) * 8

const now = () => Number(process.hrtime.bigint()) / 1e9

const DEFAULTS = { volume: 1, muted: false, paused: false, rate: 1 }

class Control {
	constructor (buffer = new SharedArrayBuffer(CONTROL_SIZE)) {
		if (!(buffer instanceof SharedArrayBuffer) || buffer.byteLength !== CONTROL_SIZE) {
			throw new TypeError("control must be a SharedArrayBuffer from captureStream()")
		}
		this.buffer = buffer
		this._ints = new Int32Array(buffer, 0, 4)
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

	readers () { return Atomics.load(this._ints, READERS) }

	addReaders (delta) {
		Atomics.add(this._ints, READERS, delta)
		Atomics.notify(this._ints, READERS)
	}

	readersChanged (readers) {
		const result = Atomics.waitAsync(this._ints, READERS, readers)
		return result.async ? result.value : Promise.resolve()
	}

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

class AudioFeedPlayer {
	constructor (audio, options) {
		if (audio === null || typeof audio !== 'object') { throw new TypeError("audio must be a MediaStreamTrack or an object") }
		if (audio.feed === null) { throw new TypeError("the track has no feed") }
		const { reserved = false, applyVolume = true, ...rest } = options ?? {}
		const control = new Control(audio.control ?? undefined)
		this._reader = Decoders.createAudioFeedReader(audio.feed, rest)
		this._control = control
		this._applyVolume = applyVolume
		this.sampleRate = this._reader.sampleRate
		this._reading = true
		if (!reserved) { control.addReaders(1) }
	}

	get channels () { return this._reader.channels }
	get ended () { return this._reader.ended }
	get closed () { return this._reader.closed }
	get gain () {
		const { volume, muted } = this._control.transport()
		return muted ? 0 : volume
	}

	readInto (channels, latency = 0) {
		const { volume, muted, paused, rate } = this._control.transport()
		if (paused && !this.closed) {
			for (const channel of channels) { channel.fill(0) }
			return 0
		}
		const gain = !this._applyVolume ? 1 : muted ? 0 : volume
		const written = this._reader.readInto(channels, { rate, gain })
		if (written > 0 && this._reader.primary) { this._control.setRead(latency + written / this.sampleRate, this.sampleRate, rate) }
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
		if (this._reading) {
			this._reading = false
			this._control.addReaders(-1)
		}
		this._reader.close()
		this._control.wake()
	}
}

const watchControl = (ref, control, readers = 0) => {
	control.readersChanged(readers).then(() => {
		const element = ref.deref()
		if (element === undefined) { return }
		const current = control.readers()
		element._onReaders(current > 0)
		watchControl(ref, control, current)
	})
}

const createAudioFeedPlayer = (audio, options) => new AudioFeedPlayer(audio, options)

const reserveAudioFeedPlayer = (audio) => {
	if (audio === null || typeof audio !== 'object') { throw new TypeError("audio must be a MediaStreamTrack or an object") }
	if (audio.control === null || audio.control === undefined) { return }
	new Control(audio.control).addReaders(1)
}

module.exports = {
	Control,
	watchControl,
	createAudioFeedPlayer,
	reserveAudioFeedPlayer,
}
