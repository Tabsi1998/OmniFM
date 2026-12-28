"use strict";

// @discordjs/node-pre-gyp 0.4.5 pipes the downloaded Opus tarball into
// tar.extract({ cwd, strip, onentry }) and expects a writable Node stream
// back. tar 8 takes the archive as `input` and returns a Promise instead, so
// this package hands out tar 8 (with its fixes) and turns only that call into
// a Writable whose data tar 8 reads. It finishes once tar 8 has written every
// entry and fails with tar's error. package.json overrides route
// node-pre-gyp's tar here (#618).
const { PassThrough, Writable } = require("node:stream");
const tar = require("node-tar");

function streamingExtract(options) {
  const input = new PassThrough();
  const extracted = tar.extract({ ...options, input });
  const sink = new Writable({
    write(chunk, encoding, callback) {
      if (input.write(chunk)) callback();
      else input.once("drain", () => callback());
    },
    final(callback) {
      input.end();
      extracted.then(() => callback(), callback);
    },
    destroy(error, callback) {
      input.destroy(error ?? undefined);
      callback(error);
    },
  });
  extracted.catch((error) => {
    // node-pre-gyp reports success on the download's end, which can come
    // before tar is done; a failed extraction must still fail the install.
    console.error(`tar: extracting into ${options.cwd ?? "."} failed: ${error?.message ?? error}`);
    process.exitCode = 1;
    sink.destroy(error);
  });
  return sink;
}

function extract(options, files, callback) {
  const streaming = options && typeof options === "object" && !options.file && options.input === undefined
    && files === undefined && callback === undefined;
  return streaming ? streamingExtract(options) : tar.extract(options, files, callback);
}

module.exports = { ...tar, extract, x: extract };
