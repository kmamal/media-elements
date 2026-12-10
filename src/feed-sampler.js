const Decoders = require('@kmamal/media-decoders')

const createVideoFeedSampler = (video, options) => {
	if (video === null || typeof video !== 'object') { throw new TypeError("video must be a MediaStreamTrack or an object") }
	if (video.feed === null) { throw new TypeError("the track has no feed") }
	return Decoders.createVideoFeedSampler(video.feed, options)
}

module.exports = { createVideoFeedSampler }
