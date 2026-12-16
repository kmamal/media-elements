const { HTMLMediaElement } = require('./element')
const { HTMLAudioElement } = require('./audio')
const { HTMLVideoElement } = require('./video')
const { MediaError } = require('./errors')
const { TimeRanges } = require('./time-ranges')
const { TrackEvent, AudioTrack, VideoTrack, AudioTrackList, VideoTrackList } = require('./tracks')
const { MediaStream, MediaStreamTrack, _endMediaStreamTrack } = require('./stream')
const { createAudioFeedPlayer, _reserveAudioFeedPlayer } = require('./feed-player')
const { createVideoFeedSampler } = require('./feed-sampler')

class Audio extends HTMLAudioElement {}

class Video extends HTMLVideoElement {}

module.exports = {
	HTMLMediaElement,
	HTMLAudioElement,
	HTMLVideoElement,
	MediaError,
	TimeRanges,
	TrackEvent,
	AudioTrack,
	VideoTrack,
	AudioTrackList,
	VideoTrackList,
	MediaStream,
	MediaStreamTrack,
	_endMediaStreamTrack,
	Audio,
	Video,
	createAudioFeedPlayer,
	_reserveAudioFeedPlayer,
	createVideoFeedSampler,
}
