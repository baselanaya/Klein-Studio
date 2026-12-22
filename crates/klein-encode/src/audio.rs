//! Sound: each track decoded and resampled to 48 kHz stereo, placed, trimmed, faded and mixed in memory, then
//! encoded to AAC. The longest export is 120 s: 46 MB of samples at most, so nothing streams.
use crate::Track;
use ffmpeg_next::{self as ff, ChannelLayout, Rational, codec, format};

pub const RATE: u32 = 48_000;
const PLANAR: format::Sample = format::Sample::F32(format::sample::Type::Planar);
const PACKED: format::Sample = format::Sample::F32(format::sample::Type::Packed);

/// Samples, left and right, kept from a decoded file: none before `skip`, none past `limit` after that.
struct Kept {
    out: [Vec<f32>; 2],
    skip: usize,
    limit: usize,
}

impl Kept {
    fn push(&mut self, frame: &ff::frame::Audio) {
        let n = frame.samples();
        let from = self.skip.min(n);
        self.skip -= from;
        let to = n.min(from + self.limit - self.out[0].len());
        for (c, side) in self.out.iter_mut().enumerate() {
            side.extend_from_slice(&frame.plane::<f32>(c)[from..to]);
        }
    }

    fn full(&self) -> bool {
        self.out[0].len() >= self.limit
    }
}

/// The rates a file may have: a made-up 1 Hz would ask for 48,000 output samples for each one it holds.
const RATES: std::ops::RangeInclusive<u32> = 8_000..=384_000;

/// A file's samples, left and right, from `from` seconds into it, at most `max` seconds of them: only what is kept
/// is held, so a long file costs only the part that is played.
pub fn decode(path: &str, from: f64, max: f64) -> Result<[Vec<f32>; 2], String> {
    let why = |e: ff::Error| format!("{path}: {e}");
    // the file alone, read as one of the sound formats the daemon takes: never a playlist (HLS, DASH, concat) that
    // names another file or a URL
    let mut only = ff::Dictionary::new();
    only.set("protocol_whitelist", "file");
    only.set("format_whitelist", "wav,mp3,flac,ogg,mov,matroska");
    let mut input = format::input_with_dictionary(&path, only).map_err(why)?;
    let stream = input.streams().best(ff::media::Type::Audio).ok_or_else(|| format!("{path}: no sound in it"))?;
    let index = stream.index();
    let mut decoder =
        codec::context::Context::from_parameters(stream.parameters()).and_then(|c| c.decoder().audio()).map_err(why)?;
    // a player keeps silent until a stream that starts after the file does (a picture from 0, sound from 1 s); the
    // file's own start counts as 0, so an MP3's encoder delay moves nothing.
    // shortcut: only where the stream starts is kept, not a gap inside it; read each frame's time once one is seen
    let lead = match (stream.start_time(), unsafe { (*input.as_ptr()).start_time }) {
        (s, f) if s != ff::ffi::AV_NOPTS_VALUE && f != ff::ffi::AV_NOPTS_VALUE => {
            s as f64 * f64::from(stream.time_base()) - f as f64 / ff::ffi::AV_TIME_BASE as f64
        }
        _ => 0.0,
    };
    let lead = (lead.max(0.0) * RATE as f64).round() as usize;
    let skip = (from.max(0.0) * RATE as f64).round() as usize;
    let limit = (max.max(0.0) * RATE as f64).ceil() as usize;
    let pad = lead.saturating_sub(skip).min(limit);
    let mut out = Kept { out: [vec![0f32; pad], vec![0f32; pad]], skip: skip.saturating_sub(lead), limit };
    let flush = |r: &mut ff::software::resampling::Context, out: &mut Kept| -> Result<(), ff::Error> {
        loop {
            let mut rest = ff::frame::Audio::new(PLANAR, 4096, ChannelLayout::STEREO);
            r.flush(&mut rest)?;
            if rest.samples() == 0 {
                return Ok(());
            }
            out.push(&rest);
        }
    };
    // room for what one input frame becomes: the resampler keeps what does not fit for later, and the end is lost
    let room = |samples: usize, rate: u32| samples * (RATE as usize).div_ceil(rate.max(1) as usize) + 256;
    // a resampler for what each frame really is: a file may change its channels, format or rate part way (chained
    // Ogg, joined MP3), and a layout that claims more channels than the frame holds reads past its planes
    let mut resampler: Option<(ff::software::resampling::Context, (format::Sample, u32, u64))> = None;
    let mut decoded = ff::frame::Audio::empty();
    let mut take = |decoder: &mut ff::decoder::Audio, out: &mut Kept| -> Result<(), ff::Error> {
        while !out.full() && decoder.receive_frame(&mut decoded).is_ok() {
            // only a native-order layout is used as it is: it is a bit mask, with nothing on the heap. Any other (none
            // named, a custom map, ambisonics) is freed and replaced by the usual one for the frame's channel count,
            // so nothing kept past this frame points into memory the frame owns
            let channels = decoded.channels() as i32;
            if decoded.channel_layout().0.order != ff::ffi::AVChannelOrder::AV_CHANNEL_ORDER_NATIVE {
                unsafe { ff::ffi::av_channel_layout_uninit(&mut (*decoded.as_mut_ptr()).ch_layout) };
                decoded.set_channel_layout(ChannelLayout::default(channels));
            }
            let layout = decoded.channel_layout();
            if channels <= 0
                || layout.0.order != ff::ffi::AVChannelOrder::AV_CHANNEL_ORDER_NATIVE
                || layout.channels() != channels
                || !RATES.contains(&decoded.rate())
            {
                return Err(ff::Error::InvalidData);
            }
            let now = (decoded.format(), decoded.rate(), layout.bits());
            if resampler.as_ref().is_none_or(|(_, was)| *was != now) {
                if let Some((mut old, _)) = resampler.take() {
                    flush(&mut old, out)?;
                }
                let r =
                    ff::software::resampling::Context::get(now.0, layout, now.1, PLANAR, ChannelLayout::STEREO, RATE)?;
                resampler = Some((r, now));
            }
            let (r, _) = resampler.as_mut().expect("made above");
            let mut resampled = ff::frame::Audio::new(PLANAR, room(decoded.samples(), now.1), ChannelLayout::STEREO);
            r.run(&decoded, &mut resampled)?;
            out.push(&resampled);
        }
        Ok(())
    };
    for (s, packet) in input.packets() {
        if out.full() {
            break;
        }
        if s.index() == index {
            // a damaged packet is skipped, as a player would
            if decoder.send_packet(&packet).is_ok() {
                take(&mut decoder, &mut out).map_err(why)?;
            }
        }
    }
    let _ = decoder.send_eof();
    take(&mut decoder, &mut out).map_err(why)?;
    if let Some((mut r, _)) = resampler {
        flush(&mut r, &mut out).map_err(why)?;
    }
    Ok(out.out)
}

