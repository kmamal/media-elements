import type { FrameFormat, AudioFeed, AudioFeedReaderOptions, VideoFeed, VideoFeedReaderOptions, VideoFeedPosition, VideoFeedAt, FeedError, SignalOptions, VideoFrame } from '@kmamal/media-decoders'

export type FetchFunction = (url: string, init?: RequestInit) => Promise<Response>
export type ResolveFunction = (src: string) => string | null

export type MediaStreamTrackState = 'live' | 'ended'

export interface MediaTrackSettings {
	deviceId?: string
	channelCount?: number
	[key: string]: any
}

export class MediaStreamTrack extends EventTarget {
	private constructor ()
	readonly contentHint: string
	readonly id: string
	readonly kind: string
	readonly label: string
	readonly muted: boolean
	readonly readyState: MediaStreamTrackState
	readonly feed: SharedArrayBuffer | null
	readonly control: SharedArrayBuffer | null
	readonly currentFrame: VideoFrame | null
	enabled: boolean
	onended: ((this: MediaStreamTrack, event: Event) => any) | null
	onmute: ((this: MediaStreamTrack, event: Event) => any) | null
	onunmute: ((this: MediaStreamTrack, event: Event) => any) | null

	applyConstraints (constraints?: any): Promise<void>
	clone (): MediaStreamTrack
	getCapabilities (): Record<string, any>
	getConstraints (): Record<string, any>
	getSettings (): MediaTrackSettings
	stop (): void
}

export class MediaStream extends EventTarget {
	constructor (init?: MediaStream | Iterable<MediaStreamTrack>)
	readonly active: boolean
	readonly id: string
	onaddtrack: ((this: MediaStream, event: Event) => any) | null
	onremovetrack: ((this: MediaStream, event: Event) => any) | null

	addTrack (track: MediaStreamTrack): void
	clone (): MediaStream
	getAudioTracks (): MediaStreamTrack[]
	getTrackById (trackId: string): MediaStreamTrack | null
	getTracks (): MediaStreamTrack[]
	getVideoTracks (): MediaStreamTrack[]
	removeTrack (track: MediaStreamTrack): void
}

export interface MediaElementOptions {
	fetch?: FetchFunction
	resolve?: ResolveFunction
}

export class MediaError {
	static readonly MEDIA_ERR_ABORTED: 1
	static readonly MEDIA_ERR_NETWORK: 2
	static readonly MEDIA_ERR_DECODE: 3
	static readonly MEDIA_ERR_SRC_NOT_SUPPORTED: 4
	readonly MEDIA_ERR_ABORTED: 1
	readonly MEDIA_ERR_NETWORK: 2
	readonly MEDIA_ERR_DECODE: 3
	readonly MEDIA_ERR_SRC_NOT_SUPPORTED: 4
	readonly code: number
	readonly message: string
}

export class TimeRanges {
	readonly length: number
	start (index: number): number
	end (index: number): number
}

export class TrackEvent extends Event {
	constructor (type: string, init?: EventInit & { track?: AudioTrack | VideoTrack | null })
	readonly track: AudioTrack | VideoTrack | null
}

declare class MediaTrack {
	protected constructor ()
	readonly id: string
	readonly kind: string
	readonly label: string
	readonly language: string
}

export class AudioTrack extends MediaTrack {
	enabled: boolean
}

export class VideoTrack extends MediaTrack {
	selected: boolean
}

type TrackListEventHandler = ((event: Event) => any) | null
type TrackEventHandler = ((event: TrackEvent) => any) | null

declare class TrackList<Track> extends EventTarget {
	protected constructor ()
	readonly length: number
	readonly [index: number]: Track
	getTrackById (id: string): Track | null
	[Symbol.iterator] (): IterableIterator<Track>
	onchange: TrackListEventHandler
	onaddtrack: TrackEventHandler
	onremovetrack: TrackEventHandler
}

export class AudioTrackList extends TrackList<AudioTrack> {}

export class VideoTrackList extends TrackList<VideoTrack> {
	readonly selectedIndex: number
}

type EventHandler = ((this: HTMLMediaElement, event: Event) => any) | null

export class HTMLMediaElement extends EventTarget {
	static readonly HAVE_NOTHING: 0
	static readonly HAVE_METADATA: 1
	static readonly HAVE_CURRENT_DATA: 2
	static readonly HAVE_FUTURE_DATA: 3
	static readonly HAVE_ENOUGH_DATA: 4
	static readonly NETWORK_EMPTY: 0
	static readonly NETWORK_IDLE: 1
	static readonly NETWORK_LOADING: 2
	static readonly NETWORK_NO_SOURCE: 3
	readonly HAVE_NOTHING: 0
	readonly HAVE_METADATA: 1
	readonly HAVE_CURRENT_DATA: 2
	readonly HAVE_FUTURE_DATA: 3
	readonly HAVE_ENOUGH_DATA: 4
	readonly NETWORK_EMPTY: 0
	readonly NETWORK_IDLE: 1
	readonly NETWORK_LOADING: 2
	readonly NETWORK_NO_SOURCE: 3

