/**
 * @file KMZ parsing and setup-only 50 MB inflated-size cap tests
 * (brief session_briefs/ONBOARDING_BOUNDARY_IMPORT_SCOPE_2026-12-29.md §8, Design #5312).
 */
import { describe, it, expect } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import {
  parseBoundaryFile, unzipKmz, KMZ_TOO_LARGE_MESSAGE,
} from '../../src/utils/geo-import.js';
import { MAX_KMZ_INFLATED_BYTES } from '../../src/features/onboarding/client/boundary-import-ui.js';

/** Build a minimal ZIP local-file-header buffer with one entry. */
function buildZipEntry(name, rawBytes, method = 0) {
  const nameBytes = new TextEncoder().encode(name);
  const payload = method === 8 ? new Uint8Array(deflateRawSync(rawBytes)) : rawBytes;
  const buf = new ArrayBuffer(30 + nameBytes.length + payload.length);
  const view = new DataView(buf);
  view.setUint32(0, 0x04034b50, true);      // local file header signature
  view.setUint16(4, 20, true);              // version needed
  view.setUint16(8, method, true);          // compression method (0=stored, 8=deflate)
  view.setUint32(18, payload.length, true); // compressed size
  view.setUint32(22, rawBytes.length, true);// uncompressed size
  view.setUint16(26, nameBytes.length, true);
  view.setUint16(28, 0, true);              // extra length
  new Uint8Array(buf, 30, nameBytes.length).set(nameBytes);
  new Uint8Array(buf, 30 + nameBytes.length, payload.length).set(payload);
  return buf;
}

const sampleKml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
  <Placemark><name>North 40</name><Polygon><outerBoundaryIs><LinearRing>
    <coordinates>-80.85,35.22,0 -80.84,35.22,0 -80.84,35.23,0 -80.85,35.23,0 -80.85,35.22,0</coordinates>
  </LinearRing></outerBoundaryIs></Polygon></Placemark>
</Document></kml>`;

const holedKml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
  <Placemark><name>Holed</name><Polygon>
    <outerBoundaryIs><LinearRing><coordinates>-80.85,35.22 -80.84,35.22 -80.84,35.23 -80.85,35.23 -80.85,35.22</coordinates></LinearRing></outerBoundaryIs>
    <innerBoundaryIs><LinearRing><coordinates>-80.848,35.222 -80.842,35.222 -80.842,35.228 -80.848,35.228 -80.848,35.222</coordinates></LinearRing></innerBoundaryIs>
  </Polygon></Placemark>
</Document></kml>`;

const kmzFile = (name, buf) => new File([buf], name, { type: 'application/vnd.google-earth.kmz' });

