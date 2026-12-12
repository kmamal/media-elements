const { indexSizeError } = require('./errors')
const { toUnsignedLong } = require('./webidl')

class TimeRanges {
	constructor (ranges) {
		this._ranges = ranges
	}

	get length () { return this._ranges.length }

	_check (index) {
		const i = toUnsignedLong(index)
		if (i >= this._ranges.length) { throw indexSizeError("index out of range") }
		return this._ranges[i]
	}

	start (index) { return this._check(index)[0] }
	end (index) { return this._check(index)[1] }
}

const addRange = (ranges, start, end) => {
	if (!(end > start)) { return }
	const merged = []
	let [ lo, hi ] = [ start, end ]
	for (const [ a, b ] of ranges) {
		if (b < lo || a > hi) { merged.push([ a, b ]) }
		else {
			lo = Math.min(lo, a)
			hi = Math.max(hi, b)
		}
	}
	merged.push([ lo, hi ])
	merged.sort((x, y) => x[0] - y[0])
	ranges.length = 0
	ranges.push(...merged)
}

class PlayedRanges {
	constructor () { this.reset() }

	reset () {
		this._ranges = []
		this._start = null
	}

	get running () { return this._start !== null }

	start (time) { this._start = time }

	end (time, duration) {
		if (this._start === null) { return }
		this._add(this._ranges, time, duration)
		this._start = null
	}

	snapshot (now, duration) {
		const ranges = this._ranges.map((range) => [ ...range ])
		this._add(ranges, now, duration)
		return new TimeRanges(ranges)
	}

	_add (ranges, now, duration) {
		const start = this._start
		if (start === null) { return }
		if (now < start) {
			addRange(ranges, start, duration)
			addRange(ranges, 0, now)
		}
		else {
			addRange(ranges, start, now)
		}
	}
}

module.exports = {
	TimeRanges,
	PlayedRanges,
	addRange,
}
