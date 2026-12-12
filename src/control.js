const ELEMENT_SEQ = 0
const READER_SEQ = 1
const READERS = 2
const INTS_BYTES = 16

const VOLUME = 0
const MUTED = 1
const PAUSED = 2
const RATE = 3
const READ_AT = 4
const LATENCY = 5
const SAMPLE_RATE = 6
const READ_RATE = 7
const PRESERVES_PITCH = 8
const FLOATS = 9

const CONTROL_SIZE = INTS_BYTES + FLOATS * Float64Array.BYTES_PER_ELEMENT

const now = () => Number(process.hrtime.bigint()) / 1e9

const DEFAULTS = { volume: 1, muted: false, paused: false, rate: 1, preservesPitch: true }

class Control {
	constructor (buffer = new SharedArrayBuffer(CONTROL_SIZE)) {
		if (!(buffer instanceof SharedArrayBuffer) || buffer.byteLength !== CONTROL_SIZE) {
			throw new TypeError("control must be a SharedArrayBuffer from captureStream()")
		}
		this.buffer = buffer
		this._ints = new Int32Array(buffer, 0, INTS_BYTES / Int32Array.BYTES_PER_ELEMENT)
		this._floats = new Float64Array(buffer, INTS_BYTES, FLOATS)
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
}

class ElementControl extends Control {
	setTransport ({ volume, muted, paused, rate, preservesPitch = true }) {
		this._write(ELEMENT_SEQ, (floats) => {
			floats[VOLUME] = volume
			floats[MUTED] = muted ? 1 : 0
			floats[PAUSED] = paused ? 1 : 0
			floats[RATE] = rate
			floats[PRESERVES_PITCH] = preservesPitch ? 1 : 0
		})
		Atomics.notify(this._ints, ELEMENT_SEQ)
	}

	readers () { return Atomics.load(this._ints, READERS) }

	watchReaders (onChange, readers = 0) {
		const result = Atomics.waitAsync(this._ints, READERS, readers)
		const changed = result.async ? result.value : Promise.resolve()
		changed.then(() => {
			const current = this.readers()
			if (onChange(current) === false) { return }
			this.watchReaders(onChange, current)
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

class ReaderControl extends Control {
	transport () {
		if (Atomics.load(this._ints, ELEMENT_SEQ) === 0) { return DEFAULTS }
		return this._read(ELEMENT_SEQ, (floats) => ({
			volume: floats[VOLUME],
			muted: floats[MUTED] !== 0,
			paused: floats[PAUSED] !== 0,
			rate: floats[RATE],
			preservesPitch: floats[PRESERVES_PITCH] !== 0,
		}))
	}

	sequence () { return Atomics.load(this._ints, ELEMENT_SEQ) }

	changed (seq) {
		const result = Atomics.waitAsync(this._ints, ELEMENT_SEQ, seq)
		return result.async ? result.value : null
	}

	wake () { Atomics.notify(this._ints, ELEMENT_SEQ) }

	addReaders (delta) {
		Atomics.add(this._ints, READERS, delta)
		Atomics.notify(this._ints, READERS)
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
}

module.exports = {
	ElementControl,
	ReaderControl,
}
