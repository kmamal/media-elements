const Decoders = require('@kmamal/media-decoders')

const CONTAINERS = {
	'video/mp4': { codecs: null, implied: [] },
	'audio/mp4': { codecs: null, implied: [] },
	'audio/m4a': { codecs: null, implied: [ 'aac' ] },
	'audio/x-m4a': { codecs: null, implied: [ 'aac' ] },
	'video/webm': { codecs: [ 'vp8', 'vp9', 'av1', 'opus', 'vorbis' ], implied: [] },
	'audio/webm': { codecs: [ 'opus', 'vorbis' ], implied: [] },
	'video/ogg': { codecs: [ 'theora', 'vp8', 'opus', 'vorbis', 'flac' ], implied: [] },
	'audio/ogg': { codecs: [ 'opus', 'vorbis', 'flac' ], implied: [] },
	'application/ogg': { codecs: [ 'theora', 'vp8', 'opus', 'vorbis', 'flac' ], implied: [] },
	'audio/wav': { codecs: [ 'pcm_s16le', 'pcm_u8', 'pcm_s24le', 'pcm_s32le', 'pcm_f32le' ], implied: [ 'pcm_s16le' ] },
	'audio/wave': { codecs: [ 'pcm_s16le', 'pcm_u8', 'pcm_s24le', 'pcm_s32le', 'pcm_f32le' ], implied: [ 'pcm_s16le' ] },
	'audio/x-wav': { codecs: [ 'pcm_s16le', 'pcm_u8', 'pcm_s24le', 'pcm_s32le', 'pcm_f32le' ], implied: [ 'pcm_s16le' ] },
	'audio/aiff': { codecs: [], implied: [ 'pcm_s16be' ] },
	'audio/x-aiff': { codecs: [], implied: [ 'pcm_s16be' ] },
	'audio/mpeg': { codecs: [ 'mp3' ], implied: [ 'mp3' ] },
	'audio/mp3': { codecs: [ 'mp3' ], implied: [ 'mp3' ] },
	'audio/flac': { codecs: [ 'flac' ], implied: [ 'flac' ] },
	'audio/x-flac': { codecs: [ 'flac' ], implied: [ 'flac' ] },
	'audio/aac': { codecs: [ 'aac' ], implied: [ 'aac' ] },
	'audio/aacp': { codecs: [ 'aac' ], implied: [ 'aac' ] },
}

const WAV_CODECS = {
	1: 'pcm_s16le',
	3: 'pcm_f32le',
	6: 'pcm_alaw',
	7: 'pcm_mulaw',
}

const codecToDecoder = (codec) => {
	const name = codec.trim()
	const lower = name.toLowerCase()
	if ((/^(?:avc1|avc3)(?:\.|$)/u).test(lower)) { return 'h264' }
	if ((/^(?:hvc1|hev1)(?:\.|$)/u).test(lower)) { return 'hevc' }
	if ((/^(?:vp8|vp8\.0)$/u).test(lower)) { return 'vp8' }
	if ((/^(?:vp9|vp9\.0|vp09\..+)$/u).test(lower)) { return 'vp9' }
	if ((/^av01(?:\.|$)/u).test(lower)) { return 'av1' }
	if (lower === 'theora') { return 'theora' }
	if (lower === 'opus') { return 'opus' }
	if (lower === 'vorbis') { return 'vorbis' }
	if (lower === 'flac') { return 'flac' }
	if ((/^mp4a\.40(?:\.\d+)?$/u).test(lower) || lower === 'mp4a') { return 'aac' }
	if (lower === 'mp4a.69' || lower === 'mp4a.6b' || lower === 'mp3' || lower === 'mp4a.40.34') { return 'mp3' }
	if (WAV_CODECS[lower]) { return WAV_CODECS[lower] }
	return null
}

const parseType = (type) => {
	const [ mime, ...params ] = String(type).split(';')
	let codecs = null
	for (const param of params) {
		const index = param.indexOf('=')
		if (index === -1) { continue }
		const key = param.slice(0, index).trim().toLowerCase()
		if (key !== 'codecs') { continue }
		let value = param.slice(index + 1).trim()
		if (value.startsWith('"') && value.endsWith('"')) { value = value.slice(1, -1) }
		codecs = value.split(',').map((x) => x.trim()).filter(Boolean)
	}
	return { mime: mime.trim().toLowerCase(), codecs }
}

const canPlayType = (type, options = {}) => {
	const { mime, codecs } = parseType(type)
	if (options.audioOnly && mime.startsWith('video/')) { return '' }
	const container = CONTAINERS[mime]
	if (!container) { return '' }

	if (codecs === null || codecs.length === 0) {
		return container.implied.every((name) => Decoders.availableCodecs.includes(name)) ? 'maybe' : ''
	}

	for (const codec of codecs) {
		const decoder = codecToDecoder(codec)
		if (!decoder) { return '' }
		if (container.codecs && !container.codecs.includes(decoder)) { return '' }
		if (!Decoders.availableCodecs.includes(decoder)) { return '' }
	}
	return 'probably'
}

module.exports = {
	canPlayType,
	codecToDecoder,
}