/// The size a frame is shown at: its pixels widened (or heightened) by its sample aspect ratio, the frame's or the
/// container's, whichever stretches more, as a player may take either.
fn shown(frame: &ff::frame::Video, stream: Rational) -> (u32, u32) {
    let (mut w, mut h) = (frame.width() as f64, frame.height() as f64);
    let mut stretch = 1.0f64;
    for r in [frame.aspect_ratio(), stream] {
        if r.numerator() > 0 && r.denominator() > 0 {
            let x = r.numerator() as f64 / r.denominator() as f64;
            stretch = if (x.max(1.0 / x)) > stretch.max(1.0 / stretch) { x } else { stretch };
        }
    }
    if stretch > 1.0 {
        w *= stretch
    } else {
        h /= stretch
    }
    (w.round().min(u32::MAX as f64) as u32, h.round().min(u32::MAX as f64) as u32)
}

/// A clip's picture size, length in seconds, frame rate and codec, once one frame of it has decoded: what the daemon
/// checks before it keeps a video file. Only codecs a browser decodes, since the editor draws the frames.
pub fn video_info(path: &str) -> Result<(u32, u32, f64, f64, &'static str), String> {
    let why = |e: ff::Error| format!("{path}: {e}");
    let mut only = ff::Dictionary::new();
    only.set("protocol_whitelist", "file");
    only.set("format_whitelist", "mov,matroska");
    let mut input = format::input_with_dictionary(&path, only).map_err(why)?;
    let stream = input.streams().best(ff::media::Type::Video).ok_or_else(|| format!("{path}: no video in it"))?;
    let index = stream.index();
    let codec = match stream.parameters().id() {
        codec::Id::H264 => "h264",
        codec::Id::VP8 => "vp8",
        codec::Id::VP9 => "vp9",
        codec::Id::AV1 => "av1",
        other => return Err(format!("{path}: {other:?} video; H.264, VP8, VP9 or AV1 plays in every browser")),
    };
    let rate = stream.avg_frame_rate();
    let fps = if rate.denominator() > 0 { rate.numerator() as f64 / rate.denominator() as f64 } else { 0.0 };
    let mut seconds = input.duration() as f64 / ff::ffi::AV_TIME_BASE as f64;
    if seconds <= 0.0 {
        seconds = stream.duration() as f64 * f64::from(stream.time_base());
    }
    let stream_aspect = Rational::from(unsafe { (*stream.as_ptr()).sample_aspect_ratio });
    let mut decoder =
        codec::context::Context::from_parameters(stream.parameters()).and_then(|c| c.decoder().video()).map_err(why)?;
    let mut frame = ff::frame::Video::empty();
    for (s, packet) in input.packets() {
        if s.index() != index || decoder.send_packet(&packet).is_err() {
            continue;
        }
        if decoder.receive_frame(&mut frame).is_ok() {
            let (w, h) = shown(&frame, stream_aspect);
            return Ok((w, h, seconds, fps, codec));
        }
    }
    let _ = decoder.send_eof();
    match decoder.receive_frame(&mut frame) {
        Ok(()) => {
            let (w, h) = shown(&frame, stream_aspect);
            Ok((w, h, seconds, fps, codec))
        }
        Err(_) => Err(format!("{path}: no frame of it decodes")),
    }
}