describe('KMZ parsing and setup-only inflated cap', () => {
  it('parses a stored (method 0) KMZ under the cap', async () => {
    const buf = buildZipEntry('doc.kml', new TextEncoder().encode(sampleKml), 0);
    const features = await parseBoundaryFile(kmzFile('stored.kmz', buf), { maxInflatedBytes: MAX_KMZ_INFLATED_BYTES });
    expect(features).toHaveLength(1);
    expect(features[0].name).toBe('North 40');
    expect(features[0].source).toBe('kml');
  });

  it('parses a deflated (method 8) KMZ under the cap', async () => {
    const buf = buildZipEntry('doc.kml', new TextEncoder().encode(sampleKml), 8);
    const features = await parseBoundaryFile(kmzFile('deflated.kmz', buf), { maxInflatedBytes: MAX_KMZ_INFLATED_BYTES });
    expect(features).toHaveLength(1);
    expect(features[0].name).toBe('North 40');
    expect(features[0].source).toBe('kml');
  });

  it('preserves existing KML hole quirk inside KMZ (hole becomes a second outline)', async () => {
    const buf = buildZipEntry('doc.kml', new TextEncoder().encode(holedKml), 8);
    const features = await parseBoundaryFile(kmzFile('holed.kmz', buf), { maxInflatedBytes: MAX_KMZ_INFLATED_BYTES });
    expect(features.map((f) => f.name)).toEqual(['Holed 1', 'Holed 2']);
  });

  it('rejects a stored KMZ whose KML entry exceeds maxInflatedBytes', async () => {
    const raw = new TextEncoder().encode(sampleKml);
    const buf = buildZipEntry('doc.kml', raw, 0);
    await expect(unzipKmz(buf, { maxInflatedBytes: 64 })).rejects.toMatchObject({
      code: 'kmz-too-large',
      message: KMZ_TOO_LARGE_MESSAGE,
    });
  });

  it('rejects a synthetic oversized deflated KMZ while inflating (51 MB against 50 MB cap)', async () => {
    // Highly compressible 51 MB payload compresses to ~50 KB on disk, simulating a zip bomb.
    const head = new TextEncoder().encode('<kml><Document><!--');
    const tail = new TextEncoder().encode('--></Document></kml>');
    const total = 51 * 1024 * 1024;
    const raw = new Uint8Array(total);
    raw.set(head, 0);
    raw.fill(0x20, head.length, total - tail.length);
    raw.set(tail, total - tail.length);
    const buf = buildZipEntry('doc.kml', raw, 8);
    expect(buf.byteLength).toBeLessThan(200 * 1024);

    await expect(parseBoundaryFile(kmzFile('bomb.kmz', buf), { maxInflatedBytes: MAX_KMZ_INFLATED_BYTES }))
      .rejects.toMatchObject({
        code: 'kmz-too-large',
        message: 'That KMZ is too large to read here. Try exporting fewer fields or as GeoJSON.',
      });
  });

  it('leaves the Map importer uncapped when maxInflatedBytes is omitted', async () => {
    const padded = sampleKml.replace('</Document>', '<!--' + 'a'.repeat(4096) + '--></Document>');
    const buf = buildZipEntry('doc.kml', new TextEncoder().encode(padded), 8);
    // Capped call rejects at 1024 bytes:
    await expect(parseBoundaryFile(kmzFile('pad.kmz', buf), { maxInflatedBytes: 1024 }))
      .rejects.toThrow(KMZ_TOO_LARGE_MESSAGE);
    // Uncapped call (Map importer) succeeds:
    const features = await parseBoundaryFile(kmzFile('pad.kmz', buf));
    expect(features).toHaveLength(1);
    expect(features[0].name).toBe('North 40');
  });

  it('rejects invalid KMZ files: non-zip, truncated, unsupported method, bad KML XML', async () => {
    const notZip = new TextEncoder().encode('plain text not a zip').buffer;
    await expect(parseBoundaryFile(kmzFile('bad.kmz', notZip), { maxInflatedBytes: MAX_KMZ_INFLATED_BYTES }))
      .rejects.toThrow('No KML found inside this KMZ file.');

    // Truncated entry (compSize larger than buffer)
    const trunc = new ArrayBuffer(40);
    const tv = new DataView(trunc);
    tv.setUint32(0, 0x04034b50, true);
    tv.setUint16(8, 0, true);
    tv.setUint32(18, 9999, true);
    tv.setUint16(26, 7, true);
    new Uint8Array(trunc, 30, 7).set(new TextEncoder().encode('doc.kml'));
    await expect(parseBoundaryFile(kmzFile('trunc.kmz', trunc), { maxInflatedBytes: MAX_KMZ_INFLATED_BYTES }))
      .rejects.toThrow('This KML file could not be read.');

    // Unsupported compression method (e.g. 9 = Deflate64)
    const unsup = buildZipEntry('doc.kml', new TextEncoder().encode(sampleKml), 0);
    new DataView(unsup).setUint16(8, 9, true);
    await expect(parseBoundaryFile(kmzFile('unsup.kmz', unsup), { maxInflatedBytes: MAX_KMZ_INFLATED_BYTES }))
      .rejects.toThrow('This KMZ uses an unsupported compression method.');

    // Valid zip containing broken XML
    const badXml = buildZipEntry('doc.kml', new TextEncoder().encode('<kml><unclosed>'), 8);
    await expect(parseBoundaryFile(kmzFile('badxml.kmz', badXml), { maxInflatedBytes: MAX_KMZ_INFLATED_BYTES }))
      .rejects.toThrow('This KML file could not be read.');
  });
});
