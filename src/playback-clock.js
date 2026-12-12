const { Clock, WallTimeline, FeedTimeline } = require('./clock')

const TIMEUPDATE_INTERVAL = 0.25

class PlaybackClock {
	constructor (audio, onTick) {
		this._clock = new Clock()
		this._wall = new WallTimeline(this._clock)
		this._feed = new FeedTimeline(this._clock, audio)
		this._onTick = onTick
		this._timer = null
		this._lastTimeUpdate = 0
	}

	get time () { return this._clock.time }
	get segment () { return this._clock.segment }
	set segment (segment) { this._clock.segment = segment }
	get running () { return this._clock.running }

	canStall (timing) { return this._timeline(timing).canStall }

	position (timing) { return this._timeline(timing).position(timing) }

	anchor (time, running) { this._clock.anchor(time, running) }

	reanchor (timing, running) { this._clock.anchor(this.position(timing), running) }

	advance (timing) {
		const result = this._timeline(timing).advance(timing)
		if (result.wrapped) { this._lastTimeUpdate = result.time }
		return result
	}

	seek (time, segment) {
		this._clock.seek(time, segment)
		this._lastTimeUpdate = time
	}

	settle (timing) { this._timeline(timing).settle() }

	reset () {
		this.stop()
		this._clock.reset()
		this._lastTimeUpdate = 0
	}

	dueTimeUpdate (time) {
		if (Math.abs(time - this._lastTimeUpdate) < TIMEUPDATE_INTERVAL) { return false }
		this._lastTimeUpdate = time
		return true
	}

	schedule (timing, deadline) {
		this.stop()
		if (!this._clock.running) { return }

		const time = this.position(timing)
		let delay = Math.max(0, this._lastTimeUpdate + TIMEUPDATE_INTERVAL - time)
		const { duration } = timing
		if (duration > 0 && Number.isFinite(duration)) {
			delay = Math.min(delay, Math.max(0, duration - time))
		}
		if (deadline !== null) { delay = Math.min(delay, Math.max(0, deadline - time)) }

		delay = Math.max(delay, this._timeline(timing).minDelay)

		const rate = timing.rate > 0 ? timing.rate : 1
		this._timer = setTimeout(() => {
			this._timer = null
			this._onTick()
		}, Math.max(1, (delay / rate) * 1e3))
	}

	stop () {
		if (this._timer === null) { return }
		clearTimeout(this._timer)
		this._timer = null
	}

	_timeline ({ feed }) { return feed ? this._feed : this._wall }
}

module.exports = { PlaybackClock }
