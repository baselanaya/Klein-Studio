//! Sound: each track decoded and resampled to 48 kHz stereo, placed, trimmed, faded and mixed in memory, then
//! encoded to AAC. The longest export is 120 s: 46 MB of samples at most, so nothing streams.
use crate::Track;
use ffmpeg_next::{self as ff, ChannelLayout, Rational, codec, format};

pub const RATE: u32 = 48_000;
const PLANAR: format::Sample = format::Sample::F32(format::sample::Type::Planar);

/// A track's samples, left and right, from its start, at most `max` seconds of them.
pub fn decode(path: &str, max: f64) -> Result<[Vec<f32>; 2], String> {
    let why = |e: ff::Error| format!("{path}: {e}");
    // the file alone, read as one of the sound formats the daemon takes: never a playlist (HLS, DASH, concat) that
    // names another file or a URL
    let mut only = ff::Dictionary::new();
    only.set("protocol_whitelist", "file");
    only.set("format_whitelist", "wav,mp3,flac,ogg,mov");
    let mut input = format::input_with_dictionary(&path, only).map_err(why)?;
    let stream = input.streams().best(ff::media::Type::Audio).ok_or_else(|| format!("{path}: no sound in it"))?;
    let index = stream.index();
    let mut decoder =
        codec::context::Context::from_parameters(stream.parameters()).and_then(|c| c.decoder().audio()).map_err(why)?;
    let mut layout = decoder.channel_layout();
    if layout.is_empty() {
        layout = ChannelLayout::default(layout.channels().max(1) as i32);
    }
    let mut resampler = ff::software::resampling::Context::get(
        decoder.format(),
        layout,
        decoder.rate(),
        PLANAR,
        ChannelLayout::STEREO,
        RATE,
    )
    .map_err(why)?;
    let limit = (max * RATE as f64).ceil() as usize;
    let mut out = [Vec::new(), Vec::new()];
    let keep = |frame: &ff::frame::Audio, out: &mut [Vec<f32>; 2]| {
        let n = frame.samples();
        for (c, side) in out.iter_mut().enumerate() {
            side.extend_from_slice(&frame.plane::<f32>(c)[..n]);
        }
    };
    // room for what one input frame becomes: the resampler keeps what does not fit for later, and the end is lost
    let room = |samples: usize, rate: u32| samples * (RATE as usize).div_ceil(rate.max(1) as usize) + 256;
    let rate = decoder.rate();
    let mut decoded = ff::frame::Audio::empty();
    let mut take = |decoder: &mut ff::decoder::Audio, out: &mut [Vec<f32>; 2]| -> Result<(), ff::Error> {
        while decoder.receive_frame(&mut decoded).is_ok() {
            decoded.set_channel_layout(layout); // a file that names no layout gets the usual one for its count
            let mut resampled = ff::frame::Audio::new(PLANAR, room(decoded.samples(), rate), ChannelLayout::STEREO);
            resampler.run(&decoded, &mut resampled)?;
            keep(&resampled, out);
        }
        Ok(())
    };
    for (s, packet) in input.packets() {
        if out[0].len() >= limit {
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
    loop {
        let mut rest = ff::frame::Audio::new(PLANAR, 4096, ChannelLayout::STEREO);
        resampler.flush(&mut rest).map_err(why)?;
        if rest.samples() == 0 {
            break;
        }
        keep(&rest, &mut out);
    }
    for side in &mut out {
        side.truncate(limit);
    }
    Ok(out)
}

/// The tracks laid over `seconds` of silence: each from `start`, its file from `trim_in` to `trim_out`, at its
/// gain, faded in and out over its own span. What sums past full scale is clipped.
pub fn mix(tracks: &[(Track, [Vec<f32>; 2])], seconds: f64) -> [Vec<f32>; 2] {
    let len = (seconds * RATE as f64).round() as usize;
    let mut out = [vec![0f32; len], vec![0f32; len]];
    for (t, samples) in tracks {
        let first = (t.trim_in * RATE as f64).round() as usize;
        let mut last = samples[0].len();
        if let Some(end) = t.trim_out {
            last = last.min((end * RATE as f64).round() as usize);
        }
        let at = (t.start * RATE as f64).round() as usize;
        let span = last.saturating_sub(first).min(len.saturating_sub(at));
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
                out[c][at + k] += samples[c][first + k] * g;
            }
        }
    }
    for side in &mut out {
        for v in side.iter_mut() {
            *v = v.clamp(-1.0, 1.0);
        }
    }
    out
}

