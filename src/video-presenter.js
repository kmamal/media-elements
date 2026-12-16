const Decoders = require('@kmamal/media-decoders')
const { queueTask } = require('./events')
const { wallNow } = require('./clock')
const { hold, release, holdFeed, weakly } = require('./resources')
const { MediaStreamTrack } = require('./stream')

const VIDEO_FRAMES = 6
const STREAM_FRAME_RATE = 30
const EPSILON = 1e-6

const skippedFrames = (previous, frame) => {
	if (previous === null || frame === null || previous.duration <= 0) { return 0 }
	if (previous.file !== frame.file || previous.segment !== frame.segment) { return 0 }
	const gap = frame.timestamp - (previous.timestamp + previous.duration)
	return Math.max(0, Math.round(gap / previous.duration))
}

const sameFrame = (a, b) => a === b || a !== null && b !== null && a.data === b.data && a.timestamp === b.timestamp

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
		this.droppedFrames = 0
		this._callbacks = new Map()
		this._nextCallbackId = 1
		this._presented = null
		this._waiting = false
		this._waited = null
		this._pullAt = null
	}

	get sampling () { return this.reader !== null }
	get hasPicture () { return this.track !== null || this.frame !== null }

	feed () {
		if (this._feed === null) { this._feed = holdFeed(this._element, Decoders.createVideoFeed()) }
		return this._feed
	}

	get kind () { return 'video' }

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

	replace (track) {
		const { width, height } = this
		this.stop()
		this._feed?.detach()
		if (track === null) { this.frame = null }
		this.select(track)
		this.start()
		return width !== this.width || height !== this.height
	}

	reset () {
		this.width = 0
		this.height = 0
		this.frame = null
		this.presentedFrames = 0
		this.droppedFrames = 0
		this._presented = null
		this._pullAt = null
	}

	pull (track, time) {
		const frame = track?.currentFrame ?? null
		this._pullAt = track === null ? null : time + 1 / (track.getSettings().frameRate || STREAM_FRAME_RATE)
		if (sameFrame(frame, this.frame)) { return false }
		const { width, height } = this
		this.width = frame?.width ?? 0
		this.height = frame?.height ?? 0
		if (frame === null) { this.frame = null }
		else { this._present(frame, time) }
		return width !== this.width || height !== this.height
	}

	sample (segment, time) {
		const { frame, ended } = this.reader.at({ segment, time })
		if (frame !== this.frame) {
			this.droppedFrames += skippedFrames(this.frame, frame)
			this._present(frame, frame?.timestamp)
		}
		const hasCurrent = frame !== null && frame.segment === segment
		const end = hasCurrent ? frame.timestamp + frame.duration : 0
		const covers = hasCurrent && frame.timestamp <= time + EPSILON && time < end
		if (!covers && !ended) { this._wait(segment, time) }
		return { hasCurrent, covers, ended, end }
	}

	deadline (segment) {
		if (this._pullAt !== null) { return this._pullAt }
		const { frame } = this
		if (frame === null || frame.segment !== segment || this._waiting) { return null }
		return frame.timestamp + frame.duration
	}

	capture (_owner, { picture, source, muted }) {
		const bind = weakly(this)
		return MediaStreamTrack._create({
			kind: 'video',
			source,
			muted,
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

	_present (frame, mediaTime) {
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
				mediaTime,
				presentedFrames: this.presentedFrames,
				processingDuration: 0,
			},
		}
		if (queued) { return }
		queueTask(() => { this._runCallbacks() })
	}

	_runCallbacks () {
		if (this._presented === null) { return }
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
