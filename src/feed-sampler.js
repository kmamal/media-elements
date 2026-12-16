const Decoders = require('@kmamal/media-decoders')
const { MediaStreamTrack } = require('./stream')

const blackPlane = (format, index, length, fullRange) => {
	const plane = new Uint8Array(length)
	if (format === 'rgba') {
		for (let i = 3; i < length; i += 4) { plane[i] = 255 }
	}
	else { plane.fill(index > 0 ? 128 : fullRange ? 0 : 16) }
	return plane
}

class VideoFeedSampler {
	constructor (video, options) {
		if (video === null || typeof video !== 'object') { throw new TypeError("video must be a MediaStreamTrack or an object") }
		if (video.feed === null) { throw new TypeError("the track has no feed") }
		this._sampler = Decoders.createVideoFeedSampler(video.feed, options)
		this._track = video instanceof MediaStreamTrack ? video : null
		this._planes = new Map()
		this._source = null
		this._black = null
	}

	get format () { return this._sampler.format }
	get width () { return this._sampler.width }
	get height () { return this._sampler.height }
	get ended () { return this._stopped() || this._sampler.ended }
	get error () { return this._sampler.error }
	get closed () { return this._sampler.closed }

	_stopped () { return this._track?.readyState === 'ended' }

	_blacken (frame) {
		if (frame === this._source) { return this._black }
		const fullRange = frame.fullRange ?? true
		if (!this._planes.has(fullRange)) {
			this._planes.set(fullRange, frame.planes.map((plane, index) => blackPlane(frame.format, index, plane.length, fullRange)))
		}
		const planes = this._planes.get(fullRange)
		const black = { ...frame, planes }
		if (planes.length === 1) { black.data = planes[0] }
		this._source = frame
		this._black = black
		return black
	}

	at (position) {
		if (this._stopped()) {
			if (this.closed) { return this._sampler.at(position) }
			return { frame: null, ended: true }
		}
		const { frame, ended } = this._sampler.at(position)
		if (frame === null || this._track === null || this._track.enabled) { return { frame, ended } }
		return { frame: this._blacken(frame), ended }
	}

	wait (position, options) {
		if (this._stopped() && !this.closed) { return Promise.resolve() }
		return this._sampler.wait(position, options)
	}

	release (frame) {
		if (frame !== null && frame === this._black) {
			this._sampler.release(this._source)
			this._source = null
			this._black = null
			return
		}
		this._sampler.release(frame)
	}

	close () { this._sampler.close() }
}

const createVideoFeedSampler = (video, options) => new VideoFeedSampler(video, options)

module.exports = { createVideoFeedSampler }