	protected constructor (options?: MediaElementOptions)

	src: string
	readonly currentSrc: string
	srcObject: MediaStream | null
	autoplay: boolean
	loop: boolean
	muted: boolean
	defaultMuted: boolean
	volume: number
	playbackRate: number
	defaultPlaybackRate: number
	preservesPitch: boolean
	preload: '' | 'none' | 'metadata' | 'auto'
	crossOrigin: string | null
	controls: boolean
	readonly remote: RemotePlayback
	disableRemotePlayback: boolean

	readonly paused: boolean
	readonly ended: boolean
	readonly seeking: boolean
	readonly readyState: number
	readonly networkState: number
	readonly error: MediaError | null
	readonly duration: number
	currentTime: number
	readonly buffered: TimeRanges
	readonly seekable: TimeRanges
	readonly played: TimeRanges
	readonly audioTracks: AudioTrackList
	readonly videoTracks: VideoTrackList

	fastSeek (time: number): void
	getStartDate (): Date
	canPlayType (type: string): '' | 'maybe' | 'probably'
	captureStream (): MediaStream
	load (): void
	play (): Promise<void>
	pause (): void

	onabort: EventHandler
	oncanplay: EventHandler
	oncanplaythrough: EventHandler
	ondurationchange: EventHandler
	onemptied: EventHandler
	onencrypted: EventHandler
	onended: EventHandler
	onerror: EventHandler
	onloadeddata: EventHandler
	onloadedmetadata: EventHandler
	onloadstart: EventHandler
	onpause: EventHandler
	onplay: EventHandler
	onplaying: EventHandler
	onprogress: EventHandler
	onratechange: EventHandler
	onresize: EventHandler
	onseeked: EventHandler
	onseeking: EventHandler
	onstalled: EventHandler
	onsuspend: EventHandler
	ontimeupdate: EventHandler
	onvolumechange: EventHandler
	onwaiting: EventHandler
	onwaitingforkey: EventHandler
}

export interface RemotePlayback extends EventTarget {
	readonly state: 'disconnected'
	watchAvailability (callback: (available: boolean) => void): Promise<number>
	cancelWatchAvailability (id?: number): Promise<void>
	prompt (): Promise<void>

	onconnecting: EventHandler
	onconnect: EventHandler
	ondisconnect: EventHandler
}

export class HTMLAudioElement extends HTMLMediaElement {
	constructor (src?: string, options?: MediaElementOptions)
}

export interface VideoFrameCallbackMetadata {
	presentationTime: number
	expectedDisplayTime: number
	width: number
	height: number
	mediaTime: number
	presentedFrames: number
	processingDuration: number
}

export interface VideoPlaybackQuality {
	creationTime: number
	totalVideoFrames: number
	droppedVideoFrames: number
	corruptedVideoFrames: number
}

export class HTMLVideoElement extends HTMLMediaElement {
	constructor (options?: MediaElementOptions)

	width: number
	height: number
	poster: string
	playsInline: boolean
	disablePictureInPicture: boolean
	readonly videoWidth: number
	readonly videoHeight: number
	requestVideoFrameCallback (callback: (now: number, metadata: VideoFrameCallbackMetadata) => void): number
	cancelVideoFrameCallback (id: number): void
	getVideoPlaybackQuality (): VideoPlaybackQuality
	requestPictureInPicture (): Promise<never>

	onenterpictureinpicture: EventHandler
	onleavepictureinpicture: EventHandler
}

export class Audio extends HTMLAudioElement {}

export class Video extends HTMLVideoElement {}

export interface AudioFeedPlayer {
	readonly sampleRate: number
	readonly channels: number
	readonly ended: boolean
	readonly closed: boolean
	readonly gain: number
	readInto (channels: Float32Array[], latency?: number): number
	wait (frames?: number): Promise<void>
	close (): void
}

export interface AudioFeedPlayerOptions extends AudioFeedReaderOptions {
	applyVolume?: boolean
}

export function createAudioFeedPlayer (audio: MediaStreamTrack | { feed: AudioFeed | SharedArrayBuffer, control?: SharedArrayBuffer }, options?: AudioFeedPlayerOptions): AudioFeedPlayer

export interface VideoFeedSampler {
	readonly format: FrameFormat
	readonly width: number
	readonly height: number
	readonly ended: boolean
	readonly error: FeedError | null
	readonly closed: boolean
	at (position: VideoFeedPosition): VideoFeedAt
	release (frame: VideoFrame): void
	wait (position: VideoFeedPosition, options?: SignalOptions): Promise<void>
	close (): void
}

export function createVideoFeedSampler (video: MediaStreamTrack | { feed: VideoFeed | SharedArrayBuffer }, options: VideoFeedReaderOptions): VideoFeedSampler
