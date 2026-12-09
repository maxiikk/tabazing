import { describe, it, expect } from 'vitest';
import { parseM3u8, parseMpd, segmentIv, isoDuration, parseXml, estimatedSize } from '../../utils/streams.js';

const MASTER = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="English",LANGUAGE="en",DEFAULT=YES,URI="audio/en.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Greek",LANGUAGE="el",URI="subs/el.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,CODECS="avc1.4d401e,mp4a.40.2",AUDIO="aac"
360/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5000000,AVERAGE-BANDWIDTH=4500000,RESOLUTION=1920x1080,FRAME-RATE=29.970,AUDIO="aac"
https://cdn.b.com/1080/index.m3u8
`;

const MEDIA = `#EXTM3U
#EXT-X-TARGETDURATION:6
#EXT-X-MEDIA-SEQUENCE:7
#EXT-X-MAP:URI="init.mp4"
#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=0x00000000000000000000000000000001
#EXTINF:6.0,
a.m4s
#EXT-X-KEY:METHOD=NONE
#EXTINF:4.5,
#EXT-X-BYTERANGE:1000@0
whole.mp4
#EXTINF:4.5,
#EXT-X-BYTERANGE:500
whole.mp4
#EXT-X-ENDLIST
`;

describe('parseM3u8', () => {
  it('reads a master playlist: its qualities (best first) and its audio and subtitle tracks', () => {
    const playlist = parseM3u8(MASTER, 'https://a.com/v/master.m3u8');
    expect(playlist.type).toBe('master');
    expect(playlist.variants.map((variant) => [variant.height, variant.bandwidth, variant.url])).toEqual([
      [1080, 4500000, 'https://cdn.b.com/1080/index.m3u8'],
      [360, 800000, 'https://a.com/v/360/index.m3u8'],
    ]);
    expect(playlist.audios).toEqual([{
      url: 'https://a.com/v/audio/en.m3u8', group: 'aac', name: 'English', language: 'en', default: true, autoselect: false, channels: 0, characteristics: '',
    }]);
    expect(playlist.subtitles[0]).toMatchObject({ language: 'el', url: 'https://a.com/v/subs/el.m3u8', forced: false });
    expect(playlist.drm).toEqual([]);
  });

  it('reads audio channels, forced subtitles and a DRM session key from a master playlist', () => {
    const playlist = parseM3u8(`#EXTM3U
