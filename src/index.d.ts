import * as decoders from '@kmamal/media-decoders'
import type { FrameFormat, AudioFeed, AudioFeedReaderOptions, VideoFrame } from '@kmamal/media-decoders'

export { decoders }

export interface VideoOutputOptions {
	format?: FrameFormat
	width?: number
	height?: number
}

export type FetchFunction = (url: string, init?: RequestInit) => Promise<Response>
export type ResolveFunction = (src: string) => string | null

export interface CapturedAudio {
	readonly feed: SharedArrayBuffer
	readonly control: SharedArrayBuffer
}

export type AudioOutputFunction = (audio: CapturedAudio) => (() => void) | void

export interface MediaElementOptions {
	fetch?: FetchFunction
	resolve?: ResolveFunction
	audioOutput?: AudioOutputFunction
	videoOutput?: VideoOutputOptions | false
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

	constructor (options?: MediaElementOptions)

	src: string
	readonly currentSrc: string
	srcObject: null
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

	fastSeek (time: number): void
	getStartDate (): Date
	canPlayType (type: string): '' | 'maybe' | 'probably'
	captureAudio (): CapturedAudio
	load (): void
	play (): Promise<void>
	pause (): void

	onabort: EventHandler
	oncanplay: EventHandler
	oncanplaythrough: EventHandler
	ondurationchange: EventHandler
	onemptied: EventHandler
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
	width: number
	height: number
	poster: string
	playsInline: boolean
	readonly videoWidth: number
	readonly videoHeight: number
	readonly currentFrame: VideoFrame | null
	requestVideoFrameCallback (callback: (now: number, metadata: VideoFrameCallbackMetadata) => void): number
	cancelVideoFrameCallback (id: number): void
	getVideoPlaybackQuality (): VideoPlaybackQuality
}

export class Audio extends HTMLAudioElement {}

export class Video extends HTMLVideoElement {}

export interface FeedPlayer {
	readonly sampleRate: number
	readonly channels: number
	readonly ended: boolean
	readonly closed: boolean
	readInto (channels: Float32Array[], latency?: number): number
	wait (frames?: number): Promise<void>
	close (): void
}

export function createFeedPlayer (audio: { feed: AudioFeed | SharedArrayBuffer, control?: SharedArrayBuffer }, options: AudioFeedReaderOptions): FeedPlayer