/// The tracks laid over `seconds` of silence: each from `start`, its file from `trim_in` to `trim_out`, at its
/// gain, faded in and out over its own span. What sums past full scale is clipped. `read(track, from, seconds)`
/// gives a track's samples, read one track at a time so only one is held besides the mix.
pub fn mix<E>(
    tracks: &[Track],
    seconds: f64,
    mut read: impl FnMut(&Track, f64, f64) -> Result<[Vec<f32>; 2], E>,
) -> Result<[Vec<f32>; 2], E> {
    let len = (seconds * RATE as f64).round() as usize;
    let mut out = [vec![0f32; len], vec![0f32; len]];
    for t in tracks {
        let plays = (seconds - t.start).min(t.trim_out.map_or(f64::INFINITY, |o| o - t.trim_in));
        if plays <= 0.0 {
            continue;
        }
        let samples = read(t, t.trim_in, plays)?;
        let at = (t.start * RATE as f64).round() as usize;
        let span = samples[0].len().min(len.saturating_sub(at));
        let gain = 10f32.powf(t.gain_db as f32 / 20.0);
        let (fade_in, fade_out) = ((t.fade_in * RATE as f64) as usize, (t.fade_out * RATE as f64) as usize);
        for k in 0..span {
            let mut g = gain;
            if k < fade_in {
                g *= k as f32 / fade_in as f32;
            }
            if span - k <= fade_out {
                g *= (span - k) as f32 / fade_out as f32;
            }
            for c in 0..2 {
                out[c][at + k] += samples[c][k] * g;
            }
        }
    }
    for side in &mut out {
        for v in side.iter_mut() {
            *v = v.clamp(-1.0, 1.0);
        }
    }
    Ok(out)
}

/// An AAC encoder for 48 kHz stereo, opened.
/// `aac` for an MP4, `libopus` for a WebM: stereo at 48 kHz, 192 kb/s.
pub fn encoder(name: &str, global_header: bool) -> Result<ff::encoder::Audio, ff::Error> {
    let found = ff::encoder::find_by_name(name).ok_or(ff::Error::EncoderNotFound)?;
    let mut enc = codec::context::Context::new_with_codec(found).encoder().audio()?;
    enc.set_rate(RATE as i32);
    // libopus takes samples interleaved, AAC planar
    enc.set_format(if name == "libopus" { PACKED } else { PLANAR });
    enc.set_channel_layout(ChannelLayout::STEREO);
    enc.set_bit_rate(192_000);
    enc.set_time_base(Rational::new(1, RATE as i32));
    if global_header {
        enc.set_flags(codec::Flags::GLOBAL_HEADER);
    }
    enc.open_as(found)
}

