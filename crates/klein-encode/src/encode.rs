//! FFmpeg's libraries: RGBA → BT.709 YUV 4:2:0 with swscale, the first encoder that opens, an MP4 or a WebM.
use crate::{Args, Codec, Format, Mode, audio, encoders, gif};
use ffmpeg_next::{self as ff, Dictionary, Rational, codec, color, format, software::scaling};
use std::io::{ErrorKind, Read, Write};

pub struct Failure {
    pub message: String,
    /// The exit code: 3 the input ended early, 4 an encoder or I/O error, 5 no encoder for the codec opens here.
    pub code: u8,
}

impl From<ff::Error> for Failure {
    fn from(e: ff::Error) -> Self {
        Failure { message: e.to_string(), code: 4 }
    }
}

pub(crate) fn failure(message: impl Into<String>) -> Failure {
    Failure { message: message.into(), code: 4 }
}

/// Options per encoder: constant quality, tuned for speed that still keeps flat colours clean.
fn options(name: &str, quality: u32) -> Dictionary<'static> {
    let mut o = Dictionary::new();
    let q = quality.to_string();
    if name.ends_with("_nvenc") {
        o.set("preset", "p4");
        o.set("tune", "hq");
        o.set("rc", "vbr");
        o.set("cq", &q);
    } else if system(name) {
        // Apple's software encoder where the Mac's hardware one is busy or absent (a VM); still Apple's licence
        o.set("allow_sw", "1");
    } else if name == "libvpx-vp9" {
        // constant quality needs a bit rate of 0, which open sets; row-mt and cpu-used 5 for speed
        o.set("crf", &q);
        o.set("deadline", "good");
        o.set("cpu-used", "5");
        o.set("row-mt", "1");
    } else if name == "libsvtav1" {
        o.set("preset", "8");
        o.set("crf", &q);
    } else {
        o.set("preset", "veryfast");
        o.set("crf", &q);
        if name == "libx265" {
            o.set("x265-params", "log-level=error");
        }
    }
    o
}

/// VideoToolbox or Media Foundation: the system's encoders, which take a bit rate, not x264's constant quality.
fn system(name: &str) -> bool {
    name.ends_with("_videotoolbox") || name.ends_with("_mf")
}

/// A bit rate for the system's encoders that stands in for `quality`: 0.1 bit a pixel at 18, doubling every 6
/// steps lower as x264's crf does. Constant quality would be closer, but VideoToolbox has it only on Apple silicon.
pub fn bit_rate(a: &Args) -> usize {
    let pixels = a.width as f64 * a.height as f64 * a.fps as f64;
    (pixels * 0.1 * 2f64.powf((18.0 - a.quality as f64) / 6.0)).min(200e6) as usize
}

/// An encoder for these settings, opened, or why none could be.
fn open(name: &str, a: &Args, global_header: bool) -> Result<ff::encoder::Video, ff::Error> {
    let found = ff::encoder::find_by_name(name).ok_or(ff::Error::EncoderNotFound)?;
    let mut enc = codec::context::Context::new_with_codec(found).encoder().video()?;
    enc.set_width(a.width);
    enc.set_height(a.height);
    enc.set_format(if a.alpha { format::Pixel::YUVA420P } else { format::Pixel::YUV420P });
    enc.set_time_base(Rational::new(1, a.fps as i32));
    enc.set_frame_rate(Some(Rational::new(a.fps as i32, 1)));
    enc.set_bit_rate(if system(name) { bit_rate(a) } else { 0 });
    enc.set_colorspace(color::Space::BT709);
    enc.set_color_range(color::Range::MPEG);
    enc.set_color_primaries(color::Primaries::BT709);
    enc.set_color_transfer_characteristic(color::TransferCharacteristic::BT709);
    if global_header {
        enc.set_flags(codec::Flags::GLOBAL_HEADER);
    }
    enc.open_as_with(found, options(name, a.quality))
}

/// The encoders that open on this machine, of every codec: what `--probe` prints.
pub fn probe() -> Vec<&'static str> {
    let _ = ff::init();
    ff::log::set_level(ff::log::Level::Quiet);
    let a = Args {
        width: 256,
        height: 256,
        fps: 30,
        frames: 1,
        out: String::new(),
        format: Format::Mp4,
        codec: Codec::H264,
        alpha: false,
        mode: Mode::Auto,
        quality: 18,
        audio: vec![],
    };
    [Codec::H264, Codec::Hevc, Codec::Av1]
        .into_iter()
        .flat_map(|c| encoders(c, Mode::Auto))
        .filter(|name| open(name, &a, true).is_ok())
        .collect()
}

pub(crate) fn say(progress: &mut impl Write, line: String) {
    // nobody reading the progress is no reason to stop encoding
    let _ = writeln!(progress, "{line}").and_then(|_| progress.flush());
}

/// One frame's rows from the input into `rgba`, or why there is none.
pub(crate) fn read_frame(
    input: &mut impl Read,
    rgba: &mut ff::frame::Video,
    i: u32,
    frames: u32,
) -> Result<(), Failure> {
    let (stride, row) = (rgba.stride(0), rgba.width() as usize * 4);
    let height = rgba.height() as usize;
    let data = rgba.data_mut(0);
    for y in 0..height {
        if let Err(e) = input.read_exact(&mut data[y * stride..y * stride + row]) {
            return Err(Failure {
                message: if e.kind() == ErrorKind::UnexpectedEof {
                    format!("the input ended after {i} of {frames} frames")
                } else {
                    format!("reading frame {i}: {e}")
                },
                code: if e.kind() == ErrorKind::UnexpectedEof { 3 } else { 4 },
            });
        }
    }
    Ok(())
}