#EXT-X-SESSION-KEY:METHOD=SAMPLE-AES,URI="data:text/plain;base64,AAAA",KEYFORMAT="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Deutsch 5.1",LANGUAGE="de",AUTOSELECT=YES,CHANNELS="6",URI="de.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="English (forced)",LANGUAGE="en",FORCED=YES,CHARACTERISTICS="public.accessibility.transcribes-spoken-dialog",URI="en.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=1,AUDIO="a",SUBTITLES="s"
v.m3u8
`, 'https://a.com/');
    expect(playlist.audios[0]).toMatchObject({ channels: 6, autoselect: true, language: 'de' });
    expect(playlist.subtitles[0]).toMatchObject({ forced: true, characteristics: 'public.accessibility.transcribes-spoken-dialog' });
    expect(playlist.variants[0]).toMatchObject({ audio: 'a', subtitles: 's' });
    expect(playlist.drm).toEqual(['widevine']);
  });

  it('reads a media playlist: parts, byte ranges, init section, keys and length', () => {
    const playlist = parseM3u8(MEDIA, 'https://a.com/v/index.m3u8');
    expect(playlist).toMatchObject({ type: 'media', duration: 15, live: false, protected: false, fmp4: true, targetDuration: 6 });
    expect(playlist.segments[0]).toMatchObject({ url: 'https://a.com/v/a.m4s', sequence: 7, key: { method: 'AES-128', url: 'https://a.com/v/key.bin' }, map: { url: 'https://a.com/v/init.mp4' } });
    expect(playlist.segments[1].key).toBeUndefined();
    expect(playlist.segments[1].range).toEqual({ offset: 0, length: 1000 });
    expect(playlist.segments[2].range).toEqual({ offset: 1000, length: 500 });
  });

  it('knows a live stream and one under DRM', () => {
    expect(parseM3u8('#EXTM3U\n#EXTINF:2,\na.ts\n', 'https://a.com/').live).toBe(true);
    expect(parseM3u8('#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://x",KEYFORMAT="com.apple.streamingkeydelivery"\n#EXTINF:2,\na.ts\n#EXT-X-ENDLIST', 'https://a.com/').protected).toBe(true);
  });

  it('names the DRM system of each kind of key, and takes plain AES-128 for no DRM', () => {
    const drmOf = (key) => parseM3u8(`#EXTM3U\n#EXT-X-KEY:${key}\n#EXTINF:2,\na.ts\n#EXT-X-ENDLIST`, 'https://a.com/');
    expect(drmOf('METHOD=SAMPLE-AES,URI="skd://x",KEYFORMAT="com.apple.streamingkeydelivery"').drm).toEqual(['fairplay']);
    expect(drmOf('METHOD=SAMPLE-AES-CTR,URI="data:x",KEYFORMAT="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"').drm).toEqual(['widevine']);
    expect(drmOf('METHOD=SAMPLE-AES-CTR,URI="data:x",KEYFORMAT="com.microsoft.playready"').drm).toEqual(['playready']);
    expect(drmOf('METHOD=ISO-23001-7,URI="data:x",KEYFORMAT="urn:uuid:9a04f079-9840-4286-ab92-e65be0885f95"').drm).toEqual(['playready']);
    expect(drmOf('METHOD=SAMPLE-AES,URI="https://k/1"')).toMatchObject({ protected: true, drm: ['sample-aes'] });
    expect(drmOf('METHOD=AES-128,URI="key.bin"')).toMatchObject({ protected: false, drm: [] });
    expect(drmOf('METHOD=AES-128,URI="skd://x",KEYFORMAT="com.apple.streamingkeydelivery"')).toMatchObject({ protected: true, drm: ['fairplay'] });
  });

  it('counts discontinuities and keeps the media sequence', () => {
    const playlist = parseM3u8(`#EXTM3U
#EXT-X-TARGETDURATION:2
#EXT-X-MEDIA-SEQUENCE:40
#EXT-X-DISCONTINUITY-SEQUENCE:3
#EXTINF:2,
a.ts
#EXT-X-DISCONTINUITY
#EXTINF:2,
ad.ts
#EXTINF:2,
ad2.ts
`, 'https://a.com/');
    expect(playlist).toMatchObject({ live: true, mediaSequence: 40, targetDuration: 2 });
    expect(playlist.segments.map((segment) => [segment.sequence, segment.discontinuity])).toEqual([[40, 3], [41, 4], [42, 4]]);
  });

  it('a playlist signed for CloudFront passes its signature on to its parts on the same host', () => {
    const signed = 'https://cdn.loom.com/s/v.m3u8?Policy=p&Signature=s&Key-Pair-Id=k';
    const playlist = parseM3u8('#EXTM3U\n#EXTINF:2,\na.ts\n#EXTINF:2,\nb.ts?Signature=own&Key-Pair-Id=o\n#EXTINF:2,\nhttps://other.example/c.ts\n#EXT-X-ENDLIST', signed);
    expect(playlist.segments.map((segment) => segment.url)).toEqual([
      'https://cdn.loom.com/s/a.ts?Policy=p&Signature=s&Key-Pair-Id=k', 'https://cdn.loom.com/s/b.ts?Signature=own&Key-Pair-Id=o', 'https://other.example/c.ts',
    ]);
  });

  it('refuses what isn\'t a playlist', () => {
    expect(() => parseM3u8('<html>', 'https://a.com/')).toThrow();
  });
});

describe('segmentIv', () => {
  it('is the key\'s IV, else the sequence number', () => {
    expect([...segmentIv({ key: { iv: '0x0102' } })].slice(14)).toEqual([1, 2]);
    expect([...segmentIv({ sequence: 258 })].slice(12)).toEqual([0, 0, 1, 2]);
  });
});

