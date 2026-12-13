/**
 * @file #437 PR D D1b-2 slice 4 — reads the `turn` action's text/event-stream (brief §15 ruling 3).
 *
 * Frames are `event: <name>\ndata: <json>\n\n`. Only the six events the function sends are passed
 * on (delta, tool, preview, done, error, sections); anything else is dropped. A frame whose data is
 * not JSON is dropped too. The stream never carries tool arguments, tokens or response ids.
 */
export const TURN_EVENTS = Object.freeze(['delta', 'tool', 'preview', 'done', 'error', 'sections', 'mapping']);

/** One parsed frame, or null when it is not one of TURN_EVENTS. */
export function parseFrame(block) {
  let event = null;
  const data = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
  }
  if (!TURN_EVENTS.includes(event)) return null;
  try {
    return { event, data: data.length ? JSON.parse(data.join('\n')) : null };
  } catch {
    return null;
  }
}

/** A push parser: feed text chunks, get complete frames back. */
export function createFrameReader() {
  let buffer = '';
  return {
    push(text) {
      buffer += text.replace(/\r\n/g, '\n');
      const frames = [];
      let at;
      while ((at = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, at);
        buffer = buffer.slice(at + 2);
        const frame = parseFrame(block);
        if (frame) frames.push(frame);
      }
      return frames;
    },
    end() {
      const rest = buffer.trim();
      buffer = '';
      const frame = rest ? parseFrame(rest) : null;
      return frame ? [frame] : [];
    },
  };
}

/** Reads a fetch Response body to the end, calling onFrame for each frame in order. */
export async function readTurnStream(response, onFrame) {
  const reader = response.body?.getReader?.();
  const frames = createFrameReader();
  if (!reader) {
    const text = await response.text();
    for (const f of [...frames.push(text), ...frames.end()]) onFrame(f);
    return;
  }
  const decoder = new globalThis.TextDecoder();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    for (const f of frames.push(decoder.decode(value, { stream: true }))) onFrame(f);
  }
  for (const f of [...frames.push(decoder.decode()), ...frames.end()]) onFrame(f);
}
