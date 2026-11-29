const { indexSizeError, toUnsignedLong } = require('./errors')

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

module.exports = {
	TimeRanges,
	addRange,
}
