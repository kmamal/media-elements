const { HTMLMediaElement } = require('./element')
const { HTMLAudioElement } = require('./audio')
const { HTMLVideoElement } = require('./video')
const { MediaError } = require('./errors')
const { TimeRanges } = require('./time-ranges')
const { MediaStream, MediaStreamTrack } = require('./stream')
const { createAudioFeedPlayer } = require('./feed-player')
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
	Audio,
	Video,
	createAudioFeedPlayer,
	createVideoFeedSampler,
}
