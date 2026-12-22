// Shared FFmpeg input restrictions. Only local files in supported audio formats
// are accepted, so a crafted file cannot make FFmpeg open another local path or
// switch to a network/playlist protocol.
export const FFMPEG_FORMAT_WHITELIST = 'wav,flac,mp3,ogg,aac,asf,aiff,mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,caf,wv,ape,mpc,dsf,w64';
export const FFMPEG_INPUT_GUARDS = Object.freeze([
  '-protocol_whitelist',
  'file',
  '-format_whitelist',
  FFMPEG_FORMAT_WHITELIST,
]);