pub fn run(a: &Args, input: &mut impl Read, progress: &mut impl Write) -> Result<(), Failure> {
    ff::init()?;
    if a.format == Format::Gif {
        return gif::run(a, input, progress);
    }
    // a GPU encoder that does not open says why at length; the fallback is the answer
    ff::log::set_level(ff::log::Level::Quiet);
    let mp4 = a.format == Format::Mp4;
    let mut octx = format::output_as(&a.out, if mp4 { "mp4" } else { "webm" })?;
    let global_header = octx.format().flags().contains(format::Flags::GLOBAL_HEADER);
    let mut tried = Vec::new();
    let mut chosen = None;
    for name in encoders(a.codec, a.mode) {
        match open(name, a, global_header) {
            Ok(enc) => {
                chosen = Some((name, enc));
                break;
            }
            Err(e) => tried.push(format!("{name}: {e}")),
        }
    }
    ff::log::set_level(ff::log::Level::Error);
    let (name, mut encoder) = chosen.ok_or_else(|| Failure {
        message: format!("no encoder could be opened ({})", tried.join("; ")),
        code: 5,
    })?;
    say(progress, format!("{{\"encoder\":\"{name}\"}}"));

    let time_base = Rational::new(1, a.fps as i32);
    {
        let mut ost = octx.add_stream(ff::encoder::find_by_name(name))?;
        ost.set_parameters(&encoder);
        ost.set_time_base(time_base);
        ost.set_avg_frame_rate(Rational::new(a.fps as i32, 1));
        ost.set_rate(Rational::new(a.fps as i32, 1));
    }
    // the sound, all of it, before the first frame: a file that will not decode fails the export before it starts
    let mut sound = None;
    if !a.audio.is_empty() {
        let seconds = a.frames as f64 / a.fps as f64;
        let mixed =
            audio::mix(&a.audio, seconds, |t, from, plays| audio::decode(&t.path, from, plays)).map_err(failure)?;
        let mut aenc = audio::encoder(if mp4 { "aac" } else { "libopus" }, global_header)?;
        let mut ost = octx.add_stream(aenc.codec())?;
        ost.set_parameters(&aenc);
        ost.set_time_base(Rational::new(1, audio::RATE as i32));
        sound = Some(audio::encode(&mut aenc, &mixed)?);
    }
    let mut header = Dictionary::new();
    if mp4 {
        header.set("movflags", "+faststart");
    }
    octx.write_header_with(header)?;
    let stream_tb = octx.stream(0).ok_or_else(|| failure("the stream is missing"))?.time_base();
    let sound_tb = octx.stream(1).map(|s| s.time_base());
    let sample_tb = Rational::new(1, audio::RATE as i32);
    let mut sound = sound.unwrap_or_default().into_iter().peekable();
    // the sound packets that start before `samples`, written beside the frames so the file interleaves
    let mut sound_until = |octx: &mut format::context::Output, samples: i64| -> Result<(), Failure> {
        while let Some(p) = sound.next_if(|p| p.pts().unwrap_or(0) < samples) {
            let mut p = p;
            p.set_stream(1);
            p.rescale_ts(sample_tb, sound_tb.unwrap_or(sample_tb));
            p.write_interleaved(octx)?;
        }
        Ok(())
    };

    let yuv_format = if a.alpha { format::Pixel::YUVA420P } else { format::Pixel::YUV420P };
    let mut scaler = scaling::Context::get(
        format::Pixel::RGBA,
        a.width,
        a.height,
        yuv_format,
        a.width,
        a.height,
        scaling::Flags::BILINEAR | scaling::Flags::ACCURATE_RND,
    )?;
    // swscale converts with BT.601 unless told; the stream says BT.709, so the numbers must be BT.709
    // SAFETY: the context is valid for the call; the coefficient tables are static inside swscale.
    unsafe {
        let bt709 = ff::ffi::sws_getCoefficients(1); // SWS_CS_ITU709
        ff::ffi::sws_setColorspaceDetails(scaler.as_mut_ptr(), bt709, 1, bt709, 0, 0, 1 << 16, 1 << 16);
    }

    let mut rgba = ff::frame::Video::new(format::Pixel::RGBA, a.width, a.height);
    let mut yuv = ff::frame::Video::new(yuv_format, a.width, a.height);
    let mut packet = ff::Packet::empty();
    let mut drain = |encoder: &mut ff::encoder::Video, octx: &mut format::context::Output| -> Result<(), Failure> {
        while encoder.receive_packet(&mut packet).is_ok() {
            packet.set_stream(0);
            packet.rescale_ts(time_base, stream_tb);
            packet.write_interleaved(octx)?;
        }
        Ok(())
    };

    for i in 0..a.frames {
        read_frame(input, &mut rgba, i, a.frames)?;
        scaler.run(&rgba, &mut yuv)?;
        yuv.set_pts(Some(i as i64));
        encoder.send_frame(&yuv)?;
        drain(&mut encoder, &mut octx)?;
        sound_until(&mut octx, (i as i64 + 1) * audio::RATE as i64 / a.fps as i64)?;
        say(progress, format!("{{\"frame\":{}}}", i + 1));
    }
    encoder.send_eof()?;
    drain(&mut encoder, &mut octx)?;
    sound_until(&mut octx, i64::MAX)?;
    octx.write_trailer()?;
    say(progress, format!("{{\"done\":{}}}", a.frames));
    Ok(())
}