/// An AAC encoder for 48 kHz stereo, opened.
pub fn encoder(global_header: bool) -> Result<ff::encoder::Audio, ff::Error> {
    let found = ff::encoder::find(codec::Id::AAC).ok_or(ff::Error::EncoderNotFound)?;
    let mut enc = codec::context::Context::new_with_codec(found).encoder().audio()?;
    enc.set_rate(RATE as i32);
    enc.set_format(PLANAR);
    enc.set_channel_layout(ChannelLayout::STEREO);
    enc.set_bit_rate(192_000);
    enc.set_time_base(Rational::new(1, RATE as i32));
    if global_header {
        enc.set_flags(codec::Flags::GLOBAL_HEADER);
    }
    enc.open_as(found)
}

/// The mix as AAC packets, times in samples (1 / 48,000 s).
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
        let mut frame = ff::frame::Audio::new(PLANAR, n, ChannelLayout::STEREO);
        frame.set_rate(RATE);
        for (c, side) in mix.iter().enumerate() {
            frame.plane_mut::<f32>(c)[..n].copy_from_slice(&side[at..at + n]);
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

    fn track(start: f64, trim_in: f64, trim_out: Option<f64>, gain_db: f64, fade_in: f64, fade_out: f64) -> Track {
        Track { path: String::new(), start, trim_in, trim_out, gain_db, fade_in, fade_out }
    }

    #[test]
    fn a_track_lands_at_its_start_trimmed_and_at_its_gain() {
        let ones = [vec![1f32; RATE as usize], vec![0.5f32; RATE as usize]];
        let out = mix(&[(track(0.5, 0.25, Some(0.75), -6.0, 0.0, 0.0), ones)], 2.0);
        let at = |s: f64| out[0][(s * RATE as f64) as usize];
        assert_eq!((at(0.49), at(1.01)), (0.0, 0.0));
        assert!((at(0.5) - 0.501).abs() < 0.01 && (at(0.99) - 0.501).abs() < 0.01);
        assert!((out[1][(0.6 * RATE as f64) as usize] - 0.25).abs() < 0.01);
    }

    #[test]
    fn fades_ramp_from_and_to_silence_and_the_sum_is_clipped() {
        let ones = || [vec![1f32; RATE as usize], vec![1f32; RATE as usize]];
        let out = mix(&[(track(0.0, 0.0, None, 0.0, 0.5, 0.5), ones())], 1.0);
        assert!(out[0][0] < 0.01 && (out[0][RATE as usize / 4] - 0.5).abs() < 0.01);
        assert!(out[0][RATE as usize - 1] < 0.01);
        let loud =
            mix(&[(track(0.0, 0.0, None, 6.0, 0.0, 0.0), ones()), (track(0.0, 0.0, None, 0.0, 0.0, 0.0), ones())], 1.0);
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
            assert!(decode(dir.join(name).to_str().unwrap(), 1.0).is_err(), "{name} was read");
        }
        assert!(decode(dir.join("other.wav").to_str().unwrap(), 1.0).is_ok());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_track_past_the_end_is_cut_at_the_end() {
        let ones = [vec![1f32; RATE as usize], vec![1f32; RATE as usize]];
        let out = mix(&[(track(1.5, 0.0, None, 0.0, 0.0, 0.0), ones)], 2.0);
        assert_eq!(out[0].len(), 2 * RATE as usize);
        assert_eq!(out[0][2 * RATE as usize - 1], 1.0);
    }
}
