const Decoders = require('@kmamal/media-decoders')

const wallNow = () => performance.now() / 1e3

class Clock {
	constructor () { this.reset() }

	reset () {
		this.segment = 0
		this.anchor(0, false)
	}

	anchor (time, running) {
		this.time = time
		this.wall = wallNow()
		this.running = running
	}

	seek (time, segment) {
		this.segment = segment
		this.anchor(time, false)
	}

	now (rate) {
		if (!this.running) { return this.time }
		return this.time + (wallNow() - this.wall) * rate
	}

	advance (rate, duration, loop) {
		const time = this.now(rate)
		if (!(duration > 0) || time < duration) { return { time, wrapped: false, ended: false } }
		if (loop) {
			const wraps = Math.floor(time / duration)
			this.segment += wraps
			this.anchor(time - wraps * duration, this.running)
			return { time: this.time, wrapped: true, ended: false }
		}
		this.anchor(duration, false)
		return { time: duration, wrapped: false, ended: true }
	}

	follow ({ time, segment, ended }, duration) {
		const wrapped = segment > this.segment
		this.segment = segment
		this.time = ended ? duration : time
		return { time: this.time, wrapped, ended }
	}
}

class FeedClock {
	constructor () {
		this.generation = -1
		this._heard = { generation: -1, segment: -1, time: 0 }
	}

	read (feed, lag) {
		let position = Decoders.getAudioPosition(feed, lag)
		if (position.generation !== -1) {
			if (Decoders.compareAudioPositions(position, this._heard) < 0) { position = { ...this._heard, ended: position.ended } }
			else { this._heard = { generation: position.generation, segment: position.segment, time: position.time } }
		}
		const segment = position.generation === this.generation ? position.segment : -1
		return { time: position.time, segment, ended: position.ended }
	}
}

const FEED_MIN_DELAY = 0.005

class WallTimeline {
	constructor (clock) { this._clock = clock }

	get canStall () { return true }
	get minDelay () { return 0 }

	position ({ rate }) { return this._clock.now(rate) }

	advance ({ rate, duration, loop }) { return this._clock.advance(rate, duration, loop) }

	settle () {}
}

class FeedTimeline {
	constructor (clock, output) {
		this._clock = clock
		this._output = output
	}

	get canStall () { return false }
	get minDelay () { return FEED_MIN_DELAY }

	_current ({ active, lagging }) {
		if (!active) { return null }
		const position = this._output.read(lagging)
		return position.segment < this._clock.segment ? null : position
	}

	position (timing) { return this._current(timing)?.time ?? this._clock.time }

	advance (timing) {
		const position = this._current(timing)
		if (position === null) { return { time: this._clock.time, wrapped: false, ended: false } }
		return this._clock.follow(position, timing.duration)
	}

	settle () {
		const position = this._output.read(false)
		if (position.segment >= this._clock.segment) { this._clock.time = position.time }
	}
}

module.exports = {
	wallNow,
	Clock,
	FeedClock,
	WallTimeline,
	FeedTimeline,
}