/// The mix as encoded packets, times in samples (1 / 48,000 s).
pub fn encode(enc: &mut ff::encoder::Audio, mix: &[Vec<f32>; 2]) -> Result<Vec<ff::Packet>, ff::Error> {
    let size = (enc.frame_size() as usize).max(1);
    let mut packets = Vec::new();
    let drain = |enc: &mut ff::encoder::Audio, packets: &mut Vec<ff::Packet>| {
        let mut p = ff::Packet::empty();
        while enc.receive_packet(&mut p).is_ok() {
            packets.push(p.clone());
        }
    };
    for at in (0..mix[0].len()).step_by(size) {
        let n = size.min(mix[0].len() - at);
        let mut frame = ff::frame::Audio::new(enc.format(), n, ChannelLayout::STEREO);
        frame.set_rate(RATE);
        if enc.format() == PACKED {
            let both = frame.plane_mut::<(f32, f32)>(0);
            for (k, pair) in both[..n].iter_mut().enumerate() {
                *pair = (mix[0][at + k], mix[1][at + k]);
            }
        } else {
            for (c, side) in mix.iter().enumerate() {
                frame.plane_mut::<f32>(c)[..n].copy_from_slice(&side[at..at + n]);
            }
        }
        frame.set_pts(Some(at as i64));
        enc.send_frame(&frame)?;
        drain(enc, &mut packets);
    }
    enc.send_eof()?;
    drain(enc, &mut packets);
    Ok(packets)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What `decode` gives for samples held in memory.
    fn from_memory(samples: [Vec<f32>; 2]) -> impl FnMut(&Track, f64, f64) -> Result<[Vec<f32>; 2], ()> {
        move |_, from, seconds| {
            let first = ((from * RATE as f64).round() as usize).min(samples[0].len());
            let last = (first + (seconds * RATE as f64).ceil() as usize).min(samples[0].len());
            Ok([samples[0][first..last].to_vec(), samples[1][first..last].to_vec()])
        }
    }

    fn track(start: f64, trim_in: f64, trim_out: Option<f64>, gain_db: f64, fade_in: f64, fade_out: f64) -> Track {
        Track { path: String::new(), start, trim_in, trim_out, gain_db, fade_in, fade_out }
    }

    #[test]
    fn a_track_lands_at_its_start_trimmed_and_at_its_gain() {
        let ones = [vec![1f32; RATE as usize], vec![0.5f32; RATE as usize]];
        let out = mix(&[track(0.5, 0.25, Some(0.75), -6.0, 0.0, 0.0)], 2.0, from_memory(ones)).unwrap();
        let at = |s: f64| out[0][(s * RATE as f64) as usize];
        assert_eq!((at(0.49), at(1.01)), (0.0, 0.0));
        assert!((at(0.5) - 0.501).abs() < 0.01 && (at(0.99) - 0.501).abs() < 0.01);
        assert!((out[1][(0.6 * RATE as f64) as usize] - 0.25).abs() < 0.01);
    }

    #[test]
    fn fades_ramp_from_and_to_silence_and_the_sum_is_clipped() {
        let ones = || [vec![1f32; RATE as usize], vec![1f32; RATE as usize]];
        let out = mix(&[track(0.0, 0.0, None, 0.0, 0.5, 0.5)], 1.0, from_memory(ones())).unwrap();
        assert!(out[0][0] < 0.01 && (out[0][RATE as usize / 4] - 0.5).abs() < 0.01);
        assert!(out[0][RATE as usize - 1] < 0.01);
        let loud = mix(
            &[track(0.0, 0.0, None, 6.0, 0.0, 0.0), track(0.0, 0.0, None, 0.0, 0.0, 0.0)],
            1.0,
            from_memory(ones()),
        )
        .unwrap();
        assert_eq!(loud[0][100], 1.0);
    }

    #[test]
    fn a_playlist_is_never_followed_to_another_file() {
        let dir = std::env::temp_dir().join(format!("klein-audio-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut wav = b"RIFF\x24\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x80\xbb\x00\x00\x00\x77\x01\x00\x02\x00\x10\x00data\x00\x00\x00\x00".to_vec();
        wav.extend(std::iter::repeat_n(0u8, 9600));
        std::fs::write(dir.join("other.wav"), &wav).unwrap();
        for (name, body) in [
            ("a.mp3", "ID3\x04\x00\x00\x00\x00\x00\x00ffconcat version 1.0\nfile other.wav\n"),
            ("b.mp3", "ID3\x04\x00\x00\x00\x00\x00\x00#EXTM3U\n#EXTINF:1,\nother.wav\n"),
            ("c.m3u8", "#EXTM3U\n#EXTINF:1,\nother.wav\n#EXT-X-ENDLIST\n"),
            ("d.txt", "ffconcat version 1.0\nfile other.wav\n"),
        ] {
            std::fs::write(dir.join(name), body).unwrap();
            assert!(decode(dir.join(name).to_str().unwrap(), 0.0, 1.0).is_err(), "{name} was read");
        }
        assert!(decode(dir.join("other.wav").to_str().unwrap(), 0.0, 1.0).is_ok());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_file_that_changes_channels_and_rate_part_way_is_read_to_its_end() {
        let dir = std::env::temp_dir().join(format!("klein-joined-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let make = |name: &str, rate: u32, channels: u32| {
            std::process::Command::new("ffmpeg")
                .args(["-v", "error", "-y", "-f", "lavfi", "-i", &format!("sine=f=440:r={rate}:d=1")])
                .args(["-ac", &channels.to_string(), dir.join(name).to_str().unwrap()])
                .status()
                .is_ok_and(|s| s.success())
        };
        if !(make("a.mp3", 44_100, 1) && make("b.mp3", 48_000, 2)) {
            eprintln!("skipped: no ffmpeg to make the files with");
            return;
        }
        let joined = [std::fs::read(dir.join("a.mp3")).unwrap(), std::fs::read(dir.join("b.mp3")).unwrap()].concat();
        std::fs::write(dir.join("joined.mp3"), joined).unwrap();
        let s = decode(dir.join("joined.mp3").to_str().unwrap(), 0.0, 10.0).unwrap();
        let seconds = s[0].len() as f64 / RATE as f64;
        assert!((1.95..2.2).contains(&seconds), "{seconds} s");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_rate_no_sound_has_is_refused_before_anything_is_made_for_it() {
        let path = std::env::temp_dir().join(format!("klein-rate-{}.wav", std::process::id()));
        let wav = |rate: u32| {
            let mut b = b"RIFF\x24\x10\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00".to_vec();
            b.extend(rate.to_le_bytes());
            b.extend((rate * 2).to_le_bytes());
            b.extend(b"\x02\x00\x10\x00data\x00\x10\x00\x00");
            b.extend(std::iter::repeat_n(0u8, 4096));
            b
        };
        std::fs::write(&path, wav(1)).unwrap();
        assert!(decode(path.to_str().unwrap(), 0.0, 1.0).is_err());
        std::fs::write(&path, wav(8_000)).unwrap();
        assert!(decode(path.to_str().unwrap(), 0.0, 1.0).is_ok());
        std::fs::remove_file(&path).unwrap();
    }

    #[test]
    fn a_file_is_read_from_where_it_is_trimmed_for_as_long_as_it_plays() {
        let path = std::env::temp_dir().join(format!("klein-trim-{}.wav", std::process::id()));
        // 1 s of 48 kHz mono, 16-bit: silent for the first half, 0.5 after
        let mut b = b"RIFF\x24\x77\x01\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x80\xbb\x00\x00\x00\x77\x01\x00\x02\x00\x10\x00data\x00\x77\x01\x00".to_vec();
        for k in 0..48_000 {
            b.extend((if k < 24_000 { 0i16 } else { 16_384 }).to_le_bytes());
        }
        std::fs::write(&path, b).unwrap();
        let s = decode(path.to_str().unwrap(), 0.5, 0.25).unwrap();
        assert_eq!(s[0].len(), 12_000);
        // mono reaches each side at -3 dB, as FFmpeg spreads it
        assert!(
            s[0][100..].iter().all(|v| (v - 0.5 * std::f32::consts::FRAC_1_SQRT_2).abs() < 0.01),
            "starts at 0.5 s"
        );
        std::fs::remove_file(&path).unwrap();
    }

    #[test]
    fn a_clip_is_taken_only_in_a_codec_browsers_decode() {
        let dir = std::env::temp_dir().join(format!("klein-clip-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let make = |name: &str, codec: &str| {
            std::process::Command::new("ffmpeg")
                .args(["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=64x48:r=25:d=2", "-c:v", codec])
                .arg(dir.join(name))
                .status()
                .is_ok_and(|s| s.success())
        };
        let wide = std::process::Command::new("ffmpeg")
            .args(["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=25:d=1", "-vf", "setsar=16"])
            .args(["-c:v", "libx264"])
            .arg(dir.join("wide.mp4"))
            .status()
            .is_ok_and(|s| s.success());
        if !(wide && make("ok.mp4", "libx264") && make("old.mp4", "mpeg4")) {
            eprintln!("skipped: no ffmpeg to make the files with");
            return;
        }
        let (w, h, seconds, fps, codec) = video_info(dir.join("ok.mp4").to_str().unwrap()).unwrap();
        assert_eq!((w, h, fps, codec), (64, 48, 25.0, "h264"));
        assert!((seconds - 2.0).abs() < 0.05, "{seconds} s");
        assert!(video_info(dir.join("old.mp4").to_str().unwrap()).unwrap_err().contains("MPEG4"));
        // 320 x 180 pixels shown 16 times as wide: the size a browser draws it at, which is what is capped
        assert_eq!(video_info(dir.join("wide.mp4").to_str().unwrap()).unwrap().0, 5120);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn sound_that_starts_late_in_its_file_is_read_from_where_it_starts() {
        let dir = std::env::temp_dir().join(format!("klein-late-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let ffmpeg = |args: &[&str], name: &str| {
            std::process::Command::new("ffmpeg")
                .args(["-v", "error", "-y"])
                .args(args)
                .arg(dir.join(name))
                .status()
                .is_ok_and(|s| s.success())
        };
        // a picture from 0 and a tone from 1 s to 3 s, as a screen recording may have; and an MP3 of the tone alone,
        // which starts a little after 0 in its own file for the encoder's delay and must not move
        let late = ffmpeg(
            &[
                "-f", "lavfi", "-i", "testsrc2=s=64x64:r=30:d=3", "-itsoffset", "1", "-f", "lavfi", "-i",
                "sine=f=440:d=2", "-c:v", "libx264", "-c:a", "aac",
            ],
            "late.mp4",
        );
        if !(late && ffmpeg(&["-f", "lavfi", "-i", "sine=f=440:d=2"], "tone.mp3")) {
            eprintln!("skipped: no ffmpeg to make the files with");
            return;
        }
        let loud = |s: &[f32]| s.iter().any(|v| v.abs() > 0.05);
        let at = |s: f64| (s * RATE as f64) as usize;
        let whole = decode(dir.join("late.mp4").to_str().unwrap(), 0.0, 3.0).unwrap();
        assert!(!loud(&whole[0][..at(0.9)]), "silent before 1 s");
        assert!(loud(&whole[0][at(1.1)..at(1.2)]) && loud(&whole[0][at(2.8)..at(2.9)]), "the tone from 1 s to 3 s");
        let trimmed = decode(dir.join("late.mp4").to_str().unwrap(), 0.5, 1.0).unwrap();
        assert!(!loud(&trimmed[0][..at(0.4)]) && loud(&trimmed[0][at(0.6)..at(0.7)]), "trimmed in at 0.5 s");
        let tone = decode(dir.join("tone.mp3").to_str().unwrap(), 0.0, 1.0).unwrap();
        assert!(loud(&tone[0][at(0.01)..at(0.02)]), "an MP3 starts at once");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_track_past_the_end_is_cut_at_the_end() {
        let ones = [vec![1f32; RATE as usize], vec![1f32; RATE as usize]];
        let out = mix(&[track(1.5, 0.0, None, 0.0, 0.0, 0.0)], 2.0, from_memory(ones)).unwrap();
        assert_eq!(out[0].len(), 2 * RATE as usize);
        assert_eq!(out[0][2 * RATE as usize - 1], 1.0);
    }
}
