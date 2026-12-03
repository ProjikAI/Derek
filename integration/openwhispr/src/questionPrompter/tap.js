// The one subscriber on OpenWhispr's live segment stream.
// ipcHandlers.js calls emitSegment() wherever it sends "meeting-transcription-segment" to the
// meeting window, and emitSpeaker() for "meeting-speaker-identified". Nothing else in upstream
// code knows the question prompter exists.
const { EventEmitter } = require("events");

const bus = new EventEmitter();
bus.setMaxListeners(5);

function emitSegment(payload) {
  try {
    bus.emit("segment", payload);
  } catch {
    // A prompter bug must never break transcription.
  }
}

function emitSpeaker(identification) {
  try {
    bus.emit("speaker", identification);
  } catch {
    // ignore
  }
}

module.exports = { bus, emitSegment, emitSpeaker };
