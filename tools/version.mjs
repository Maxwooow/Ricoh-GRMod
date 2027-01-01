// SPDX-License-Identifier: GPL-2.0-only
/**
 * GR Mod's version numbers, in one place.
 *
 *   node tools/version.mjs                    show them
 *   node tools/version.mjs all 0.9.1          every platform (since 0.9.0 they share one number)
 *   node tools/version.mjs desktop 0.9.1      the desktop program (and the UI's "what's new") only
 *   node tools/version.mjs mobile 0.9.1       the Android and iOS app only; Android's versionCode goes up by one
 *   node tools/version.mjs --check            fail when the places of one number disagree
 *
 * Desktop: package.json (shell/build.sh and the UI read it), package-lock.json and shell/rsrc_windows_amd64.syso (the
 * version in the .exe's file properties; made anew with go-winres, so setting the desktop number needs Go).
 * Mobile: mobile/package.json, mobile/package-lock.json, mobile/android/app/build.gradle (versionName,
 * versionCode) and mobile/ios/App/App.xcodeproj/project.pbxproj (MARKETING_VERSION, both configurations;
 * the iOS build number is the workflow's run number).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const write = (p, t) => writeFileSync(join(ROOT, p), t);

/** One place a number is written: how to read it and how to replace it. */
const place = (file, re, what) => ({
  file, what,
  get() { const m = re.exec(read(file)); if (!m) throw new Error(`${file}: ${what} not found`); return m[2]; },
  getAll() { return [...read(file).matchAll(new RegExp(re.source, 'g'))].map((m) => m[2]); },
  set(v) { write(file, read(file).replace(new RegExp(re.source, 'g'), (_, a, __, c) => a + v + c)); },
});
// package-lock.json: the root package's own two entries (the first "version" lines of the file).
const lock = (file) => ({
  file, what: 'version',
  getAll() { const t = read(file); const m = /^\{\s*"name": "[^"]+",\s*"version": "([^"]+)"[\s\S]*?"packages": \{\s*"": \{\s*"name": "[^"]+",\s*"version": "([^"]+)"/.exec(t); if (!m) throw new Error(`${file}: root version not found`); return [m[1], m[2]]; },
  get() { return this.getAll()[0]; },
  set(v) {
    let n = 0;
    write(file, read(file).replace(/("version": ")[^"]+(")/g, (s, a, c) => (n++ < 2 ? a + v + c : s)));
  },
});

// The Windows resource that `go build` links into the .exe (shell/build.sh, make_resources): the numeric file and product
// versions (VS_FIXEDFILEINFO, after its signature 0xFEEF04BD; the fourth part is 0) and the two strings Explorer shows.
const GO_WINRES = 'github.com/tc-hib/go-winres@v0.3.3';
const resource = (file) => ({
  file, what: 'version',
  getAll() {
    const b = readFileSync(join(ROOT, file)), fixed = b.indexOf(Buffer.from([0xbd, 0x04, 0xef, 0xfe]));
    if (fixed < 0) throw new Error(`${file}: version resource not found`);
    const number = (at) => [b.readUInt16LE(at + 2), b.readUInt16LE(at), b.readUInt16LE(at + 6)].join('.');
    const text = (key) => {
      const k = Buffer.from(key + '\0', 'utf16le'), i = b.indexOf(k);
      if (i < 0) throw new Error(`${file}: ${key} not found`);
      let at = i + k.length, s = '';
      while (b.readUInt16LE(at) === 0) at += 2; // padding
      for (let c; (c = b.readUInt16LE(at)) !== 0; at += 2) s += String.fromCharCode(c);
      return s;
    };
    return [number(fixed + 8), number(fixed + 16), text('FileVersion'), text('ProductVersion')];
  },
  get() { return this.getAll()[0]; },
  set(v) {
    execFileSync('go', ['run', GO_WINRES, 'make', '--in', 'winres/winres.json', '--arch', 'amd64', '--out', 'rsrc', '--product-version', v, '--file-version', v],
      { cwd: join(ROOT, 'shell'), stdio: 'inherit' });
  },
});

// The resource first: without Go nothing is changed.
const DESKTOP = [resource('shell/rsrc_windows_amd64.syso'), place('package.json', /("version"\s*:\s*")([^"]+)(")/, 'version'), lock('package-lock.json')];
const MOBILE = [
  place('mobile/package.json', /("version"\s*:\s*")([^"]+)(")/, 'version'), lock('mobile/package-lock.json'),
  place('mobile/android/app/build.gradle', /(versionName ")([^"]+)(")/, 'versionName'),
  place('mobile/ios/App/App.xcodeproj/project.pbxproj', /(MARKETING_VERSION = )([^;]+)(;)/, 'MARKETING_VERSION'),
];
const CODE = place('mobile/android/app/build.gradle', /(versionCode )(\d+)()/, 'versionCode');

function disagreements(places) {
  const seen = places.flatMap((p) => (p.getAll ? p.getAll() : [p.get()]).map((v) => `${v} (${p.file})`));
  return new Set(seen.map((s) => s.split(' ')[0])).size > 1 ? seen : [];
}

const [cmd, value] = process.argv.slice(2);
if (cmd === '--check') {
  const bad = [...disagreements(DESKTOP), ...disagreements(MOBILE)];
  if (bad.length) { console.error('version numbers disagree:\n  ' + bad.join('\n  ')); process.exit(1); }
  console.log(`versions agree: desktop ${DESKTOP[1].get()}, mobile ${MOBILE[0].get()} (Android versionCode ${CODE.get()})`);
} else if (cmd === 'desktop' || cmd === 'mobile' || cmd === 'all') {
  if (!/^\d+\.\d+\.\d+$/.test(value ?? '')) { console.error(`usage: node tools/version.mjs ${cmd} X.Y.Z`); process.exit(2); }
  if (cmd !== 'mobile') for (const p of DESKTOP) p.set(value);
  if (cmd !== 'desktop') { for (const p of MOBILE) p.set(value); CODE.set(String(Number(CODE.get()) + 1)); }
  if (cmd !== 'mobile') console.log(`desktop ${value}`);
  if (cmd !== 'desktop') console.log(`mobile ${value} (Android versionCode ${CODE.get()})`);
} else if (!cmd) {
  console.log(`desktop ${DESKTOP[1].get()}\nmobile  ${MOBILE[0].get()} (Android versionCode ${CODE.get()})`);
} else {
  console.error('usage: node tools/version.mjs [all X.Y.Z | desktop X.Y.Z | mobile X.Y.Z | --check]'); process.exit(2);
}