describe('XML and durations', () => {
  it('reads elements, attributes and text, without prefixes', () => {
    const root = parseXml('<?xml version="1.0"?><!-- c --><a x="1 &amp; 2"><cenc:pssh>abc</cenc:pssh><b y=\'2\'/></a>');
    const a = root.children[0];
    expect(a.attributes.x).toBe('1 & 2');
    expect(a.children.map((child) => child.name)).toEqual(['pssh', 'b']);
    expect(a.children[0].text).toBe('abc');
  });

  it('reads ISO 8601 durations', () => {
    expect(isoDuration('PT1H2M3.5S')).toBe(3723.5);
    expect(isoDuration('P1DT1S')).toBe(86401);
    expect(isoDuration('nonsense')).toBe(0);
  });

  it('estimates a size', () => {
    expect(estimatedSize(8000, 10)).toBe(10000);
    expect(estimatedSize(0, 10)).toBe(0);
  });
});

describe('parseMpd', () => {
  const TEMPLATE = `<?xml version="1.0"?>
<MPD type="static" mediaPresentationDuration="PT10S"><BaseURL>https://cdn.a.com/v/</BaseURL><Period>
  <AdaptationSet mimeType="video/mp4" contentType="video">
    <SegmentTemplate media="$RepresentationID$/seg-$Number%03d$.m4s" initialization="$RepresentationID$/init.mp4" startNumber="1" timescale="1000" duration="4000"/>
    <Representation id="hd" bandwidth="3000000" width="1280" height="720"/>
    <Representation id="sd" bandwidth="800000" width="640" height="360"/>
  </AdaptationSet>
  <AdaptationSet mimeType="audio/mp4" contentType="audio" lang="en">
    <Representation id="a1" bandwidth="128000"><SegmentTemplate media="a/$Time$.m4s" initialization="a/init.mp4" timescale="10">
      <SegmentTimeline><S t="0" d="40" r="1"/><S d="20"/></SegmentTimeline></SegmentTemplate></Representation>
  </AdaptationSet>
</Period></MPD>`;

  it('reads representations from SegmentTemplates, numbered and timed', () => {
    const manifest = parseMpd(TEMPLATE, 'https://a.com/m.mpd');
    expect(manifest).toMatchObject({ duration: 10, live: false, protected: false });
    const [hd, sd, audio] = manifest.representations;
    expect([hd.id, sd.id, audio.id]).toEqual(['hd', 'sd', 'a1']);
    expect(hd).toMatchObject({ kind: 'video', height: 720, bandwidth: 3000000 });
    expect(hd.segments.map((segment) => segment.url)).toEqual([
      'https://cdn.a.com/v/hd/init.mp4', 'https://cdn.a.com/v/hd/seg-001.m4s', 'https://cdn.a.com/v/hd/seg-002.m4s', 'https://cdn.a.com/v/hd/seg-003.m4s',
    ]);
    expect(audio.kind).toBe('audio');
    expect(audio.segments.map((segment) => segment.url.split('/v/')[1])).toEqual(['a/init.mp4', 'a/0.m4s', 'a/40.m4s', 'a/80.m4s']);
  });

  it('reads SegmentLists, single files and DRM', () => {
    const manifest = parseMpd(`<MPD mediaPresentationDuration="PT4S"><Period><AdaptationSet mimeType="video/mp4">
      <ContentProtection schemeIdUri="urn:uuid:edef8ba9"/>
      <Representation id="1" bandwidth="1"><SegmentList><Initialization sourceURL="i.mp4" range="0-99"/><SegmentURL media="s1.m4s"/><SegmentURL media="all.mp4" mediaRange="100-199"/></SegmentList></Representation>
      <Representation id="2" bandwidth="2"><BaseURL>file.mp4</BaseURL></Representation>
    </AdaptationSet></Period></MPD>`, 'https://a.com/x/m.mpd');
    expect(manifest.protected).toBe(true);
    const [second, first] = manifest.representations;
    expect(second.url).toBe('https://a.com/x/file.mp4');
    expect(first.segments).toEqual([
      { url: 'https://a.com/x/i.mp4', init: true, range: { offset: 0, length: 100 } },
      { url: 'https://a.com/x/s1.m4s' },
      { url: 'https://a.com/x/all.mp4', range: { offset: 100, length: 100 } },
    ]);
  });

  it('knows a live manifest', () => {
    expect(parseMpd('<MPD type="dynamic"><Period/></MPD>', 'https://a.com/').live).toBe(true);
  });

  it('names the DRM systems of ContentProtection, and reads labels, roles, channels and frame rates', () => {
    const manifest = parseMpd(`<MPD mediaPresentationDuration="PT4S"><Period>
      <AdaptationSet contentType="video" mimeType="video/mp4" frameRate="30000/1001">
        <ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cenc"/>
        <ContentProtection schemeIdUri="urn:uuid:EDEF8BA9-79D6-4ACE-A3C8-27DCD51D21ED"/>
        <ContentProtection schemeIdUri="urn:uuid:9a04f079-9840-4286-ab92-e65be0885f95"/>
        <Representation id="v" bandwidth="1" height="720"><BaseURL>v.mp4</BaseURL></Representation>
      </AdaptationSet>
      <AdaptationSet contentType="audio" mimeType="audio/mp4" lang="fr"><Label>Français</Label><Role schemeIdUri="urn:mpeg:dash:role:2011" value="dub"/>
        <AudioChannelConfiguration schemeIdUri="urn:mpeg:dash:23003:3:audio_channel_configuration:2011" value="2"/>
        <Representation id="a" bandwidth="1"><BaseURL>a.mp4</BaseURL></Representation>
      </AdaptationSet>
    </Period></MPD>`, 'https://a.com/');
    expect(manifest.drm).toEqual(['widevine', 'playready']);
    const [video, audio] = manifest.representations;
    expect(video).toMatchObject({ protected: true, frameRate: 29.97 });
    expect(audio).toMatchObject({ protected: false, drm: [], language: 'fr', label: 'Français', role: 'dub', channels: 2 });
    const cencOnly = parseMpd('<MPD><Period><AdaptationSet mimeType="video/mp4"><ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011"/><Representation id="v"/></AdaptationSet></Period></MPD>', 'https://a.com/');
    expect(cencOnly.drm).toEqual(['cenc']);
  });

  it('lists a live template\'s parts that are out now, as far back as the time shift buffer', () => {
    const start = Date.parse('2026-01-01T00:00:00Z');
    const text = `<MPD type="dynamic" availabilityStartTime="2026-01-01T00:00:00Z" timeShiftBufferDepth="PT10S" minimumUpdatePeriod="PT2S"><Period start="PT0S">
      <AdaptationSet mimeType="video/mp4" contentType="video"><SegmentTemplate media="v/$Number$.m4s" initialization="v/init.mp4" startNumber="1" timescale="1" duration="2"/>
      <Representation id="v" bandwidth="1"/></AdaptationSet></Period></MPD>`;
    const manifest = parseMpd(text, 'https://a.com/', { now: start + 61000 });
    expect(manifest).toMatchObject({ live: true, minimumUpdatePeriod: 2, timeShiftBufferDepth: 10 });
    const segments = manifest.representations[0].segments;
    expect(segments[0]).toMatchObject({ init: true });
    expect(segments.slice(1).map((segment) => segment.number)).toEqual([26, 27, 28, 29, 30]);
    const later = parseMpd(text, 'https://a.com/', { now: start + 63000 }).representations[0].segments;
    expect(later[later.length - 1]).toMatchObject({ number: 31, url: 'https://a.com/v/31.m4s' });
  });

  it('numbers and times a live SegmentTimeline\'s parts', () => {
    const manifest = parseMpd(`<MPD type="dynamic"><Period><AdaptationSet mimeType="audio/mp4">
      <SegmentTemplate media="a/$Time$.m4s" timescale="1000" startNumber="100"><SegmentTimeline><S t="5000" d="2000" r="2"/></SegmentTimeline></SegmentTemplate>
      <Representation id="a" bandwidth="1"/></AdaptationSet></Period></MPD>`, 'https://a.com/');
    expect(manifest.representations[0].segments.map((segment) => [segment.number, segment.time, segment.url.slice(-9)])).toEqual([
      [100, 5000, '/5000.m4s'], [101, 7000, '/7000.m4s'], [102, 9000, '/9000.m4s'],
    ]);
  });
});
