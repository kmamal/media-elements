const decoders = require('@kmamal/media-decoders')
const { HTMLMediaElement } = require('./element')
const { HTMLAudioElement } = require('./audio')
const { HTMLVideoElement } = require('./video')
const { MediaError } = require('./errors')
const { TimeRanges } = require('./time-ranges')
const { createFeedPlayer } = require('./feed-player')

class Audio extends HTMLAudioElement {}

class Video extends HTMLVideoElement {}

module.exports = {
	HTMLMediaElement,
	HTMLAudioElement,
	HTMLVideoElement,
	MediaError,
	TimeRanges,
	Audio,
	Video,
	createFeedPlayer,
	decoders,
}
