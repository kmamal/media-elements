const { HTMLMediaElement } = require('./element')
const { HTMLAudioElement } = require('./audio')
const { HTMLVideoElement } = require('./video')
const { MediaError } = require('./errors')
const { TimeRanges } = require('./time-ranges')
const { MediaStream, MediaStreamTrack, endMediaStreamTrack } = require('./stream')
const { createAudioFeedPlayer, reserveAudioFeedPlayer } = require('./feed-player')
const { createVideoFeedSampler } = require('./feed-sampler')

class Audio extends HTMLAudioElement {}

class Video extends HTMLVideoElement {}

module.exports = {
	HTMLMediaElement,
	HTMLAudioElement,
	HTMLVideoElement,
	MediaError,
	TimeRanges,
	MediaStream,
	MediaStreamTrack,
	endMediaStreamTrack,
	Audio,
	Video,
	createAudioFeedPlayer,
	reserveAudioFeedPlayer,
	createVideoFeedSampler,
}
