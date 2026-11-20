'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { version, build } = require('../package.json');

const root = path.resolve(__dirname, '..');
const artifact = build.win.artifactName.replace('${version}', version).replace('${ext}', 'exe');
const releases = path.join(root, 'release');
fs.mkdirSync(releases, { recursive: true });
fs.renameSync(path.join(root, '.cache', 'build', artifact), path.join(releases, artifact));
console.log('便携版：' + path.join(releases, artifact));
