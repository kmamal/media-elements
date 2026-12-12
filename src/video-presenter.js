const Decoders = require('@kmamal/media-decoders')
const { queueTask } = require('./events')
const { wallNow } = require('./clock')
const { hold, release, holdFeed, weakly } = require('./resources')
const { MediaStreamTrack } = require('./stream')

const VIDEO_FRAMES = 6
const EPSILON = 1e-6

class VideoPresenter {
	constructor (element) {
		this._element = element
		this.essential = true
		this._feed = null
		this.track = null
		this.width = 0
		this.height = 0
		this.reader = null
		this.frame = null
		this.presentedFrames = 0
		this._callbacks = new Map()
		this._nextCallbackId = 1
		this._presented = null
		this._waiting = false
		this._waited = null
	}

	get sampling () { return this.reader !== null }
	get hasPicture () { return this.track !== null }

	feed () {
		if (this._feed === null) { this._feed = holdFeed(this._element, Decoders.createVideoFeed()) }
		return this._feed
	}

	pick (file) { return file.tracks.find((track) => track.type === 'video') ?? null }

	select (track) {
		this.track = track
		this.width = track?.displayWidth ?? 0
		this.height = track?.displayHeight ?? 0
	}

	start () {
		const { track } = this
		if (track === null) { return false }
		this.reader = hold(this._element, Decoders.createVideoFeedSampler(this.feed(), {
			format: 'rgba',
			width: track.displayWidth,
			height: track.displayHeight,
			frames: VIDEO_FRAMES,
		}))
		track.attachFeed(this.feed())
		return true
	}

	stop () {
		if (this.reader !== null) { release(this.reader) }
		this.track = null
		this.reader = null
		this._waiting = false
		this._waited = null
	}

	reset () {
		this.width = 0
		this.height = 0
		this.frame = null
		this.presentedFrames = 0
	}

	sample (segment, time) {
		const { frame, ended } = this.reader.at({ segment, time })
		if (frame !== this.frame) { this._present(frame) }
		const hasCurrent = frame !== null && frame.segment === segment
		const end = hasCurrent ? frame.timestamp + frame.duration : 0
		const covers = hasCurrent && frame.timestamp <= time + EPSILON && time < end
		if (!covers && !ended) { this._wait(segment, time) }
		return { hasCurrent, covers, ended, end }
	}

	deadline (segment) {
		const { frame } = this
		if (frame === null || frame.segment !== segment || this._waiting) { return null }
		return frame.timestamp + frame.duration
	}

	capture (_owner, { picture }) {
		const bind = weakly(this)
		return new MediaStreamTrack({
			kind: 'video',
			settings: bind((presenter) => presenter.settings(), {}),
			feed: this.feed().buffer,
			picture,
		})
	}

	settings () {
		const { track } = this
		return track ? { width: track.displayWidth, height: track.displayHeight, frameRate: track.frameRate } : {}
	}

	_wait (segment, time) {
		if (this._waiting) { return }
		if (this._waited?.segment === segment && this._waited.time === time) { return }
		this._waiting = true
		const { reader } = this
		reader.wait({ segment, time }).then(() => {
			if (reader !== this.reader) { return }
			this._waiting = false
			this._waited = { segment, time }
			this._element._tick()
		}, (error) => {
			if (reader.closed) { return }
			throw error
		})
	}

	requestCallback (callback) {
		const id = this._nextCallbackId++
		this._callbacks.set(id, callback)
		return id
	}

	cancelCallback (id) {
		this._callbacks.delete(id)
	}

	_present (frame) {
		this.frame = frame
		this.presentedFrames += 1
		if (this._callbacks.size === 0) { return }
		const queued = this._presented !== null
		const now = wallNow() * 1e3
		this._presented = {
			now,
			metadata: {
				presentationTime: now,
				expectedDisplayTime: now,
				width: frame.width,
				height: frame.height,
				mediaTime: frame.timestamp,
				presentedFrames: this.presentedFrames,
				processingDuration: 0,
			},
		}
		if (queued) { return }
		queueTask(() => { this._runCallbacks() })
	}

	_runCallbacks () {
		const { now, metadata } = this._presented
		this._presented = null
		const callbacks = [ ...this._callbacks.values() ]
		this._callbacks.clear()
		for (const callback of callbacks) {
			try {
				callback(now, metadata)
			}
			catch (error) {
				queueTask(() => { throw error })
			}
		}
	}
}

module.exports = { VideoPresenter }
