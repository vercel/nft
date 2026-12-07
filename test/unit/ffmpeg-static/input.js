const { execFile } = require('child_process');
const ffmpeg = require('ffmpeg-static');

execFile(ffmpeg, ['-version']);
